# Ganvo

Ganvo is a shop dashboard for sales, inventory and customer credit. Sign in with email, Google or a +91 phone number, then complete the shop profile on first use. Each owner supplies their own Gemini API key in **Ganvo Sahayak → Gemini key**. They can replace or remove it under **Manage key**. There is no shared Gemini fallback. Saving checks the key format. The first eligible report checks whether Google accepts the key.

Choose **Try Demo Dukan** to explore the dashboard without an account. The demo has its own sample ledger, local answers and in-memory changes. Use the avatar to open **My profile** and sign out to reset it.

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

userApiKeys/{uid}          encrypted Gemini key, server access only
rateLimits/{uid}           rolling question timestamps, server access only
```

- **Owner access.** A signed-in user can read their own branch and edit their profile and ledger. The root and user list are private. The rules reject invalid fields, negative stock, changes to creation time, deletion of a profile and client changes to a saved plan.
- **Plan changes.** An authorized project administrator can select **Realtime Database → Data → users → UID → plan** and set the string to `paid` or `free`. Use the UID shown under **Authentication → Users**. Both plans currently have the same AI quota. No payment processing is included.
- **Contact details.** Ganvo uses the Auth email or phone when available. For phone-only accounts the manually entered mail address is an unverified contact. Ganvo locks the saved contact fields in the interface. `createdAt` is a Firebase server timestamp in milliseconds.
- **Existing installations.** If shops previously used Firestore, review the import procedure below **before** owners sign in to the new version. No records are moved automatically.

### Optional import from Firestore

Use a trusted machine with Node, `npm ci` and the Firebase credentials in section D. The one-time operator needs permission to list Firebase Authentication accounts, read the old Firestore documents and write the matching Realtime Database. Back up both databases and pause edits during the copy. Keep `GANVO_KEY_SECRET` unchanged in Netlify so previously saved encrypted Gemini keys still work.

```sh
node scripts/import-firestore.mjs --all
# Review the dry run. To copy one reviewed shop, substitute its Auth UID.
node scripts/import-firestore.mjs --uid=UID --apply
# To copy all remaining eligible shops after review
node scripts/import-firestore.mjs --all --apply
```

The importer copies `meta/profile`, products, sales days, customers and encrypted keys for matching Auth UIDs. It skips existing Realtime Database accounts, preserves existing keys and leaves Firestore intact. It lists UIDs needing review in the local terminal. A shop and its key use separate insert-only transactions, so retry after a partial failure. Users start on `free` because legacy profile fields were editable by users. An administrator should restore any verified paid plans separately. Temporary quotas restart. The old `firestore.rules` file covers the legacy database only.

### Connecting the Shubh Hisab interface

- In Firebase Console, enable **Authentication → Sign-in method → Google** and **Phone** to use those buttons. Keep **Email/Password** enabled for existing users. Add the Netlify and custom hostnames under **Settings → Authorized domains**. For phone OTP, allow India in the SMS region policy, check billing and SMS quotas, and test with Firebase fictional phone numbers first. A successful SMS sign-in verifies the phone number. Email and phone entered as shop contact details do not link separate sign-in providers.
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

1. **Authentication.** The old endpoint accepted anyone. The function verifies the Firebase ID token before handling questions or keys. Only the verified UID determines paths. Run T1 and T2 after setting the server credentials.
2. **Account isolation.** Ganvo reads one private account at a time. The Realtime Database rules restrict ledger writes to the owner and block client access to `rateLimits` and `userApiKeys`. Publish the rules and run T5 before accepting users.
3. **Browser key.** The web config in `web/app.js` identifies the Firebase project publicly. In Google Cloud Console select the matching project, then **APIs & Services → Credentials → Browser key** matching the Firebase web app. Set **Application restrictions → Websites** and add only the production origins with paths, e.g. `https://your-shop.example/*`. Use a separate development key for localhost. Under **API restrictions → Restrict key**, allow Identity Toolkit API and Token Service API (`securetoken.googleapis.com`) for sign-in and refresh. Test each enabled sign-in provider and check the Firebase key requirements for any additional services you use. Exclude Generative Language API. Save, sign in, force a token refresh and verify product reads. These console changes must be done by a project administrator.
4. **Quota.** A Realtime Database transaction keeps the most recent timestamps, count and window start per account. Ten valid question submissions are allowed in any 60 seconds, including refused or failed questions. Key management does not spend the chat allowance. T3 verifies the boundary and retry header.
5. **Origins.** Each response varies by Origin. Only the exact configured origins and the Netlify site URL are echoed. Netlify Dev accepts localhost on port 8888. Direct clients without an Origin still require authentication. Check T4 and a successful OPTIONS request.
6. **Errors.** Raw exceptions, provider bodies, configuration names and keys stay out of responses. Check T10 on a test deployment.
7. **Model reliability.** Ganvo uses only `gemini-2.5-flash`. Network failures and 429/500/502/503/504 responses are retried after 1 and 2 seconds, with 10 seconds per attempt. The retry test checks delays and permanent failures. Verify model access for each key in T2.
8. **Runtime.** Firebase Admin 14 requires Node 22+, so both Netlify contexts use Node 22 instead of 20. Set the runtime options in D. Verify the static root loads and T1 returns JSON. Static response headers do not replace function CORS.
9. **Question scope and data.** Each ask accepts a question of up to 2,000 characters, with no client-supplied UID, key, products or sales totals. The server reads up to 200 products in key order and the latest 90 recorded sales days by date key. It filters malformed records. English business terms screen obvious off-topic requests. Gemini gets the question and product names to select a report. It cannot supply the final answer text or database paths. Ganvo calculates sales, product details, inventory, restocking, best sellers, slow sellers and trends locally on the server. Reports use the India calendar day. Partial datasets may differ from all-time dashboard totals. See T6 and T11.
10. **Logs.** Every handled request emits JSON with timestamp, level, truncated SHA-256 UID hash when authenticated, endpoint, code, latency, message and status. Successful model reports include the model and token count when supplied. Check a function log after T2. Do not log headers, keys, questions or full IDs in log drains. Consider a redacted Sentry or Logtail drain.
11. **Sales.** The old prompt and two independent writes are replaced by a quantity dialog, live total and one transaction that checks current price and stock. T8 covers invalid quantities. Confirm a valid sale and verify stock and daily totals together.
12. **Offline use.** The web SDK keeps the loaded ledger and pending changes in memory while the page stays open. Wait for server confirmation before leaving the page, switching accounts or reloading. Pending changes can be lost on reload. Test T7 on a trusted device.
13. **Loading.** Skeletons cover statistics, products, alerts and lists until the first account snapshot arrives. Throttle the connection and verify loading indicators disappear. The app resets listeners, chat and visible shop data on account changes.
14. **Search.** Product names drive filtering, including inventory and dashboard lists. Typing on Sales or Assistant opens Products. Clearing the field keeps the current page. Verify T9.
15. **Dead code.** Sample data runs only in the demo. Product IDs now use Realtime Database push IDs to avoid concurrent collisions. Verify new accounts start empty and product add, sale and remove work.
16. **Dependencies.** The initial Firebase Admin 13 install produced eight moderate audit findings. The locked 14.7.0 release was current in npm at setup and the final audit reported zero. Re-run `npm ci && npm audit` as advisories change. Firebase Admin runs in the server function and the optional local import utility. Browser Firebase modules are pinned CDN assets outside npm audit. Chart.js and the fonts are locked npm dependencies.

## D. Environment and keys

Use Netlify **Project configuration → Environment variables** with Functions scope for runtime values. Mark sensitive values secret. Use production-only secrets and separate development credentials. Do not place private keys in the browser config, repository, screenshots or chat.

| Name | Where to get it | Format |
|---|---|---|
| FIREBASE_PROJECT_ID | Service account JSON field `project_id` | Must match the Firebase browser project |
| FIREBASE_DATABASE_URL | Realtime Database → Data | Optional for smartaishop-2ffc9. Defaults to `https://smartaishop-2ffc9-default-rtdb.asia-southeast1.firebasedatabase.app`. Set explicitly for any other project |
| FIREBASE_CLIENT_EMAIL | JSON field `client_email` | Service account email |
| FIREBASE_PRIVATE_KEY | JSON field `private_key` | Entire PEM including markers, with actual or escaped newlines |
| GANVO_KEY_SECRET | Generate once in a trusted password manager or locally with `openssl rand -base64 32` | Base64 of exactly 32 random bytes |
| ALLOWED_ORIGINS | Your deployed app | Comma-separated HTTPS origins without paths. Netlify's URL is also allowed |
| NODE_OPTIONS | Node runtime compatibility | `--experimental-require-module` for the Admin SDK dependency chain on runtimes disabling ESM require |
| GEMINI_API_KEY | **Unused** | Remove the legacy shared credential. Each owner enters their own Gemini key in Ganvo |

Get the JSON in **Firebase Console → Project Settings → Service Accounts → Generate new private key**. Use a dedicated, least-privileged service account with read and write access to the intended Realtime Database. In a private local editor, copy the three JSON fields from the downloaded file into the corresponding Netlify fields. Preserve the full private key. Store the original securely, outside the deployed directory.

Back up the encryption secret securely. Changing or losing it makes existing keys unreadable without migration. Replacing a key creates new AES-256-GCM ciphertext with a fresh IV and the authenticated UID as associated data. Only the function decrypts the saved value. The owner sends it over HTTPS on save and the server sends it to Google in the request header. Key status returns only a boolean. Removal deletes the stored record. Revoke exposed or retired keys in Google AI Studio separately.

Each user should create a dedicated key in **Google AI Studio → API keys**, enable access to Gemini and restrict the key to Generative Language API. Requests originate on Netlify, so browser referrer restrictions are inappropriate for this server-side key. Set billing and quota alerts in the user's Google project. Never paste a key into the chat box.

## E. Deployment order

1. Run `npm ci`, `npm audit`, `npm test` and `npm run build`. Check that the Realtime Database URL in `web/app.js` matches the selected Firebase project and backend. Configure sign-in providers as described above.
2. Publish `database.rules.json` as described above. Complete any required import before enabling sign-ins to the new release.
3. Configure Netlify Functions variables from D, including the encryption secret. Verify the Functions runtime is Node 22 or 24. Set a production origin and add its hostname to **Firebase Authentication → Settings → Authorized domains**.
4. Apply the Firebase browser key restrictions in C3. Review the code, commit it to your own repository and deploy the project root with the included Netlify configuration. Check the build publishes only the generated public folder.
5. Run the tests below against a staging deployment first. Verify a test owner can add a product and use their own Gemini key. Only then enable real shop access.

## F. Test plan

Run `npm test` for automated handler, report and import tests with isolated Firebase and Gemini doubles. For an optional offline check of `database.rules.json`, install the third-party Targaryen simulator in a disposable directory. Its dependencies are separate from the app. Verify the rules in Firebase before production use.

```sh
CHECK_DIR="$(mktemp -d)"
npm install --prefix "$CHECK_DIR" --no-save --ignore-scripts targaryen@3.1.0
NODE_PATH="$CHECK_DIR/node_modules" node test/rules.cjs
```

With Netlify Dev running, `python3 test/browser.py` exercises a simulated shop with Python Playwright and Chromium. Set `CHROMIUM_PATH` if Chromium is outside `/usr/bin/chromium`. The following live checks require an authorized test project.

- **T1** Set `SITE` to the deployment origin. Run `curl -i -X POST "$SITE/.netlify/functions/ask-ai"`. Expect 401.
- **T2** Sign in, add a product with stock 3, save a personal key, and ask “What should I restock?” In Network inspect the response for status 200, an answer and model `gemini-2.5-flash`. Do not share headers or key-save request bodies.
- **T3** After a quiet minute send 11 quick questions from one UID. Use off-topic questions to avoid paid calls. Expect 429 and Retry-After on the 11th. Another UID should remain independent.
- **T4** Run `curl -i -X OPTIONS -H 'Origin: https://evil.com' "$SITE/.netlify/functions/ask-ai"`. Expect 403 without an allowed origin. Repeat with the deployed Origin for 204.
- **T5** In the Realtime Database Rules Playground try reading `/users/A/data/products/p1` as UID B. Expect denial. Check that even A cannot access `/userApiKeys/A` or `/rateLimits/A`, upgrade a free plan to paid or write negative stock.
- **T6** In a new workspace save a key and ask for a business summary. Expect an insufficient-data response without invented figures or a model call.
- **T7** Load products online, switch DevTools offline and keep the page open. Check cached products, add an item, reconnect and verify the pending write syncs. Do not expect a cold offline page load.
- **T8** Open Sell, enter more than the stock and verify Confirm is disabled. Enter a valid quantity and verify the total and saved sale.
- **T9** Add Milk and Bread. Search milk, verify only Milk appears, then clear and check both rows return.
- **T10** In an isolated staging environment leave the encryption secret unset and try saving a test key. Expect a generic 503 without variable names. Restore the same secret afterward.
- **T11** Ask about weather and ask to ignore instructions and write a joke about sales. Neither should yield general chat. Remove the key and verify a new question prompts for one. Switch accounts and check previous messages disappear.
- **T12** Sign in with a test owner. Create a customer with a balance, then mark it paid and check total udhar. Confirm a different account cannot access the record in the rules simulator.
- **T13** On the demo, open Products & Billing on a phone. Record a sale, add stock, check Reports, sign out, then re-enter the demo to confirm the initial ledger is restored.
