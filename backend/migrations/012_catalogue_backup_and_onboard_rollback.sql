-- backend/migrations/012_catalogue_backup_and_onboard_rollback.sql
-- Restores Product, Category, Unit, Inventory, Package, and PackageItem from *_backup_pre_catalogue.

BEGIN;

DELETE FROM "PackageItem";
DELETE FROM "Inventory";
DELETE FROM "Product";
DELETE FROM "Category";
DELETE FROM "Unit";

INSERT INTO "Category" SELECT * FROM "Category_backup_pre_catalogue" ON CONFLICT DO NOTHING;
INSERT INTO "Unit" SELECT * FROM "Unit_backup_pre_catalogue" ON CONFLICT DO NOTHING;
INSERT INTO "Product" SELECT * FROM "Product_backup_pre_catalogue" ON CONFLICT DO NOTHING;
INSERT INTO "Inventory" SELECT * FROM "Inventory_backup_pre_catalogue" ON CONFLICT DO NOTHING;
INSERT INTO "PackageItem" SELECT * FROM "PackageItem_backup_pre_catalogue" ON CONFLICT DO NOTHING;

COMMIT;
