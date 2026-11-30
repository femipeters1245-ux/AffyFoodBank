-- ================================================================
-- Affy FoodBank: ADP Registration Targeted Repair Migration
-- Run this script in Supabase Dashboard -> SQL Editor (Project: jtwrnpqyvypvljgywwau)
--
-- Features:
-- 1. Creates CoverageZone table and seeds the 13 official UNILESA zones
-- 2. Creates AdpOperator table with nullable studentIdDocPath (NO ID CARD REQUIRED)
-- 3. Creates AdpVerificationHistory, AdpCompensationRate, AdpPayoutBatch, AdpEarning tables
-- 4. Enables RLS and grants appropriate policies
-- ================================================================

-- 1. CoverageZone Table
CREATE TABLE IF NOT EXISTS public."CoverageZone" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" VARCHAR(100) NOT NULL,
  "normalizedName" VARCHAR(100) NOT NULL UNIQUE,
  "targetAdpCount" INTEGER NOT NULL DEFAULT 2,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_coveragezone_active" ON public."CoverageZone" ("isActive");

-- 2. Seed Official UNILESA Coverage Zones
INSERT INTO public."CoverageZone" ("name", "normalizedName", "targetAdpCount", "isActive")
VALUES
  ('Main Campus Gate / Administrative Block', 'MAIN_CAMPUS_GATE_ADMINISTRATIVE_BLOCK', 2, true),
  ('Faculty of Science / Lecture Theatres', 'FACULTY_OF_SCIENCE_LECTURE_THEATRES', 2, true),
  ('Faculty of Education Complex', 'FACULTY_OF_EDUCATION_COMPLEX', 2, true),
  ('Faculty of Humanities / Arts Theatre', 'FACULTY_OF_HUMANITIES_ARTS_THEATRE', 2, true),
  ('Faculty of Social Sciences / Management', 'FACULTY_OF_SOCIAL_SCIENCES_MANAGEMENT', 2, true),
  ('New Academic Complex / Central Library', 'NEW_ACADEMIC_COMPLEX_CENTRAL_LIBRARY', 2, true),
  ('University Health Centre / Sports Arena', 'UNIVERSITY_HEALTH_CENTRE_SPORTS_ARENA', 2, true),
  ('University Male Hostel Block A & B', 'UNIVERSITY_MALE_HOSTEL_BLOCK_A_B', 2, true),
  ('University Female Hostel Block A, B & C', 'UNIVERSITY_FEMALE_HOSTEL_BLOCK_A_B_C', 2, true),
  ('College Road / Off-Campus Student Village', 'COLLEGE_ROAD_OFF_CAMPUS_STUDENT_VILLAGE', 2, true),
  ('Ilesa-Akure Expressway Junction / Transit', 'ILESA_AKURE_EXPRESSWAY_JUNCTION_TRANSIT', 2, true),
  ('Imo Quarters / Student Residential Cluster', 'IMO_QUARTERS_STUDENT_RESIDENTIAL_CLUSTER', 2, true),
  ('Omiru / Holy Trinity Student Residential Zone', 'OMIRU_HOLY_TRINITY_STUDENT_RESIDENTIAL_ZONE', 2, true)
ON CONFLICT ("normalizedName") DO UPDATE
SET "name" = EXCLUDED."name",
    "updatedAt" = now();

-- 3. Seed AdpOperator Role if missing
INSERT INTO public."Role" ("id", "name", "description", "createdAt", "updatedAt")
VALUES (gen_random_uuid(), 'AdpOperator', 'Affy Delivery Port student-partner operator', now(), now())
ON CONFLICT ("name") DO NOTHING;

-- 4. AdpOperator Table (studentIdDocPath is NULLABLE)
CREATE TABLE IF NOT EXISTS public."AdpOperator" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "applicationReference" VARCHAR(50) NOT NULL UNIQUE,
  "userId" UUID NOT NULL REFERENCES public."User"("id") ON DELETE RESTRICT,
  "coverageZoneId" UUID NOT NULL REFERENCES public."CoverageZone"("id") ON DELETE RESTRICT,
  "fullName" VARCHAR(150) NOT NULL,
  "matricNumber" VARCHAR(50) NOT NULL,
  "normalizedMatric" VARCHAR(50) NOT NULL,
  "institution" VARCHAR(150) NOT NULL DEFAULT 'University of Ilesa (UNILESA)',
  "faculty" VARCHAR(100) NOT NULL,
  "department" VARCHAR(100) NOT NULL,
  "academicLevel" VARCHAR(20) NOT NULL,
  "phone" VARCHAR(20) NOT NULL,
  "email" VARCHAR(150) NOT NULL,
  "studentIdDocPath" TEXT NULL,
  "hostelName" VARCHAR(150) NOT NULL,
  "hostelAddress" TEXT NOT NULL,
  "closestLandmark" VARCHAR(150) NULL,
  "bankName" VARCHAR(100) NOT NULL,
  "bankCode" VARCHAR(20) NOT NULL,
  "accountNumberEncrypted" TEXT NOT NULL,
  "accountNumberMasked" VARCHAR(20) NOT NULL,
  "accountName" VARCHAR(150) NOT NULL,
  "nameEnquiryVerifiedName" VARCHAR(150) NULL,
  "alternativeContact" VARCHAR(50) NULL,
  "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING_REVIEW',
  "studentVerificationStatus" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  "studentVerificationNotes" TEXT NULL,
  "studentVerifiedBy" UUID NULL REFERENCES public."User"("id") ON DELETE SET NULL,
  "studentVerifiedAt" TIMESTAMPTZ NULL,
  "hostelVerificationStatus" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  "hostelVerificationNotes" TEXT NULL,
  "hostelVerifiedBy" UUID NULL REFERENCES public."User"("id") ON DELETE SET NULL,
  "hostelVerifiedAt" TIMESTAMPTZ NULL,
  "paymentVerificationStatus" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  "paymentVerificationNotes" TEXT NULL,
  "paymentVerifiedBy" UUID NULL REFERENCES public."User"("id") ON DELETE SET NULL,
  "paymentVerifiedAt" TIMESTAMPTZ NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "rejectionReason" TEXT NULL,
  "suspensionReason" TEXT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_adpoperator_user" ON public."AdpOperator" ("userId");
CREATE INDEX IF NOT EXISTS "idx_adpoperator_zone" ON public."AdpOperator" ("coverageZoneId");
CREATE INDEX IF NOT EXISTS "idx_adpoperator_matric" ON public."AdpOperator" ("normalizedMatric");
CREATE INDEX IF NOT EXISTS "idx_adpoperator_status" ON public."AdpOperator" ("status");

-- 5. AdpVerificationHistory Table
CREATE TABLE IF NOT EXISTS public."AdpVerificationHistory" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "adpOperatorId" UUID NOT NULL REFERENCES public."AdpOperator"("id") ON DELETE CASCADE,
  "track" VARCHAR(50) NOT NULL,
  "oldStatus" VARCHAR(50) NOT NULL,
  "newStatus" VARCHAR(50) NOT NULL,
  "reason" TEXT NULL,
  "officerUserId" UUID NULL REFERENCES public."User"("id") ON DELETE SET NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_adpverif_operator" ON public."AdpVerificationHistory" ("adpOperatorId");

-- 6. AdpCompensationRate Table
CREATE TABLE IF NOT EXISTS public."AdpCompensationRate" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "coverageZoneId" UUID NULL REFERENCES public."CoverageZone"("id") ON DELETE CASCADE,
  "ratePerCollectionCents" BIGINT NOT NULL,
  "effectiveFrom" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdBy" UUID NULL REFERENCES public."User"("id") ON DELETE SET NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. AdpPayoutBatch Table
CREATE TABLE IF NOT EXISTS public."AdpPayoutBatch" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "batchReference" VARCHAR(50) NOT NULL UNIQUE,
  "adpOperatorId" UUID NOT NULL REFERENCES public."AdpOperator"("id") ON DELETE RESTRICT,
  "totalAmountCents" BIGINT NOT NULL,
  "earningsCount" INTEGER NOT NULL,
  "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  "channel" VARCHAR(50) NOT NULL DEFAULT 'MANUAL',
  "clientReference" VARCHAR(100) NULL UNIQUE,
  "paymentReference" VARCHAR(100) NULL,
  "processedBy" UUID NULL REFERENCES public."User"("id") ON DELETE SET NULL,
  "paidAt" TIMESTAMPTZ NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. AdpEarning Table
CREATE TABLE IF NOT EXISTS public."AdpEarning" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" UUID NOT NULL UNIQUE REFERENCES public."Order"("id") ON DELETE RESTRICT,
  "adpOperatorId" UUID NOT NULL REFERENCES public."AdpOperator"("id") ON DELETE RESTRICT,
  "amountCents" BIGINT NOT NULL,
  "rateUsedCents" BIGINT NOT NULL,
  "coverageZoneId" UUID NOT NULL REFERENCES public."CoverageZone"("id") ON DELETE RESTRICT,
  "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  "payoutBatchId" UUID NULL REFERENCES public."AdpPayoutBatch"("id") ON DELETE SET NULL,
  "collectedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 9. Row-Level Security (RLS)
ALTER TABLE public."CoverageZone" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AdpOperator" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AdpVerificationHistory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AdpCompensationRate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AdpPayoutBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AdpEarning" ENABLE ROW LEVEL SECURITY;

-- 10. RLS Policies
DROP POLICY IF EXISTS "Public read active coverage zones" ON public."CoverageZone";
CREATE POLICY "Public read active coverage zones"
  ON public."CoverageZone" FOR SELECT USING ("isActive" = true);

DROP POLICY IF EXISTS "Operators can view own profile" ON public."AdpOperator";
CREATE POLICY "Operators can view own profile"
  ON public."AdpOperator" FOR SELECT USING (auth.uid() = "userId");

DROP POLICY IF EXISTS "Applicants can submit application" ON public."AdpOperator";
CREATE POLICY "Applicants can submit application"
  ON public."AdpOperator" FOR INSERT WITH CHECK (auth.uid() = "userId");

DROP POLICY IF EXISTS "Operators can view own verification history" ON public."AdpVerificationHistory";
CREATE POLICY "Operators can view own verification history"
  ON public."AdpVerificationHistory" FOR SELECT
  USING (EXISTS (SELECT 1 FROM public."AdpOperator" WHERE "id" = "adpOperatorId" AND "userId" = auth.uid()));
