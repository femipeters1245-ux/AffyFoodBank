-- ================================================================
-- Affy FoodBank: ADP Simplification Reset — Milestone 2 Rollback
-- Run this script in Supabase Dashboard -> SQL Editor (Project: jtwrnpqyvypvljgywwau)
-- ================================================================

ALTER TABLE public."Order" DROP COLUMN IF EXISTS "adpSnapshot";
ALTER TABLE public."Order" DROP COLUMN IF EXISTS "adpOperatorId";

ALTER TABLE public."AdpOperator" DROP COLUMN IF EXISTS "bankVerified";
ALTER TABLE public."AdpOperator" DROP COLUMN IF EXISTS "longitude";
ALTER TABLE public."AdpOperator" DROP COLUMN IF EXISTS "latitude";
