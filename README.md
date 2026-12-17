# Anonymous Message Portal

A Cloudflare Workers + D1 application for anonymous message submission with administrator-controlled release. No Supabase, no Vercel.

## Included

- Public sender form with the seven fixed categories.
- Public recipient picker; senders do not need accounts.
- Pending-only moderation queue; recipients can only query released messages.
- Recipient and admin authentication using PBKDF2 password hashes and HttpOnly session cookies.
- Admin individual release, release-all confirmation, hold, Trash, restore, permanent delete.
- Category counts, sender/message search, recipient management, activity log.
- Recipient inbox refreshes every 12 seconds for near-real-time delivery.
- D1 migration and setup endpoint for the first administrator.

## Important deployment note

This repository is deployable, but it is not online until you create/configure your Cloudflare resources and deploy it. Never share your Cloudflare API token, setup token, admin password, or recipient passwords in chat.

## Requirements

- Node.js 20+
- A Cloudflare account
- Wrangler CLI (installed through `npm install`)

## 1. Install

```bash
npm install
```

## 2. Create D1 database

```bash
npx wrangler d1 create anonymous-portal
```

Copy the returned `database_id` into `wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`.

## 3. Configure secrets

Create a long random setup token and a separate rate-limit hashing secret. Do not commit either value.

```bash
npx wrangler secret put SETUP_TOKEN
npx wrangler secret put RATE_HASH_SECRET
```

Optional Turnstile:
1. Create a Turnstile widget in Cloudflare.
2. Set `TURNSTILE_SITE_KEY` in `wrangler.toml`.
3. Add the private key as a Worker secret:

```bash
npx wrangler secret put TURNSTILE_SECRET_KEY
```

The public form needs a Turnstile widget integration before enforcing Turnstile challenges. Until then, leave `TURNSTILE_SECRET_KEY` unset. The backend verifies Turnstile only when a secret is configured.

## 4. Apply database migration

```bash
npm run db:remote
```

For local development:

```bash
npm run db:local
```

## 5. Create the first administrator

Start local server:

```bash
npm run dev
```

Send a POST request to `/api/setup/admin` with JSON:

```json
{
  "setupToken": "YOUR_SETUP_TOKEN",
  "name": "Portal Administrator",
  "username": "admin",
  "password": "Use-a-unique-password-at-least-12-chars"
}
```

For example, using curl:

```bash
curl -X POST http://localhost:8787/api/setup/admin \
  -H "content-type: application/json" \
  -d '{"setupToken":"YOUR_SETUP_TOKEN","name":"Portal Administrator","username":"admin","password":"Use-a-unique-password-at-least-12-chars"}'
```

The setup endpoint refuses to create a second administrator once one exists. For remote setup, replace the local URL with your deployed Worker URL and send the setup token privately. After creating the administrator, rotate/remove `SETUP_TOKEN` from Worker secrets if you do not need it anymore.

## 6. Run locally

```bash
npm run dev
```

Open the local URL Wrangler prints. The local D1 database must have migrations applied.

## 7. Deploy

```bash
npm run deploy
```

Workers Static Assets serves the frontend from `public/`; `/api/*` is handled by the Worker. Connect the GitHub repository in Cloudflare if you want Git-based deployment, or deploy from your terminal with Wrangler.

## API outline

### Public
- `GET /api/recipients` — active recipient IDs and display names only.
- `POST /api/messages` — submit a message. Response deliberately contains no message ID or moderation status.
- `POST /api/login` — recipient/admin login.
- `POST /api/logout`
- `GET /api/me`

### Recipient
- `GET /api/inbox` — only the signed-in recipient's released messages; sender fields are not selected.

### Admin
- `GET /api/admin/summary`
- `GET /api/admin/messages?status=pending|released|trash|all&category=&q=`
- `POST /api/admin/messages/:id/release`
- `POST /api/admin/messages/:id/hold`
- `POST /api/admin/messages/:id/trash`
- `POST /api/admin/messages/:id/restore`
- `POST /api/admin/messages/:id/permanent-delete`
- `POST /api/admin/release-all` with `{ "confirm": "RELEASE_ALL" }`
- `GET /api/admin/recipients`
- `POST /api/admin/recipients`
- `PATCH /api/admin/recipients/:id`
- `GET /api/admin/logs`

## Architecture and security notes

- Recipient queries are scoped by the authenticated recipient ID in SQL. Pending and Trash rows are excluded at the database query.
- Recipient response selects only `id`, `message_content`, and `released_at`; sender identity is never returned.
- Admin actions require an authenticated admin role and valid message state.
- Passwords are PBKDF2-HMAC-SHA256 hashes with per-user random salts.
- Sessions use random bearer tokens stored by hash in D1 and HttpOnly, Secure, SameSite=Lax cookies.
- Message content is rendered as escaped text, not HTML.
- Public submissions are limited to 8 per IP-derived fingerprint per hour. This is a basic application-level control, not a substitute for Cloudflare edge rate limiting/WAF.
- Real-time delivery uses 12-second authenticated inbox polling. It does not broadcast messages or sender identity. A Durable Object/WebSocket push channel can be added later if needed.
- Admin message content is immutable through the API; no edit endpoint exists.

## Before production

1. Add Cloudflare Turnstile widget markup/client token generation to the sender form if using Turnstile.
2. Configure Cloudflare edge rate limiting/WAF rules.
3. Use a custom domain with HTTPS.
4. Review account recovery and admin password rotation procedures.
5. Add automated integration tests and perform a security review.
6. Consider session cleanup and submission-limit cleanup jobs as usage grows.
7. Verify current Cloudflare plan limits/pricing before deployment. Free-tier quotas and product limits can change.

## Budget

The project is designed to start with Cloudflare free-tier resources where available. This is not a guarantee that every usage level is free or that uptime is unlimited. D1/Workers quotas, paid add-ons, domain registration, and usage growth may create costs. Do not enable paid plans unless you have reviewed the current pricing and explicitly choose to do so.