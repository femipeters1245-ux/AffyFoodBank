-- ================================================================
-- Rollback for supabase_adp_one_app_migration.sql
-- ================================================================

DROP INDEX IF EXISTS public."uq_adpoperator_active_user";
DROP INDEX IF EXISTS public."uq_adpoperator_active_matric";

ALTER TABLE public."AdpOperator"
  DROP COLUMN IF EXISTS "reopenedForCorrection",
  DROP COLUMN IF EXISTS "reopenedBy",
  DROP COLUMN IF EXISTS "reopenedAt";
