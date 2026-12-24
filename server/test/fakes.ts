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

/** A Stripe that keeps everything in memory. Tests act as the owner of the card with [finish]. */
export class FakeStripe {
  sessions = new Map<string, any>()
  intents = new Map<string, any>()
  customers = new Set<string>()
  /** What the bank says when a saved card is used without its owner. */
  bank: 'allows' | 'refuses' = 'allows'
  /** How long a hold lasts. */
  holdsFor = 7 * 24 * 3_600_000
  down = false
  /** Handles the call but loses the answer, like a dropped connection. */
  loseAnswers = false
  now = () => Date.now()
  private answers = new Map<string, Response>()

  /** Completes a Stripe page, as if its owner had filled it in. */
  finish(id: string, { email = 'someone@example.com', country = 'RO', fingerprint = 'fp_1' } = {}) {
    const session = this.sessions.get(id)
    const { mode } = session.form
    session.status = 'complete'
    session.customer_details = { email, address: { country } }
    if (mode === 'setup') {
      session.customer = `cus_${id}`
      this.customers.add(session.customer)
      session.setup_intent = { payment_method: { id: `pm_${id}`, card: { brand: 'visa', last4: '4242', fingerprint } } }
    } else {
      const manual = session.form['payment_intent_data[capture_method]'] === 'manual'
      session.payment_intent = this.intent(Number(session.form['line_items[0][price_data][unit_amount]']), manual ? 'requires_capture' : 'succeeded')
      session.payment_status = manual ? 'unpaid' : 'paid'
    }
  }

  /** What was taken in total. */
  taken = () => [...this.intents.values()].reduce((sum, intent) => sum + intent.amount_received, 0)
  statuses = () => [...this.intents.values()].map((intent) => intent.status)

  private intent(amount: number, status: string) {
    const intent = {
      id: `pi_${this.intents.size + 1}`, status, amount, amount_received: status === 'succeeded' ? amount : 0,
      latest_charge: { payment_method_details: { card: { capture_before: Math.floor((this.now() + this.holdsFor) / 1000) } } },
    }
    this.intents.set(intent.id, intent)
    return intent
  }

  respond(method: string, url: URL, body: URLSearchParams, onceKey?: string | null): Response {
    if (this.down) return Response.json({ error: 'down' }, { status: 500 })
    if (onceKey && this.answers.has(onceKey)) return this.answers.get(onceKey)!.clone()
    const answer = this.handle(method, url, body)
    if (onceKey) this.answers.set(onceKey, answer.clone())
    return this.loseAnswers && method === 'POST' ? Response.json({ error: 'timeout' }, { status: 504 }) : answer
  }

  private handle(method: string, url: URL, body: URLSearchParams): Response {
    const [, , kind, id, action] = url.pathname.split('/')
    if (kind === 'checkout') return this.checkout(method, url, body)
    if (kind === 'customers') return this.customers.delete(id!) ? Response.json({ deleted: true }) : Response.json({}, { status: 404 })
    if (!id) {
      const refused = body.get('confirm') === 'true' && this.bank === 'refuses'
      const intent = this.intent(Number(body.get('amount')), body.get('confirm') !== 'true' ? 'requires_confirmation' : refused ? 'requires_payment_method' : 'requires_capture')
      return Response.json(refused ? { error: { type: 'card_error' } } : intent, { status: refused ? 402 : 200 })
    }
    const intent = this.intents.get(id)
    if (method === 'GET') return Response.json(intent)
    if (action === 'confirm' && intent.status === 'requires_confirmation') {
      if (this.bank === 'refuses') {
        intent.status = 'requires_payment_method'
        return Response.json({ error: { type: 'card_error' } }, { status: 402 })
      }
      Object.assign(intent, { status: 'succeeded', amount_received: intent.amount })
    } else if (action === 'capture' && intent.status === 'requires_capture') {
      Object.assign(intent, { status: 'succeeded', amount_received: Number(body.get('amount_to_capture')) })
    } else if (action === 'cancel' && intent.status !== 'succeeded' && intent.status !== 'canceled') {
      intent.status = 'canceled'
    } else {
      return Response.json({ error: 'unexpected state' }, { status: 400 })
    }
    return Response.json(intent)
  }

  private checkout(method: string, url: URL, body: URLSearchParams): Response {
    const [, , , , id, action] = url.pathname.split('/')
    if (method === 'POST' && !id) {
      const session = {
        id: `cs_${this.sessions.size + 1}`, status: 'open', payment_status: 'unpaid', customer: body.get('customer'), customer_details: null,
        payment_intent: null, setup_intent: null, url: `${url.origin}/pay/cs_${this.sessions.size + 1}`, form: Object.fromEntries(body),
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
