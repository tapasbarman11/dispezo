-- Independent Meta Business Hub authorization. Run once against Dispezo PostgreSQL.
CREATE TABLE IF NOT EXISTS meta_business_authorizations (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL,
  authorized_by_user_id TEXT NOT NULL,
  encrypted_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  authorized_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, business_id, authorized_by_user_id)
);
