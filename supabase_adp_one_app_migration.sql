-- ================================================================
-- Affy FoodBank: ADP One Application Per Customer & Reopen Migration
-- Additive & Reversible. Run in Supabase SQL Editor (Project: jtwrnpqyvypvljgywwau)
-- ================================================================

ALTER TABLE public."AdpOperator"
  ADD COLUMN IF NOT EXISTS "reopenedForCorrection" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "reopenedBy" UUID NULL REFERENCES public."User"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "reopenedAt" TIMESTAMPTZ NULL;

-- 1. Enforce one non-superseded application per user (concurrency-safe)
CREATE UNIQUE INDEX IF NOT EXISTS "uq_adpoperator_active_user"
  ON public."AdpOperator" ("userId")
  WHERE "status" <> 'SUPERSEDED';

-- 2. Enforce unique normalized matriculation number among non-superseded, non-rejected applications
CREATE UNIQUE INDEX IF NOT EXISTS "uq_adpoperator_active_matric"
  ON public."AdpOperator" ("normalizedMatric")
  WHERE "status" NOT IN ('SUPERSEDED', 'REJECTED');
