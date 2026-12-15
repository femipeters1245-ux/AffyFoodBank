-- backend/migrations/009_launch_readiness_missing_tables.sql
-- Additive, idempotent migration for tables that exist in prisma/schema.prisma
-- but were missing from the live Supabase database during the launch audit.
--
-- SAFETY:
--   * CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS only.
--   * No existing rows are updated or deleted.
--   * All new tables have RLS enabled with no permissive policy, so only the
--     service role (used by the API) can access them.
--
-- Rollback: backend/migrations/009_launch_readiness_missing_tables_rollback.sql

-- 1. OTP verification store ---------------------------------------------------
CREATE TABLE IF NOT EXISTS "OtpVerification" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "email" VARCHAR(255) NOT NULL,
  "hashedOtp" VARCHAR(255) NOT NULL,
  "purpose" VARCHAR(50) NOT NULL DEFAULT 'LOGIN',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  "resendAfter" TIMESTAMPTZ NOT NULL,
  "consumedAt" TIMESTAMPTZ,
  "metadata" JSONB,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_otp_verification_email" ON "OtpVerification" ("email");
CREATE INDEX IF NOT EXISTS "idx_otp_verification_expires_at" ON "OtpVerification" ("expiresAt");

-- 2. Delivery fee configuration ----------------------------------------------
CREATE TABLE IF NOT EXISTS "DeliveryFeeConfig" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "standardFeeCents" BIGINT NOT NULL DEFAULT 150000,
  "freeDeliveryThresholdCents" BIGINT NOT NULL DEFAULT 5000000,
  "expressFeeCents" BIGINT NOT NULL DEFAULT 250000,
  "stateFees" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "withinZoneFeeCents" BIGINT NOT NULL DEFAULT 70000,
  "outsideZoneFeeCents" BIGINT NOT NULL DEFAULT 80000,
  "pricingVersion" INTEGER NOT NULL DEFAULT 1,
  "pricingHistory" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "legacyRatesDeactivated" BOOLEAN NOT NULL DEFAULT TRUE,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "updatedBy" VARCHAR(255),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_delivery_fee_config_active" ON "DeliveryFeeConfig" ("isActive", "updatedAt" DESC);

-- 3. Permanent virtual accounts ----------------------------------------------
CREATE TABLE IF NOT EXISTS "VirtualAccount" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "customerProfileId" UUID NOT NULL REFERENCES "CustomerProfile"("id") ON DELETE CASCADE,
  "accountNumber" VARCHAR(20) NOT NULL,
  "bankName" VARCHAR(100) NOT NULL,
  "bankCode" VARCHAR(20),
  "accountName" VARCHAR(150) NOT NULL,
  "accountReference" VARCHAR(100) NOT NULL,
  "alias" VARCHAR(100),
  "currency" VARCHAR(5) NOT NULL DEFAULT 'NGN',
  "provider" VARCHAR(50) NOT NULL DEFAULT 'TRANSACTPAY',
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "uq_virtual_account_customer" UNIQUE ("customerProfileId"),
  CONSTRAINT "uq_virtual_account_number" UNIQUE ("accountNumber"),
  CONSTRAINT "uq_virtual_account_reference" UNIQUE ("accountReference"),
  CONSTRAINT "uq_virtual_account_alias" UNIQUE ("alias")
);

-- 4. Durable wallet funding events -------------------------------------------
CREATE TABLE IF NOT EXISTS "WalletFundingEvent" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "sessionId" VARCHAR(150) NOT NULL,
  "paymentReference" VARCHAR(150) NOT NULL,
  "accountReference" VARCHAR(150),
  "destinationAccountNumber" VARCHAR(30),
  "customerProfileId" UUID REFERENCES "CustomerProfile"("id") ON DELETE SET NULL,
  "rawPayload" JSONB NOT NULL,
  "status" VARCHAR(30) NOT NULL DEFAULT 'RECEIVED',
  "grossAmountCents" BIGINT,
  "feeCents" BIGINT DEFAULT 0,
  "netAmountCents" BIGINT,
  "currency" VARCHAR(5) DEFAULT 'NGN',
  "verifiedAt" TIMESTAMPTZ,
  "verificationPayload" JSONB,
  "failureReason" TEXT,
  "attempts" INTEGER DEFAULT 0,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "uq_funding_event_session_id" UNIQUE ("sessionId"),
  CONSTRAINT "uq_funding_event_payment_ref" UNIQUE ("paymentReference")
);
CREATE INDEX IF NOT EXISTS "idx_funding_event_status" ON "WalletFundingEvent" ("status", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "idx_funding_event_account_ref" ON "WalletFundingEvent" ("accountReference");

-- 5. Deny-by-default RLS ------------------------------------------------------
ALTER TABLE IF EXISTS "OtpVerification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS "DeliveryFeeConfig" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS "VirtualAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS "WalletFundingEvent" ENABLE ROW LEVEL SECURITY;

-- No policies are intentionally created. The service role bypasses RLS and is
-- the only client used by the backend. If customer-facing reads are added later,
-- add an owner-scoped SELECT policy explicitly.
