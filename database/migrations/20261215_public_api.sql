-- Dispezo public API tables. This migration is additive: it does not alter
-- whatsapp_accounts, Meta credentials, WABA subscriptions, or coexistence data.
CREATE TABLE IF NOT EXISTS public_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash CHAR(64) NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['messages:send', 'messages:read']::TEXT[],
  rate_limit_per_minute INTEGER NOT NULL DEFAULT 120 CHECK (rate_limit_per_minute BETWEEN 1 AND 1000),
  rate_limit_count INTEGER NOT NULL DEFAULT 0,
  rate_limit_window_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS public_api_keys_organization_idx
  ON public_api_keys (organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public_api_webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  url TEXT NOT NULL,
  events TEXT[] NOT NULL DEFAULT ARRAY['message.status']::TEXT[],
  secret_prefix TEXT NOT NULL,
  secret_ciphertext TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS public_api_webhooks_organization_idx
  ON public_api_webhooks (organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public_api_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id TEXT NOT NULL,
  api_key_id UUID REFERENCES public_api_keys(id) ON DELETE SET NULL,
  idempotency_key TEXT,
  request_hash CHAR(64),
  to_phone TEXT NOT NULL,
  message_type TEXT NOT NULL CHECK (message_type IN ('template', 'text')),
  template_name TEXT,
  whatsapp_message_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'accepted', 'sent', 'delivered', 'read', 'failed')),
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT public_api_messages_key_idempotency_unique UNIQUE (api_key_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS public_api_messages_organization_created_idx
  ON public_api_messages (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS public_api_messages_organization_status_idx
  ON public_api_messages (organization_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public_api_webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id UUID NOT NULL REFERENCES public_api_webhooks(id) ON DELETE CASCADE,
  event_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'delivered', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  last_response_status INTEGER,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMPTZ,
  UNIQUE (webhook_id, event_id)
);

CREATE INDEX IF NOT EXISTS public_api_webhook_deliveries_due_idx
  ON public_api_webhook_deliveries (status, next_attempt_at, created_at);
