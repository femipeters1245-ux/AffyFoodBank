-- ================================================================
-- Affy FoodBank: ADP Simplification Reset — Milestone 2 Migration
-- Run this script in Supabase Dashboard -> SQL Editor (Project: jtwrnpqyvypvljgywwau)
-- ================================================================

-- 1. Make obsolete academic columns nullable in AdpOperator (deprecate without dropping)
ALTER TABLE public."AdpOperator" ALTER COLUMN "faculty" DROP NOT NULL;
ALTER TABLE public."AdpOperator" ALTER COLUMN "department" DROP NOT NULL;
ALTER TABLE public."AdpOperator" ALTER COLUMN "academicLevel" DROP NOT NULL;
ALTER TABLE public."AdpOperator" ALTER COLUMN "institution" DROP NOT NULL;

-- 2. Add optional GPS pin columns to AdpOperator
ALTER TABLE public."AdpOperator" ADD COLUMN IF NOT EXISTS "latitude" NUMERIC(10, 7) NULL;
ALTER TABLE public."AdpOperator" ADD COLUMN IF NOT EXISTS "longitude" NUMERIC(10, 7) NULL;

-- 3. Add single bankVerified flag for Finance
ALTER TABLE public."AdpOperator" ADD COLUMN IF NOT EXISTS "bankVerified" BOOLEAN NOT NULL DEFAULT false;

-- 4. Add ADP columns to Order table for order assignment
ALTER TABLE public."Order" ADD COLUMN IF NOT EXISTS "adpOperatorId" UUID NULL REFERENCES public."AdpOperator"("id") ON DELETE SET NULL;
ALTER TABLE public."Order" ADD COLUMN IF NOT EXISTS "adpSnapshot" JSONB NULL;

CREATE INDEX IF NOT EXISTS "idx_order_adp_operator" ON public."Order" ("adpOperatorId");

-- 5. Migrate existing statuses to the 4 simplified statuses
UPDATE public."AdpOperator"
SET "status" = 'PENDING'
WHERE "status" IN ('PENDING_REVIEW', 'UNDER_VERIFICATION', 'INFO_REQUESTED');

UPDATE public."AdpOperator"
SET "status" = 'BLOCKED'
WHERE "status" = 'SUSPENDED';
