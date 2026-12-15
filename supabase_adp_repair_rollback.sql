-- ================================================================
-- Affy FoodBank: ADP Registration Targeted Repair Rollback
-- Run this script in Supabase Dashboard -> SQL Editor (Project: jtwrnpqyvypvljgywwau)
-- ================================================================

DROP POLICY IF EXISTS "Operators can view own verification history" ON public."AdpVerificationHistory";
DROP POLICY IF EXISTS "Applicants can submit application" ON public."AdpOperator";
DROP POLICY IF EXISTS "Operators can view own profile" ON public."AdpOperator";
DROP POLICY IF EXISTS "Public read active coverage zones" ON public."CoverageZone";

DROP TABLE IF EXISTS public."AdpEarning" CASCADE;
DROP TABLE IF EXISTS public."AdpPayoutBatch" CASCADE;
DROP TABLE IF EXISTS public."AdpCompensationRate" CASCADE;
DROP TABLE IF EXISTS public."AdpVerificationHistory" CASCADE;
DROP TABLE IF EXISTS public."AdpOperator" CASCADE;
DROP TABLE IF EXISTS public."CoverageZone" CASCADE;
