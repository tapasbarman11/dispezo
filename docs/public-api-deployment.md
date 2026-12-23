# Public API deployment

## Coolify on Hetzner

Deploy Dispezo as an application from the repository root using its `Dockerfile`; expose container port `3000` through the existing HTTPS domain. Deploy the Nauncely backend as a separate application from the same repository with `/backend` as its build context; expose port `4000`.

The Dispezo public API uses the existing dedicated Dispezo PostgreSQL database, separate from Nauncely's database. Point the Dispezo staging URL and the eventual production API URL to this same database. Keep the Dispezo `ENCRYPTION_KEY` identical across both URLs because connected Meta access tokens are encrypted in this database. Do not run more than one webhook dispatcher unless you intend both environments to serve the same queue; row locking prevents duplicate claims, but one scheduled dispatcher is sufficient.

Set each application's environment variables in Coolify's encrypted settings. Do not commit `.env` files or credentials. Configure all existing Dispezo Google, NextAuth, Meta, database, and token-encryption values along with the new values below. Configure Nauncely's existing database/CORS settings and the four integration values in its backend setup guide.

## Database release

Back up the Dispezo PostgreSQL database used by both Dispezo URLs. The repository did not previously keep a migration for the live Meta/WhatsApp tables, so this release adds a separate additive migration for only the `public_api_*` tables:

After deploying the API branch to staging, open its Coolify terminal and run:

```sh
npm run migrate:public-api
```

Apply the migration in staging before creating or using public API keys and webhooks. It does not alter `whatsapp_accounts`, the Meta app/webhook registration, WABA configuration, or the existing `coexistence_enabled` value.

Run this as a reviewed one-off release step against the Dispezo database after taking a backup. The command reads `DATABASE_URL` from the deployed container and wraps the additive migration in a transaction. The application does not run schema migrations automatically at startup.

## Runtime configuration

Keep these values in the hosting provider's encrypted environment settings:

- `DATABASE_URL` — existing PostgreSQL connection string.
- `ENCRYPTION_KEY` — existing key used to encrypt the connected Meta access token; keep it stable. The new webhook secrets use a separate AES-GCM key derived from this value.
- `CRON_SECRET` — a random secret of at least 32 bytes for the webhook delivery worker.
- `META_APP_SECRET` — the secret for the existing Meta app, used to verify `X-Hub-Signature-256` on Meta event notifications.
- Existing `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEXTAUTH_SECRET`, and `META_VERIFY_TOKEN` values.

After deployment, an organization owner creates a key and webhook under **Settings → API & Webhooks**. Copy each secret into the consuming server's secret manager. Dispezo never displays either full secret again.

## Schedule webhook delivery

Create a Coolify scheduled task to run this request every minute. Make `DISPEZO_BASE_URL` and `CRON_SECRET` available to that task as server-side environment values; do not expose the cron secret to a browser.

```sh
curl -X POST "$DISPEZO_BASE_URL/api/v1/webhooks/dispatch" \
  -H "Authorization: Bearer $CRON_SECRET"
```

The worker claims rows with `FOR UPDATE SKIP LOCKED`, so overlapping scheduler calls do not deliver the same pending row concurrently. It sends at most ten deliveries per invocation.

## Meta and coexistence

The public API uses the connected WhatsApp account for the authenticated Dispezo organization. It decrypts that account's existing Meta access token only on the server and sends through the same WABA and phone-number ID. No Meta Tech Provider, Embedded Signup, webhook registration, or WhatsApp coexistence setup is replaced or reconfigured.

The existing Meta callback URL stays the same. GET verification still uses `META_VERIFY_TOKEN`; POST event notifications now require `META_APP_SECRET` to validate `X-Hub-Signature-256` before processing.

## Nauncely

See the Nauncely backend README for its Prisma migration, server-only service credential, per-business Dispezo keys, and signed webhook configuration.
