-- backend/migrations/011_system_setting_adp_registration.sql
-- Additive, idempotent migration for SystemSetting and adp_registration_status.
-- Rollback: backend/migrations/011_system_setting_adp_registration_rollback.sql

CREATE TABLE IF NOT EXISTS "SystemSetting" (
  "key" TEXT PRIMARY KEY,
  "value" TEXT NOT NULL,
  "updatedBy" TEXT,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE IF EXISTS "SystemSetting" ENABLE ROW LEVEL SECURITY;

-- Default to CLOSED on deploy
INSERT INTO "SystemSetting" ("key", "value", "updatedBy", "updatedAt")
VALUES ('adp_registration_status', 'CLOSED', 'system-migration', NOW())
ON CONFLICT ("key") DO NOTHING;
