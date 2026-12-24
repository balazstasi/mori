import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { handle } from '../src/index.ts'
import { tick } from '../src/promises.ts'
import { DAY, HOUR } from '../src/rules.ts'
import type { Env } from '../src/stripe.ts'
import { FakeStripe, fakeD1 } from './fakes.ts'

// A Friday.
const START = Date.UTC(2027, 0, 1)
let env: Env
let stripe: FakeStripe
let mails: { to: string; subject: string; text: string; attachments?: { content: string }[] }[]
let mailDown: boolean
let now: number

beforeEach(() => {
  stripe = new FakeStripe()
  stripe.now = () => now
  mails = []
  mailDown = false
  now = START
  env = { DB: fakeD1(), STRIPE_KEY: 'sk_test_x', STRIPE_URL: 'https://stripe.test', RESEND_KEY: 're_x', EMAIL_FROM: 'Mori <mori@example.com>', CONTACT_EMAIL: 'help@example.com' }
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.hostname === 'api.resend.com') {
      if (mailDown) return new Response('down', { status: 500 })
      mails.push(JSON.parse(String(init!.body)))
      return Response.json({ id: 'mail' })
    }
    assert.equal(url.hostname, 'stripe.test')
    const headers = new Headers(init?.headers)
    return stripe.respond(init?.method ?? 'GET', url, (init?.body as URLSearchParams) ?? new URLSearchParams(), headers.get('Idempotency-Key'))
  }
})

async function api(path: string, token?: string, body: unknown = {}) {
  const request = new Request(`https://promise.test${path}`, {
    method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body),
  })
  const response = await handle(request, env, now)
  return { code: response.status, ...((await response.json()) as any) }
}
async function web(url: string, form?: Record<string, string>) {
  const response = await handle(new Request(url, form && { method: 'POST', body: new URLSearchParams(form) }), env, now)
  return { code: response.status, text: await response.text(), location: response.headers.get('Location') }
}
const sync = (token: string, on = true) => api('/sync', token, { on })
const promise = (token: string, days: unknown = 3, amount: unknown = 2000) => api('/promises', token, { amount, days })
const giveUp = (token: string) => api('/promise/give-up', token)
const subjects = () => mails.map((mail) => mail.subject)

/** A phone with a saved card. Returns its token. */
async function phone(owner: { country?: string; fingerprint?: string } = {}): Promise<string> {
  const { token } = await api('/cards')
  stripe.finish(`cs_${stripe.sessions.size}`, owner)
  assert.equal((await sync(token)).card.status, 'ready')
  return token
}
/** A phone with a running promise. */
async function active(days = 3, owner = {}): Promise<string> {
  const token = await phone(owner)
  assert.equal((await promise(token, days)).promise.status, 'active')
  return token
}
/** Runs the timer every five minutes until [until], with [hourly] called once an hour. */
async function run(until: number, hourly?: () => Promise<unknown>) {
  while (now < until) {
    now += 5 * 60_000
    if ((now - START) % HOUR === 0) await hourly?.()
    await tick(env, now)
  }
}

// Cards

test('a card is saved without charging it', async () => {
  const made = await api('/cards')
  assert.equal(made.code, 201)
  assert.deepEqual(made.card, { status: 'pending', name: null, checkout_url: 'https://stripe.test/pay/cs_1' })
  assert.equal(stripe.sessions.get('cs_1').form.mode, 'setup')
  assert.equal((await promise(made.token)).code, 409)
  stripe.finish('cs_1')
  await tick(env, now)
  assert.deepEqual((await sync(made.token)).card, { status: 'ready', name: 'Visa ···· 4242', checkout_url: null })
  assert.equal(stripe.intents.size, 0)
})

test('a removed card is gone here and at Stripe, but not during a promise', async () => {
  const token = await active()
  assert.equal((await api('/card/remove', token)).code, 409)
  await giveUp(token)
  assert.deepEqual((await api('/card/remove', token)).card, { status: 'removed', name: null, checkout_url: null })
  assert.equal(stripe.customers.size, 0)
  assert.equal((await promise(token)).code, 409)
  const row = await env.DB.prepare('SELECT email, customer, payment_method, fingerprint, country FROM cards').first()
  assert.deepEqual({ ...row }, { email: null, customer: null, payment_method: null, fingerprint: null, country: null })
})

test('a card page can be left, and one that was just finished still counts', async () => {
  const left = await api('/cards')
  assert.equal((await api('/card/remove', left.token)).card.status, 'removed')
  const finished = await api('/cards')
  stripe.finish('cs_2')
  assert.equal((await api('/card/remove', finished.token)).card.status, 'removed')
  assert.equal(stripe.customers.size, 0)
})

test('unused cards are forgotten after half a year, also when Stripe is down at first', async () => {
  const token = await phone()
  now += 181 * DAY
  stripe.down = true
  await tick(env, now)
  assert.equal(stripe.customers.size, 1)
  stripe.down = false
  await tick(env, now)
  assert.equal(stripe.customers.size, 0)
  assert.equal((await sync(token)).card.status, 'removed')
})

// Short promises, with a hold

test('a kept promise releases the hold', async () => {
  const token = await active()
  assert.deepEqual(stripe.statuses(), ['requires_capture'])
  await run(START + 3 * DAY + HOUR, () => sync(token))
  assert.equal((await sync(token)).promise.status, 'kept')
  assert.deepEqual(stripe.statuses(), ['canceled'])
  assert.deepEqual(subjects(), ['Your Mori promise has started: $20', 'You kept your promise'])
})

test('uninstalling warns by email, then takes the money 48 hours later', async () => {
  const token = await active()
  await run(START + 60 * HOUR - 5 * 60_000)
  assert.equal(mails.at(-1)!.subject, 'Open Mori to keep your $20')
  assert.equal(stripe.taken(), 0)
  await run(START + 60 * HOUR)
  assert.equal(stripe.taken(), 2000)
  assert.equal((await sync(token)).promise.status, 'broken')
  assert.equal(mails.length, 3)
})

test('switching Mori off warns at once and costs the money after an hour', async () => {
  const token = await active()
  const off = await sync(token, false)
  assert.equal(off.promise.reason, 'off')
  assert.equal(off.promise.deadline, now + HOUR)
  assert.match(mails.at(-1)!.subject, /^Turn Mori back on/)
  await run(now + HOUR)
  assert.equal((await sync(token)).promise.status, 'broken')
})

test('switching it back on in time saves the money', async () => {
  const token = await active()
  await sync(token, false)
  await run(now + HOUR / 2)
  assert.equal((await sync(token)).promise.deadline, null)
  await run(now + 2 * HOUR)
  assert.equal((await sync(token)).promise.status, 'active')
})

test('no money is taken while warnings cannot be sent', async () => {
  for (const [days, end] of [[3, 7], [7, 14]] as const) {
    now = START
    const token = await active(days)
    mailDown = true
    await run(START + end * DAY)
    assert.equal((await sync(token)).promise.status, 'released')
    assert.equal(stripe.taken(), 0)
    mailDown = false
    env.DB = fakeD1()
  }
})

test('a day without the server does not break promises', async () => {
  const token = await active()
  await run(START + HOUR, () => sync(token))
  now += DAY
  await tick(env, now)
  assert.equal(mails.length, 1)
  assert.equal((await sync(token)).promise.status, 'active')
})

test('giving up takes the money at once, and only once', async () => {
  const token = await active()
  assert.equal((await giveUp(token)).promise.status, 'broken')
  await tick(env, now)
  await giveUp(token)
  assert.equal(stripe.taken(), 2000)
  assert.equal(mails.length, 2)
})

test('giving up after the end costs nothing', async () => {
  const token = await active()
  await run(START + 3 * DAY - HOUR, () => sync(token))
  now += HOUR
  assert.equal((await giveUp(token)).promise.status, 'kept')
})

test('money the bank already released is reported as released', async () => {
  const token = await active()
  stripe.intents.get('pi_1').status = 'canceled'
  assert.equal((await giveUp(token)).promise.status, 'released')
})

test('a hold the bank wants confirmed waits for its owner', async () => {
  const token = await phone()
  stripe.bank = 'refuses'
  const waiting = (await promise(token)).promise
  assert.equal(waiting.status, 'pending')
  assert.equal(waiting.checkout_url, 'https://stripe.test/pay/cs_2')
  assert.equal(stripe.sessions.get('cs_2').form['payment_intent_data[capture_method]'], 'manual')
  assert.equal((await promise(token)).code, 409)
  stripe.finish('cs_2')
  await tick(env, now)
  assert.equal((await sync(token)).promise.status, 'active')
  assert.equal((await giveUp(token)).promise.status, 'broken')
  assert.equal(stripe.taken(), 2000)
})

test('an unconfirmed hold can be cancelled, a confirmed one starts instead', async () => {
  const token = await phone()
  stripe.bank = 'refuses'
  await promise(token)
  assert.equal((await api('/promise/cancel', token)).promise.status, 'cancelled')
  await promise(token)
  stripe.finish('cs_3')
  assert.equal((await api('/promise/cancel', token)).promise.status, 'active')
  assert.equal((await api('/promise/cancel', token)).promise.status, 'active')
})

test('a card that holds money too briefly is let go', async () => {
  const token = await phone()
  stripe.holdsFor = 3 * DAY
  const made = (await promise(token)).promise
  assert.equal(made.status, 'released')
  assert.equal(made.ends_at, null)
  assert.deepEqual(stripe.statuses(), ['canceled'])
})

test('a promise that failed halfway does not start later, and its hold is let go', async () => {
  const token = await phone()
  stripe.loseAnswers = true
  assert.equal((await promise(token)).code, 502)
  stripe.loseAnswers = false
  await tick(env, now)
  assert.equal((await sync(token)).promise.status, 'pending')
  now += 11 * 60_000
  await tick(env, now)
  assert.equal((await sync(token)).promise.status, 'cancelled')
  assert.deepEqual(stripe.statuses(), ['canceled'])
  assert.equal((await promise(token)).promise.status, 'active')
})

// Long promises, charged to the saved card

test('a long promise holds nothing and costs nothing when kept', async () => {
  const token = await active(14)
  assert.match(mails[0]!.text, /Nothing has been charged[^]*charge \$20 to your saved card, Visa ···· 4242/)
  await run(START + 14 * DAY + HOUR, () => sync(token))
  assert.equal((await sync(token)).promise.status, 'kept')
  assert.equal(stripe.intents.size, 0)
  assert.equal(mails.at(-1)!.text.includes('nothing was charged'), true)
})

test('a broken long promise charges the saved card once', async () => {
  const token = await active(28)
  await run(START + 60 * HOUR)
  await run(START + 61 * HOUR)
  assert.equal((await sync(token)).promise.status, 'broken')
  assert.equal(stripe.taken(), 2000)
  assert.equal(stripe.intents.size, 1)
})

test('a lost answer or a pause at Stripe never charges twice', async () => {
  const token = await active(7)
  stripe.down = true
  assert.equal((await giveUp(token)).code, 502)
  stripe.down = false
  stripe.loseAnswers = true
  await tick(env, now)
  await tick(env, now)
  stripe.loseAnswers = false
  await tick(env, now)
  assert.equal((await sync(token)).promise.status, 'broken')
  assert.equal(stripe.taken(), 2000)
  assert.equal(stripe.intents.size, 1)
})

test('a refused charge is paid through a link, and blocks new promises until then', async () => {
  const token = await active(7)
  stripe.bank = 'refuses'
  const owed = (await giveUp(token)).promise
  assert.equal(owed.status, 'unpaid')
  assert.equal(owed.charged, 2000)
  assert.deepEqual(stripe.statuses(), ['canceled'])
  assert.ok(mails.at(-1)!.text.includes(owed.pay_url))
  assert.equal((await promise(token)).code, 409)
  assert.equal((await api('/card/remove', token)).code, 409)

  // The same card on a fresh install, and a different card.
  const again = await phone()
  assert.equal((await promise(again)).code, 409)
  const other = await phone({ fingerprint: 'fp_2' })
  stripe.bank = 'allows'
  assert.equal((await promise(other)).promise.status, 'active')

  const first = await web(owed.pay_url)
  assert.equal(first.code, 303)
  assert.equal((await web(owed.pay_url)).location, first.location)
  stripe.finish(first.location!.split('/').at(-1)!)
  assert.match((await web(owed.pay_url)).text, /All paid/)
  assert.equal(mails.at(-1)!.subject, 'Paid: $20 for your Mori promise')
  assert.equal((await sync(token)).promise.status, 'broken')
  assert.equal((await web(owed.pay_url)).location, null)
  assert.equal(stripe.taken(), 2000)
  assert.equal((await promise(again)).promise.status, 'active')
})

test('a payment is noticed without going back, and an expired page is replaced', async () => {
  const token = await active(7)
  stripe.bank = 'refuses'
  const { pay_url } = (await giveUp(token)).promise
  const first = (await web(pay_url)).location!
  stripe.sessions.get('cs_2').status = 'expired'
  await tick(env, now)
  const second = (await web(pay_url)).location!
  assert.notEqual(first, second)
  stripe.finish('cs_3')
  await tick(env, now)
  assert.equal((await sync(token)).promise.status, 'broken')
})

// Withdrawing

const NAME = { name: 'Ana <b>Pop</b>', email: 'ana@example.com' }

test('withdrawing takes the time used, releases the rest and sends a receipt', async () => {
  const token = await active()
  const { withdraw_url } = (await sync(token)).promise
  assert.ok(mails[0]!.text.includes(`Withdraw from contract here: ${withdraw_url}`))
  await run(START + DAY, () => sync(token))

  const shown = await web(withdraw_url)
  assert.match(shown.text, /you pay \$6\.66/)
  assert.match(shown.text, /Confirm withdrawal/)
  assert.equal(stripe.taken(), 0)

  const done = await web(withdraw_url, { ...NAME, charge: '666' })
  assert.match(done.text, /You have withdrawn[^]*The remaining \$13\.34 on hold is released/)
  assert.equal(stripe.taken(), 666)
  const seen = (await sync(token)).promise
  assert.equal(seen.status, 'withdrawn')
  assert.equal(seen.charged, 666)
  assert.equal(seen.withdraw_url, null)
  const receipt = mails.at(-1)!
  assert.equal(receipt.to, 'ana@example.com')
  assert.match(receipt.text, /Name: Ana <b>Pop<\/b>\nEmail: ana@example\.com\nReceived: Saturday, January 2, 2027/)

  await web(withdraw_url, { ...NAME, charge: '666' })
  await tick(env, now)
  assert.equal(mails.length, 2)
})

test('withdrawing from a long promise charges the card, for 14 days only', async () => {
  const token = await active(28)
  const { withdraw_url } = (await sync(token)).promise
  await run(START + 7 * DAY, () => sync(token))
  assert.match((await web(withdraw_url)).text, /you pay \$5\.[^]*charged to your saved card/)
  await run(START + 15 * DAY, () => sync(token))
  assert.equal((await sync(token)).promise.withdraw_url, null)
  assert.match((await web(withdraw_url, { ...NAME, charge: '1071' })).text, /You can no longer withdraw/)
  assert.equal((await sync(token)).promise.status, 'active')
  assert.equal(stripe.taken(), 0)
})

test('a withdrawal with a refused card counts, and only its share is owed', async () => {
  const token = await active(7)
  const { withdraw_url } = (await sync(token)).promise
  stripe.bank = 'refuses'
  now += DAY
  assert.match((await web(withdraw_url, { ...NAME, charge: '285' })).text, /You have withdrawn/)
  const owed = (await sync(token)).promise
  assert.equal(owed.status, 'unpaid')
  assert.equal(owed.charged, 285)
  await web(owed.pay_url)
  assert.equal(stripe.sessions.get('cs_2').form['line_items[0][price_data][unit_amount]'], '285')
  stripe.finish('cs_2')
  assert.equal((await sync(token)).promise.status, 'withdrawn')
})

test('the withdrawal form checks its fields and never charges more than it showed', async () => {
  const { withdraw_url } = (await sync(await active())).promise
  assert.equal((await web(withdraw_url, { name: '', email: 'ana@example.com', charge: '0' })).code, 400)
  assert.equal((await web(withdraw_url, { name: 'Ana', email: 'ana', charge: '0' })).code, 400)
  now += 5 * HOUR
  const late = await web(withdraw_url, { ...NAME, charge: '0' })
  assert.match(late.text, /The amount has changed/)
  assert.ok(late.text.includes('value="Ana &#60;b&#62;Pop&#60;/b&#62;"'))
  assert.equal(stripe.taken(), 0)
})

test('a withdrawal counts even while Stripe is down', async () => {
  const token = await active()
  const { withdraw_url } = (await sync(token)).promise
  stripe.down = true
  now += 12 * HOUR
  assert.match((await web(withdraw_url, { ...NAME, charge: '333' })).text, /You have withdrawn/)
  assert.match((await web(withdraw_url)).text, /You have withdrawn/)
  stripe.down = false
  now += DAY
  await tick(env, now)
  assert.equal((await sync(token)).promise.charged, 333)
})

test('nobody withdraws from a promise that is over, or without the right to', async () => {
  const token = await active()
  const { withdraw_url } = (await sync(token)).promise
  await giveUp(token)
  assert.match((await web(withdraw_url, { ...NAME, charge: '0' })).text, /You can no longer withdraw/)
  assert.equal(stripe.taken(), 2000)
  assert.equal((await web('https://promise.test/withdraw?key=nope')).code, 404)
  assert.equal((await web('https://promise.test/pay?key=nope')).code, 404)
})

test('cards from elsewhere get no withdrawal link', async () => {
  const token = await active(3, { country: 'US' })
  assert.equal((await sync(token)).promise.withdraw_url, null)
  assert.doesNotMatch(mails[0]!.text, /withdraw/i)
})

// Everything else

test('refuses bad input, unknown tokens and a server that cannot warn', async () => {
  const token = await phone()
  for (const [amount, days] of [[499, 3], [10_001, 3], [20.5, 3], ['2000', 3], [2000, 0], [2000, 6], [2000, 35], [2000, '7'], [null, 3]]) {
    assert.equal((await promise(token, days, amount)).code, 400)
  }
  assert.equal((await sync('nope')).code, 404)
  assert.equal((await promise('nope')).code, 404)
  assert.equal((await api('/sync', token)).code, 400)
  env.RESEND_KEY = ''
  assert.equal((await promise(token)).code, 503)
  assert.equal((await api('/cards')).code, 503)
})

test('the terms show the company, stay a draft without it, and block real money until then', async () => {
  assert.match((await web('https://promise.test/terms')).text, /Draft, not in force yet[^]*\[CUI\]/)
  env.STRIPE_KEY = 'sk_live_x'
  assert.equal((await api('/cards')).code, 503)
  Object.assign(env, { CONTACT_EMAIL: 'help@mori.test', COMPANY_ADDRESS: 'Street 1', COMPANY_REGISTER_NUMBER: 'J1', COMPANY_CUI: '123', COMPANY_PHONE: '+40' })
  assert.equal((await api('/cards')).code, 201)
  assert.doesNotMatch((await web('https://promise.test/terms')).text, /Draft|\[/)
})

test('the first email carries the terms', async () => {
  await active()
  const terms = Buffer.from(mails[0]!.attachments![0]!.content, 'base64').toString()
  assert.match(terms, /Android’s Accessibility settings/)
  await run(START + 12 * HOUR)
  assert.equal(mails.at(-1)!.attachments, undefined)
})
