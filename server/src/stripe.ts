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
  /** Slows down anyone creating things in bulk. Tests leave it out. */
  CREATE_LIMIT?: RateLimit
  /** Local development only: print emails instead of sending them. */
  PRINT_EMAILS?: string
}

export const missingDetails = (env: Env) =>
  (['CONTACT_EMAIL', 'COMPANY_ADDRESS', 'COMPANY_REGISTER_NUMBER', 'COMPANY_CUI', 'COMPANY_PHONE'] as const).filter(
    (name) => !env[name] || env[name].endsWith('@example.com'),
  )

export interface PaymentIntent {
  id: string
  status: string
  latest_charge: { payment_method_details?: { card?: { capture_before?: number } } } | null
}

export interface Session {
  id: string
  url: string | null
  status: 'open' | 'complete' | 'expired'
  payment_status: 'paid' | 'unpaid' | 'no_payment_required'
  customer: string | null
  customer_details: { email: string | null; address?: { country: string | null } | null } | null
  payment_intent: PaymentIntent | null
  setup_intent: { payment_method: { id: string; card: { brand: string; last4: string; fingerprint: string } } | null } | null
}

/** A card Stripe can charge without its owner around. */
export interface SavedCard {
  customer: string
  payment_method: string
}

export class StripeError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function call<T>(env: Env, method: 'GET' | 'POST' | 'DELETE', path: string, body?: Record<string, string>, onceKey?: string): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${env.STRIPE_KEY}`, 'Stripe-Version': '2024-06-20' }
  // Stripe answers a repeated key with the first result instead of doing it twice.
  if (onceKey) headers['Idempotency-Key'] = onceKey
  const response = await fetch(`${env.STRIPE_URL ?? 'https://api.stripe.com'}/v1/${path}`, {
    method,
    headers,
    body: body && new URLSearchParams(body),
  })
  if (!response.ok) throw new StripeError(response.status, `${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

const CARD_ONLY = {
  'payment_method_types[0]': 'card',
  // Link can pay from other sources than a card, which may not hold money for a week.
  'wallet_options[link][display]': 'never',
}

/** A page that saves a card without charging it. Stripe collects the email and has the bank confirm the card. */
export const createCardSession = (env: Env, id: string, origin: string, expiresAt: number) =>
  call<Session>(env, 'POST', 'checkout/sessions', {
    mode: 'setup',
    ...CARD_ONLY,
    customer_creation: 'always',
    'metadata[card]': id,
    'consent_collection[terms_of_service]': 'required',
    'custom_text[terms_of_service_acceptance][message]':
      `I am 18 or older and agree to the [terms](${origin}/terms) of Tasisoftware SRL. My card is saved. It is charged if I break a Mori promise, or for the time used if I withdraw.`,
    'custom_text[submit][message]': 'Nothing is charged now. You can remove the card in Mori when no promise is running.',
    success_url: `${origin}/card-added`,
    cancel_url: `${origin}/cancelled`,
    expires_at: String(Math.floor(expiresAt / 1000)),
  })

interface Order {
  id: string
  amount: number
  days: number
}

const paymentPage = (order: Order, amount: number, customer: string) => ({
  mode: 'payment',
  ...CARD_ONLY,
  customer,
  // Stripe would add a fee for converting, but the terms name a dollar amount as the most anyone pays.
  'adaptive_pricing[enabled]': 'false',
  'payment_intent_data[metadata][promise]': order.id,
  'line_items[0][quantity]': '1',
  'line_items[0][price_data][currency]': 'usd',
  'line_items[0][price_data][unit_amount]': String(amount),
  'line_items[0][price_data][product_data][name]': `Mori promise, ${order.days} ${order.days === 1 ? 'day' : 'days'}`,
})

/** A page to confirm a hold that the bank did not allow without its customer. */
export const createHoldSession = (env: Env, order: Order, customer: string, origin: string, expiresAt: number) =>
  call<Session>(env, 'POST', 'checkout/sessions', {
    ...paymentPage(order, order.amount, customer),
    'payment_intent_data[capture_method]': 'manual',
    'custom_text[submit][message]':
      'This is a hold, not a charge. It is released if you keep your promise, and charged if you break it.',
    success_url: `${origin}/done`,
    cancel_url: `${origin}/cancelled`,
    expires_at: String(Math.floor(expiresAt / 1000)),
  })

/** A page to pay what the saved card refused. */
export const createPaySession = (env: Env, order: Order, charge: number, customer: string, origin: string, key: string) =>
  call<Session>(env, 'POST', 'checkout/sessions', {
    ...paymentPage(order, charge, customer),
    success_url: `${origin}/pay?key=${key}`,
    cancel_url: `${origin}/cancelled`,
  })

export const getSession = (env: Env, id: string) =>
  call<Session>(env, 'GET', `checkout/sessions/${id}?expand[]=payment_intent.latest_charge&expand[]=setup_intent.payment_method`)

export const expireSession = (env: Env, id: string) => call<Session>(env, 'POST', `checkout/sessions/${id}/expire`)

/** Deletes the customer at Stripe, and the saved card with it. */
export async function forgetCustomer(env: Env, customer: string) {
  await call(env, 'DELETE', `customers/${customer}`).catch((error) => {
    if (!(error instanceof StripeError && error.status === 404)) throw error
  })
}

const intentBody = (order: Order, amount: number, card: SavedCard) => ({
  amount: String(amount),
  currency: 'usd',
  customer: card.customer,
  payment_method: card.payment_method,
  'payment_method_types[0]': 'card',
  description: `Mori promise, ${order.days} ${order.days === 1 ? 'day' : 'days'}`,
  'metadata[promise]': order.id,
})

/** Puts the amount on hold on the saved card. Null when the bank refuses or wants to ask its customer. */
export async function holdOnCard(env: Env, order: Order, card: SavedCard): Promise<PaymentIntent | null> {
  const body = { ...intentBody(order, order.amount, card), capture_method: 'manual', confirm: 'true', off_session: 'true', 'expand[]': 'latest_charge' }
  try {
    return await call<PaymentIntent>(env, 'POST', 'payment_intents', body, `hold-${order.id}`)
  } catch (error) {
    if (error instanceof StripeError && error.status === 402) return null
    throw error
  }
}

/** Prepares a charge on the saved card without making it, so a lost answer cannot lead to a second one. */
export const prepareCharge = (env: Env, order: Order, charge: number, card: SavedCard) =>
  call<PaymentIntent>(env, 'POST', 'payment_intents', intentBody(order, charge, card), `charge-${order.id}`)

/** Makes a prepared charge, and says whether the bank allowed it. Safe to repeat. */
export async function chargeCard(env: Env, paymentIntent: string): Promise<'taken' | 'refused'> {
  try {
    const { status } = await call<PaymentIntent>(env, 'POST', `payment_intents/${paymentIntent}/confirm`, { off_session: 'true' })
    if (status === 'succeeded') return 'taken'
    throw new Error(`Charge is ${status}`)
  } catch (error) {
    const { status } = await call<PaymentIntent>(env, 'GET', `payment_intents/${paymentIntent}`)
    if (status === 'succeeded') return 'taken'
    if (status === 'canceled') return 'refused'
    if (status !== 'requires_payment_method' && status !== 'requires_action') throw error
    // The owner pays on a page of its own instead, so this one must never go through later.
    await call(env, 'POST', `payment_intents/${paymentIntent}/cancel`)
    return 'refused'
  }
}

/**
 * Takes [charge] of the held money and lets the rest go, and says whether anything was taken. Asking
 * Stripe again after an error makes this safe to repeat, also when an earlier answer got lost.
 */
export async function settleHold(env: Env, paymentIntent: string, charge: number): Promise<'taken' | 'returned'> {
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
