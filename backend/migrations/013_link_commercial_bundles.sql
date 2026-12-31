-- backend/migrations/013_link_commercial_bundles.sql
-- Links all 4 Commercial Bundles in PackageItem to the active 55-item catalogue.
-- Rollback: backend/migrations/013_link_commercial_bundles_rollback.sql

BEGIN;

-- Clear old deactivated-product links from PackageItem
DELETE FROM "PackageItem"
WHERE "packageId"::text IN (
  '8556e5fd-1440-4874-b2b8-b9d2a1157159', -- Affy Student Essentials
  '1ed4a86e-a795-47b4-a68c-68947f4c6da4', -- Affy Solo Living Package
  '450521bd-6cd8-40ca-9831-f495ad82df5b', -- Affy Family & Kids Package
  'd3f0df28-b8e6-4e1c-8c4e-375a0ab9f2e4'  -- Affy Party Cooking Starter
);

-- Insert updated links using active 55-item catalogue products (by sku)
WITH bundle_links("packageId", "sku", "quantity") AS (
  VALUES
    -- 1. Affy Student Essentials (Live sum: ₦10,150)
    ('8556e5fd-1440-4874-b2b8-b9d2a1157159'::uuid, 'nigerian-local-rice', 1),
    ('8556e5fd-1440-4874-b2b8-b9d2a1157159'::uuid, 'white-garri', 2),
    ('8556e5fd-1440-4874-b2b8-b9d2a1157159'::uuid, 'oloyin-beans', 1),
    ('8556e5fd-1440-4874-b2b8-b9d2a1157159'::uuid, 'golden-penny-spaghetti', 2),
    ('8556e5fd-1440-4874-b2b8-b9d2a1157159'::uuid, 'indomie-noodles', 5),
    ('8556e5fd-1440-4874-b2b8-b9d2a1157159'::uuid, 'egg', 6),
    ('8556e5fd-1440-4874-b2b8-b9d2a1157159'::uuid, 'maggi', 1),
    ('8556e5fd-1440-4874-b2b8-b9d2a1157159'::uuid, 'dangote-salt', 1),
    ('8556e5fd-1440-4874-b2b8-b9d2a1157159'::uuid, 'gino-tomato-paste', 4),

    -- 2. Affy Solo Living Package (Live sum: ₦16,050)
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'nigerian-local-rice', 2),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'white-garri', 2),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'oloyin-beans', 1),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'golden-penny-spaghetti', 3),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'indomie-noodles', 5),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'egg', 10),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'blue-band', 1),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'maggi', 2),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'dangote-salt', 1),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'curry-powder', 2),
    ('1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid, 'thyme', 2),
    ('1ed4a86e-a795-47b4-b2b8-b9d2a1157159'::uuid, 'gino-tomato-paste', 0), -- placeholder skipped below

    -- 3. Affy Family & Kids Package (Live sum: ₦45,800)
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'nigerian-local-rice', 5),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'white-garri', 3),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'oloyin-beans', 3),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'golden-penny-spaghetti', 5),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'indomie-noodles', 10),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'egg', 30),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'blue-band', 2),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'maggi', 3),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'dangote-salt', 2),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'curry-powder', 3),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'thyme', 3),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'gino-tomato-paste', 10),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'semovita', 2),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'milo', 1),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'golden-morn', 1),
    ('450521bd-6cd8-40ca-9831-f495ad82df5b'::uuid, 'dano-milk', 5),

    -- 4. Affy Party Cooking Starter (Live sum: ₦35,200)
    ('d3f0df28-b8e6-4e1c-8c4e-375a0ab9f2e4'::uuid, 'imported-rice', 10),
    ('d3f0df28-b8e6-4e1c-8c4e-375a0ab9f2e4'::uuid, 'golden-penny-spaghetti', 5),
    ('d3f0df28-b8e6-4e1c-8c4e-375a0ab9f2e4'::uuid, 'maggi', 5),
    ('d3f0df28-b8e6-4e1c-8c4e-375a0ab9f2e4'::uuid, 'dangote-salt', 2),
    ('d3f0df28-b8e6-4e1c-8c4e-375a0ab9f2e4'::uuid, 'curry-powder', 5),
    ('d3f0df28-b8e6-4e1c-8c4e-375a0ab9f2e4'::uuid, 'thyme', 5),
    ('d3f0df28-b8e6-4e1c-8c4e-375a0ab9f2e4'::uuid, 'gino-tomato-paste', 20)
)
INSERT INTO "PackageItem" ("id", "packageId", "productId", "quantity", "unitId", "createdAt", "updatedAt")
SELECT
  gen_random_uuid(),
  bl."packageId",
  p.id,
  bl."quantity",
  p."unitId",
  NOW(),
  NOW()
FROM bundle_links bl
JOIN "Product" p ON p."sku" = bl."sku" AND p."isActive" = true
WHERE bl."quantity" > 0;

-- Fix Solo Living gino-tomato-paste link cleanly
INSERT INTO "PackageItem" ("id", "packageId", "productId", "quantity", "unitId", "createdAt", "updatedAt")
SELECT
  gen_random_uuid(),
  '1ed4a86e-a795-47b4-a68c-68947f4c6da4'::uuid,
  p.id,
  6,
  p."unitId",
  NOW(),
  NOW()
FROM "Product" p
WHERE p."sku" = 'gino-tomato-paste' AND p."isActive" = true
ON CONFLICT ("packageId", "productId", "unitId") DO UPDATE SET "quantity" = 6, "updatedAt" = NOW();

-- Record in AuditLog
INSERT INTO "AuditLog" ("id", "action", "targetTable", "targetId", "newValues")
VALUES (
  gen_random_uuid(),
  'COMMERCIAL_BUNDLES_LINKED_TO_55_CATALOGUE',
  'PackageItem',
  'all-4-bundles',
  '{"bundlesLinked":4,"student":10150,"soloLiving":16050,"familyKids":45800,"partyStarter":35200}'::jsonb
);

COMMIT;
