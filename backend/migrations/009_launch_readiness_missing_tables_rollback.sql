-- backend/migrations/009_launch_readiness_missing_tables_rollback.sql
-- Reverses 009_launch_readiness_missing_tables.sql.
--
-- WARNING: DROP TABLE destroys data. Run only after confirming the four tables
-- were created by migration 009 and contain no business data that must be kept.
-- Take a backup and record row counts before running.

BEGIN;

DROP TABLE IF EXISTS "WalletFundingEvent";
DROP TABLE IF EXISTS "VirtualAccount";
DROP TABLE IF EXISTS "DeliveryFeeConfig";
DROP TABLE IF EXISTS "OtpVerification";

COMMIT;
