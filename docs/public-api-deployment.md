# Public API deployment

## Coolify on Hetzner

Deploy Dispezo as an application from the repository root using its `Dockerfile`; expose container port `3000` through the Dispezo website and API hostnames. Deploy the Nauncely backend as a separate application from the same repository with `/backend` as its build context; expose port `4000`.

The Dispezo public API has a dedicated hostname separate from the website hostname, served by the same Dispezo application. Coolify routes `https://api-staging.dispezo.com` to the Dispezo container on port `3000`; keep `https://staging.dispezo.com` for the website. Add an `A` record for `api-staging.dispezo.com` to the Hetzner server's public IP so Coolify can issue TLS. During production cutover, route `https://api.dispezo.com` to this service and update Nauncely's backend `DISPEZO_API_URL`; remove the staging API hostname only after the cutover is verified.

The Dispezo staging API and the eventual production API use the same dedicated Dispezo PostgreSQL database, separate from Nauncely's database. Keep the Dispezo `ENCRYPTION_KEY` stable through the hostname change because connected Meta access tokens are encrypted in this database. Run one webhook dispatcher for the shared queue; row locking prevents duplicate claims, but one scheduled dispatcher is sufficient.

Set each application's environment variables in Coolify's encrypted settings. Do not commit `.env` files or credentials. Configure all existing Dispezo Google, NextAuth, Meta, database, and token-encryption values along with the new values below. Configure Nauncely's existing database/CORS settings and the four integration values in its backend setup guide.

## Database release

Back up the Dispezo PostgreSQL database used by both Dispezo API hostnames. The repository did not previously keep a migration for the live Meta/WhatsApp tables, so this release adds a separate additive migration for only the `public_api_*` tables:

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
- Existing `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEXTAUTH_SECRET`, and `META_VERIFY_TOKEN` values.
- `META_APP_SECRET` — optional. If configured, use the exact secret from the existing Meta developer app to verify `X-Hub-Signature-256`; do not generate a new one.

After deployment, an organization owner creates a key and webhook under **Settings → API & Webhooks**. Copy each secret into the consuming server's secret manager. Dispezo never displays either full secret again.

## Schedule webhook delivery

Create a Coolify scheduled task to run this request every minute. Set `DISPEZO_BASE_URL=https://api-staging.dispezo.com` after that hostname's DNS record is active and Coolify has applied the domain change. Keep `CRON_SECRET` server-side; do not expose it to a browser.

```sh
curl -X POST "$DISPEZO_BASE_URL/api/v1/webhooks/dispatch" \
  -H "Authorization: Bearer $CRON_SECRET"
```

The worker claims rows with `FOR UPDATE SKIP LOCKED`, so overlapping scheduler calls do not deliver the same pending row concurrently. It sends at most ten deliveries per invocation.

## Meta and coexistence

The public API uses the connected WhatsApp account for the authenticated Dispezo organization. It decrypts that account's existing Meta access token only on the server and sends through the same WABA and phone-number ID. No Meta Tech Provider, Embedded Signup, webhook registration, or WhatsApp coexistence setup is replaced or reconfigured.

The existing Meta callback URL and coexistence setup stay the same. GET verification still uses `META_VERIFY_TOKEN`. If the existing Meta app secret is supplied as `META_APP_SECRET`, POST event notifications are verified against `X-Hub-Signature-256`; leaving this optional value unset preserves the prior webhook behavior. The separate Dispezo public API delivery webhooks always require their own HMAC signature.

## Nauncely

Nauncely's backend should use `DISPEZO_API_URL=https://api-staging.dispezo.com` during staging. See the Nauncely backend README for its Prisma migration, server-only service credential, per-business Dispezo keys, signed webhook configuration, secure browser sessions, consent-aware contacts, and campaign worker. Nauncely obtains approved templates from `GET /api/v1/templates`; the existing Meta Tech Provider and coexistence connection remains the account used for template lookup and delivery.
