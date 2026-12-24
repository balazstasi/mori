import { cannotWithdrawPage, page, respond, termsHtml, withdrawnPage, withdrawPage } from './pages.ts'
import { BadRequest, cancel, checkIn, create, find, findForWithdrawal, giveUp, tick, Unavailable, view, withdraw, withdrawal } from './promises.ts'
import { mayWithdraw } from './rules.ts'
import type { Env } from './stripe.ts'

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function handle(request: Request, env: Env, now: number): Promise<Response> {
  const url = new URL(request.url)
  const route = `${request.method} ${url.pathname}`
  if (route === 'GET /done') return page('The hold is in place', '<p>Go back to Mori. Your promise starts there.</p>')
  if (route === 'GET /cancelled') return page('Nothing was held', '<p>Go back to Mori to try again.</p>')
  if (route === 'GET /terms') return respond(termsHtml(env))
  if (url.pathname === '/withdraw') {
    return withdrawing(request, url, env, now).catch((error) => {
      console.error(route, error)
      return page('That did not work', '<p>Nothing has changed. Please try again in a moment.</p>', 502)
    })
  }
  try {
    const body: Record<string, unknown> = request.method === 'POST' ? await request.json().catch(() => ({})) as Record<string, unknown> ?? {} : {}
    if (route === 'POST /promises') {
      const from = request.headers.get('CF-Connecting-IP') ?? ''
      if (env.CREATE_LIMIT && !(await env.CREATE_LIMIT.limit({ key: from })).success) return json({ error: 'slow down' }, 429)
      return json(await create(env, body.amount, body.days, url.origin, now), 201)
    }

    const token = request.headers.get('Authorization')?.replace(/^Bearer /, '')
    const promise = token ? await find(env, token) : null
    if (!promise) return json({ error: 'unknown promise' }, 404)
    if (route === 'GET /promise') return json(await view(env, promise, now))
    if (route === 'POST /promise/check-in') {
      if (typeof body.on !== 'boolean') throw new BadRequest('on')
      return json(await checkIn(env, promise, body.on, now))
    }
    if (route === 'POST /promise/give-up') return json(await giveUp(env, promise, now))
    if (route === 'POST /promise/cancel') return json(await cancel(env, promise, now))
    return json({ error: 'not found' }, 404)
  } catch (error) {
    if (error instanceof BadRequest) return json({ error: `bad ${error.message}` }, 400)
    if (error instanceof Unavailable) return json({ error: 'promises are not set up' }, 503)
    console.error(route, error)
    return json({ error: 'try again' }, 502)
  }
}

/** The page to withdraw from a promise. Opening it changes nothing, sending its form does. */
async function withdrawing(request: Request, url: URL, env: Env, now: number): Promise<Response> {
  const row = await findForWithdrawal(env, url.searchParams.get('key') ?? '')
  if (!row) return cannotWithdrawPage(env, false)
  if (row.status === 'withdrawn' || (row.status === 'settling' && row.outcome === 'withdrawn')) return withdrawnPage(row.charge, row.amount)
  const open = withdrawal(row, now)
  if (!open) return cannotWithdrawPage(env, row.status !== 'pending' && mayWithdraw(row.country))
  if (request.method !== 'POST') return withdrawPage(env, open)

  const form = await request.formData()
  const field = (name: string) => String(form.get(name) ?? '').trim().slice(0, 200)
  const name = field('name')
  const email = field('email')
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) return withdrawPage(env, { ...open, email }, 'Please fill in your name and a valid email address.', name)
  // Nobody pays more than the page said.
  if (field('charge') !== String(open.charge)) return withdrawPage(env, { ...open, email }, 'The amount has changed since you opened this page. Please check it and confirm again.', name)
  const done = await withdraw(env, row, name, email, now)
  return done ? withdrawnPage(done.charge, row.amount, { to: email, sent: done.sent, at: now }) : cannotWithdrawPage(env, true)
}

export default {
  fetch: (request, env) => handle(request, env, Date.now()),
  scheduled: (_, env) => tick(env, Date.now()),
} satisfies ExportedHandler<Env>
