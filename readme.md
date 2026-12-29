# Ganvo

Ganvo tracks inventory, daily sales and customer credit. Sign in with Google, email or an Indian phone number. The top-right **Ganvo AI** button opens prepaid plans. **Ganvo Sahayak → Quick Queries** is free for every shop. Shop owners never need to paste an API key.

## Phone login and signup

1. In [Firebase Authentication → Sign-in method](https://console.firebase.google.com/project/smartaishop-2ffc9/authentication/providers) open **Phone**, enable it and save. Keep Google and Email/Password enabled.
2. Under **Authentication → Settings → SMS region policy**, allow India. Under **Authorized domains**, include `ganvo.netlify.app` and any custom domain you use.
3. Check that the Firebase project is on the pay-as-you-go Blaze plan with working billing for real verification SMS. Check quotas and SMS spending in Google Cloud. Use a fictional phone number with a fixed test code in the Firebase Phone provider first.
4. Try **Sign up → Send OTP** on the deployed HTTPS site. Use ten digits or paste a number with +91. Verify the code, finish the profile, log out and log in with the same number. Resend becomes available after 30 seconds. Firebase creates a new phone identity on the first verification. Contact information in a profile does not link separate login methods.
5. If the message includes `auth/operation-not-allowed`, check the Phone provider and SMS policy. For `auth/billing-not-enabled`, check the billing account. If reCAPTCHA fails, allow Google verification scripts and check browser-key restrictions in section C3. Realtime Database rules cannot enable SMS.

## Ganvo AI checkout

| One-time purchase | Credits | Validity |
|---|---:|---|
| ₹1 trial | 1 | 24 hours, once per Firebase UID |
| ₹99 monthly pack | 100 | One calendar month |
| ₹1,000 yearly pack | 1,200 | One calendar year |

1. In [Netlify](https://app.netlify.com/) open the Ganvo project and go to **Project configuration → Environment variables**. Add the Firebase service account and server secrets in section D, including one **`GEMINI_API_KEY`**. Use the business key used by your admin backend. If both sites support a shared secret, grant it to those two server runtimes. Otherwise update both when rotating it. Ganvo never fetches a key from an admin web page.
2. In Razorpay Dashboard, start in **Test Mode**. Generate test API keys, enable automatic capture and set the corresponding `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in Netlify. Use a separate test Firebase project with test credentials to avoid granting production credits for sandbox payments.
3. Under **Account & Settings → Webhooks**, add `https://ganvo.netlify.app/.netlify/functions/razorpay-webhook` for production or the corresponding test deployment URL. Subscribe to **payment.captured**. Set a fresh random webhook secret and save the same value as `RAZORPAY_WEBHOOK_SECRET` in Netlify. The webhook secret is separate from the API secret.
4. Redeploy after changing environment variables. Verify the trial using Razorpay test mode. Confirm that a successful question spends one credit, Quick Queries stay available and a page reload preserves the balance. Use separate live Razorpay keys and a live webhook with the production Firebase account when ready.

Checkout stays disabled until all four secrets/settings and working Firebase Admin credentials are present. Price and credit counts live in [server/plans.mjs](server/plans.mjs). Razorpay receives integer paise. Ganvo uses signed callbacks with a server-side payment lookup and signed webhooks. A captured payment must match the stored order and INR amount. The order ID prevents duplicate credits. If checkout closes before confirmation, reopen Ganvo AI and click **Refresh** before paying again.

Each pack starts when Ganvo confirms capture. Purchases overlap and use credits expiring soonest first. At month end, the corresponding date is clamped to the final day in IST. There are no automatic renewals. One successful custom shop report spends one credit. Failed, off-topic, unsupported and empty reports release the credit. In-flight requests reserve credits for up to two minutes. Quick Queries use the signed-in shop’s ledger in the browser and make no Gemini call. Handle refunds and corresponding credit adjustments manually in Razorpay and the server-only ledger.

## Product photos

Publish the current `database.rules.json` before saving products with photos. The owner-only `users/{uid}/productPhotos/{productId}` field stores a bundled image filename or a compressed JPEG thumbnail. Saving without a photo uses the existing product write. Upload accepts photos supported by the browser and converts them to a thumbnail up to 160 pixels across.

The starter suggestions cover milk, atta, dahi, rice, biscuits and cooking oil. The generic images are generated illustrations in a photographic style. Provide approved branded pack photos in `web/product-photos/` and add entries to `web/verified-product-packs.json` only after verifying the pack, printed MRP and image rights. Each entry has `aliases`, integer `mrpPaise`, and a list of up to three local WebP filenames under `photos`. Include a pack size in the aliases if the brand and price alone are ambiguous. The catalog starts empty. If there is no verified match, the form offers None and Upload.

## Firebase Realtime Database

Ganvo uses the [smartaishop-2ffc9 Realtime Database](https://console.firebase.google.com/project/smartaishop-2ffc9/database) in asia-southeast1. In **Realtime Database → Rules**, review any existing rules for other apps, paste the entire [database.rules.json](database.rules.json) and choose **Publish**. Publishing replaces the rules for this database. GitHub and Netlify deploys do not publish Firebase rules. The CLI equivalent is below.

```sh
firebase deploy --only database --project smartaishop-2ffc9
```

Each shop belongs to a Firebase Authentication UID. Ganvo creates the profile and free plan together on completion of setup. Empty collections appear in the console after the first entry.

```text
users/{uid}/
  info/
    mail, name, shop, ownerPhone, businessType, address, city, lowStockLimit, createdAt
  plan                     "free" or "paid"
  data/
    products/{id}          name, category, price, stock, unitsSold, optional emoji
    salesDays/{YYYY-MM-DD} date, amount, units
    customers/{id}         name, phone, due

aiAccounts/{uid}           passes by order ID, expiry, remaining credits, holds and trial status
aiOrders/{orderId}         original plan, UID, amount and payment confirmation
checkoutLimits/{uid}       checkout rate limit
userApiKeys/{uid}          unused legacy records, server access only
rateLimits/{uid}           rolling question timestamps, server access only
```

- **Owner access.** A signed-in user can read their own branch and edit their profile and ledger. The root and user list are private. The rules reject invalid fields, negative stock, changes to creation time, deletion of a profile and client changes to a saved plan.
- **Plan access.** The existing root deny rules keep `aiAccounts`, `aiOrders` and `checkoutLimits` server-only. No new client grants are required. An accepted payment sets `users/{uid}/plan` to `paid`. This flag records activation and can be set to `free` by an administrator to revoke access. The server separately checks expiry and remaining credits on every chat request. The activation flag alone never grants credits and may remain paid after expiry. The plan dialog shows the effective balance.
- **Contact details.** Ganvo uses the Auth email or phone when available. For phone-only accounts the manually entered mail address is an unverified contact. Ganvo locks the saved contact fields in the interface. `createdAt` is a Firebase server timestamp in milliseconds.
- **Existing installations.** If shops previously used Firestore, review the import procedure below **before** owners sign in to the new version. No records are moved automatically.

### Optional import from Firestore

Use a trusted machine with Node, `npm ci` and the Firebase credentials in section D. The one-time operator needs permission to list Firebase Authentication accounts, read the old Firestore documents and write the matching Realtime Database. Back up both databases and pause edits during the copy.

```sh
node scripts/import-firestore.mjs --all
# Review the dry run. To copy one reviewed shop, substitute its Auth UID.
node scripts/import-firestore.mjs --uid=UID --apply
# To copy all remaining eligible shops after review
node scripts/import-firestore.mjs --all --apply
```

The importer copies profile, products, sales days and customers for matching Auth UIDs. It skips existing Realtime Database accounts and leaves Firestore intact. It lists UIDs needing review in the local terminal. Imported accounts start on the free plan. Legacy personal keys and self-reported plans are excluded.

### Connecting the Shubh Hisab interface

- **Sales Register → Sales history** shows every retained daily total in IST, with year, inclusive date range and paging controls. The summary reflects the filtered dates. The cards show lifetime totals and the chart shows the last seven active days. Old ledger entries contain daily revenue and units, without individual receipts.
- **City or area** suggests districts after two letters and accepts other localities as free text. Names are filtered locally from a compact list adapted from [TheMapsDaily](https://themapsdaily.com) via `india-regions` under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The build selects current official and census entries and adds state labels.
- **Customers and udhar** entries live under `users/{uid}/data/customers/{id}`. Marking an entry paid clears its due amount without adding another sale. Customer details are excluded from AI requests.
- In **My profile**, the stock alert level applies to the dashboard, billing, inventory, reports and Sahayak. The default is 8 units.
- For Netlify, connect the GitHub repository on `main`. Keep the base directory at the repository root. The included `netlify.toml` runs `npm run build`, publishes `public` and deploys `netlify/functions`. Sections D and E cover credentials and setup.

## A. Checklist

| # | Issue | Severity | Main files | Effort |
|---|---|---|---|---|
| 1 | Firebase token verification | Critical | index.html, ask-ai.mjs | Medium |
| 2 | Owner-only Realtime Database rules | Critical | database.rules.json, firebase.json | Medium |
| 3 | Firebase browser key restrictions | Critical | readme.md, external console | Small |
| 4 | Per-account sliding quota | Critical | ask-ai.mjs | Medium |
| 5 | Allowed origins | Critical | ask-ai.mjs | Small |
| 6 | Public errors | Critical | ask-ai.mjs, shop.mjs, index.html | Small |
| 7 | Single model and retries | High | shop.mjs | Medium |
| 8 | Netlify packaging | High | netlify.toml, scripts/build.mjs | Medium |
| 9 | Trusted, bounded inputs | High | ask-ai.mjs, shop.mjs | Medium |
| 10 | Sanitized JSON logging | High | ask-ai.mjs | Small |
| 11 | Sale dialog and atomic sales | Medium | index.html | Medium |
| 12 | Offline session | Medium | web/app.js | Small |
| 13 | Loading states | Medium | index.html | Small |
| 14 | Product search | Medium | index.html | Small |
| 15 | Remove unused helpers | Medium | index.html | Small |
| 16 | Dependency audit | Medium | package.json, package-lock.json | Medium |

## B. Complete source

The frontend is in `index.html` and `web/`. The build compiles Tailwind CSS from `web/styles.css` and `tailwind.config.cjs`, then serves the static interface, fonts and Chart.js from `public/`. The backend entry is `netlify/functions/ask-ai.mjs`, with report logic in `server/shop.mjs`. Deploy the whole project so both parts are present.

Use Node 22.12+ or 24 and npm. From the project root, run the following with your development environment variables configured for authenticated tests.

```sh
npm ci
npm test
npm audit
npm run build
NODE_OPTIONS=--experimental-require-module npx netlify-cli@27.33.0 dev --offline --no-open --port 8888
```

Rebuild after editing HTML, scripts or styles. For local tests use a separate Firebase project and matching browser config. Never commit credentials or deploy production secrets to untrusted previews.

## C. Changes and verification

1. **Authentication.** The old endpoint accepted anyone. The function verifies the Firebase ID token before handling questions, checkout or balances. Only the verified UID determines paths. Run T1 and T2 after setting the server credentials.
2. **Account isolation.** Ganvo reads one private account at a time. The Realtime Database rules restrict ledger writes to the owner and block client access to `rateLimits` and `userApiKeys`. Publish the rules and run T5 before accepting users.
3. **Browser key.** The web config in `web/app.js` identifies the Firebase project publicly. In Google Cloud Console select the matching project, then **APIs & Services → Credentials → Browser key** matching the Firebase web app. Set **Application restrictions → Websites** and add only the production origins with paths, e.g. `https://your-shop.example/*`. Use a separate development key for localhost. Under **API restrictions → Restrict key**, allow Identity Toolkit API and Token Service API (`securetoken.googleapis.com`) for sign-in and refresh. Test each enabled sign-in provider and check the Firebase key requirements for any additional services you use. Exclude Generative Language API. Save, sign in, force a token refresh and verify product reads. These console changes must be done by a project administrator.
4. **Quota.** A Realtime Database transaction keeps the most recent timestamps, count and window start per account. Ten valid question submissions are allowed in any 60 seconds, including refused or failed questions. This rate limit is separate from prepaid credits. T3 verifies the boundary and retry header.
5. **Origins.** Each response varies by Origin. Only the exact configured origins and the Netlify site URL are echoed. Netlify Dev accepts localhost on port 8888. Direct clients without an Origin still require authentication. Check T4 and a successful OPTIONS request.
6. **Errors.** Raw exceptions, provider bodies, configuration names and keys stay out of responses. Check T10 on a test deployment.
7. **Model reliability.** Ganvo uses only `gemini-2.5-flash`. Network failures and 429/500/502/503/504 responses are retried after 1 and 2 seconds, with 10 seconds per attempt. The retry test checks delays and permanent failures. Verify model access for each key in T2.
8. **Runtime.** Firebase Admin 14 requires Node 22+, so both Netlify contexts use Node 22 instead of 20. Set the runtime options in D. Verify the static root loads and T1 returns JSON. Static response headers do not replace function CORS.
9. **Question scope and data.** Each ask accepts a question of up to 2,000 characters, with no client-supplied UID, key, products or sales totals. The server reads up to 200 products in key order and the latest 90 recorded sales days by date key. It filters malformed records. English business terms screen obvious off-topic requests. Gemini gets the question and product names to select a report. It cannot supply the final answer text or database paths. Ganvo calculates sales, product details, inventory, restocking, best sellers, slow sellers and trends locally on the server. Reports use the India calendar day. Partial datasets may differ from all-time dashboard totals. See T6 and T11.
10. **Logs.** Every handled request emits JSON with timestamp, level, truncated SHA-256 UID hash when authenticated, endpoint, code, latency, message and status. Successful model reports include the model and token count when supplied. Check a function log after T2. Do not log headers, keys, questions or full IDs in log drains. Consider a redacted Sentry or Logtail drain.
11. **Sales.** The old prompt and two independent writes are replaced by a quantity dialog, live total and one transaction that checks current price and stock. T8 covers invalid quantities. Confirm a valid sale and verify stock and daily totals together.
12. **Offline use.** The web SDK keeps the loaded ledger and pending changes in memory while the page stays open. Wait for server confirmation before leaving the page, switching accounts or reloading. Pending changes can be lost on reload. Test T7 on a trusted device.
13. **Loading.** Skeletons cover statistics, products, alerts and lists until the first account snapshot arrives. Throttle the connection and verify loading indicators disappear. The app resets listeners, chat and visible shop data on account changes.
14. **Search.** Products & Billing and Stock & Restock each filter their own table. Changing sections clears both queries. Verify T9.
15. **Sign-in.** New accounts start with an empty ledger. The demo entry and sample records were removed. Realtime Database push IDs prevent product collisions.
16. **Dependencies.** The initial Firebase Admin 13 install produced eight moderate audit findings. The locked 14.7.0 release was current in npm at setup and the final audit reported zero. Re-run `npm ci && npm audit` as advisories change. Firebase Admin runs in server functions and the optional local import utility. Browser Firebase modules are pinned CDN assets outside npm audit. Chart.js and the fonts are locked npm dependencies.

## D. Environment and keys

Use Netlify **Project configuration → Environment variables** with Functions scope for runtime values. Mark sensitive values secret. Use production-only secrets and separate development credentials. Do not place private keys in the browser config, repository, screenshots or chat.

| Name | Where to get it | Format |
|---|---|---|
| FIREBASE_PROJECT_ID | Service account JSON field `project_id` | Must match the Firebase browser project |
| FIREBASE_DATABASE_URL | Realtime Database → Data | Optional for smartaishop-2ffc9. Defaults to `https://smartaishop-2ffc9-default-rtdb.asia-southeast1.firebasedatabase.app`. Set explicitly for any other project |
| FIREBASE_CLIENT_EMAIL | JSON field `client_email` | Service account email |
| FIREBASE_PRIVATE_KEY | JSON field `private_key` | Entire PEM including markers, with actual or escaped newlines |
| GEMINI_API_KEY | Google AI Studio business key | Server-only, restricted to the Generative Language API |
| RAZORPAY_KEY_ID | Razorpay API keys | Matching test or live key ID used to open checkout |
| RAZORPAY_KEY_SECRET | Razorpay API keys | Server-only secret for orders and checkout verification |
| RAZORPAY_WEBHOOK_SECRET | Razorpay webhook configuration | Separate, random server-only secret used to sign webhook payloads |
| ALLOWED_ORIGINS | Your deployed app | Comma-separated HTTPS origins without paths. Netlify's URL is also allowed |
| NODE_OPTIONS | Node runtime compatibility | `--experimental-require-module` for the Admin SDK dependency chain on runtimes disabling ESM require |


Get the JSON in **Firebase Console → Project Settings → Service Accounts → Generate new private key**. Use a dedicated, least-privileged service account with read and write access to the intended Realtime Database. In a private local editor, copy the three JSON fields from the downloaded file into the corresponding Netlify fields. Preserve the full private key. Store the original securely, outside the deployed directory.

Gemini requests originate on Netlify. Restrict the business key to the Generative Language API, set budget alerts and monitor usage. The public Firebase web configuration in `web/app.js` is separate from this key. The old `GANVO_KEY_SECRET` and personal Gemini keys are unused. Existing legacy key records remain untouched and can be retired separately by the administrator.

## E. Deployment order

1. Run `npm ci`, `npm audit`, `npm test` and `npm run build`. Check that the Realtime Database URL in `web/app.js` matches the selected Firebase project and backend. Configure sign-in providers as described above.
2. Publish `database.rules.json` as described above. Complete any required import before enabling sign-ins to the new release.
3. Configure Netlify Functions variables from D, including the Gemini and Razorpay values. Verify the Functions runtime is Node 22 or 24. Set a production origin and add its hostname to **Firebase Authentication → Settings → Authorized domains**.
4. Apply the Firebase browser key restrictions in C3. Review the code, commit it to your own repository and deploy the project root with the included Netlify configuration. Check the build publishes only the generated public folder.
5. Run the tests below against a staging deployment first. Verify a test owner can add a product, buy a test pack and use a credit. Only then enable real shop access.

## F. Test plan

Run `npm test` for automated handler, report and import tests with isolated Firebase and Gemini doubles. For an optional offline check of `database.rules.json`, install the third-party Targaryen simulator in a disposable directory. Its dependencies are separate from the app. Verify the rules in Firebase before production use.

```sh
CHECK_DIR="$(mktemp -d)"
npm install --prefix "$CHECK_DIR" --no-save --ignore-scripts targaryen@3.1.0
NODE_PATH="$CHECK_DIR/node_modules" node test/rules.cjs
```

With Netlify Dev running, `python3 test/browser.py` exercises a simulated shop with Python Playwright and Chromium. Set `CHROMIUM_PATH` if Chromium is outside `/usr/bin/chromium`. The following live checks require an authorized test project.

- **T1** Set `SITE` to the deployment origin. Run `curl -i -X POST "$SITE/.netlify/functions/ask-ai"`. Expect 401.
- **T2** Sign in, add a product with stock 3, buy a test pack and ask “What should I restock?” Expect a shop answer, no client-side key and a one-credit decrease.
- **T3** After a quiet minute send 11 quick questions from one UID. Use off-topic questions to avoid paid calls. Expect 429 and Retry-After on the 11th. Another UID should remain independent.
- **T4** Run `curl -i -X OPTIONS -H 'Origin: https://evil.com' "$SITE/.netlify/functions/ask-ai"`. Expect 403 without an allowed origin. Repeat with the deployed Origin for 204.
- **T5** In the Realtime Database Rules Playground try reading `/users/A/data/products/p1` as UID B. Expect denial. Check that even A cannot access `/userApiKeys/A` or `/rateLimits/A`, upgrade a free plan to paid or write negative stock.
- **T6** With an active test pack and an empty ledger ask for a business summary. Expect an insufficient-data response with no charge.
- **T7** Load products online, switch DevTools offline and keep the page open. Check cached products, add an item, reconnect and verify the pending write syncs. Do not expect a cold offline page load.
- **T8** Open Sell, enter more than the stock and verify Confirm is disabled. Enter a valid quantity and verify the total and saved sale.
- **T9** Add Milk and Bread. Filter billing to Milk. Switch to Stock, verify both rows return, filter to Bread and switch back. Check that both search fields have cleared.
- **T10** On an isolated test site omit the business key. Verify checkout is disabled, free reports work and custom chat cannot run. Restore the secret and redeploy.
- **T11** Ask about the weather and request a joke about sales. Neither should spend a credit. Switch accounts and verify messages and balances reset.
- **T12** Sign in with a test owner. Create a customer with a balance, then mark it paid and check total udhar. Confirm a different account cannot access the record in the rules simulator.
- **T13** Check a past year and a custom range on mobile. Verify totals against the daily sales rows. Check the four Quick Queries before and after spending the last credit.
