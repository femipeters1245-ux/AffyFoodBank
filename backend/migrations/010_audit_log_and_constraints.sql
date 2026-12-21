-- backend/migrations/010_audit_log_and_constraints.sql
-- Additive, idempotent migration for AuditLog and ADP uniqueness constraints.
-- Rollback: backend/migrations/010_audit_log_and_constraints_rollback.sql

-- 1. AuditLog table (matches Prisma AuditLog model) -------------------------
CREATE TABLE IF NOT EXISTS "AuditLog" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" TEXT,
  "action" TEXT NOT NULL,
  "targetTable" TEXT,
  "targetId" TEXT,
  "oldValues" JSONB,
  "newValues" JSONB,
  "ipAddress" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "idx_audit_log_created_at" ON "AuditLog" ("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "idx_audit_log_target" ON "AuditLog" ("targetTable", "targetId");
CREATE INDEX IF NOT EXISTS "idx_audit_log_action" ON "AuditLog" ("action");

ALTER TABLE IF EXISTS "AuditLog" ENABLE ROW LEVEL SECURITY;

-- 2. One active/pending ADP application per user ------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS "uq_adp_one_active_per_user"
  ON "AdpOperator" ("userId")
  WHERE "status" NOT IN ('REJECTED', 'SUPERSEDED');

-- 3. One earning per eligible order -------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS "uq_adp_earning_order"
  ON "AdpEarning" ("orderId");
