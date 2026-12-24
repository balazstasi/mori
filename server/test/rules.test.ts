import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterOutage, checkedIn, DAY, HOUR, lastCall, nextStep, validDays, withdrawalCharge, withdrawUntil, type Running } from '../src/rules.ts'

/** A three-day promise that started at 0, on a card that holds for seven days. */
const promise = (change: Partial<Running> = {}): Running => ({
  ends_at: 3 * DAY, capture_before: 7 * DAY, last_check_in: 0, off_since: null, off_used: 0, reason: null, deadline: null, ...change,
})
const outcome = (p: Running, now: number) => {
  const step = nextStep(p, now)
  return step.kind === 'settle' ? step.outcome : step.kind
}

test('a phone that keeps checking in is left alone, then kept', () => {
  assert.equal(outcome(promise({ last_check_in: DAY }), DAY + 11 * HOUR), 'wait')
  assert.equal(outcome(promise({ last_check_in: 3 * DAY - HOUR }), 3 * DAY - 1), 'wait')
  assert.equal(outcome(promise({ last_check_in: 3 * DAY - HOUR }), 3 * DAY), 'kept')
})

test('silence is warned about after 12 hours and costs the money 48 hours later', () => {
  assert.deepEqual(nextStep(promise(), 12 * HOUR), { kind: 'warn', reason: 'quiet', deadline: 60 * HOUR })
  const warned = promise({ reason: 'quiet', deadline: 60 * HOUR })
  assert.equal(outcome(warned, 60 * HOUR - 1), 'wait')
  assert.equal(outcome(warned, 60 * HOUR), 'broken')
})

test('silence never costs money without a warning', () => {
  // The email service was down the whole time.
  for (let now = 0; now < 8 * DAY; now += HOUR) assert.notEqual(outcome(promise(), now), 'broken')
  assert.equal(outcome(promise(), lastCall(promise())), 'released')
})

test('uninstalling before the end is not kept once the end passes', () => {
  assert.equal(outcome(promise({ last_check_in: 2 * DAY }), 3 * DAY), 'warn')
  assert.equal(outcome(promise({ last_check_in: 2 * DAY, reason: 'quiet', deadline: 4.5 * DAY }), 3 * DAY), 'wait')
  assert.equal(outcome(promise({ last_check_in: 2 * DAY, reason: 'quiet', deadline: 4.5 * DAY }), 4.5 * DAY), 'broken')
})

test('a warning never points past the card hold', () => {
  const p = promise({ ends_at: 5 * DAY, capture_before: 6 * DAY, last_check_in: 4.4 * DAY })
  const step = nextStep(p, 5 * DAY)
  assert.deepEqual(step, { kind: 'warn', reason: 'quiet', deadline: lastCall(p) })
})

test('opening Mori after a warning clears it', () => {
  const back = checkedIn(promise({ reason: 'quiet', deadline: 60 * HOUR }), true, 59 * HOUR)
  assert.equal(back.deadline, null)
  assert.equal(outcome(back, 60 * HOUR), 'wait')
})

test('Mori may be off for an hour in total', () => {
  const off = checkedIn(promise(), false, DAY)
  assert.deepEqual(nextStep(off, DAY), { kind: 'warn', reason: 'off', deadline: DAY + HOUR })
  const on = checkedIn({ ...off, reason: 'off', deadline: DAY + HOUR }, true, DAY + 0.75 * HOUR)
  assert.equal(on.off_used, 0.75 * HOUR)
  const again = checkedIn(on, false, DAY + 2 * HOUR)
  assert.deepEqual(nextStep(again, DAY + 2 * HOUR), { kind: 'warn', reason: 'off', deadline: DAY + 2.25 * HOUR })
  assert.equal(outcome({ ...again, reason: 'off', deadline: DAY + 2.25 * HOUR }, DAY + 2.25 * HOUR), 'broken')
})

test('with the allowance used up there are still ten minutes', () => {
  const off = checkedIn(promise({ off_used: 5 * HOUR }), false, DAY)
  assert.deepEqual(nextStep(off, DAY), { kind: 'warn', reason: 'off', deadline: DAY + HOUR / 6 })
})

test('repeated reports of being off do not restart the hour', () => {
  const off = { ...checkedIn(promise(), false, DAY), reason: 'off' as const, deadline: DAY + HOUR }
  assert.equal(checkedIn(off, false, DAY + 0.9 * HOUR).deadline, DAY + HOUR)
})

test('being off after a warning about silence gets its own hour', () => {
  const off = checkedIn(promise({ reason: 'quiet', deadline: 60 * HOUR }), false, 59 * HOUR)
  assert.deepEqual(nextStep(off, 59 * HOUR), { kind: 'warn', reason: 'off', deadline: 60 * HOUR })
})

test('switching off right before or after the end is fine', () => {
  const late = 3 * DAY - HOUR / 2
  const off = { ...checkedIn(promise(), false, late), reason: 'off' as const, deadline: late + HOUR }
  assert.equal(outcome(off, 3 * DAY - 1), 'wait')
  assert.equal(outcome(off, 3 * DAY), 'kept')
  assert.equal(outcome(checkedIn(promise(), false, 3 * DAY + 1), 3 * DAY + 1), 'kept')
})

test('an outage of the server moves the clocks', () => {
  const warned = promise({ last_check_in: DAY, reason: 'quiet', deadline: 3.5 * DAY })
  assert.equal(outcome(afterOutage(warned, 12 * HOUR, 3.5 * DAY)!, 3.5 * DAY), 'wait')
  assert.equal(afterOutage(promise(), DAY, HOUR)!.last_check_in, HOUR)
  assert.equal(afterOutage(warned, 4 * DAY, 7 * DAY), null)
})

test('withdrawing costs the share of the started hours', () => {
  const charge = (amount: number, days: number, now: number) => withdrawalCharge(amount, 0, days * DAY, now)
  assert.equal(charge(2000, 5, 2 * DAY), 800)
  assert.equal(charge(2000, 5, 2 * DAY + 1), 816)
  assert.equal(charge(10_000, 1, 1), 416)
  // Stripe cannot charge a few cents.
  assert.equal(charge(500, 5, HOUR), 0)
  // Also while a warning runs past the end.
  assert.equal(charge(2000, 3, 4 * DAY), 2000)
})

test('the right to withdraw depends on the country, and lasts 14 days at most', () => {
  const friday = Date.UTC(2027, 0, 1, 10)
  for (const country of ['RO', 'DE', 'NO', 'GB', null]) assert.equal(withdrawUntil(country, friday, friday + 5 * DAY), friday + 5 * DAY)
  for (const country of ['US', 'CH']) assert.equal(withdrawUntil(country, friday, friday + 5 * DAY), null)
  assert.equal(withdrawUntil('RO', friday, friday + 28 * DAY), friday + 15 * DAY)
  // Day 14 is a Saturday, so it includes the Monday.
  assert.equal(withdrawUntil('RO', friday + DAY, friday + 29 * DAY), friday + 18 * DAY)
})

test('promises last up to five days or whole weeks', () => {
  for (const days of [1, 5, 7, 14, 21, 28]) assert.equal(validDays(days), true)
  for (const days of [0, 6, 8, 35, 2.5, NaN]) assert.equal(validDays(days), false)
})
