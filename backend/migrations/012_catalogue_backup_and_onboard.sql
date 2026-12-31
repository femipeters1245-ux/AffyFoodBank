-- backend/migrations/012_catalogue_backup_and_onboard.sql
-- Idempotent, reversible 55-product catalogue onboarding + pre-change backups.
-- Rollback: backend/migrations/012_catalogue_backup_and_onboard_rollback.sql

-- =============================================================================
-- PART 1: PRE-CATALOGUE BACKUPS
-- =============================================================================
CREATE TABLE IF NOT EXISTS "Product_backup_pre_catalogue" AS SELECT * FROM "Product";
CREATE TABLE IF NOT EXISTS "Category_backup_pre_catalogue" AS SELECT * FROM "Category";
CREATE TABLE IF NOT EXISTS "Unit_backup_pre_catalogue" AS SELECT * FROM "Unit";
CREATE TABLE IF NOT EXISTS "Inventory_backup_pre_catalogue" AS SELECT * FROM "Inventory";
CREATE TABLE IF NOT EXISTS "Package_backup_pre_catalogue" AS SELECT * FROM "Package";
CREATE TABLE IF NOT EXISTS "PackageItem_backup_pre_catalogue" AS SELECT * FROM "PackageItem";

-- =============================================================================
-- PART 2: TRANSACTIONAL CATALOGUE ONBOARDING (55 ITEMS)
-- =============================================================================
BEGIN;

-- 1. Ensure all 11 Categories exist and are active
INSERT INTO "Category" ("id", "name", "description", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'RICE, BEANS AND GARRI', 'Staple rice, beans, and garri varieties', true, NOW(), NOW()),
  (gen_random_uuid(), 'SPAGHETTI AND NOODLES', 'Packaged spaghetti and instant noodles', true, NOW(), NOW()),
  (gen_random_uuid(), 'COOKING OIL AND EGGS', 'Cooking oils and fresh eggs', true, NOW(), NOW()),
  (gen_random_uuid(), 'BUTTER AND MARGARINE', 'Butter and margarine spreads', true, NOW(), NOW()),
  (gen_random_uuid(), 'SEASONING CUBES AND SALT', 'Seasoning cubes, packs, and cooking salt', true, NOW(), NOW()),
  (gen_random_uuid(), 'SEMOLINA', 'Semolina flour packs', true, NOW(), NOW()),
  (gen_random_uuid(), 'TOMATO PASTE', 'Sachet tomato pastes and mixes', true, NOW(), NOW()),
  (gen_random_uuid(), 'FRESH VEGETABLES AND PEPPERS', 'Fresh peppers, tomatoes, and onions', true, NOW(), NOW()),
  (gen_random_uuid(), 'SPICES AND COOKING INGREDIENTS', 'Cooking spices and herbs', true, NOW(), NOW()),
  (gen_random_uuid(), 'CANNED FISH', 'Canned fish tins', true, NOW(), NOW()),
  (gen_random_uuid(), 'BEVERAGES AND BREAKFAST PRODUCTS', 'Milk sachets, cocoa beverages, and cereals', true, NOW(), NOW())
ON CONFLICT ("name") DO UPDATE SET "isActive" = true, "updatedAt" = NOW();

-- 2. Ensure all required Units exist
INSERT INTO "Unit" ("id", "name", "symbol", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), '1 Derica', '1 Derica', NOW(), NOW()),
  (gen_random_uuid(), '500g', '500g', NOW(), NOW()),
  (gen_random_uuid(), '70g', '70g', NOW(), NOW()),
  (gen_random_uuid(), 'Standard Small Pack', 'Standard Small Pack', NOW(), NOW()),
  (gen_random_uuid(), '1 Litre', '1 Litre', NOW(), NOW()),
  (gen_random_uuid(), '75cl Bottle', '75cl Bottle', NOW(), NOW()),
  (gen_random_uuid(), '1 Piece', '1 Piece', NOW(), NOW()),
  (gen_random_uuid(), '250g', '250g', NOW(), NOW()),
  (gen_random_uuid(), 'Small Sachet', 'Small Sachet', NOW(), NOW()),
  (gen_random_uuid(), 'Small Pack', 'Small Pack', NOW(), NOW()),
  (gen_random_uuid(), '1kg', '1kg', NOW(), NOW()),
  (gen_random_uuid(), '1 Small Tin', '1 Small Tin', NOW(), NOW()),
  (gen_random_uuid(), '400g Refill Pack', '400g Refill Pack', NOW(), NOW()),
  (gen_random_uuid(), '400g Pack', '400g Pack', NOW(), NOW()),
  (gen_random_uuid(), '500g Pack', '500g Pack', NOW(), NOW()),
  (gen_random_uuid(), '350g Pack', '350g Pack', NOW(), NOW())
ON CONFLICT ("name") DO NOTHING;

-- 3. Update the 4 exact existing matches (preserving their existing images & stock)
UPDATE "Product"
SET
  "name" = 'Egg',
  "sku" = 'egg',
  "description" = 'Fresh farm egg, 1 piece.',
  "priceCents" = 20000,
  "categoryId" = (SELECT id FROM "Category" WHERE "name" = 'COOKING OIL AND EGGS' LIMIT 1),
  "unitId" = (SELECT id FROM "Unit" WHERE "name" = '1 Piece' LIMIT 1),
  "isActive" = true,
  "updatedAt" = NOW()
WHERE id = '900896cf-7867-4894-9fba-d39261527c1e';

UPDATE "Product"
SET
  "name" = 'Curry Powder',
  "sku" = 'curry-powder',
  "description" = 'Curry Powder, small sachet.',
  "priceCents" = 15000,
  "categoryId" = (SELECT id FROM "Category" WHERE "name" = 'SPICES AND COOKING INGREDIENTS' LIMIT 1),
  "unitId" = (SELECT id FROM "Unit" WHERE "name" = 'Small Sachet' LIMIT 1),
  "isActive" = true,
  "updatedAt" = NOW()
WHERE id = '2cf5c1dc-0e63-4d62-8e49-85dac080cfae';

UPDATE "Product"
SET
  "name" = 'Thyme',
  "sku" = 'thyme',
  "description" = 'Dried Thyme, small sachet.',
  "priceCents" = 15000,
  "categoryId" = (SELECT id FROM "Category" WHERE "name" = 'SPICES AND COOKING INGREDIENTS' LIMIT 1),
  "unitId" = (SELECT id FROM "Unit" WHERE "name" = 'Small Sachet' LIMIT 1),
  "isActive" = true,
  "updatedAt" = NOW()
WHERE id = '45838585-51c4-46e7-b7a3-80041fb706ac';

UPDATE "Product"
SET
  "name" = 'Sardines',
  "sku" = 'sardines',
  "description" = 'Sardines, 1 small tin.',
  "priceCents" = 150000,
  "categoryId" = (SELECT id FROM "Category" WHERE "name" = 'CANNED FISH' LIMIT 1),
  "unitId" = (SELECT id FROM "Unit" WHERE "name" = '1 Small Tin' LIMIT 1),
  "isActive" = true,
  "updatedAt" = NOW()
WHERE id = 'a88e8c0a-1354-4b81-a8a7-56a85dfcaffb';

-- 4. Upsert the 51 new products by unique sku (lowercase hyphenated name)
WITH catalogue("name", "sku", "categoryName", "unitName", "priceCents", "description") AS (
  VALUES
    ('Nigerian/Local Rice', 'nigerian-local-rice', 'RICE, BEANS AND GARRI', '1 Derica', 130000, 'Nigerian/Local Rice, 1 Derica measure.'),
    ('Imported Rice', 'imported-rice', 'RICE, BEANS AND GARRI', '1 Derica', 220000, 'Imported Rice, 1 Derica measure.'),
    ('Oloyin Beans', 'oloyin-beans', 'RICE, BEANS AND GARRI', '1 Derica', 120000, 'Oloyin Beans, 1 Derica measure.'),
    ('Drum Beans', 'drum-beans', 'RICE, BEANS AND GARRI', '1 Derica', 100000, 'Drum Beans, 1 Derica measure.'),
    ('White Beans', 'white-beans', 'RICE, BEANS AND GARRI', '1 Derica', 100000, 'White Beans, 1 Derica measure.'),
    ('Yellow Garri', 'yellow-garri', 'RICE, BEANS AND GARRI', '1 Derica', 40000, 'Yellow Garri, 1 Derica measure.'),
    ('White Garri', 'white-garri', 'RICE, BEANS AND GARRI', '1 Derica', 40000, 'White Garri, 1 Derica measure.'),

    ('Golden Penny Spaghetti', 'golden-penny-spaghetti', 'SPAGHETTI AND NOODLES', '500g', 120000, 'Golden Penny Spaghetti, 500g pack.'),
    ('Crown Spaghetti', 'crown-spaghetti', 'SPAGHETTI AND NOODLES', '500g', 110000, 'Crown Spaghetti, 500g pack.'),
    ('Mama''s Pride Spaghetti', 'mamas-pride-spaghetti', 'SPAGHETTI AND NOODLES', '500g', 110000, 'Mama''s Pride Spaghetti, 500g pack.'),
    ('Aunty B Spaghetti', 'aunty-b-spaghetti', 'SPAGHETTI AND NOODLES', '500g', 100000, 'Aunty B Spaghetti, 500g pack.'),
    ('Indomie Noodles', 'indomie-noodles', 'SPAGHETTI AND NOODLES', '70g', 35000, 'Indomie Noodles, 70g pack.'),
    ('Golden Penny Noodles', 'golden-penny-noodles', 'SPAGHETTI AND NOODLES', 'Standard Small Pack', 35000, 'Golden Penny Noodles, standard small pack.'),

    ('Kings Oil', 'kings-oil', 'COOKING OIL AND EGGS', '1 Litre', 320000, 'Kings Vegetable Cooking Oil, 1 Litre.'),
    ('Power Oil', 'power-oil', 'COOKING OIL AND EGGS', '1 Litre', 300000, 'Power Oil Vegetable Cooking Oil, 1 Litre.'),
    ('Mamador', 'mamador', 'COOKING OIL AND EGGS', '1 Litre', 300000, 'Mamador Vegetable Cooking Oil, 1 Litre.'),
    ('Palm Oil', 'palm-oil', 'COOKING OIL AND EGGS', '75cl Bottle', 150000, 'Red Palm Oil, 75cl bottle.'),

    ('Blue Band', 'blue-band', 'BUTTER AND MARGARINE', '250g', 150000, 'Blue Band Margarine, 250g pack.'),
    ('Golden Penny Butter', 'golden-penny-butter', 'BUTTER AND MARGARINE', '250g', 130000, 'Golden Penny Butter, 250g pack.'),

    ('Maggi', 'maggi', 'SEASONING CUBES AND SALT', 'Small Sachet', 10000, 'Maggi seasoning cubes, small sachet.'),
    ('Knorr', 'knorr', 'SEASONING CUBES AND SALT', 'Small Sachet', 10000, 'Knorr seasoning cubes, small sachet.'),
    ('Terra Seasoning', 'terra-seasoning', 'SEASONING CUBES AND SALT', 'Small Pack', 15000, 'Terra Seasoning cubes, small pack.'),
    ('Chicken Flavour Seasoning', 'chicken-flavour-seasoning', 'SEASONING CUBES AND SALT', 'Small Sachet', 10000, 'Chicken Flavour Seasoning, small sachet.'),
    ('Dangote Salt', 'dangote-salt', 'SEASONING CUBES AND SALT', '1kg', 60000, 'Dangote Refined Salt, 1kg pack.'),
    ('Golden Penny Salt', 'golden-penny-salt', 'SEASONING CUBES AND SALT', '1kg', 60000, 'Golden Penny Salt, 1kg pack.'),

    ('Semovita', 'semovita', 'SEMOLINA', '1kg', 230000, 'Golden Penny Semovita, 1kg pack.'),
    ('Mama Gold', 'mama-gold', 'SEMOLINA', '1kg', 220000, 'Mama Gold Semolina, 1kg pack.'),

    ('Gino Tomato Paste', 'gino-tomato-paste', 'TOMATO PASTE', 'Small Sachet', 20000, 'Gino Tomato Paste, small sachet.'),
    ('Terra Tomato Paste', 'terra-tomato-paste', 'TOMATO PASTE', 'Small Sachet', 20000, 'Terra Tomato Paste, small sachet.'),
    ('Party Jollof', 'party-jollof', 'TOMATO PASTE', 'Small Sachet', 20000, 'Party Jollof Tomato Paste, small sachet.'),
    ('Derica Tomato Paste', 'derica-tomato-paste', 'TOMATO PASTE', 'Small Sachet', 20000, 'Derica Tomato Paste, small sachet.'),

    ('Scotch Bonnet Pepper (Rodo)', 'scotch-bonnet-pepper-rodo', 'FRESH VEGETABLES AND PEPPERS', '1kg', 370000, 'Fresh Scotch Bonnet Pepper (Rodo), 1kg.'),
    ('Tomatoes', 'tomatoes', 'FRESH VEGETABLES AND PEPPERS', '1kg', 120000, 'Fresh Tomatoes, 1kg.'),
    ('Bell Pepper (Tatashe)', 'bell-pepper-tatashe', 'FRESH VEGETABLES AND PEPPERS', '1kg', 380000, 'Fresh Bell Pepper (Tatashe), 1kg.'),
    ('Cayenne Pepper (Shombo)', 'cayenne-pepper-shombo', 'FRESH VEGETABLES AND PEPPERS', '1kg', 380000, 'Fresh Cayenne Pepper (Shombo), 1kg.'),
    ('Onions', 'onions', 'FRESH VEGETABLES AND PEPPERS', '1kg', 170000, 'Fresh Onions, 1kg.'),

    ('Curry Masala', 'curry-masala', 'SPICES AND COOKING INGREDIENTS', 'Small Sachet', 20000, 'Curry Masala spice, small sachet.'),
    ('Garlic Flavour Spice', 'garlic-flavour-spice', 'SPICES AND COOKING INGREDIENTS', 'Small Sachet', 15000, 'Garlic Flavour Spice, small sachet.'),
    ('Ginger Flavour Spice', 'ginger-flavour-spice', 'SPICES AND COOKING INGREDIENTS', 'Small Sachet', 15000, 'Ginger Flavour Spice, small sachet.'),

    ('Titus', 'titus', 'CANNED FISH', '1 Small Tin', 150000, 'Titus Sardines, 1 small tin.'),
    ('Geisha', 'geisha', 'CANNED FISH', '1 Small Tin', 150000, 'Geisha Mackerel in Tomato Sauce, 1 small tin.'),

    ('Dano Milk', 'dano-milk', 'BEVERAGES AND BREAKFAST PRODUCTS', 'Small Sachet', 20000, 'Dano Milk Powder, small sachet.'),
    ('Peak Milk', 'peak-milk', 'BEVERAGES AND BREAKFAST PRODUCTS', 'Small Sachet', 25000, 'Peak Milk Powder, small sachet.'),
    ('Three Crowns Milk', 'three-crowns-milk', 'BEVERAGES AND BREAKFAST PRODUCTS', 'Small Sachet', 20000, 'Three Crowns Milk, small sachet.'),
    ('Cowbell Milk', 'cowbell-milk', 'BEVERAGES AND BREAKFAST PRODUCTS', 'Small Sachet', 20000, 'Cowbell Milk Powder, small sachet.'),
    ('Milo', 'milo', 'BEVERAGES AND BREAKFAST PRODUCTS', '400g Refill Pack', 350000, 'Nestle Milo, 400g refill pack.'),
    ('Bonavita', 'bonavita', 'BEVERAGES AND BREAKFAST PRODUCTS', '400g Pack', 250000, 'Bonavita Cocoa Beverage, 400g pack.'),
    ('Ovaltine', 'ovaltine', 'BEVERAGES AND BREAKFAST PRODUCTS', '400g Refill Pack', 350000, 'Ovaltine Beverage, 400g refill pack.'),
    ('Cornflakes', 'cornflakes', 'BEVERAGES AND BREAKFAST PRODUCTS', '500g Pack', 300000, 'Cornflakes Cereal, 500g pack.'),
    ('Golden Morn', 'golden-morn', 'BEVERAGES AND BREAKFAST PRODUCTS', '500g Pack', 250000, 'Nestle Golden Morn, 500g pack.'),
    ('Coco Pops', 'coco-pops', 'BEVERAGES AND BREAKFAST PRODUCTS', '350g Pack', 350000, 'Kellogg''s Coco Pops, 350g pack.')
)
INSERT INTO "Product" ("id", "name", "sku", "description", "priceCents", "currency", "imageUrl", "unitId", "categoryId", "isActive", "createdAt", "updatedAt")
SELECT
  gen_random_uuid(),
  c."name",
  c."sku",
  c."description",
  c."priceCents",
  'NGN',
  NULL,
  u.id,
  cat.id,
  true,
  NOW(),
  NOW()
FROM catalogue c
JOIN "Category" cat ON cat."name" = c."categoryName"
JOIN "Unit" u ON u."name" = c."unitName"
ON CONFLICT ("sku") DO UPDATE SET
  "name" = EXCLUDED."name",
  "description" = EXCLUDED."description",
  "priceCents" = EXCLUDED."priceCents",
  "unitId" = EXCLUDED."unitId",
  "categoryId" = EXCLUDED."categoryId",
  "isActive" = true,
  "updatedAt" = NOW();

-- 5. Ensure every active product in the 55-item catalogue has an Inventory row (50 units for new ones)
INSERT INTO "Inventory" ("id", "productId", "quantity", "lowStockThreshold", "createdAt", "updatedAt")
SELECT gen_random_uuid(), p.id, 50, 10, NOW(), NOW()
FROM "Product" p
LEFT JOIN "Inventory" i ON i."productId"::text = p.id::text
WHERE i.id IS NULL
  AND p."isActive" = true;

-- 6. Deactivate non-55 products referenced by existing published bundles (cannot delete due to FK)
UPDATE "Product"
SET "isActive" = false, "updatedAt" = NOW()
WHERE id::text IN (
  '1316321b-c828-4623-a1f7-45aff8f2f4e3', -- Beans
  '7218cfd0-c320-40e8-b835-70450f16ddc6', -- Butter
  'e0a46d6a-22de-4cc0-a18f-58150ba84e3d', -- Garri
  '5aadd6d7-1a61-4740-b8f6-99d07e15e8a4', -- Maggi (old Pack)
  'fc7872e0-2f5d-4cbf-9e68-da7c9fc2fab1', -- Noodles
  'df912956-2067-4471-876a-50588d84bea6', -- Rice
  'b1aded4b-b746-4621-99a7-c913d0d09805', -- Sachet Tomato
  '2627f89d-5f18-461a-a54b-678536760d15', -- Salt
  'df9cdcfd-e29d-4417-b9ff-ae14009a5a24', -- Semo
  'bd8659e2-3f1f-4161-8ad8-f44176fa5530'  -- Spaghetti
);

-- 7. Delete the 15 unreferenced non-55 products (and their Inventory rows)
DELETE FROM "Inventory"
WHERE "productId"::text IN (
  '06a6932a-4b91-4519-9c27-d836cbe99962',
  '95673474-e64b-4834-a461-d5246a8ceb66',
  '80f46380-8561-49ee-b911-4d11534bf049',
  'c07d4e98-e924-4f21-b0e7-abe52544de02',
  'ac6fe886-4e4e-4e81-a8f7-c7e9c7870f37',
  'a6b6cd4c-e80a-48ae-a8bc-890ddd408490',
  'df1d1155-fd53-4590-adca-72a00a1eeca3',
  '835257b8-e381-4780-affd-5e77e1dcc329',
  'cde3ed92-120f-499b-b820-1a72f7b01298',
  '8a73a5b0-709a-42f2-9c76-1b1f6096c167',
  '53d306fb-2646-4e4c-9b46-438b4bcdbe8d',
  'efb9fa33-e543-4a92-9022-cafe96df8d7c',
  '5ad8851f-1206-4d54-bd00-1bd851739cc6',
  'b18f7aaf-9edf-47a2-84b2-7947c332a8a2',
  '989ddf57-a90d-4fe0-b030-ff5f21ed9fc1'
);

DELETE FROM "Product"
WHERE id::text IN (
  '06a6932a-4b91-4519-9c27-d836cbe99962',
  '95673474-e64b-4834-a461-d5246a8ceb66',
  '80f46380-8561-49ee-b911-4d11534bf049',
  'c07d4e98-e924-4f21-b0e7-abe52544de02',
  'ac6fe886-4e4e-4e81-a8f7-c7e9c7870f37',
  'a6b6cd4c-e80a-48ae-a8bc-890ddd408490',
  'df1d1155-fd53-4590-adca-72a00a1eeca3',
  '835257b8-e381-4780-affd-5e77e1dcc329',
  'cde3ed92-120f-499b-b820-1a72f7b01298',
  '8a73a5b0-709a-42f2-9c76-1b1f6096c167',
  '53d306fb-2646-4e4c-9b46-438b4bcdbe8d',
  'efb9fa33-e543-4a92-9022-cafe96df8d7c',
  '5ad8851f-1206-4d54-bd00-1bd851739cc6',
  'b18f7aaf-9edf-47a2-84b2-7947c332a8a2',
  '989ddf57-a90d-4fe0-b030-ff5f21ed9fc1'
);

-- 8. Audit Log entry
INSERT INTO "AuditLog" ("id", "action", "targetTable", "targetId", "newValues")
VALUES (
  gen_random_uuid(),
  'CATALOGUE_55_ONBOARDED',
  'Product',
  '55-product-catalogue',
  '{"created":51,"updated":4,"deactivatedBundleDeps":10,"deletedUnreferenced":15,"startingStock":50}'::jsonb
);

COMMIT;
