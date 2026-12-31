-- backend/migrations/013_link_commercial_bundles_rollback.sql
BEGIN;

DELETE FROM "PackageItem";
INSERT INTO "PackageItem" SELECT * FROM "PackageItem_backup_pre_catalogue" ON CONFLICT DO NOTHING;

COMMIT;
