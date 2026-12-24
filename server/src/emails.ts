import { money, termsHtml, time } from './pages.ts'
import { missingDetails, type Env } from './stripe.ts'

export interface Mail {
  subject: string
  text: string
  /** Attaches the terms, so everyone keeps the version they agreed to. */
  withTerms?: boolean
}

const help = (env: Env) => `Something wrong, such as a lost or broken phone? Write to ${env.CONTACT_EMAIL}.`

export const started = (env: Env, amount: number, endsAt: number, withdrawUrl: string | null): Mail => ({
  withTerms: true,
  subject: `Your Mori promise has started: ${money(amount)}`,
  text: `${money(amount)} is on hold on your card. It has not been charged.

Keep Mori on until ${time(endsAt)} and the hold is released.

You pay ${money(amount)} if you:
- switch Mori off for more than an hour in total
- uninstall Mori or clear its data, which cannot be undone by installing it again
- leave your phone off or offline and do not open Mori after we warn you
- give up in the app

We always email you before taking the money, unless you give up yourself. ${help(env)}${withdrawUrl ? `

You have the right to withdraw from this contract without giving a reason while your promise runs. You then pay for the time it has run. Withdraw from contract here: ${withdrawUrl}` : ''}

The terms you agreed to are attached.`,
})

export const warning = (env: Env, reason: 'quiet' | 'off', amount: number, deadline: number): Mail => ({
  subject: reason === 'off' ? `Turn Mori back on to keep your ${money(amount)}` : `Open Mori to keep your ${money(amount)}`,
  text: `${reason === 'off' ? 'Mori was switched off on your phone.' : 'We have not heard from Mori on your phone for a while.'}

${reason === 'off' ? 'Turn it back on in Accessibility' : 'Open Mori while your phone is online'} before ${time(deadline)}. After that your promise counts as broken and ${money(amount)} is charged.

${help(env)}`,
})

/** The receipt for a withdrawal. The law asks for its content, and the date and time it came in. */
export const withdrawn = (env: Env, id: string, name: string, email: string, amount: number, charge: number, at: number): Mail => ({
  subject: 'We received your withdrawal from your Mori promise',
  text: `You withdrew from this contract, and your promise has ended.

Contract: Mori promise of ${money(amount)}, reference ${id}
Name: ${name}
Email: ${email}
Received: ${time(at)}

${charge ? `You pay ${money(charge)} for the time your promise ran. The other ${money(amount - charge)} on hold is released.` : `You pay nothing. The hold of ${money(amount)} is released.`} Your bank can take a few days to show it.

${help(env)}`,
})

export const settled = (env: Env, outcome: 'kept' | 'broken' | 'released', amount: number): Mail => {
  if (outcome === 'broken') {
    return {
      subject: `Your Mori promise is broken: ${money(amount)} charged`,
      text: `Your promise ended early, so the ${money(amount)} on hold was charged.\n\n${help(env)}`,
    }
  }
  return {
    subject: outcome === 'kept' ? 'You kept your promise' : 'Your Mori promise has ended',
    text: `The hold of ${money(amount)} on your card is released and you pay nothing. Your bank can take a few days to show it.`,
  }
}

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
