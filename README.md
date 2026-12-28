# Blip — Temp Gmail & Permanent Email (Next.js site + API)

**Live site:** https://blip-temp-gmail.vercel.app — **GitHub:** https://github.com/pepegro/blip-temp-gmail

Full-stack Blip: a Next.js 16 website with the complete Blip inbox UI plus its **own API** (Next.js route handlers at `app/api/[[...path]]/route.js`). Deploy the whole folder to Vercel as one project.

The UI reuses the existing Blip look and components (`public/app.css`, `public/web/view-inbox.js`, `view-detail.js`, `icons.js`, `util.js`, `otp.js`, bundled fonts and DOMPurify). Only new features were added: nav tabs, permanent-email search, Generate new, 24h auto-delete, welcome cards.

## Features

- **Temp Mail (real `@gmail.com`)**
  - First visit reserves a complete Gmail address via Emailnator (`base+tag@gmail.com`, letters and numbers only on both sides of the required `+`).
  - **Generate new** replaces the **whole** address (new base + new tag, e.g. `reynsia7+wwyar@gmail.com` → `wipetmp+oa5kl@gmail.com`) and starts a new empty inbox.
  - Each address has its own inbox; every visitor gets their own unique Gmail address (requests carry a per-browser `X-Blip-User` id).
  - **Messages are kept for 24 hours only.** Temp mail older than 24h is deleted automatically on the next read/poll, and the inbox itself expires after 24h (the stored record is auto-removed from storage too).
  - The fixed `@gmail.com` suffix is still shown as a separate locked element.
  - Sign-up codes are extracted automatically (subject/body, plain or HTML) with a one-click **Copy code**.
- **Permanent Email (nav tab)**
  - **Permanent Email** tab in the navbar opens a welcome card with **Generate permanent email**.
  - Creates a private, token-protected address on a non-Gmail temp domain with its own inbox. Unlike temp mail, its messages are **not** auto-deleted.
  - Copy email, refresh, code panel and `Generate permanent` (creates another permanent address) work like the rest of Blip.
- **Search box in the navbar**
  - Type any permanent email address and press **Open inbox** / Enter — the site loads that permanent inbox (messages, codes, detail view) on the same page. It works from any browser, not only the one that created the address.
  - Unknown or invalid addresses show a clear error toast.
  - The last permanent address you opened is remembered per browser and reopened on your next visit.
- **Settings sheet** — switch Temp Mail / Permanent Email, persisted preferences (auto-refresh 5s, desktop notifications, auto-copy new codes), and the list of permanent inboxes you generated in this browser.
- **Privacy** — temp Gmail addresses come from Emailnator's public Gmail pool upstream (anyone who knows the address can read it there); permanent email uses a private non-Gmail domain and is only reachable by knowing its address. Email HTML is sanitized with DOMPurify plus an inert-DOM pass; remote images are blocked.

## Project layout

```
blip-web/
├─ app/
│  ├─ layout.js / page.js        Next.js App Router shell of the Blip UI
│  ├─ ClientBoot.js              loads DOMPurify + the UI module on the client
│  ├─ globals.css
│  └─ api/[[...path]]/route.js   Blip API (GET/POST/OPTIONS) as a Vercel function
├─ lib/server/
│  ├─ core.js                    Inboxes, messages, 24h retention, permanent lookup, provider calls
│  ├─ providers.js               Emailnator + temp-mail.io clients
│  ├─ otp.js / util.js           OTP extraction, helpers
│  ├─ http.js                    Routing + CORS for the API
│  └─ kv.js                      Storage: Upstash Redis / Vercel KV REST, else local JSON file
├─ public/
│  ├─ app.css                    Existing Blip styles + new nav/search/welcome styles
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
| POST | `/api/permanent/generate` | Create a new permanent private inbox for the visitor |
| GET | `/api/permanent?email=<email>` | Open/poll a permanent inbox by its address |
| POST | `/api/permanent/poll` | `{ email }` — refresh a permanent inbox |
| POST | `/api/permanent/read` | `{ email, messageId }` — mark read |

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

Locally data is stored in `blip-web/.data/kv.json` (git-ignored).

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
   - **Upstash for Redis / Vercel KV** — in the Vercel dashboard open **Storage / Marketplace → Upstash for Redis** (or **Vercel KV**) and connect a database to this project. Vercel injects `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` + `KV_REST_API_TOKEN`).
   - **GitHub-backed JSON store** — set `GITHUB_DATA_TOKEN` (a token with contents read/write on a private data repo) and `GITHUB_DATA_REPO=<owner>/<repo>` in the project's environment variables. No extra service needed; the API persists its KV document as `kv.json` in that repo.

   `lib/server/kv.js` picks whichever is configured (Upstash first, then GitHub, then `/tmp` only as a last resort). Redeploy after adding variables.

   The current production deployment (`blip-temp-gmail`) uses the GitHub-backed store with the private data repository `pepegro/blip-data` (`GITHUB_DATA_TOKEN` + `GITHUB_DATA_REPO` set in the Vercel project). That is what makes permanent inboxes searchable across visitors and serverless instances. For higher traffic, switch to Upstash Redis by connecting it in the Vercel dashboard — no code changes needed.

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
