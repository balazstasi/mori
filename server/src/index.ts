import { cannotWithdrawPage, nothingToPayPage, page, paidPage, respond, termsHtml, withdrawnPage, withdrawPage } from './pages.ts'
import {
  addCard, BadRequest, cancel, Conflict, create, findCard, giveUp, payPage, promiseByKey, removeCard, state, sync, tick, Unavailable, withdraw, withdrawal,
} from './promises.ts'
import type { Env } from './stripe.ts'

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function handle(request: Request, env: Env, now: number): Promise<Response> {
  const url = new URL(request.url)
  const web = await webPage(request, url, env, now).catch((error) => {
    console.error(url.pathname, error)
    return page('That did not work', '<p>Please try again in a moment.</p>', 502)
  })
  if (web) return web

  const route = `${request.method} ${url.pathname}`
  try {
    if (route === 'POST /cards' || route === 'POST /promises') {
      const from = request.headers.get('CF-Connecting-IP') ?? ''
      if (env.CREATE_LIMIT && !(await env.CREATE_LIMIT.limit({ key: from })).success) return json({ error: 'slow down' }, 429)
    }
    if (route === 'POST /cards') return json(await addCard(env, url.origin, now), 201)

    const token = request.headers.get('Authorization')?.replace(/^Bearer /, '')
    const card = token ? await findCard(env, token) : null
    if (!card) return json({ error: 'unknown card' }, 404)
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    if (route === 'POST /sync') {
      if (typeof body.on !== 'boolean') throw new BadRequest('on')
      await sync(env, card, body.on, now)
    } else if (route === 'POST /promises') await create(env, card, body.amount, body.days, now)
    else if (route === 'POST /promise/give-up') await giveUp(env, card, now)
    else if (route === 'POST /promise/cancel') await cancel(env, card, now)
    else if (route === 'POST /card/remove') await removeCard(env, card, now)
    else return json({ error: 'not found' }, 404)
    return json(await state(env, card.id, now))
  } catch (error) {
    if (error instanceof BadRequest) return json({ error: `bad ${error.message}` }, 400)
    if (error instanceof Conflict) return json({ error: `not with this ${error.message}` }, 409)
    if (error instanceof Unavailable) return json({ error: 'promises are not set up' }, 503)
    console.error(route, error)
    return json({ error: 'try again' }, 502)
  }
}

/** The pages people open in a browser. Null for everything the app asks for. */
async function webPage(request: Request, url: URL, env: Env, now: number): Promise<Response | null> {
  if (url.pathname === '/withdraw') return withdrawing(request, url, env, now)
  if (request.method !== 'GET') return null
  if (url.pathname === '/terms') return respond(termsHtml(env))
  if (url.pathname === '/card-added') return page('Your card is saved', '<p>Nothing was charged. Go back to Mori to make a promise.</p>')
  if (url.pathname === '/done') return page('The hold is in place', '<p>Go back to Mori. Your promise starts there.</p>')
  if (url.pathname === '/cancelled') return page('Nothing has changed', '<p>Go back to Mori to try again.</p>')
  if (url.pathname === '/pay') {
    const row = await promiseByKey(env, url.searchParams.get('key') ?? '')
    if (!row?.outcome) return nothingToPayPage()
    const next = await payPage(env, row)
    return next ? new Response(null, { status: 303, headers: { Location: next, 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' } }) : paidPage()
  }
  return null
}

/** The page to withdraw from a promise. Opening it changes nothing, sending its form does. */
async function withdrawing(request: Request, url: URL, env: Env, now: number): Promise<Response> {
  const row = await promiseByKey(env, url.searchParams.get('key') ?? '')
  if (!row) return cannotWithdrawPage(env, false)
  if (row.outcome === 'withdrawn') return withdrawnPage(row)
  const open = withdrawal(row, now)
  if (!open) return cannotWithdrawPage(env, row.status !== 'pending')
  if (request.method !== 'POST') return withdrawPage(env, open)

  const form = await request.formData()
  const field = (name: string) => String(form.get(name) ?? '').trim().slice(0, 200)
  const name = field('name')
  const email = field('email')
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) return withdrawPage(env, { ...open, email }, 'Please fill in your name and a valid email address.', name)
  // Nobody pays more than the page said.
  if (field('charge') !== String(open.charge)) return withdrawPage(env, { ...open, email }, 'The amount has changed since you opened this page. Please check it and confirm again.', name)
  const done = await withdraw(env, row, name, email, now)
  return done ? withdrawnPage(open, { to: email, sent: done.sent, at: now }) : cannotWithdrawPage(env, true)
}

export default {
  fetch: (request, env) => handle(request, env, Date.now()),
  scheduled: (_, env) => tick(env, Date.now()),
} satisfies ExportedHandler<Env>
