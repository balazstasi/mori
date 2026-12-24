/** When a promise is kept, when to warn and when to take the money. Plain values, so tests cover it all. */

export const HOUR = 3_600_000
export const DAY = 24 * HOUR

export const RULES = {
  minAmount: 500,
  maxAmount: 10_000,
  maxDays: 5,
  /** Stripe does not charge less than this. */
  minCharge: 50,
  /** Mori checks in about every hour. This much silence sends a warning. */
  quietAfter: 12 * HOUR,
  /** Time to open Mori after a warning about silence. */
  quietGrace: 48 * HOUR,
  /** Time Mori may be switched off, in total over one promise. */
  offAllowance: HOUR,
  /** Even with the allowance used up, a warning leaves this long to react. */
  minNotice: 10 * 60_000,
  /** Decide this long before the card hold runs out, so Stripe can still take the money. */
  holdMargin: 6 * HOUR,
  /** A longer gap between timer runs counts as an outage of this server. */
  outageAfter: HOUR / 2,
}

export type Reason = 'quiet' | 'off'
export type Outcome = 'kept' | 'broken' | 'released' | 'withdrawn'

export interface Running {
  ends_at: number
  capture_before: number
  last_check_in: number
  off_since: number | null
  off_used: number
  reason: Reason | null
  deadline: number | null
}

export type Step =
  | { kind: 'wait' }
  | { kind: 'warn'; reason: Reason; deadline: number }
  | { kind: 'settle'; outcome: Outcome }

const WAIT: Step = { kind: 'wait' }
const settle = (outcome: Outcome): Step => ({ kind: 'settle', outcome })

/** The last moment to decide about the money. */
export const lastCall = (p: Running) => p.capture_before - RULES.holdMargin

/**
 * What to do now. Only a passed deadline takes money, and only a delivered warning sets a deadline,
 * so nobody pays without having been told.
 */
export function nextStep(p: Running, now: number): Step {
  if (p.deadline !== null) {
    // Switched off so late that the promise ended before the allowance did.
    if (p.reason === 'off' && now >= p.ends_at && p.deadline > p.ends_at) return settle('kept')
    return now >= p.deadline ? settle('broken') : WAIT
  }
  const seenToTheEnd = p.last_check_in >= p.ends_at - RULES.quietAfter
  if (now >= p.ends_at && p.off_since === null && seenToTheEnd) return settle('kept')
  // A warning was due but never got through.
  if (now >= lastCall(p)) return settle('released')
  if (p.off_since !== null) {
    if (now >= p.ends_at) return settle('kept')
    const left = Math.max(RULES.offAllowance - p.off_used - (now - p.off_since), RULES.minNotice)
    return { kind: 'warn', reason: 'off', deadline: Math.min(now + left, lastCall(p)) }
  }
  if (now - p.last_check_in >= RULES.quietAfter) {
    return { kind: 'warn', reason: 'quiet', deadline: Math.min(now + RULES.quietGrace, lastCall(p)) }
  }
  return WAIT
}

/** The promise after the phone reported whether Mori is on. */
export function checkedIn<P extends Running>(p: P, on: boolean, now: number): P {
  if (on) {
    const off = p.off_since === null ? 0 : now - p.off_since
    return { ...p, last_check_in: now, off_since: null, off_used: p.off_used + off, reason: null, deadline: null }
  }
  // Still off: the clock that is running keeps running. After the end, off no longer matters.
  if (p.off_since !== null || now >= p.ends_at) return { ...p, last_check_in: now }
  // A warning about silence gives way to one about being off, which has its own, shorter deadline.
  return { ...p, last_check_in: now, off_since: now, reason: null, deadline: null }
}

/**
 * Moves every clock by an outage of this server, but never past [now]: a check-in may have come in
 * since. Null when the card hold leaves no room for that.
 */
export function afterOutage<P extends Running>(p: P, gap: number, now: number): P | null {
  const deadline = p.deadline === null ? null : p.deadline + gap
  if (deadline !== null && deadline > lastCall(p)) return null
  return {
    ...p,
    last_check_in: Math.min(p.last_check_in + gap, now),
    off_since: p.off_since === null ? null : Math.min(p.off_since + gap, now),
    deadline,
  }
}

/** The EU, the rest of the EEA and the UK: where consumers can withdraw from a contract made online. */
const WITHDRAWAL_COUNTRIES = new Set(
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB'.split(' '),
)

/** An unknown country counts as one with the right, so nobody loses it by accident. */
export const mayWithdraw = (country: string | null) => country === null || WITHDRAWAL_COUNTRIES.has(country)

/**
 * What someone owes who withdraws from a running promise: the share of the amount for the hours it
 * ran. EU law allows this for a service that started early on request (Directive 2011/83, article 14(3)).
 */
export function withdrawalCharge(amount: number, startedAt: number, endsAt: number, now: number): number {
  const total = Math.round((endsAt - startedAt) / HOUR)
  const used = Math.min(Math.ceil((now - startedAt) / HOUR), total)
  const charge = Math.floor((amount * used) / total)
  return charge < RULES.minCharge ? 0 : charge
}
