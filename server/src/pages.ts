/** The few web pages: the terms, and withdrawing from a promise. */
import { missingDetails, type Env } from './stripe.ts'
import { DAY, RULES } from './rules.ts'

export const money = (amount: number) => `$${(amount / 100).toFixed(amount % 100 ? 2 : 0)}`
export const time = (ms: number) =>
  new Date(ms).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
export const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const STYLE = `
:root{color-scheme:light dark;--ground:#f6f7f4;--card:#fff;--text:#1b211e;--quiet:#56605a;--line:#d9ded9;--accent:#1e4034;--on-accent:#fff}
@media(prefers-color-scheme:dark){:root{--ground:#111412;--card:#1b201d;--text:#e6eae7;--quiet:#a3ada7;--line:#343b37;--accent:#9fd3bd;--on-accent:#0d2018}}
*{box-sizing:border-box}
body{margin:0;background:var(--ground);color:var(--text);font:17px/1.55 system-ui,sans-serif}
main{max-width:42rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:1.9rem;line-height:1.2;margin:0 0 1rem}
h2{font-size:1.25rem;margin:2.5rem 0 .5rem}
a{color:var(--accent)}
.quiet{color:var(--quiet)}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:1rem 1.25rem;margin:1.25rem 0}
.card p:first-child{margin-top:0}.card p:last-child{margin-bottom:0}
dl{display:grid;grid-template-columns:auto 1fr;gap:.35rem 1.25rem;margin:0}
dt{color:var(--quiet)}dd{margin:0;text-align:right;overflow-wrap:anywhere}
dl.left dd{text-align:left}
label{display:block;margin:1rem 0 .25rem;font-weight:600}
input{width:100%;font:inherit;color:inherit;background:var(--card);border:1px solid var(--quiet);border-radius:10px;padding:.7rem .8rem}
button{width:100%;font:inherit;font-weight:600;margin-top:1.5rem;padding:.85rem;border:0;border-radius:999px;background:var(--accent);color:var(--on-accent)}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
nav{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;margin:1rem 0}`

const html = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${STYLE}</style></head>
<body><main><h1>${title}</h1>
${body}
</main></body></html>`

export const page = (title: string, body: string, status = 200) => respond(html(title, body), status)

export const respond = (content: string, status = 200) =>
  new Response(content, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      // The address of the withdrawal page holds its key.
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  })

const mailLink = (env: Env, subject: string) =>
  env.CONTACT_EMAIL
    ? `<a href="mailto:${escape(env.CONTACT_EMAIL)}?subject=${encodeURIComponent(subject)}">${escape(env.CONTACT_EMAIL)}</a>`
    : '[contact email]'

export interface Withdrawal {
  id: string
  amount: number
  days: number
  startedAt: number
  endsAt: number
  /** Until when this is possible. */
  until: number
  /** Whether the money is on hold, instead of charged to the saved card. */
  held: boolean
  /** What withdrawing costs right now. */
  charge: number
  email: string
}

/** What withdrawing did to the money, for the page and the email. */
export const withdrawalCost = (it: { amount: number; charge: number; held: boolean | 0 | 1 }) => {
  if (!it.held) return it.charge ? `You pay ${money(it.charge)} for the time your promise ran, charged to your saved card.` : 'You pay nothing, and nothing is charged.'
  const rest = it.charge
    ? `You pay ${money(it.charge)} for the time your promise ran. The remaining ${money(it.amount - it.charge)} on hold is released.`
    : `You pay nothing. The ${money(it.amount)} hold is released.`
  return `${rest} Your bank may take a few days to show it.`
}

/** Step two of withdrawing: who, which contract, where to confirm. Nothing happens before the button. */
export const withdrawPage = (env: Env, it: Withdrawal, problem = '', name = '') =>
  page('Withdraw from contract', `
<p>You have the right to withdraw from this contract without giving a reason until ${time(it.until)}, or until your promise is over if that is sooner.</p>
<div class="card"><dl>
<dt>Contract</dt><dd>Mori promise, ${money(it.amount)} for ${it.days} ${it.days === 1 ? 'day' : 'days'}</dd>
<dt>Started</dt><dd>${time(it.startedAt)}</dd>
<dt>Ends</dt><dd>${time(it.endsAt)}</dd>
<dt>Reference</dt><dd>${it.id}</dd>
</dl></div>
<div class="card">
<p><strong>${it.charge ? `If you withdraw now, you pay ${money(it.charge)}.` : 'If you withdraw now, you pay nothing.'}</strong></p>
<p>${it.charge ? 'That is for the time your promise has run, rounded up to the full hour. ' : ''}${it.held
    ? it.charge ? `The remaining ${money(it.amount - it.charge)} on hold is released.` : `The ${money(it.amount)} hold is released.`
    : it.charge ? 'It is charged to your saved card.' : 'Nothing is charged to your card.'} Your promise ends right away.</p>
</div>
<p class="quiet">Keep your promise instead and you pay nothing. If something went wrong, such as a lost phone, write to ${mailLink(env, `Mori promise ${it.id}`)} first. You may not have to pay.</p>
${problem && `<p role="alert"><strong>${problem}</strong></p>`}
<form method="post"><input type="hidden" name="charge" value="${it.charge}">
<label for="name">Your name</label><input id="name" name="name" autocomplete="name" maxlength="200" required value="${escape(name)}">
<label for="email">Email for confirmation</label><input id="email" name="email" type="email" autocomplete="email" maxlength="200" required value="${escape(it.email)}">
<button>Confirm withdrawal</button>
</form>`, problem ? 400 : 200)

export const withdrawnPage = (it: { amount: number; charge: number; held: boolean | 0 | 1 }, mail?: { to: string; sent: boolean; at: number }) =>
  page('You have withdrawn', `
<p>Your promise has ended. ${withdrawalCost(it)}</p>
${mail ? `<p>We received your withdrawal on ${time(mail.at)}. ${mail.sent
    ? `A confirmation is on its way to ${escape(mail.to)}.`
    : 'The confirmation email could not be sent, so please keep a copy of this page.'}</p>` : ''}
<p>You can go back to Mori.</p>`)

export const cannotWithdrawPage = (env: Env, over: boolean) =>
  over
    ? page('You can no longer withdraw', `<p>The right to withdraw ends after 14 days, or when the promise ends, whichever comes first. If you were charged and something went wrong, write to ${mailLink(env, 'Mori promise refund')}. The <a href="/terms#refunds">refund rules</a> say when you get your money back.</p>`)
    : page('Withdraw from contract', `<p>Open this page with <strong>Withdraw from contract here</strong> in Mori, or with the link in the email you got when your promise started. You can also write to ${mailLink(env, 'I withdraw from my Mori promise')} with your name.</p>
<p>The <a href="/terms#withdraw">terms</a> explain who can withdraw and what it costs.</p>`, 404)

/** Also attached to the first email, so everyone keeps the version they agreed to. */
export function termsHtml(env: Env): string {
  const detail = (value: string | undefined, name: string) => (value ? escape(value) : `[${name}]`)
  const missing = missingDetails(env).length > 0
  return html('Promise terms', `
${missing ? '<div class="card"><p><strong>Draft, not in force yet.</strong> The details in [brackets] are still missing.</p></div>' : ''}
<p>These terms cover Promise, the optional paid feature of the Mori app. The rest of Mori is free. Promise is offered by <strong>Tasisoftware SRL</strong>, a Romanian company. “We” means Tasisoftware SRL.</p>
<nav><a href="#charges">When you pay</a><a href="#withdraw">Cancel and withdraw</a><a href="#refunds">Refunds</a><a href="#privacy">Privacy</a><a href="#company">Company and contact</a></nav>

<div class="card"><ul>
<li>You put ${money(RULES.minAmount)} to ${money(RULES.maxAmount)} at stake and promise to keep Mori on for 1 day to ${Math.max(...RULES.longDays) / 7} weeks.</li>
<li>Keep the promise and you pay nothing.</li>
<li>Break it and we charge the amount and keep it. <strong>We earn money when promises are broken.</strong></li>
<li>Unless you give up yourself, we email you before we charge you for breaking it.</li>
<li>If something went wrong that was not your choice, write to us and you get your money back.</li>
</ul></div>

<h2>Who can make a promise</h2>
<p>You must be 18 or older and use your own card. Only promise an amount that you can afford to lose. Mori is a tool for habits and not a medical treatment.</p>

<h2>Your saved card</h2>
<p>You add your card once, on a page run by Stripe. Adding it costs nothing. Stripe keeps the card number, and we never see it. By adding the card you allow us to charge it later without asking again, but only in the cases listed here, and never more than the amount of the promise.</p>
<p>You can remove the card in Mori whenever no promise is running and nothing is owed. We also remove it when you have made no promise for ${RULES.forgetCardAfter / DAY} days.</p>

<h2>How the money is secured</h2>
<p><strong>Promises of 1 to ${RULES.holdDays} days</strong> put a hold for the full amount on your card. A hold is not a charge, but you cannot spend that money while it lasts, and your bank may show it as a pending payment. The promise starts when the hold is in place. Your bank may ask you to confirm it. If your card cannot hold money for long enough, we release the hold and the promise does not start.</p>
<p><strong>Promises of 1 to ${Math.max(...RULES.longDays) / 7} weeks</strong> do not hold anything. They start when you confirm them in Mori, and we charge the saved card if you break them.</p>
<p>The amount is in US dollars and is the most you ever pay us for a promise. It includes VAT where VAT applies. If your card uses another currency, your bank sets the rate and may add its own fee.</p>
<p><strong>If your bank refuses a charge,</strong> you still owe the amount. We email you a link to pay it with the same or another card, and you cannot make a new promise until it is paid.</p>

<h2>Keeping the promise</h2>
<p>You keep the promise if Mori stays switched on in Android’s Accessibility settings until the end. Mori tells our server about once an hour whether it is on. Its switches and limits stay locked during that time.</p>
<p>If Instagram or YouTube changes and Mori misses something, that does not break your promise. Only the cases below do.</p>

<h2 id="charges">When you pay the full amount</h2>
<ul>
<li><strong>You switch Mori off.</strong> We email you at once. Mori may be off for one hour in total per promise, and for at least ten minutes after each warning. After that we charge you.</li>
<li><strong>Mori goes silent for 12 hours,</strong> because you uninstalled it, cleared its data, or the phone is off or offline. We email you and charge you 48 hours later, unless Mori checks in before. For promises with a hold, this can be shorter if the hold would run out first. The email names the exact time.</li>
<li><strong>You give up in the app.</strong> We charge you right away. Mori asks you to confirm first.</li>
</ul>
<p>Installing Mori again does not bring back a promise after you uninstalled it or cleared its data. Write to us if that happened by accident.</p>
<p>The warning goes to the email address you type on the payment page, so check it for typos. If our email service does not accept the warning, we do not charge you. If our server is down for more than half an hour, all deadlines move by that time, or we end the promise without charging you.</p>

<h2 id="withdraw">Cancel and withdraw</h2>
<p><strong>Before a promise starts</strong> you can cancel for free.</p>
<p><strong>Once it has started,</strong> consumers with a card from the European Union, the European Economic Area or the United Kingdom have the right to withdraw from the contract within 14 days, without giving a reason. We do not count the day you made the promise, and a period that would end on a weekend runs until the end of Monday. When the promise is over sooner, the right ends with it, because the service has then been fully provided.</p>
<p>To withdraw, tap <strong>Withdraw from contract here</strong> in Mori or in the email you got when your promise started, and confirm. You can also write to ${mailLink(env, 'I withdraw from my Mori promise')}, for example: “I withdraw from my Mori promise. My name is …”. We confirm by email. If you live in one of these countries but your card is from elsewhere, write to us.</p>
<p><strong>You pay for the time used.</strong> When you make a promise, you ask us to start right away. If you withdraw, you pay the share of the amount for the hours the promise has run. The rest of a hold is released. Each started hour counts. For example, withdrawing from a $20 promise for 5 days after exactly 2 days costs $8. A share under ${money(RULES.minCharge)} is not charged.</p>
<p>Otherwise a running promise cannot be cancelled for free, because that is the point of a promise.</p>

<h2 id="refunds">Refunds</h2>
<p>A broken promise is normally not refunded. We do refund the full amount when:</p>
<ul>
<li>your phone was lost, stolen or broken</li>
<li>an emergency, such as a hospital stay, kept you from reacting</li>
<li>Mori, our server or our emails did not work as described here</li>
<li>you were charged by mistake, or someone else used your card</li>
</ul>
<p>Tap <strong>Ask for a refund</strong> in Mori or write to ${mailLink(env, 'Mori promise refund')} within 30 days of the charge and tell us what happened. We answer within 7 days, and may ask for something that supports it. An approved refund goes back to the same card within 14 days. These limits do not shorten any longer period the law gives you.</p>

<h2>Disputes</h2>
<p>Please write to us first, since a refund is faster than a dispute with your bank. You keep the right to dispute a charge with your bank.</p>
<p>If you are a consumer and we cannot agree, you can turn to the Romanian consumer authority <a href="https://anpc.ro">ANPC</a> and its <a href="https://reclamatiisal.anpc.ro">out-of-court dispute service (SAL)</a>, to the consumer body where you live, or to a court.</p>
<p>Romanian law applies. If you are a consumer, you also keep the protection of the law where you live, and nothing in these terms limits rights that the law gives you.</p>

<h2 id="privacy">Privacy</h2>
<p>Tasisoftware SRL is responsible for the data Promise uses. We need it to run the promise you asked for.</p>
<ul>
<li><strong>What we store:</strong> the amount, the days, when Mori last checked in and how long it was off, Stripe’s payment number, the type, last four digits and country of your card, a code from Stripe that recognises the same card on another phone, and your email address. We never see your full card number, and Mori never sends what is on your screen.</li>
<li><strong>Who else handles it:</strong> Stripe for the payment, Resend for the emails and Cloudflare for the server. They may process data outside the European Union and keep their own records as their terms say.</li>
<li><strong>How long:</strong> we delete your email address and the card details when the card is removed. We keep the rest as a record of the payment.</li>
<li><strong>Your rights:</strong> you can ask to see, correct, delete or receive your data, object to its use, or have its use limited. You can also complain to the Romanian data protection authority, <a href="https://www.dataprotection.ro">ANSPDCP</a>.</li>
</ul>

<h2>Changes</h2>
<p>The terms that you agreed to apply until your promise ends. They are attached to the email you get when it starts.</p>

<h2 id="company">Company and contact</h2>
<div class="card"><dl class="left">
<dt>Company</dt><dd>Tasisoftware SRL</dd>
<dt>Registered office</dt><dd>${detail(env.COMPANY_ADDRESS, 'address')}</dd>
<dt>Trade register</dt><dd>${detail(env.COMPANY_REGISTER_NUMBER, 'J number')}</dd>
<dt>Tax number (CUI)</dt><dd>${detail(env.COMPANY_CUI, 'CUI')}</dd>
<dt>Email</dt><dd>${mailLink(env, 'Mori promise')}</dd>
<dt>Phone</dt><dd>${detail(env.COMPANY_PHONE, 'phone')}</dd>
</dl></div>
<p class="quiet">Last changed: 24 December 2026</p>`)
}

export const paidPage = () => page('All paid', '<p>Thank you. You can go back to Mori and make new promises.</p>')
export const nothingToPayPage = () => page('Nothing to pay', '<p>Open this page with the button in Mori, or with the link in the email you got.</p>', 404)
