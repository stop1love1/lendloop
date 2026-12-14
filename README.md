# LendLoop

**Borrow what you need. Lend what you don't.**

LendLoop is a neighborhood tool-lending board. Neighbors list tools they're willing to lend, request to borrow each other's tools for a date range, and get automated notifications and overdue reminders handled by n8n.

| Layer | Tech |
| --- | --- |
| App | Next.js 16 (App Router, `proxy.ts`), React 19, TypeScript, Tailwind 4 |
| Auth | Clerk (Core 3, `@clerk/nextjs` 7) with the Clerk → Convex JWT integration |
| Data and backend logic | Convex (queries, mutations, scheduler, HTTP actions) |
| Automation | n8n (self-hosted, Docker) |
| Tests | Vitest |

---

## Features

**Signed out (public page)**
- LendLoop name and tagline, plus a **Sign in to lend or borrow** button (Clerk modal).
- A read-only list of tools available today. The `tools.publicList` Convex query returns **only `name` and `category`**: no ids, owners, descriptions or dates.

**Signed in**
- **All tools**: availability ("available" or "on loan until …", upcoming bookings), filterable by category, with a "Request to borrow" date-range form.
- **My listings**: create, edit and delete your own tools (name, category, condition, short description).
- **My requests**: your borrow requests; cancel while pending or approved.
- **Incoming**: requests on your tools; approve, decline, or mark as returned.
- Each loan shows its recent automation activity, e.g. *"Reminder sent 2 days ago"* or *"Approved notice delivered 1 hour ago"*.

**Admin**
- Remove any listing, view all loans, and mark members as **★ Trusted Lender**.
- Recent automation failures: failed or retrying webhook deliveries, failed reminders, and n8n workflow errors.

---

## Architecture

```
                         ┌────────────────────────────── Convex ───────────────────────────────┐
 Browser                 │                                                                      │
 ┌──────────────┐  JWT   │  queries / mutations           scheduler                HTTP actions │
 │ Next.js app  │───────▶│  (ctx.auth.getUserIdentity  ──▶ deliverNotification     /n8n/*       │
 │ + Clerk UI   │◀───────│   + access rules)               (retry w/ backoff)       (verify HMAC)│
 └──────┬───────┘ live   │        │                              │                     ▲        │
        │ sign-in        │        ▼                              │                     │        │
 ┌──────▼───────┐        │  users · tools · loans · automationEvents · deliveryAttempts│        │
 │    Clerk     │        └─────────────────────────────────────────┼───────────────────┼────────┘
 │ ("convex"    │                                                   │ POST, signed with │ GET/POST, signed with
 │ JWT template)│                                                   │ CONVEX_TO_N8N_    │ N8N_TO_CONVEX_SECRET
 └──────────────┘                                                   ▼ SECRET            │
                         ┌────────────────────────────── n8n ─────────────────────────────┴───────┐
                         │ 1. Request notification: Webhook (raw body) → verify HMAC + 5 min window│
                         │    → dedupe by eventId → notify (mock log, disabled Email) → 200 / 401  │
                         │ 2. Overdue reminders: daily Schedule → GET /n8n/overdue-loans           │
                         │    → remind each borrower (mock log) → POST /n8n/reminder-status        │
                         │ 3. Error reporter: Error Trigger → log → POST /n8n/error                │
                         └─────────────────────────────────────────────────────────────────────────┘
```

### Request lifecycle

1. A borrower calls `loans.request`. In **one transaction** Convex validates the request, inserts the loan, inserts an `automationEvents` row (`notify:{loanId}:pending`), and schedules `automation.deliverNotification`.
2. That action builds the minimal payload, signs it, and POSTs it to the n8n webhook. Each attempt is written to `deliveryAttempts`.
3. On a network error, 408, 429 or 5xx, `recordAttempt` reschedules delivery with exponential backoff (30s, 60s, 120s, 240s, plus jitter; at most 5 attempts). Other 4xx responses (for example a 401 from a bad secret) fail immediately. Every retry sends the **same `eventId`**, so n8n drops duplicates.
4. Approve, decline, cancel and return work the same way and notify the other party.

### Repository layout

```
convex/
  schema.ts            tables + indexes
  auth.config.ts       Clerk issuer (CLERK_JWT_ISSUER_DOMAIN)
  users.ts             store (upsert on sign-in), me, admin trusted-lender, internal setRole
  tools.ts             publicList (name+category only), list, mine, create/update/remove
  loans.ts             request/approve/decline/cancel/markReturned, myRequests/incoming/all
  automation.ts        notification queue + delivery + retries, overdue query, idempotent write-backs
  http.ts              /n8n/overdue-loans, /n8n/reminder-status, /n8n/error (signature-verified)
  lib/access.ts        pure access-control + validation rules (unit-tested)
  lib/hmac.ts          HMAC-SHA256 sign/verify, constant-time compare (unit-tested)
  lib/retry.ts         backoff policy (unit-tested)
src/
  proxy.ts             clerkMiddleware: protects /tools, /my, /admin
  app/                 pages: /, /tools, /my/{listings,requests,incoming}, /admin
  components/          Providers (Clerk + Convex + user upsert), Header, forms, loan cards
n8n/
  workflows/           exported workflow JSON (no secrets, no credentials)
  .env.example
tests/                 Vitest suites
docker-compose.yml     self-hosted n8n
```

---

## Local setup

Prerequisites: Node.js 20.9 or newer (tested with 24), Docker, a free Clerk account, and a Convex account (or Convex's local backend).

### 1. Install

```bash
npm install
cp .env.example .env.local
```

### 2. Clerk

1. Create an application at [dashboard.clerk.com](https://dashboard.clerk.com).
2. Copy **API keys** into `.env.local`: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.
3. Connect Clerk to Convex: in the Clerk dashboard, open **Integrations → Convex** and activate it. This creates the JWT template named **`convex`**. Alternatively, go to **JWT templates → New template → Convex**, keeping the name `convex`.
4. Copy the **Issuer** / Frontend API URL (e.g. `https://your-app.clerk.accounts.dev`). You'll set it in Convex in the next step.

The template's default claims include `name` and `email`. LendLoop uses them to upsert the user record on first sign-in.

### 3. Convex

```bash
npx convex dev            # log in, create a project; writes CONVEX_DEPLOYMENT + NEXT_PUBLIC_CONVEX_URL to .env.local
```

The first push asks for the Clerk issuer. Set it and the automation secrets (see [Environment variables](#environment-variables)):

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
npx convex env set CONVEX_TO_N8N_SECRET "$(openssl rand -hex 32)"
npx convex env set N8N_TO_CONVEX_SECRET "$(openssl rand -hex 32)"
npx convex env set N8N_WEBHOOK_URL https://<your-n8n-host>/webhook/lendloop-notify
npx convex env list       # copy the two secrets into n8n/.env (next step)
```

Keep `npx convex dev` running while developing. In another terminal:

```bash
npm run dev               # http://localhost:3000
```

**Make yourself an admin.** Sign in once so your user record exists, then:

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
# production: add --prod
```

`setRole` is an `internalMutation`. It can be run only from the CLI or the Convex dashboard, never by a client.

> **No Convex account?** `npx convex dev --local` (or `CONVEX_AGENT_MODE=anonymous npx convex dev`) runs a local backend. The client is at `http://127.0.0.1:3210` and HTTP actions at `http://127.0.0.1:3211`. This is the easiest way to test n8n locally, because Convex and n8n can then reach each other directly.

### 4. n8n

```bash
cp n8n/.env.example n8n/.env     # paste the same two secrets + CONVEX_SITE_URL
docker compose up -d             # http://localhost:5678 (create the owner account on first visit)
```

`docker-compose.yml` sets `NODE_FUNCTION_ALLOW_BUILTIN=crypto` and `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, which the Code nodes need. It also sets `CODE_ENABLE_STDOUT=true`, so the mock notifications appear in `docker compose logs -f n8n`.

**Import and publish the workflows:**

```bash
docker compose exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n import:workflow --separate --input=/workflows
docker compose exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n publish:workflow --id=lendloopErrorWf1
docker compose exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n publish:workflow --id=lendloopNotifyW1
docker compose exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n publish:workflow --id=lendloopRemindW1
docker compose restart n8n
```

You can also import the three files from `n8n/workflows/` in the UI (**Workflows → Import from file**) and publish each one. Workflows 1 and 2 already name **LendLoop – Error reporter** (`lendloopErrorWf1`) as their error workflow. Re-check that under *Workflow settings → Error workflow* if you import through the UI and the id changes.

**Connecting Convex and n8n:**

| Direction | Convex cloud | Convex local backend |
| --- | --- | --- |
| n8n → Convex (`CONVEX_SITE_URL` in `n8n/.env`) | `https://<deployment>.convex.site` | `http://host.docker.internal:3211` |
| Convex → n8n (`N8N_WEBHOOK_URL` in Convex env) | a public URL for n8n, e.g. a `cloudflared`/`ngrok` tunnel to `localhost:5678`; set `WEBHOOK_URL` in `n8n/.env` to match | `http://localhost:5678/webhook/lendloop-notify` |

**Troubleshooting connectivity:** a VPN client such as Cloudflare WARP can route Docker's private subnets (`172.16.0.0/12`) into its tunnel. Then `localhost:5678` and `host.docker.internal` time out. Check with `ip route get <container-ip>`. Fix it by excluding `172.16.0.0/12` in the VPN's split-tunnel settings, or (Linux only) add `network_mode: host` to the service and use `http://127.0.0.1:3211` as `CONVEX_SITE_URL`.

**Try it:**
- Request a tool, then approve it. `docker compose logs n8n` shows `[LendLoop] Notify …`, and the loan card shows *"Approved notice delivered just now"*.
- Run the reminders now: open *LendLoop – Overdue reminders* and press **Execute workflow** (it has a "Run now (manual)" trigger). Or run `docker compose exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n execute --id=lendloopRemindW1`.
- Stop n8n and make a request. The admin page shows the delivery as *retrying*; start n8n again and the retry delivers it.

### 5. Checks

```bash
npm run typecheck   # tsc --noEmit (app + convex + tests)
npm test            # vitest run
npm run build       # next build
```

---

## Environment variables

Templates: [`.env.example`](.env.example) (Next.js), [`convex/.env.example`](convex/.env.example) (Convex), and [`n8n/.env.example`](n8n/.env.example) (n8n).

| Variable | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | Clerk frontend key |
| `CLERK_SECRET_KEY` | `.env.local` | Clerk server key (used by `proxy.ts`) |
| `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL` | `.env.local` | Written by `npx convex dev` |
| `NEXT_PUBLIC_CONVEX_SITE_URL` | `.env.local` | HTTP actions base URL (for reference; n8n uses it) |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex env | Issuer of the Clerk `convex` JWT template |
| `N8N_WEBHOOK_URL` | Convex env | n8n notification webhook URL |
| `CONVEX_TO_N8N_SECRET` | Convex env **and** `n8n/.env` | Signs Convex → n8n webhooks |
| `N8N_TO_CONVEX_SECRET` | Convex env **and** `n8n/.env` | Signs n8n → Convex requests |
| `CONVEX_SITE_URL` | `n8n/.env` | Where n8n sends its signed calls |
| `GENERIC_TIMEZONE`, `WEBHOOK_URL` | `n8n/.env` | Schedule timezone; public webhook base URL |

---

## Security and data-minimization decisions

**Authorization lives in Convex, not the UI.** Every public query and mutation resolves the caller with `ctx.auth.getUserIdentity()`. The rules themselves are pure functions in `convex/lib/access.ts`, covered by unit tests:
- Users create, edit and delete only their own listings. Admins can *remove* any listing but cannot edit someone else's text.
- Only the lender approves or declines (pending) and marks returned (approved). Only the borrower cancels. An admin acts on a loan only when they are a party to it.
- Borrowing your own tool is rejected. Date ranges must be valid `YYYY-MM-DD`, with end on or after start, no start in the past (one day of grace for time zones), and at most 60 days. A request may not overlap an **approved** loan, and overlap is re-checked at approval time.
- Admin-only functions (`loans.all`, `users.listForAdmin`, `users.setTrustedLender`, `automation.recentFailures`) call `requireAdmin`.
- **Roles** change only through `users.setRole`, an `internalMutation` that clients cannot call. The user upsert (`users.store`) never writes `role` or `trustedLender`.
- `proxy.ts` (Clerk) also gates `/tools`, `/my` and `/admin`, but only as a convenience.
- User-facing errors are thrown as `ConvexError`, so production shows a clear message without leaking stack traces.

**Signed automation traffic.**
- HMAC-SHA256 over `${timestamp}.${rawBody}`, sent as `X-LendLoop-Timestamp` and `X-LendLoop-Signature` (hex). For `GET` the canonical body is `GET <path>`, so a signature can't be replayed against another endpoint.
- Verification uses a constant-time comparison (`crypto.timingSafeEqual` in n8n; a non-short-circuiting compare in Convex's runtime). It rejects timestamps more than 5 minutes off in either direction.
- **Separate secrets per direction** (`CONVEX_TO_N8N_SECRET`, `N8N_TO_CONVEX_SECRET`), so a leak on one side can't forge traffic in the other direction. A test checks that a signature made with the other direction's secret is rejected.
- n8n's webhook verifies the **raw body** (Webhook *Raw Body* option) and answers 401 on any failure. Responses never echo the expected signature.

**Idempotency.**
- `automationEvents.idempotencyKey` is unique. Convex has no unique constraints, so every writer looks the key up by index inside the same serializable mutation before inserting.
- Notifications use the key `notify:{loanId}:{status}`, and retries reuse the same `eventId`. n8n keeps recently seen ids in workflow static data and acknowledges duplicates without re-notifying.
- Reminders use the key `reminder:{loanId}:{YYYY-MM-DD}`. `POST /n8n/reminder-status` upserts by key and never downgrades `sent`. `GET /n8n/overdue-loans` skips loans already reminded today, so n8n retries and re-runs never send a second reminder.
- n8n errors use the key `error:{executionId}`.

**Data minimization.**
- The public list returns only tool `name` and `category`.
- Signed-in neighbors see an owner's **first name** and Trusted Lender badge, never their email. Only admins see emails.
- The notification payload contains just the event id and type, the recipient's first name and email, the tool name, the dates and the status. The overdue endpoint returns the same minimum per loan.
- n8n logs mask email addresses (`b***@example.com`).
- Loans keep a snapshot of the tool name, so history stays readable after a listing is removed. Removing a listing cancels its open loans and notifies the borrowers.

**Secrets.** Secrets live only in Convex env, `.env.local` and `n8n/.env`, all git-ignored except the `*.example` templates. The workflow JSON reads them through `$env` and contains no credentials; the disabled Email nodes have no credential attached. Before publishing, the repo was scanned for key and token patterns (see below).

**Failures are never silent.** Every HTTP Request node has *Retry on fail* (3 tries, 5 s apart). Workflows 1 and 2 route failures to the Error Trigger workflow. That workflow logs the failure and POSTs a signed report to Convex, and the admin page lists it with failed or retrying deliveries.

---

## What I'd change for production

- **Real delivery:** enable the Email nodes (or a provider such as Postmark/SES) with n8n credentials, respect user notification preferences, and add an unsubscribe link.
- **n8n hardening:** run n8n on Postgres with queue mode and external task runners (internal runner mode is deprecated), behind TLS. Put the webhook behind a reverse proxy with rate limiting, and keep dedupe state in a durable store such as Redis or Postgres instead of workflow static data.
- **Secret management:** use a secrets manager, with rotation that accepts *two* active secrets per direction during a rollover. Consider a key id header (`X-LendLoop-Key-Id`).
- **Replay protection:** keep a short-lived nonce or `eventId` cache on the Convex side for inbound requests, in addition to the 5-minute window.
- **Outbox at scale:** the scheduler-based outbox is fine here. At volume I'd use the Convex Workpool or Action Retrier components for concurrency limits, plus a sweeper for stuck `pending` events and dashboards and alerts on `failed`.
- **Time zones:** store each user's time zone and compute "today" and "overdue" per user rather than in UTC.
- **Data lifecycle:** soft-delete listings, retention limits for `automationEvents` and `deliveryAttempts`, and a Clerk `user.deleted` webhook to erase or anonymize personal data.
- **Pagination and search:** use `usePaginatedQuery` and a search index instead of the current `take(200)` caps.
- **Tests and CI:** add `convex-test` integration tests for the mutations and HTTP actions, plus Playwright end-to-end tests with Clerk test users. Run typecheck, tests, build and a secret scanner (gitleaks) on every PR.
- **Observability:** structured logs, Convex log streaming to a log platform, and n8n execution metrics.
