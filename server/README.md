# Promise server

Holds the money for Mori's promises. It is one Cloudflare Worker with a D1 database and a timer. Stripe holds the money and Resend sends the emails.

The server decides, not the app, because an uninstalled app cannot report anything. Mori checks in about once an hour while a promise runs. When the check-ins stop, the server notices.

## The rules

They live in [`src/rules.ts`](src/rules.ts), as plain values with tests.

- A promise is $5 to $100 for 1 to 5 days. The money is a hold on the card, not a charge.
- **Kept:** Mori was on until the end. The hold is released.
- **Switched off:** an email goes out at once. Mori may be off for one hour in total per promise, and at least ten minutes after each warning.
- **Silent for 12 hours**, because Mori was uninstalled or the phone is off or offline: an email goes out, and the money is taken 48 hours later unless Mori checks in. It can be less than 48 hours when the card hold would run out first.
- **Give up:** the money is taken at once.
- **Withdraw:** EU, EEA and UK law lets consumers withdraw from online contracts. They pay the share of the amount for the started hours, and the rest of the hold is released. Mori and the first email link to the page for it, `/withdraw`. It is offered by the country of the card, and only while the promise runs.
- Without a delivered warning the money is never taken, except after giving up. If the email service does not accept the warning in time, the hold is released.
- When this server was down for more than half an hour, all clocks move by that time.

Known gaps:

- Uninstalling in the last 12 hours of a promise goes unnoticed.
- The email address is whatever was typed on the payment page. A typo there means nobody reads the warning, although Resend accepted it.
- Someone technical can send check-ins without Mori. A promise helps people who want to be held to it.

## Try it without any accounts

```bash
cd server
npm install
cp .dev.vars.example .dev.vars
npm run fake-stripe    # in one terminal: a payment page that moves no money
npm run dev            # in another: the server, which prints its emails
```

Then run `scripts/install-debug.sh` in the project root with an emulator open. Debug builds talk to this server. Locally the timer only runs when you open `http://localhost:8787/__scheduled`.

`npm test` runs the tests and `npm run check` the type check.

## Before taking real money

1. **Ask Stripe first.** Tell their support exactly what this is: a person puts money on hold as a commitment, and you keep it when they break the commitment. [Forfeit](https://www.forfeit.app/terms-and-conditions) and [Beeminder](https://www.beeminder.com/faq) do this with Stripe, so name them. Stripe's [list of restricted businesses](https://stripe.com/legal/restricted-businesses) does not mention commitments, but it does list neighbours such as gambling and escrow, and approval is given per business. Get the answer in writing.
2. **Get legal advice** on the terms in [`src/pages.ts`](src/pages.ts), which the server shows at `/terms`. People in a bad place will use this, and you earn when they fail. Ask in particular:
   - Can the money be kept at all, or is it an unfair penalty for a consumer?
   - Someone who withdraws pays for the hours used (article 14(3) of [Directive 2011/83](https://eur-lex.europa.eu/eli/dir/2011/83/oj)). Is that fine when a kept promise costs nothing, or is the price "excessive"?
   - Does the right to withdraw really end when a promise is broken?
   - Do Romanian users need the terms, app and emails in Romanian? [Article 11¹ of OUG 34/2014](https://identitate.ro/legi/buton-retragere-contracte-online) words the two buttons as "retrageți-vă din contract aici" and "confirmați retragerea", or similar.
3. **Keep the withdrawal link where it is.** It must be easy to see and use for as long as the right lasts, with fines of 5,000 to 15,000 lei. Someone who was not told about the right can withdraw for a year longer and owes nothing.
4. **Fill in the company details** in `wrangler.jsonc`: `CONTACT_EMAIL` and everything that starts with `COMPANY_`. Until then the terms say "Draft" and the server refuses a live Stripe key. ANPC also wants its [SAL pictogram](https://reclamatiisal.anpc.ro) on trader websites. Ask the accountant how to invoice the money and whether VAT is due.
5. **In Stripe's public business details**, set the terms link to the server's `/terms` and the privacy link to `/terms#privacy`. Live payment pages need the first one for the checkbox.
6. **Google Play** has its own rules. Its [payments policy](https://support.google.com/googleplay/android-developer/answer/9858738) forbids leading people to other ways to pay for in-app features. This matters only if Mori goes there.
7. Holds are assumed to last seven days, the usual time for cards. The server reads the real limit of each card and refuses the ones that are too short.

## The test server

`https://mori-promise.balazstasi.workers.dev` runs this code with a Stripe **test** key, so no real money moves. Released Mori builds do not use it. To try it, build an app that does:

```bash
./gradlew assembleDebug -Pmori.promiseUrl=https://mori-promise.balazstasi.workers.dev
```

Pay with the card `4242 4242 4242 4242`, any later date and any code. Until a domain is verified in Resend, emails only reach the owner of the Resend account, so use that address on the payment page. With any other address nobody gets warned, and the hold is released.

`npm run deploy` puts a new version online.

## Set it up

The test server has done steps 1 to 3, except for the domain and the company details.

1. **Stripe.** Create an account at [stripe.com](https://stripe.com). Stay in test mode and copy the secret key that starts with `sk_test_`. Put it into `.dev.vars`, remove `STRIPE_URL` there, and try a promise with the test card `4242 4242 4242 4242`.
2. **Resend.** Create an account at [resend.com](https://resend.com), verify a domain you own, and create an API key.
3. **Cloudflare.** Create an account at [cloudflare.com](https://cloudflare.com), then:

   ```bash
   npx wrangler login
   npx wrangler d1 create mori-promise     # put the database_id it prints into wrangler.jsonc
   npx wrangler secret put STRIPE_KEY      # the test key first
   npx wrangler secret put RESEND_KEY
   ```

   Fill in `EMAIL_FROM` and the contact and company details in `wrangler.jsonc`, then run `npm run deploy`. It prints the server's address. Never set `PRINT_EMAILS` or `STRIPE_URL` there.
4. **Mori.** Put the address into `mori.promiseUrl` in `gradle.properties`, without a slash at the end. Release builds leave promises out while it is empty.
5. Make a one-day promise with the deployed server, still in test mode, and let it finish. Then make one and uninstall Mori.
6. Once Stripe has approved, run `npx wrangler secret put STRIPE_KEY` with the live key. Do this while no promise is running, because the live key cannot see test payments.

To pay someone back, refund the payment in Stripe's dashboard. Emails from Mori carry the promise's reference, which is in the payment's metadata, so Stripe's search finds it. Stripe keeps its fee.
