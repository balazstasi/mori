import { money, termsHtml, time, withdrawalCost } from './pages.ts'
import type { Outcome } from './rules.ts'
import { missingDetails, type Env } from './stripe.ts'

export interface Mail {
  subject: string
  text: string
  /** Attaches the terms, so everyone keeps the version they agreed to. */
  withTerms?: boolean
}

const help = (env: Env) => `Something wrong, such as a lost or broken phone? Write to ${env.CONTACT_EMAIL}.`

interface Subject {
  id: string
  amount: number
  held: boolean | 0 | 1
  name?: string | null
}

export const started = (env: Env, it: Subject, endsAt: number, right: { until: number; url: string } | null): Mail => ({
  withTerms: true,
  subject: `Your Mori promise has started: ${money(it.amount)}`,
  text: `${it.held
    ? `${money(it.amount)} is on hold on your card. It has not been charged.\n\nKeep Mori on until ${time(endsAt)} and the hold is released.`
    : `Nothing has been charged.\n\nKeep Mori on until ${time(endsAt)} and you pay nothing. If you break the promise, we charge ${money(it.amount)} to your saved card, ${it.name}.`}

You pay ${money(it.amount)} if you:
- switch Mori off for more than an hour in total
- uninstall Mori or clear its data, which cannot be undone by installing it again
- leave your phone off or offline and do not open Mori after we warn you
- give up in the app

We always email you before charging you, unless you give up yourself. ${help(env)}${right ? `

You have the right to withdraw from this contract without giving a reason until ${time(right.until)}, but not after the promise is over. If you withdraw, you pay for the time the promise has run. Withdraw from contract here: ${right.url}` : ''}

The terms you agreed to are attached.`,
})

export const warning = (env: Env, reason: 'quiet' | 'off', amount: number, deadline: number): Mail => ({
  subject: reason === 'off' ? `Turn Mori back on to keep your ${money(amount)}` : `Open Mori to keep your ${money(amount)}`,
  text: `${reason === 'off' ? 'Mori was switched off on your phone.' : 'We have not heard from Mori on your phone for a while.'}

${reason === 'off' ? 'Turn it back on in Accessibility' : 'Open Mori while your phone is online'} before ${time(deadline)}. After that your promise counts as broken and ${money(amount)} is charged.

${help(env)}`,
})

/** The receipt for a withdrawal. The law asks for its content, and the date and time it came in. */
export const withdrawn = (env: Env, it: Subject & { charge: number }, name: string, email: string, at: number): Mail => ({
  subject: 'We received your withdrawal from your Mori promise',
  text: `You withdrew from this contract, and your promise has ended.

Contract: Mori promise of ${money(it.amount)}, reference ${it.id}
Name: ${name}
Email: ${email}
Received: ${time(at)}

${withdrawalCost(it)}

${help(env)}`,
})

export const settled = (env: Env, outcome: Outcome, amount: number, held: boolean): Mail =>
  outcome === 'broken'
    ? {
        subject: `Your Mori promise is broken: ${money(amount)} charged`,
        text: `Your Mori promise was broken, so ${money(amount)} was charged to your card.\n\n${help(env)}`,
      }
    : {
        subject: outcome === 'kept' ? 'You kept your promise' : 'Your Mori promise has ended',
        text: held
          ? `The ${money(amount)} hold on your card is released and you pay nothing. Your bank may take a few days to show it.`
          : 'You pay nothing, and nothing was charged.',
      }

/** The saved card refused the charge. */
export const unpaid = (env: Env, charge: number, url: string): Mail => ({
  subject: `Payment failed: ${money(charge)} due for your Mori promise`,
  text: `Your Mori promise has ended. You owe ${money(charge)}, but your bank declined the charge.

Pay with this or another card: ${url}

You cannot make a new promise until it is paid. ${help(env)}`,
})

export const charged = (env: Env, charge: number): Mail => ({
  subject: `Paid: ${money(charge)} for your Mori promise`,
  text: `Thank you. ${money(charge)} is paid. You can make new promises again.\n\n${help(env)}`,
})

/**
 * Whether promises can run at all. Without email nobody could be warned, and real money also needs
 * the company's details in the terms.
 */
export const ready = (env: Env) => canSend(env) && (env.STRIPE_KEY.includes('_test_') || missingDetails(env).length === 0)
const canSend = (env: Env) => Boolean(env.PRINT_EMAILS || (env.RESEND_KEY && env.EMAIL_FROM && env.CONTACT_EMAIL))

const base64 = (text: string) => btoa(Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join(''))

/** True once the email service accepted the message. */
export async function send(env: Env, to: string, mail: Mail): Promise<boolean> {
  const text = `${mail.text}\n\n--\nTasisoftware SRL`
  const attachments = mail.withTerms ? [{ filename: 'mori-promise-terms.html', content: base64(termsHtml(env)) }] : undefined
  if (env.PRINT_EMAILS) {
    console.log(`--- email to ${to}\n${mail.subject}\n\n${text}\n---`)
    return true
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to, subject: mail.subject, text, attachments }),
    })
    if (!response.ok) console.error('Email refused', response.status, await response.text())
    return response.ok
  } catch (error) {
    console.error('Email failed', error)
    return false
  }
}
