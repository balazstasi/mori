import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

/** The part of D1 the server uses, on an in-memory database with the real tables. */
export function fakeD1(): D1Database {
  const db = new DatabaseSync(':memory:')
  const folder = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(folder).sort()) db.exec(readFileSync(new URL(file, folder), 'utf8'))
  const prepare = (sql: string, values: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => prepare(sql, next),
    first: async () => db.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
  })
  return { prepare } as unknown as D1Database
}

/** A Stripe that keeps payments in memory. Tests pay with [pay] and read what happened to the money. */
export class FakeStripe {
  sessions = new Map<string, any>()
  intents = new Map<string, any>()
  down = false
  /** Handles the call but loses the answer, like a dropped connection. */
  loseAnswers = false

  pay(sessionId: string, captureBefore: number, email = 'someone@example.com', country = 'RO') {
    const session = this.sessions.get(sessionId)
    const intent = {
      id: `pi_${sessionId}`, status: 'requires_capture',
      latest_charge: { payment_method_details: { card: { capture_before: Math.floor(captureBefore / 1000) } } },
    }
    this.intents.set(intent.id, intent)
    Object.assign(session, { status: 'complete', customer_details: { email, address: { country } }, payment_intent: intent })
  }

  respond(method: string, url: URL, body: URLSearchParams): Response {
    if (this.down) return Response.json({ error: 'down' }, { status: 500 })
    const [, , kind, id, action] = url.pathname.split('/')
    if (kind === 'checkout') return this.checkout(method, url, body)
    const intent = this.intents.get(id!)
    if (method === 'GET') return Response.json(intent)
    if (intent.status !== 'requires_capture') return Response.json({ error: 'unexpected state' }, { status: 400 })
    intent.status = action === 'capture' ? 'succeeded' : 'canceled'
    intent.amount_received = Number(body.get('amount_to_capture') ?? 0)
    return this.loseAnswers ? Response.json({ error: 'timeout' }, { status: 504 }) : Response.json(intent)
  }

  private checkout(method: string, url: URL, body: URLSearchParams): Response {
    const [, , , , id, action] = url.pathname.split('/')
    if (method === 'POST' && !id) {
      const session = {
        id: `cs_${this.sessions.size + 1}`, status: 'open', customer_details: null, payment_intent: null,
        url: `${url.origin}/pay/cs_${this.sessions.size + 1}`, form: Object.fromEntries(body),
      }
      this.sessions.set(session.id, session)
      return Response.json(session)
    }
    const session = this.sessions.get(id!)
    if (action === 'expire') {
      if (session.status !== 'open') return Response.json({ error: 'not open' }, { status: 400 })
      session.status = 'expired'
    }
    return Response.json(session)
  }
}
