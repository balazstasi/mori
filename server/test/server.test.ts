import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { handle } from '../src/index.ts'
import { tick } from '../src/promises.ts'
import { DAY, HOUR } from '../src/rules.ts'
import type { Env } from '../src/stripe.ts'
import { FakeStripe, fakeD1 } from './fakes.ts'

const START = Date.UTC(2027, 0, 1)
let env: Env
let stripe: FakeStripe
let mails: { to: string; subject: string; text: string; attachments?: { content: string }[] }[]
let mailDown: boolean
let now: number

beforeEach(() => {
  stripe = new FakeStripe()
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
    return stripe.respond(init?.method ?? 'GET', url, (init?.body as URLSearchParams) ?? new URLSearchParams())
  }
})

async function api(method: string, path: string, token?: string, body?: unknown) {
  const request = new Request(`https://promise.test${path}`, {
    method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body),
  })
  const response = await handle(request, env, now)
  return { code: response.status, ...((await response.json()) as any) }
}
const create = (amount: unknown = 2000, days: unknown = 3) => api('POST', '/promises', undefined, { amount, days })
const get = (token: string) => api('GET', '/promise', token)
const checkIn = (token: string, on: boolean) => api('POST', '/promise/check-in', token, { on })
const intent = () => stripe.intents.get('pi_cs_1').status

/** Runs the timer every five minutes until [until], with [phone] called once an hour. */
async function run(until: number, phone?: () => Promise<unknown>) {
  while (now < until) {
    now += 5 * 60_000
    if ((now - START) % HOUR === 0) await phone?.()
    await tick(env, now)
  }
}

async function active(hold = 7 * DAY, country = 'RO'): Promise<string> {
  const { token } = await create()
  stripe.pay('cs_1', now + hold, undefined, country)
  assert.equal((await get(token)).status, 'active')
  return token
}

test('puts the money on hold instead of charging it', async () => {
  const made = await create()
  assert.equal(made.code, 201)
  assert.equal(made.status, 'pending')
  assert.equal(made.checkout_url, 'https://stripe.test/pay/cs_1')
  const { form } = stripe.sessions.get('cs_1')
  assert.equal(form['payment_intent_data[capture_method]'], 'manual')
  assert.equal(form['line_items[0][price_data][unit_amount]'], '2000')
  assert.equal((await get(made.token)).status, 'pending')
})

test('a kept promise releases the hold', async () => {
  const token = await active()
  await run(START + 3 * DAY + HOUR, () => checkIn(token, true))
  assert.equal((await get(token)).status, 'kept')
  assert.equal(intent(), 'canceled')
  assert.deepEqual(mails.map((mail) => mail.subject), ['Your Mori promise has started: $20', 'You kept your promise'])
})

test('uninstalling warns by email, then takes the money 48 hours later', async () => {
  const token = await active()
  await run(START + 12 * HOUR)
  assert.equal(mails.at(-1)!.subject, 'Open Mori to keep your $20')
  assert.equal((await get(token)).deadline, now + 48 * HOUR)
  await run(START + 60 * HOUR - 5 * 60_000)
  assert.equal(intent(), 'requires_capture')
  await run(START + 60 * HOUR)
  assert.equal(intent(), 'succeeded')
  assert.equal((await get(token)).status, 'broken')
  assert.equal(mails.length, 3)
})

test('switching Mori off warns at once and costs the money after an hour', async () => {
  const token = await active()
  const off = await checkIn(token, false)
  assert.equal(off.reason, 'off')
  assert.equal(off.deadline, now + HOUR)
  assert.match(mails.at(-1)!.subject, /^Turn Mori back on/)
  await run(now + HOUR)
  assert.equal((await get(token)).status, 'broken')
})

test('switching it back on in time saves the money', async () => {
  const token = await active()
  await checkIn(token, false)
  await run(now + HOUR / 2)
  assert.equal((await checkIn(token, true)).deadline, null)
  await run(now + 2 * HOUR)
  assert.equal((await get(token)).status, 'active')
})

test('no money is taken while warnings cannot be sent', async () => {
  const token = await active()
  mailDown = true
  await run(START + 7 * DAY)
  assert.equal((await get(token)).status, 'released')
  assert.equal(intent(), 'canceled')
})

test('a day without the server does not break promises', async () => {
  const token = await active()
  await run(START + HOUR, () => checkIn(token, true))
  now += DAY
  await tick(env, now)
  assert.equal(mails.length, 1)
  assert.equal((await get(token)).status, 'active')
})

test('giving up takes the money at once, and only once', async () => {
  const token = await active()
  assert.equal((await api('POST', '/promise/give-up', token)).status, 'broken')
  assert.equal(intent(), 'succeeded')
  await tick(env, now)
  assert.equal(mails.length, 2)
})

test('giving up after the end costs nothing', async () => {
  const token = await active()
  await run(START + 3 * DAY - HOUR, () => checkIn(token, true))
  now += HOUR
  assert.equal((await api('POST', '/promise/give-up', token)).status, 'kept')
})

test('settling is retried until Stripe answers', async () => {
  const token = await active()
  stripe.down = true
  assert.equal((await api('POST', '/promise/give-up', token)).code, 502)
  await tick(env, now)
  stripe.down = false
  await tick(env, now)
  assert.equal((await get(token)).status, 'broken')
})

test('a lost answer from Stripe does not lose the result', async () => {
  const token = await active()
  stripe.loseAnswers = true
  assert.equal((await api('POST', '/promise/give-up', token)).status, 'broken')
})

test('money the bank already released is reported as released', async () => {
  const token = await active()
  stripe.intents.get('pi_cs_1').status = 'canceled'
  assert.equal((await api('POST', '/promise/give-up', token)).status, 'released')
})

test('the timer starts a paid promise even if Mori is not reopened', async () => {
  const { token } = await create()
  stripe.pay('cs_1', now + 7 * DAY)
  await tick(env, now)
  assert.equal(mails.length, 1)
  assert.equal((await get(token)).status, 'active')
})

test('a card that holds money too briefly is let go', async () => {
  const { token } = await create()
  stripe.pay('cs_1', now + 3 * DAY)
  assert.equal((await get(token)).status, 'released')
  assert.equal(intent(), 'canceled')
})

test('an unpaid promise can be cancelled, a paid one starts instead', async () => {
  const first = await create()
  assert.equal((await api('POST', '/promise/cancel', first.token)).status, 'cancelled')
  const second = await create()
  stripe.pay('cs_2', now + 7 * DAY)
  assert.equal((await api('POST', '/promise/cancel', second.token)).status, 'active')
  assert.equal((await api('POST', '/promise/cancel', second.token)).status, 'active')
})

test('refuses bad input, unknown tokens and a server that cannot warn', async () => {
  for (const [amount, days] of [[499, 3], [10_001, 3], [20.5, 3], ['2000', 3], [2000, 0], [2000, 6], [undefined, 3]]) {
    assert.equal((await api('POST', '/promises', undefined, { amount, days })).code, 400)
  }
  assert.equal((await get('nope')).code, 404)
  assert.equal((await api('GET', '/promise')).code, 404)
  assert.equal((await api('POST', '/promise/check-in', (await create()).token, {})).code, 400)
  env.RESEND_KEY = ''
  assert.equal((await create()).code, 503)
})

async function web(url: string, form?: Record<string, string>) {
  const response = await handle(new Request(url, form && { method: 'POST', body: new URLSearchParams(form) }), env, now)
  return { code: response.status, text: await response.text() }
}
const NAME = { name: 'Ana <b>Pop</b>', email: 'ana@example.com' }

test('withdrawing takes the time used, releases the rest and sends a receipt', async () => {
  const token = await active()
  const { withdraw_url } = await get(token)
  assert.ok(mails[0]!.text.includes(`Withdraw from contract here: ${withdraw_url}`))
  await run(START + DAY, () => checkIn(token, true))

  const shown = await web(withdraw_url)
  assert.match(shown.text, /you pay \$6\.66/)
  assert.match(shown.text, /Confirm withdrawal/)
  assert.equal(intent(), 'requires_capture')

  const done = await web(withdraw_url, { ...NAME, charge: '666' })
  assert.match(done.text, /You have withdrawn/)
  assert.equal(stripe.intents.get('pi_cs_1').amount_received, 666)
  const seen = await get(token)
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

test('the withdrawal form checks its fields and never charges more than it showed', async () => {
  const { withdraw_url } = await get(await active())
  assert.equal((await web(withdraw_url, { name: '', email: 'ana@example.com', charge: '0' })).code, 400)
  assert.equal((await web(withdraw_url, { name: 'Ana', email: 'ana', charge: '0' })).code, 400)
  now += 5 * HOUR
  const late = await web(withdraw_url, { ...NAME, charge: '0' })
  assert.match(late.text, /The amount has changed/)
  assert.ok(late.text.includes('value="Ana &#60;b&#62;Pop&#60;/b&#62;"'))
  assert.equal(intent(), 'requires_capture')
})

test('a withdrawal counts even while Stripe is down', async () => {
  const token = await active()
  const { withdraw_url } = await get(token)
  stripe.down = true
  now += 12 * HOUR
  assert.match((await web(withdraw_url, { ...NAME, charge: '333' })).text, /You have withdrawn/)
  assert.match((await web(withdraw_url)).text, /You have withdrawn/)
  stripe.down = false
  now += DAY
  await tick(env, now)
  assert.equal((await get(token)).charged, 333)
})

test('nobody withdraws from a promise that is over, or without the right to', async () => {
  const token = await active()
  const { withdraw_url } = await get(token)
  await api('POST', '/promise/give-up', token)
  assert.match((await web(withdraw_url, { ...NAME, charge: '0' })).text, /This promise is over/)
  assert.equal((await get(token)).charged, 2000)
  assert.equal((await web('https://promise.test/withdraw?key=nope')).code, 404)
})

test('cards from elsewhere get no withdrawal link', async () => {
  const token = await active(7 * DAY, 'US')
  assert.equal((await get(token)).withdraw_url, null)
  assert.doesNotMatch(mails[0]!.text, /withdraw/i)
})

test('the terms show the company, stay a draft without it, and block real money until then', async () => {
  assert.match((await web('https://promise.test/terms')).text, /Draft, not in force yet[^]*\[CUI\]/)
  env.STRIPE_KEY = 'sk_live_x'
  assert.equal((await create()).code, 503)
  Object.assign(env, { CONTACT_EMAIL: 'help@mori.test', COMPANY_ADDRESS: 'Street 1', COMPANY_REGISTER_NUMBER: 'J1', COMPANY_CUI: '123', COMPANY_PHONE: '+40' })
  assert.equal((await create()).code, 201)
  assert.doesNotMatch((await web('https://promise.test/terms')).text, /Draft|\[/)
})

test('the first email carries the terms', async () => {
  await active()
  const terms = Buffer.from(mails[0]!.attachments![0]!.content, 'base64').toString()
  assert.match(terms, /Android’s Accessibility settings/)
  await run(START + 12 * HOUR)
  assert.equal(mails.at(-1)!.attachments, undefined)
})
