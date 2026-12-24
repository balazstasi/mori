import { charged, ready, send, settled, started, unpaid, warning, withdrawn } from './emails.ts'
import { afterOutage, checkedIn, DAY, HOUR, nextStep, RULES, validDays, withdrawalCharge, withdrawUntil, type Outcome, type Running } from './rules.ts'
import {
  chargeCard, createCardSession, createHoldSession, createPaySession, expireSession, forgetCustomer, getSession, holdOnCard, prepareCharge,
  settleHold, type Env, type PaymentIntent, type SavedCard,
} from './stripe.ts'

export interface Card {
  id: string
  status: 'pending' | 'ready' | 'removed'
  session_id: string
  checkout_url: string
  origin: string
  customer: string | null
  payment_method: string | null
  fingerprint: string | null
  name: string | null
  email: string | null
  country: string | null
  created_at: number
  used_at: number
}

interface Base {
  id: string
  card_id: string
  amount: number
  days: number
  held: 0 | 1
  key: string
  charge: number
  outcome: Outcome | null
  session_id: string | null
  checkout_url: string | null
  payment_intent: string | null
  created_at: number
  // From the card.
  origin: string
  customer: string | null
  payment_method: string | null
  name: string | null
  email: string | null
  country: string | null
}
interface Started extends Base, Running {
  status: 'active' | 'settling' | 'unpaid'
  started_at: number
}
interface Other extends Base {
  status: 'pending' | Outcome | 'cancelled'
  started_at: number | null
  ends_at: number | null
  reason: null
  deadline: null
}
export type Row = Started | Other

const PROMISES = `SELECT p.*, c.origin, c.customer, c.payment_method, c.name, c.email, c.country FROM promises p JOIN cards c ON c.id = p.card_id`

const promiseById = (env: Env, id: string) => env.DB.prepare(`${PROMISES} WHERE p.id = ?`).bind(id).first<Row>()
export const promiseByKey = (env: Env, key: string) => env.DB.prepare(`${PROMISES} WHERE p.key = ?`).bind(key).first<Row>()
const latestPromise = (env: Env, card: Card) =>
  env.DB.prepare(`${PROMISES} WHERE p.card_id = ? ORDER BY p.rowid DESC LIMIT 1`).bind(card.id).first<Row>()
const cardById = (env: Env, id: string) => env.DB.prepare('SELECT * FROM cards WHERE id = ?').bind(id).first<Card>()

async function hash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
const secret = () => crypto.randomUUID() + crypto.randomUUID()

export class BadRequest extends Error {}
export class Conflict extends Error {}
export class Unavailable extends Error {}

const savedCard = (row: Row): SavedCard => {
  if (!row.customer || !row.payment_method) throw new Error(`Promise ${row.id} has no card`)
  return { customer: row.customer, payment_method: row.payment_method }
}

/** Everything the phone shows. It gets this after every request, so a lost answer heals with the next one. */
export async function state(env: Env, id: string, now: number) {
  const card = (await cardById(env, id))!
  const row = await latestPromise(env, card)
  return {
    card: { status: card.status, name: card.name, checkout_url: card.status === 'pending' ? card.checkout_url : null },
    promise: row && {
      id: row.id,
      status: row.status === 'settling' ? 'active' : row.status,
      amount: row.amount,
      days: row.days,
      held: row.held === 1,
      ends_at: row.ends_at,
      reason: row.reason,
      deadline: row.deadline,
      charged: row.status === 'settling' ? 0 : row.charge,
      checkout_url: row.status === 'pending' ? row.checkout_url : null,
      withdraw_url: withdrawal(row, now) && `${row.origin}/withdraw?key=${row.key}`,
      pay_url: row.status === 'unpaid' ? `${row.origin}/pay?key=${row.key}` : null,
    },
    contact: env.CONTACT_EMAIL,
  }
}

// Cards

/** Opens Stripe's page to save a card. The token that comes back is the phone's only key. */
export async function addCard(env: Env, origin: string, now: number) {
  if (!env.STRIPE_KEY || !ready(env)) throw new Unavailable()
  const id = crypto.randomUUID()
  const token = secret()
  // Stripe keeps a page open for half an hour at least.
  const session = await createCardSession(env, id, origin, now + 35 * 60_000)
  await env.DB.prepare(
    `INSERT INTO cards (id, token_hash, status, session_id, checkout_url, origin, created_at, used_at) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?)`,
  ).bind(id, await hash(token), session.id, session.url, origin, now, now).run()
  return { token, ...(await state(env, id, now)) }
}

export const findCard = async (env: Env, token: string) =>
  env.DB.prepare('SELECT * FROM cards WHERE token_hash = ?').bind(await hash(token)).first<Card>()

async function readyIfSaved(env: Env, card: Card, now: number) {
  const session = await getSession(env, card.session_id)
  const saved = session.setup_intent?.payment_method
  if (session.status === 'complete' && saved && session.customer && session.customer_details?.email) {
    const { brand, last4, fingerprint } = saved.card
    await env.DB.prepare(
      `UPDATE cards SET status = 'ready', customer = ?, payment_method = ?, fingerprint = ?, name = ?, email = ?, country = ?, used_at = ?
       WHERE id = ? AND status = 'pending'`,
    ).bind(
      session.customer, saved.id, fingerprint, `${brand[0]!.toUpperCase()}${brand.slice(1)} ···· ${last4}`,
      session.customer_details.email, session.customer_details.address?.country ?? null, now, card.id,
    ).run()
  } else if (session.status === 'expired') {
    await env.DB.prepare(`UPDATE cards SET status = 'removed' WHERE id = ? AND status = 'pending'`).bind(card.id).run()
  }
}

/** Forgets a card, here and at Stripe. Not while a promise depends on it. */
export async function removeCard(env: Env, card: Card, now: number) {
  if (card.status === 'pending') {
    await expireSession(env, card.session_id).catch(() => null)
    await readyIfSaved(env, card, now)
    card = (await cardById(env, card.id))!
  }
  // The check and the removal are one step, so no promise can slip in between.
  const { meta } = await env.DB.prepare(
    `UPDATE cards SET status = 'removed', payment_method = NULL, fingerprint = NULL, name = NULL, email = NULL, country = NULL
     WHERE id = ? AND status = 'ready' AND NOT EXISTS
       (SELECT 1 FROM promises WHERE card_id = cards.id AND status IN ('pending', 'active', 'settling', 'unpaid'))`,
  ).bind(card.id).run()
  if (meta.changes === 1) await forgetAtStripe(env, card)
  else if (card.status === 'ready') throw new Conflict('promise')
}

async function forgetAtStripe(env: Env, card: Card) {
  await forgetCustomer(env, card.customer!)
  await env.DB.prepare('UPDATE cards SET customer = NULL WHERE id = ?').bind(card.id).run()
}

// Promises

/**
 * Makes a promise with a saved card. A short one puts the money on hold, a long one starts right
 * away. If the bank does not allow the hold just like that, the owner confirms it on Stripe's page.
 */
export async function create(env: Env, card: Card, amount: unknown, days: unknown, now: number) {
  if (!Number.isInteger(amount) || (amount as number) < RULES.minAmount || (amount as number) > RULES.maxAmount) throw new BadRequest('amount')
  if (typeof days !== 'number' || !validDays(days)) throw new BadRequest('days')
  if (!env.STRIPE_KEY || !ready(env)) throw new Unavailable()
  if (card.status !== 'ready') throw new Conflict('card')

  const id = crypto.randomUUID()
  const held = days <= RULES.holdDays
  // Nothing new while one is open, or while the same card owes money, also from another phone.
  const { meta } = await env.DB.prepare(
    `INSERT INTO promises (id, card_id, status, amount, days, held, key, created_at)
     SELECT ?, id, 'pending', ?, ?, ?, ?, ? FROM cards WHERE id = ? AND status = 'ready' AND NOT EXISTS
       (SELECT 1 FROM promises p JOIN cards c ON c.id = p.card_id WHERE
         (c.id = cards.id AND p.status IN ('pending', 'active', 'settling', 'unpaid')) OR
         (c.fingerprint = cards.fingerprint AND p.status = 'unpaid'))`,
  ).bind(id, amount, days, held ? 1 : 0, secret(), now, card.id).run()
  if (meta.changes !== 1) throw new Conflict('promise')
  await env.DB.prepare('UPDATE cards SET used_at = ? WHERE id = ?').bind(now, card.id).run()

  const row = (await promiseById(env, id))!
  if (!held) return start(env, row, null, now)
  const intent = await holdOnCard(env, row, savedCard(row))
  if (intent) return start(env, row, intent, now)
  const session = await createHoldSession(env, row, row.customer!, row.origin, now + 35 * 60_000)
  await env.DB.prepare('UPDATE promises SET session_id = ?, checkout_url = ? WHERE id = ?').bind(session.id, session.url, id).run()
}

async function start(env: Env, row: Row, hold: PaymentIntent | null, now: number) {
  const endsAt = now + row.days * DAY
  let captureBefore = endsAt + RULES.giveUpAfter
  if (hold) {
    captureBefore = (hold.latest_charge?.payment_method_details?.card?.capture_before ?? 0) * 1000
    // Some cards hold money for less than a week. Those cannot carry this promise.
    if (captureBefore < endsAt + 24 * HOUR) {
      await settleHold(env, hold.id, 0)
      await env.DB.prepare(`UPDATE promises SET status = 'released' WHERE id = ? AND status = 'pending'`).bind(row.id).run()
      return
    }
  }
  const { meta } = await env.DB.prepare(
    `UPDATE promises SET status = 'active', payment_intent = ?, started_at = ?, ends_at = ?, capture_before = ?, last_check_in = ?
     WHERE id = ? AND status = 'pending'`,
  ).bind(hold?.id ?? null, now, endsAt, captureBefore, now, row.id).run()
  if (meta.changes !== 1) return
  const until = withdrawUntil(row.country, now, endsAt)
  await send(env, row.email!, started(env, row, endsAt, until === null ? null : { until, url: `${row.origin}/withdraw?key=${row.key}` }))
}

/** Looks whether a pending promise got its hold on Stripe's page. */
async function startIfHeld(env: Env, row: Row, now: number) {
  // Without a page, making it broke off halfway. Its owner was told it failed, so it must not start.
  if (!row.session_id) return now - row.created_at > 10 * 60_000 ? abandon(env, row) : undefined
  const session = await getSession(env, row.session_id)
  const intent = session.payment_intent
  if (session.status === 'complete' && intent?.status === 'requires_capture') await start(env, row, intent, now)
  else if (session.status === 'expired' || intent?.status === 'canceled') await drop(env, row)
}

async function abandon(env: Env, row: Row) {
  // Asking again gives the hold that was made back then, if there was one.
  const hold = row.held ? await holdOnCard(env, row, savedCard(row)) : null
  if (hold) await settleHold(env, hold.id, 0)
  await drop(env, row)
}

const drop = (env: Env, row: Row) =>
  env.DB.prepare(`UPDATE promises SET status = 'cancelled' WHERE id = ? AND status = 'pending'`).bind(row.id).run()

/** The phone reports whether Mori is on, and everything that waits for Stripe is looked up. */
export async function sync(env: Env, card: Card, on: boolean, now: number) {
  if (card.status === 'pending') await readyIfSaved(env, card, now)
  const row = await latestPromise(env, card)
  if (row?.status === 'pending') await startIfHeld(env, row, now)
  if (row?.status === 'unpaid') await settleIfPaid(env, row)
  if (row?.status === 'active') {
    const next = checkedIn(row, on, now)
    await save(env, row, next)
    // Warns at once when Mori is off, so the hour does not pass unnoticed, and ends a promise on time.
    await advance(env, next, now)
  }
}

export async function giveUp(env: Env, card: Card, now: number) {
  const row = await latestPromise(env, card)
  if (row?.status !== 'active') return
  // Someone who already made it to the end does not pay for a late tap.
  const step = nextStep(row, now)
  await settle(env, row, step.kind === 'settle' ? step.outcome : 'broken')
}

/** Drops a promise whose hold was not confirmed. If it was after all, the promise starts instead. */
export async function cancel(env: Env, card: Card, now: number) {
  const row = await latestPromise(env, card)
  if (row?.status !== 'pending') return
  if (!row.session_id) return abandon(env, row)
  await expireSession(env, row.session_id).catch(() => null)
  await startIfHeld(env, row, now)
}

/** What withdrawing would cost now, or null when this promise is over or has no such right. */
export function withdrawal(row: Row, now: number) {
  if (row.status !== 'active' || nextStep(row, now).kind === 'settle') return null
  const until = withdrawUntil(row.country, row.started_at, row.ends_at)
  // A warning can still run after the end of a promise, and the right lasts as long.
  if (until === null || (now >= until && until < row.ends_at)) return null
  return {
    id: row.id, amount: row.amount, days: row.days, held: row.held === 1, startedAt: row.started_at, endsAt: row.ends_at, until, email: row.email!,
    charge: withdrawalCharge(row.amount, row.started_at, row.ends_at, now),
  }
}

/** Ends the contract at the consumer's wish. Null when it was over already, otherwise whether the receipt went out. */
export async function withdraw(env: Env, row: Row, name: string, email: string, now: number) {
  const terms = withdrawal(row, now)
  if (!terms || row.status !== 'active' || !(await decide(env, row, 'withdrawn', terms.charge))) return null
  const sent = await send(env, email, withdrawn(env, terms, name, email, now))
  // The withdrawal counts from here on. If Stripe does not answer, the timer tries again.
  await finish(env, { ...row, status: 'settling', outcome: 'withdrawn', charge: terms.charge }).catch((error) => console.error('Promise', row.id, error))
  return { sent, charge: terms.charge }
}

/** Where to pay what the saved card refused, or null when nothing is owed any more. */
export async function payPage(env: Env, row: Row): Promise<string | null> {
  if (row.status !== 'unpaid') return null
  if (row.session_id) {
    const session = await getSession(env, row.session_id)
    if (session.status === 'open') return session.url
    if (session.payment_status === 'paid') {
      await paid(env, row)
      return null
    }
  }
  const session = await createPaySession(env, row, row.charge, row.customer!, row.origin, row.key)
  await env.DB.prepare(`UPDATE promises SET session_id = ? WHERE id = ? AND status = 'unpaid'`).bind(session.id, row.id).run()
  return session.url
}

async function settleIfPaid(env: Env, row: Started) {
  if (!row.session_id) return
  const session = await getSession(env, row.session_id)
  if (session.payment_status === 'paid') await paid(env, row)
  else if (session.status === 'expired') await env.DB.prepare('UPDATE promises SET session_id = NULL WHERE id = ? AND session_id = ?').bind(row.id, row.session_id).run()
}

async function paid(env: Env, row: Row) {
  const { meta } = await env.DB.prepare(`UPDATE promises SET status = outcome WHERE id = ? AND status = 'unpaid'`).bind(row.id).run()
  if (meta.changes === 1) await send(env, row.email!, charged(env, row.charge))
}

/** Runs every few minutes: notices payments, sends warnings and settles what is due. */
export async function tick(env: Env, now: number) {
  const last = await env.DB.prepare('SELECT last_run FROM timer WHERE id = 1').first<{ last_run: number }>()
  const gap = last ? now - last.last_run : 0
  const cards = await env.DB.prepare(`SELECT * FROM cards WHERE status = 'pending' OR (status = 'ready' AND used_at < ?) OR (status = 'removed' AND customer IS NOT NULL)`).bind(now - RULES.forgetCardAfter).all<Card>()
  for (const card of cards.results) {
    const work = card.status === 'pending' ? readyIfSaved(env, card, now) : card.status === 'ready' ? removeCard(env, card, now) : forgetAtStripe(env, card)
    await work.catch((error) => console.error('Card', card.id, error))
  }
  const { results } = await env.DB.prepare(
    `${PROMISES} WHERE p.status IN ('pending', 'active', 'settling') OR (p.status = 'unpaid' AND p.session_id IS NOT NULL)`,
  ).all<Row>()
  for (const row of results) {
    try {
      if (row.status === 'pending') await startIfHeld(env, row, now)
      else if (row.status === 'settling') await finish(env, row)
      else if (row.status === 'unpaid') await settleIfPaid(env, row)
      else if (row.status === 'active') await tickActive(env, row, gap, now)
    } catch (error) {
      // One promise must not hold up the others. The next run tries again.
      console.error('Promise', row.id, error)
    }
  }
  await env.DB.prepare('INSERT INTO timer (id, last_run) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET last_run = excluded.last_run').bind(now).run()
}

async function tickActive(env: Env, row: Started, gap: number, now: number) {
  if (gap <= RULES.outageAfter) return advance(env, row, now)
  // Phones could not check in while this server was down, which is not their owners' fault.
  const moved = afterOutage(row, gap, now)
  if (!moved) return settle(env, row, 'released')
  if (await save(env, row, moved)) await advance(env, moved, now)
}

async function advance(env: Env, row: Started, now: number) {
  const step = nextStep(row, now)
  if (step.kind === 'settle') await settle(env, row, step.outcome)
  if (step.kind === 'warn' && (await send(env, row.email!, warning(env, step.reason, row.amount, step.deadline)))) {
    await save(env, row, { ...row, reason: step.reason, deadline: step.deadline })
  }
}

/** Only applies while nothing else changed the promise since it was read as [from]. */
const UNCHANGED = `id = ? AND status = 'active' AND last_check_in = ? AND off_since IS ? AND deadline IS ?`
const unchanged = (from: Started) => [from.id, from.last_check_in, from.off_since, from.deadline]

async function save(env: Env, from: Started, to: Started): Promise<boolean> {
  const { meta } = await env.DB.prepare(
    `UPDATE promises SET last_check_in = ?, off_since = ?, off_used = ?, reason = ?, deadline = ? WHERE ${UNCHANGED}`,
  ).bind(to.last_check_in, to.off_since, to.off_used, to.reason, to.deadline, ...unchanged(from)).run()
  return meta.changes === 1
}

async function settle(env: Env, row: Started, outcome: Outcome) {
  const charge = outcome === 'broken' ? row.amount : 0
  if (await decide(env, row, outcome, charge)) await finish(env, { ...row, status: 'settling', outcome, charge })
}

async function decide(env: Env, row: Started, outcome: Outcome, charge: number): Promise<boolean> {
  const { meta } = await env.DB.prepare(`UPDATE promises SET status = 'settling', outcome = ?, charge = ? WHERE ${UNCHANGED}`)
    .bind(outcome, charge, ...unchanged(row)).run()
  return meta.changes === 1
}

/** Tells Stripe, then records what really happened to the money. */
async function finish(env: Env, row: Started) {
  const payment = row.held ? await settleHold(env, row.payment_intent!, row.charge) : row.charge ? await chargeSavedCard(env, row) : 'returned'
  const result =
    payment === 'refused' ? 'unpaid'
    : row.outcome === 'withdrawn' ? 'withdrawn'
    : payment === 'taken' ? 'broken'
    : row.outcome === 'broken' ? 'released'
    : row.outcome!
  const { meta } = await env.DB.prepare(`UPDATE promises SET status = ?, charge = ?, reason = NULL, deadline = NULL WHERE id = ? AND status = 'settling'`)
    .bind(result, payment === 'returned' ? 0 : row.charge, row.id).run()
  if (meta.changes !== 1) return
  if (result === 'unpaid') await send(env, row.email!, unpaid(env, row.charge, `${row.origin}/pay?key=${row.key}`))
  // Withdrawing has its own receipt.
  else if (result !== 'withdrawn') await send(env, row.email!, settled(env, result, row.amount, row.held === 1))
}

async function chargeSavedCard(env: Env, row: Started): Promise<'taken' | 'refused'> {
  let intent = row.payment_intent
  if (!intent) {
    intent = (await prepareCharge(env, row, row.charge, savedCard(row))).id
    await env.DB.prepare('UPDATE promises SET payment_intent = ? WHERE id = ?').bind(intent, row.id).run()
  }
  return chargeCard(env, intent)
}
