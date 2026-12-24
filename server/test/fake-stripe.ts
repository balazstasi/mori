/**
 * Stands in for Stripe on this computer, to try promises without an account: `npm run fake-stripe`.
 * No money moves. The payment page is one button, opened from the emulator through 10.0.2.2.
 */
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { DAY } from '../src/rules.ts'
import { FakeStripe } from './fakes.ts'

const PORT = 12111
const stripe = new FakeStripe()

createServer(async (request, response) => {
  const body = await text(request)
  const url = new URL(request.url!, `http://10.0.2.2:${PORT}`)
  const [, first, id] = url.pathname.split('/')
  console.log(request.method, url.pathname)
  // Browsers also ask for an icon.
  if (first !== 'v1' && !stripe.sessions.has(id!)) {
    response.writeHead(404).end()
  } else if (first === 'pay' && request.method === 'POST') {
    stripe.pay(id!, Date.now() + 7 * DAY)
    response.writeHead(303, { Location: stripe.sessions.get(id!).form.success_url }).end()
  } else if (first === 'pay') {
    const { form } = stripe.sessions.get(id!)
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(`<!doctype html><meta name="viewport" content="width=device-width"><h1>Not Stripe, just a test</h1>
<p>${form['line_items[0][price_data][product_data][name]']}</p><p>${form['custom_text[submit][message]']}</p>
<p>${form['custom_text[terms_of_service_acceptance][message]']}</p>
<form method="post"><button style="font-size:1.5rem">Hold $${Number(form['line_items[0][price_data][unit_amount]']) / 100}</button></form>`)
  } else {
    const answer = stripe.respond(request.method!, url, new URLSearchParams(body))
    response.writeHead(answer.status, { 'Content-Type': 'application/json' }).end(await answer.text())
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Fake Stripe on port ${PORT}`))
