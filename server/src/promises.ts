import { ready, send, settled, started, warning, withdrawn } from './emails.ts'
import { afterOutage, checkedIn, DAY, HOUR, mayWithdraw, nextStep, RULES, withdrawalCharge, type Outcome, type Running } from './rules.ts'
import { createSession, expireSession, getSession, settlePayment, type Env } from './stripe.ts'

interface Base {
  id: string
  amount: number
  days: number
  session_id: string
  checkout_url: string
  created_at: number
  origin: string
  withdraw_key: string
  charge: number
  country: string | null
}
interface Active extends Base, Running {
  status: 'active' | 'settling'
  outcome: Outcome | null
  payment_intent: string
  email: string
  started_at: number
}
interface Other extends Base {
  status: 'pending' | Outcome | 'cancelled'
  ends_at: number | null
  reason: null
  deadline: null
}
export type Row = Active | Other

const withdrawUrl = (row: Row, country = row.country) =>
  mayWithdraw(country) ? `${row.origin}/withdraw?key=${row.withdraw_key}` : null

/** What the phone gets to see. */
const publicView = (env: Env, row: Row) => ({
  id: row.id,
  status: row.status === 'settling' ? 'active' : row.status,
  amount: row.amount,
  days: row.days,
  ends_at: row.ends_at,
  reason: row.reason,
  deadline: row.deadline,
  checkout_url: row.status === 'pending' ? row.checkout_url : null,
  withdraw_url: row.status === 'active' ? withdrawUrl(row) : null,
  charged: row.status === 'settling' ? 0 : row.charge,
  contact: env.CONTACT_EMAIL,
})

const byId = (env: Env, id: string) => env.DB.prepare('SELECT * FROM promises WHERE id = ?').bind(id).first<Row>()

async function hash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export class BadRequest extends Error {}
export class Unavailable extends Error {}

export async function create(env: Env, amount: unknown, days: unknown, origin: string, now: number) {
  if (!Number.isInteger(amount) || (amount as number) < RULES.minAmount || (amount as number) > RULES.maxAmount) throw new BadRequest('amount')
  if (!Number.isInteger(days) || (days as number) < 1 || (days as number) > RULES.maxDays) throw new BadRequest('days')
  if (!env.STRIPE_KEY || !ready(env)) throw new Unavailable()

  const id = crypto.randomUUID()
  const token = crypto.randomUUID() + crypto.randomUUID()
  // Stripe keeps a payment page open for half an hour at least.
  const session = await createSession(env, id, amount as number, days as number, origin, now + 35 * 60_000)
  await env.DB.prepare(
    `INSERT INTO promises (id, token_hash, status, amount, days, session_id, checkout_url, created_at, origin, withdraw_key)
     VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, await hash(token), amount, days, session.id, session.url, now, origin, crypto.randomUUID() + crypto.randomUUID()).run()
  return { token, ...publicView(env, (await byId(env, id))!) }
}

export async function find(env: Env, token: string): Promise<Row | null> {
  return env.DB.prepare('SELECT * FROM promises WHERE token_hash = ?').bind(await hash(token)).first<Row>()
}

/** The latest state, after asking Stripe whether a pending promise was paid. */
export async function view(env: Env, row: Row, now: number) {
  if (row.status === 'pending') await startIfPaid(env, row, now)
  return publicView(env, (await byId(env, row.id))!)
}

export async function checkIn(env: Env, row: Row, on: boolean, now: number) {
  if (row.status === 'active') {
    const next = checkedIn(row, on, now)
    await save(env, row, next)
    // Warns at once when Mori is off, so the hour does not pass unnoticed, and ends a promise on time.
    await advance(env, next, now)
  }
  return view(env, row, now)
}

export async function giveUp(env: Env, row: Row, now: number) {
  if (row.status === 'active') {
    // Someone who already made it to the end does not pay for a late tap.
    const step = nextStep(row, now)
    await settle(env, row, step.kind === 'settle' ? step.outcome : 'broken')
  }
  return view(env, row, now)
}

/** Drops a promise nobody paid for. If the payment came through after all, the promise starts instead. */
export async function cancel(env: Env, row: Row, now: number) {
  if (row.status === 'pending') {
    await expireSession(env, row.session_id).catch(() => null)
    await startIfPaid(env, row, now)
  }
  return view(env, row, now)
}

export const findForWithdrawal = (env: Env, key: string) =>
  env.DB.prepare('SELECT * FROM promises WHERE withdraw_key = ?').bind(key).first<Row>()

/** What withdrawing would cost now, or null when this promise is over or has no such right. */
export function withdrawal(row: Row, now: number) {
  if (row.status !== 'active' || !mayWithdraw(row.country) || nextStep(row, now).kind === 'settle') return null
  return {
    id: row.id, amount: row.amount, days: row.days, startedAt: row.started_at, endsAt: row.ends_at, email: row.email,
    charge: withdrawalCharge(row.amount, row.started_at, row.ends_at, now),
  }
}

/** Ends the contract at the consumer's wish. Null when it was over already, otherwise whether the receipt went out. */
export async function withdraw(env: Env, row: Row, name: string, email: string, now: number) {
  const terms = withdrawal(row, now)
  if (!terms || row.status !== 'active' || !(await decide(env, row, 'withdrawn', terms.charge))) return null
  const sent = await send(env, email, withdrawn(env, row.id, name, email, row.amount, terms.charge, now))
  // The withdrawal counts from here on. If Stripe does not answer, the timer tries again.
  await finish(env, { ...row, status: 'settling', outcome: 'withdrawn', charge: terms.charge }).catch((error) => console.error('Promise', row.id, error))
  return { sent, charge: terms.charge }
}

/** Runs every few minutes: notices payments, sends warnings and settles what is due. */
export async function tick(env: Env, now: number) {
  const last = await env.DB.prepare('SELECT last_run FROM timer WHERE id = 1').first<{ last_run: number }>()
  const gap = last ? now - last.last_run : 0
  const { results } = await env.DB.prepare(`SELECT * FROM promises WHERE status IN ('pending', 'active', 'settling')`).all<Row>()
  for (const row of results) {
    try {
      if (row.status === 'pending') await startIfPaid(env, row, now)
      else if (row.status === 'settling') await finish(env, row)
      else if (row.status === 'active') await tickActive(env, row, gap, now)
    } catch (error) {
      // One promise must not hold up the others. The next run tries again.
      console.error('Promise', row.id, error)
    }
  }
  await env.DB.prepare('INSERT INTO timer (id, last_run) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET last_run = excluded.last_run').bind(now).run()
}

async function tickActive(env: Env, row: Active, gap: number, now: number) {
  if (gap <= RULES.outageAfter) return advance(env, row, now)
  // Phones could not check in while this server was down, which is not their owners' fault.
  const moved = afterOutage(row, gap, now)
  if (!moved) return settle(env, row, 'released')
  if (await save(env, row, moved)) await advance(env, moved, now)
}

async function advance(env: Env, row: Active, now: number) {
  const step = nextStep(row, now)
  if (step.kind === 'settle') await settle(env, row, step.outcome)
  if (step.kind === 'warn' && (await send(env, row.email, warning(env, step.reason, row.amount, step.deadline)))) {
    await save(env, row, { ...row, reason: step.reason, deadline: step.deadline })
  }
}

/** Only applies while nothing else changed the promise since it was read as [from]. */
const UNCHANGED = `id = ? AND status = 'active' AND last_check_in = ? AND off_since IS ? AND deadline IS ?`
const unchanged = (from: Active) => [from.id, from.last_check_in, from.off_since, from.deadline]

async function save(env: Env, from: Active, to: Active): Promise<boolean> {
  const { meta } = await env.DB.prepare(
    `UPDATE promises SET last_check_in = ?, off_since = ?, off_used = ?, reason = ?, deadline = ? WHERE ${UNCHANGED}`,
  ).bind(to.last_check_in, to.off_since, to.off_used, to.reason, to.deadline, ...unchanged(from)).run()
  return meta.changes === 1
}

async function settle(env: Env, row: Active, outcome: Outcome) {
  const charge = outcome === 'broken' ? row.amount : 0
  if (await decide(env, row, outcome, charge)) await finish(env, { ...row, status: 'settling', outcome, charge })
}

async function decide(env: Env, row: Active, outcome: Outcome, charge: number): Promise<boolean> {
  const { meta } = await env.DB.prepare(`UPDATE promises SET status = 'settling', outcome = ?, charge = ? WHERE ${UNCHANGED}`)
    .bind(outcome, charge, ...unchanged(row)).run()
  return meta.changes === 1
}

/** Tells Stripe, then records what really happened to the money. */
async function finish(env: Env, row: Active) {
  const payment = await settlePayment(env, row.payment_intent, row.charge)
  const result = row.outcome === 'withdrawn' ? 'withdrawn' : payment === 'taken' ? 'broken' : row.outcome === 'broken' ? 'released' : row.outcome!
  // The address is only kept for warnings, so it goes too.
  const { meta } = await env.DB.prepare(
    `UPDATE promises SET status = ?, charge = ?, email = NULL, reason = NULL, deadline = NULL WHERE id = ? AND status = 'settling'`,
  ).bind(result, payment === 'taken' ? row.charge : 0, row.id).run()
  // Withdrawing has its own receipt.
  if (meta.changes === 1 && result !== 'withdrawn') await send(env, row.email, settled(env, result, row.amount))
}

async function startIfPaid(env: Env, row: Row, now: number) {
  const session = await getSession(env, row.session_id)
  const intent = session.payment_intent
  if (session.status === 'complete' && intent?.status === 'requires_capture') {
    const endsAt = now + row.days * DAY
    const captureBefore = (intent.latest_charge?.payment_method_details?.card?.capture_before ?? 0) * 1000
    const email = session.customer_details?.email
    const country = session.customer_details?.address?.country ?? null
    // Some cards hold money for less than a week. Those cannot carry this promise.
    if (!email || captureBefore < endsAt + 24 * HOUR) {
      await settlePayment(env, intent.id, 0)
      await env.DB.prepare(`UPDATE promises SET status = 'released' WHERE id = ? AND status = 'pending'`).bind(row.id).run()
      return
    }
    const { meta } = await env.DB.prepare(
      `UPDATE promises SET status = 'active', payment_intent = ?, email = ?, country = ?, started_at = ?, ends_at = ?, capture_before = ?, last_check_in = ?
       WHERE id = ? AND status = 'pending'`,
    ).bind(intent.id, email, country, now, endsAt, captureBefore, now, row.id).run()
    if (meta.changes === 1) await send(env, email, started(env, row.amount, endsAt, withdrawUrl(row, country)))
  } else if (session.status === 'expired' || intent?.status === 'canceled') {
    await env.DB.prepare(`UPDATE promises SET status = 'cancelled' WHERE id = ? AND status = 'pending'`).bind(row.id).run()
  }
}
