/**
 * Stands in for Stripe on this computer, to try promises without an account: `npm run fake-stripe`.
 * No money moves. Its pages are one button, opened from the emulator through 10.0.2.2. Opening
 * http://localhost:12111/bank/refuses makes the saved card fail, /bank/allows makes it work again.
 */
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { FakeStripe } from './fakes.ts'

const PORT = Number(process.env.PORT ?? 12111)
const stripe = new FakeStripe()

createServer(async (request, response) => {
  const body = await text(request)
  const url = new URL(request.url!, `http://10.0.2.2:${PORT}`)
  const [, first, id] = url.pathname.split('/')
  console.log(request.method, url.pathname)
  if (first === 'bank' && (id === 'refuses' || id === 'allows')) {
    stripe.bank = id
    response.end(`The bank now ${id} charges.`)
  } else if (first !== 'v1' && !stripe.sessions.has(id!)) {
    // Browsers also ask for an icon.
    response.writeHead(404).end()
  } else if (first === 'pay' && request.method === 'POST') {
    stripe.finish(id!)
    response.writeHead(303, { Location: stripe.sessions.get(id!).form.success_url }).end()
  } else if (first === 'pay') {
    const { form } = stripe.sessions.get(id!)
    const amount = form['line_items[0][price_data][unit_amount]']
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(`<!doctype html><meta name="viewport" content="width=device-width"><h1>Not Stripe, just a test</h1>
<p>${form['line_items[0][price_data][product_data][name]'] ?? 'Save a card'}</p><p>${form['custom_text[submit][message]'] ?? ''}</p>
<p>${form['custom_text[terms_of_service_acceptance][message]'] ?? ''}</p>
<form method="post"><button style="font-size:1.5rem">${amount ? `Pay $${Number(amount) / 100}` : 'Save card'}</button></form>`)
  } else {
    const answer = stripe.respond(request.method!, url, new URLSearchParams(body), request.headers['idempotency-key'] as string | undefined)
    response.writeHead(answer.status, { 'Content-Type': 'application/json' }).end(await answer.text())
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Fake Stripe on port ${PORT}`))
