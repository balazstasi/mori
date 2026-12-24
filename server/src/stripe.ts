/** The few Stripe calls a promise needs, over plain HTTP. */

export interface Env {
  DB: D1Database
  STRIPE_KEY: string
  /** Only tests change this. */
  STRIPE_URL?: string
  RESEND_KEY?: string
  EMAIL_FROM: string
  CONTACT_EMAIL: string
  /** Shown in the terms. The law wants them there, so nobody can pay real money without them. */
  COMPANY_ADDRESS?: string
  COMPANY_REGISTER_NUMBER?: string
  COMPANY_CUI?: string
  COMPANY_PHONE?: string
  /** Slows down anyone creating promises in bulk. Tests leave it out. */
  CREATE_LIMIT?: RateLimit
  /** Local development only: print emails instead of sending them. */
  PRINT_EMAILS?: string
}

export const missingDetails = (env: Env) =>
  (['CONTACT_EMAIL', 'COMPANY_ADDRESS', 'COMPANY_REGISTER_NUMBER', 'COMPANY_CUI', 'COMPANY_PHONE'] as const).filter(
    (name) => !env[name] || env[name].endsWith('@example.com'),
  )

interface PaymentIntent {
  id: string
  status: string
  latest_charge: { payment_method_details?: { card?: { capture_before?: number } } } | null
}

export interface Session {
  id: string
  url: string | null
  status: 'open' | 'complete' | 'expired'
  customer_details: { email: string | null; address?: { country: string | null } | null } | null
  payment_intent: PaymentIntent | null
}

export class StripeError extends Error {}

async function call<T>(env: Env, method: 'GET' | 'POST', path: string, body?: Record<string, string>): Promise<T> {
  const headers = { Authorization: `Bearer ${env.STRIPE_KEY}`, 'Stripe-Version': '2024-06-20' }
  const response = await fetch(`${env.STRIPE_URL ?? 'https://api.stripe.com'}/v1/${path}`, {
    method,
    headers,
    body: body && new URLSearchParams(body),
  })
  if (!response.ok) throw new StripeError(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

/** A payment page that puts [amount] on hold without charging it. Stripe collects the card and the email. */
export const createSession = (env: Env, id: string, amount: number, days: number, origin: string, expiresAt: number) =>
  call<Session>(env, 'POST', 'checkout/sessions', {
    mode: 'payment',
    'payment_method_types[0]': 'card',
    // Link can pay from other sources than a card, which may not hold money for a week.
    'wallet_options[link][display]': 'never',
    'payment_intent_data[capture_method]': 'manual',
    'payment_intent_data[metadata][promise]': id,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(amount),
    'line_items[0][price_data][product_data][name]': `Mori promise, ${days} ${days === 1 ? 'day' : 'days'}`,
    'custom_text[submit][message]':
      'This is a hold, not a charge. It is released if you keep your promise, and charged if you switch Mori off, uninstall it or give up.',
    'consent_collection[terms_of_service]': 'required',
    'custom_text[terms_of_service_acceptance][message]':
      `I am 18 or older and agree to the [terms](${origin}/terms) of Tasisoftware SRL. Start my promise right away. If I withdraw from the contract, I pay for the time used, and my right to withdraw ends when the promise is over.`,
    success_url: `${origin}/done`,
    cancel_url: `${origin}/cancelled`,
    expires_at: String(Math.floor(expiresAt / 1000)),
  })

export const getSession = (env: Env, id: string) =>
  call<Session>(env, 'GET', `checkout/sessions/${id}?expand[]=payment_intent.latest_charge`)

export const expireSession = (env: Env, id: string) => call<Session>(env, 'POST', `checkout/sessions/${id}/expire`)

/**
 * Takes [charge] of the held money and lets the rest go, and says whether anything was taken. Asking
 * Stripe again after an error makes this safe to repeat, also when an earlier answer got lost.
 */
export async function settlePayment(env: Env, paymentIntent: string, charge: number): Promise<'taken' | 'returned'> {
  try {
    if (charge) await call(env, 'POST', `payment_intents/${paymentIntent}/capture`, { amount_to_capture: String(charge) })
    else await call(env, 'POST', `payment_intents/${paymentIntent}/cancel`)
    return charge ? 'taken' : 'returned'
  } catch (error) {
    const { status } = await call<PaymentIntent>(env, 'GET', `payment_intents/${paymentIntent}`)
    if (status === 'succeeded') return 'taken'
    if (status === 'canceled') return 'returned'
    throw error
  }
}
