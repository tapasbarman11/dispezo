# Dispezo Public API

Base URL: `https://<your-dispezo-host>/api/v1`

Every public API call uses an organization-scoped bearer key created by an organization owner in **Settings → API & Webhooks**. The full key is displayed once. Store it in a server-side secret manager; never put it in browser code or source control.

Keys have `messages:send` and `messages:read` scopes and a default limit of 120 requests per minute. Revoking a key takes effect immediately. Message bodies are not stored; Dispezo stores the destination, message type/template, provider ID, status, and timestamps for tracking.

## Send a message

`POST /messages`

Send an approved WhatsApp template:

```http
Authorization: Bearer dpz_live_…
Idempotency-Key: salon-appointment-2026-12-15-123
Content-Type: application/json
```

```json
{
  "to": "+919876543210",
  "type": "template",
  "template": {
    "name": "appointment_reminder",
    "language": "en_US",
    "components": [
      { "type": "body", "parameters": [{ "type": "text", "text": "Ananya" }] }
    ]
  }
}
```

For text messages, send `{ "to": "919876543210", "type": "text", "text": "Hello", "preview_url": false }`. Meta applies its current WhatsApp messaging rules to each request. Use an approved template for template messages.

The API returns `201` with Dispezo's `id`, the WhatsApp `whatsappMessageId`, and `status: "accepted"`. Reuse the same `Idempotency-Key` for retries; the key is scoped to the API key and request body. Reusing it with a different body returns `409`.

## Track status

`GET /messages/{id}` returns a message only when it belongs to the API key's organization. Statuses are `processing`, `accepted`, `sent`, `delivered`, `read`, and `failed`. Meta delivery callbacks update the status and timestamps. A failed response includes an `id` so the caller can inspect its final status.

## List approved templates

`GET /templates` returns the approved templates for the WhatsApp account connected to the API key's organization. It uses the existing Meta connection on the server and returns template name, language, category, and components. The key needs the `messages:send` scope. This endpoint is used by Nauncely Marketing so users can only queue templates that WhatsApp currently approves.

## Status webhooks

Create a `message.status` endpoint in **Settings → API & Webhooks**. The signing secret is shown once. The endpoint must use HTTPS on port 443 and resolve to public IPv4 addresses. Dispezo pins delivery to a validated public address and does not follow redirects.

Each POST includes:

- `X-Dispezo-Event: message.status`
- `X-Dispezo-Delivery`: unique delivery ID
- `X-Dispezo-Timestamp`: Unix timestamp in seconds
- `X-Dispezo-Signature`: `sha256=` followed by a lowercase HMAC-SHA256 hex digest

The signature is calculated over the exact UTF-8 request body using this string:

```text
<timestamp>.<raw request body>
```

Verify the signature before parsing or using the payload. The event contains `data.id`, `data.whatsapp_message_id`, destination, message type/template, status, error (when failed), and status timestamps. Handle duplicate deliveries idempotently.

Delivery attempts are queued and retried with exponential backoff, up to eight attempts. A scheduled request to `POST /api/v1/webhooks/dispatch` drains the queue; secure it with `Authorization: Bearer $CRON_SECRET` and schedule it at least once per minute. Failed webhook attempts do not change WhatsApp message status.

## Errors

Errors use `{ "error": { "code": "...", "message": "..." } }`. Common statuses are `400` for invalid input, `401` for a missing/revoked key, `403` for insufficient scope, `404` for a message outside the key's organization, `409` for configuration/idempotency conflicts, `429` for the rate limit, and `502` when Meta does not accept the send.
