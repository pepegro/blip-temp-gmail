# Blip — Temp Gmail & Permanent Email (Next.js site + API)

**Live site:** https://blip-temp-gmail.vercel.app — **GitHub:** https://github.com/pepegro/blip-temp-gmail

Full-stack Blip: a Next.js 16 website with the complete Blip inbox UI plus its **own API** (Next.js route handlers at `app/api/[[...path]]/route.js`). Deploy the whole folder to Vercel as one project.

The UI reuses the existing Blip look and components (`public/app.css`, `public/web/view-inbox.js`, `view-detail.js`, `icons.js`, `util.js`, `otp.js`, bundled fonts and DOMPurify). Only new features were added: nav tabs, permanent-email search, Generate new, 24h auto-delete, welcome cards.

## Features

- **Own-API generation + Supabase storage.** The Blip API generates the inbox name (letters + numbers only, `lib/generate.js`), creates the inbox record, and stores everything in your **Supabase** database (`blip_kv` table). No third party generates or stores your inboxes; Gmail is only the mail transport that delivers to the `@gmail.com` address.
- **Temp Mail — free, real `@gmail.com`.**
  - First visit reserves a complete Gmail address (`base+tag@gmail.com`, letters and numbers on both sides of the required `+`).
  - **Generate new** replaces the **whole** address (new base + new tag) and starts a new empty inbox.
  - Each address has its own inbox; every visitor gets their own unique address (per-browser `X-Blip-User` id). The temp inbox is stable across reloads.
  - **Messages are kept for 24 hours only**, then deleted automatically; the inbox record expires too.
  - Sign-up codes are extracted automatically with a one-click **Copy code**.
- **Permanent Email — $1, real `@gmail.com` (nav tab).**
  - **Permanent Email** tab opens a welcome card with **Generate permanent email**.
  - Creates a permanent `@gmail.com` address (letters + numbers name) with its own inbox. Unlike temp mail, its messages are **never auto-deleted**.
  - **$1 one-time**, shown as a UPI QR panel; an admin approves the payment (`POST /api/admin/payments/approve`) and it is marked paid.
  - `Generate another` creates more permanent addresses; Copy email / refresh / code panel work as usual.
- **Search box in the navbar.** Type any permanent email address and press **Open inbox** / Enter — the site loads that inbox (messages, codes, detail) on the same page, from any browser. Unknown/invalid addresses show a clear error. The last permanent address you opened is remembered per browser.
- **Instant switching.** Temp ↔ Permanent tabs switch immediately from a cached inbox with a spinner while the other loads in the background — no flicker, no full reload.
- **Settings sheet** — switch Temp Mail / Permanent Email, persisted preferences (auto-refresh 5s, desktop notifications, auto-copy new codes), and the list of permanent inboxes you generated in this browser.
- **Privacy** — email HTML is sanitized with DOMPurify plus an inert-DOM pass; remote images are blocked. Both inbox types use real `@gmail.com` addresses delivered through Gmail.

## Project layout

```
blip-web/
├─ app/
│  ├─ layout.js / page.js        Next.js App Router shell of the Blip UI
│  ├─ ClientBoot.js              loads DOMPurify + the UI module on the client
│  ├─ globals.css
│  └─ api/[[...path]]/route.js   Blip API (GET/POST/OPTIONS) as a Vercel function
├─ lib/
│  ├─ generate.js                Own name generation (letters + numbers only)
│  └─ server/
│     ├─ core.js                 Inboxes, messages, 24h retention, permanent lookup, payments, provider calls
│     ├─ providers.js            Emailnator + temp-mail.io clients
│     ├─ otp.js / util.js        OTP extraction, helpers
│     ├─ http.js                 Routing + CORS for the API
│     ├─ kv.js                   Storage selection: Supabase → Upstash → GitHub → local file
│     └─ supabase-kv.js          Supabase (PostgREST) KV adapter
├─ supabase/schema.sql           blip_kv table + RLS policies (run in the SQL Editor)
├─ scripts/apply-schema.mjs      Apply the schema with psql/pg
├─ public/
│  ├─ app.css                    Existing Blip styles + new nav/search/welcome/pay styles
│  ├─ web/                       main.js, view-inbox.js, view-detail.js, icons.js, util.js, otp.js
│  ├─ fonts/ vendor/ icons/
├─ test/unit.mjs                 API unit tests (node test/unit.mjs)
├─ vercel.json                   Next.js framework preset, region sin1, 60s maxDuration for the API
└─ .env.example
```

## API (served by the same Next.js app)

All JSON. Requests may include `X-Blip-User: <8–64 chars [A-Za-z0-9_-]>`; if missing the server issues one and returns it as `uid`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Service check |
| GET | `/api/bootstrap?permanent=<email>` | Create-or-return the visitor's temp Gmail inbox (polled) and, optionally, a permanent inbox by email |
| POST | `/api/temp/generate` | Replace the visitor's temp Gmail with a brand-new complete address |
| GET/POST | `/api/temp`, `/api/temp/poll` | Poll the current temp inbox (notifies/purges expired mail) |
| POST | `/api/temp/message` | `{ messageId }` — fetch a Gmail message body + OTP |
| POST | `/api/temp/read` | `{ messageId }` — mark read |
| POST | `/api/permanent/generate` | Create a new permanent `@gmail.com` inbox for the visitor (+ a pending $1 UPI payment) |
| GET | `/api/permanent?email=<email>` | Open/poll a permanent inbox by its address |
| POST | `/api/permanent/poll` | `{ email }` — refresh a permanent inbox |
| POST | `/api/permanent/read` | `{ email, messageId }` — mark read |
| POST | `/api/payments/create` | `{ email }` — create a pending $1 UPI payment for a permanent inbox |
| GET | `/api/payments?email=<email>` | List payments for an address (or the visitor's) |
| POST | `/api/admin/payments/approve` | `{ id }` + header `X-Blip-Admin: <BLIP_ADMIN_TOKEN>` — mark a payment paid |

Error format: `{ "error": { "message": "...", "code": "rate_limit|unavailable|not_found|invalid_email|..." } }` with a matching HTTP status (400, 404, 410, 429, 502, 503, 504…).

## Local development

```bash
cd blip-web
npm install
npm run dev        # http://localhost:3000
# or a production build
npm run build && npm start   # http://localhost:3030
npm test           # API unit tests (13)
```

Locally, set `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (or leave them unset to use the git-ignored `blip-web/.data/kv.json` file). Apply the schema once with `node scripts/apply-schema.mjs` (needs `DATABASE_URL`) or by pasting `supabase/schema.sql` into the Supabase SQL Editor.

## Deploy on Vercel

1. **Import the project.** Push this repo to GitHub/GitLab or run the CLI from `blip-web`:
   ```bash
   npm i -g vercel
   vercel login
   vercel            # preview deployment
   vercel --prod     # production
   ```
   `vercel.json` already selects the Next.js preset, region `sin1` (close to Emailnator), and `maxDuration: 60` for the API function. No build settings need changing — Vercel detects Next.js, `npm run build` produces the static page and the `/api/[[...path]]` serverless function.

2. **Connect durable storage (required for real use).** Vercel functions do not share a persistent filesystem. Pick one of:
   - **Supabase** (what this deployment uses) — set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (a `sb_publishable_…`/`sb_secret_…` key) in the project's environment variables, and run `supabase/schema.sql` once in the Supabase SQL Editor (or `node scripts/apply-schema.mjs`). The API persists inboxes, messages and payments in the `blip_kv` table.
   - **Upstash for Redis / Vercel KV** — connect one from the Vercel dashboard; it injects `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or the `KV_REST_API_*` pair).
   - **GitHub-backed JSON store** — set `GITHUB_DATA_TOKEN` + `GITHUB_DATA_REPO=<owner>/<repo>`.

   `lib/server/kv.js` picks the first configured store (Supabase → Upstash → GitHub → `/tmp` as a last resort). Redeploy after adding variables. The current production deployment uses Supabase, which is what makes permanent inboxes searchable across visitors and serverless instances.

3. **Open the deployed URL**, allow notifications if you want desktop alerts, and use Temp Mail / Permanent Email from the navbar.

### Optional: use a separate Cloudflare Worker API

The same API also ships as a Cloudflare Worker in `../blip-api`. If you deploy that worker, set this project's environment variable `NEXT_PUBLIC_BLIP_API_BASE=https://blip-api.<your-subdomain>.workers.dev` in Vercel and redeploy — the browser UI then calls the worker instead of `/api`. Leave it empty to use the built-in Vercel API.

## Limits & notes

- Emailnator rate-limits new Gmail addresses; **Generate new** requests a fresh base every time, so if it responds 429 the UI shows a clear error and keeps the previous address working. **Use Generate sparingly.**
- Gmail addresses last 24h and their messages are auto-deleted after 24h (as requested). Temp mail is public at Emailnator upstream; don't use it for sensitive accounts.
- Permanent email addresses are private temp-mail.io inboxes on a non-Gmail domain (temp-mail.io does not offer plain Gmail inboxes). Messages are retained in the site's storage until you delete them; mail at the upstream provider is still subject to that provider's retention.
- Open permanent inboxes are reachable by anyone who knows the exact address, by design (search).

## Tests

- `node test/unit.mjs` — 13 API tests (bootstrap, Generate new replacing the address, 24h auto-delete + expiry, permanent inbox + search, per-user isolation, rate-limit mapping, CORS/health).
- Browser E2E (run locally against `npm start`, not included in the repo): 21 UI/feature checks, 20 responsive layout checks (1280 / 900 / 560 / 400 px), and 26 live-mail checks covering FormSubmit activation + OTP delivery to both a temp Gmail and a permanent inbox, search from another visitor, and 24h temp deletion vs permanent retention.
