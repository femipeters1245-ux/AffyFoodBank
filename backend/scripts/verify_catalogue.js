// backend/scripts/verify_catalogue.js
require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const expected = [
  ['Nigerian/Local Rice', 'RICE, BEANS AND GARRI', '1 Derica', 1300],
  ['Imported Rice', 'RICE, BEANS AND GARRI', '1 Derica', 2200],
  ['Oloyin Beans', 'RICE, BEANS AND GARRI', '1 Derica', 1200],
  ['Drum Beans', 'RICE, BEANS AND GARRI', '1 Derica', 1000],
  ['White Beans', 'RICE, BEANS AND GARRI', '1 Derica', 1000],
  ['Yellow Garri', 'RICE, BEANS AND GARRI', '1 Derica', 400],
  ['White Garri', 'RICE, BEANS AND GARRI', '1 Derica', 400],
  ['Golden Penny Spaghetti', 'SPAGHETTI AND NOODLES', '500g', 1200],
  ['Crown Spaghetti', 'SPAGHETTI AND NOODLES', '500g', 1100],
  ["Mama's Pride Spaghetti", 'SPAGHETTI AND NOODLES', '500g', 1100],
  ['Aunty B Spaghetti', 'SPAGHETTI AND NOODLES', '500g', 1000],
  ['Indomie Noodles', 'SPAGHETTI AND NOODLES', '70g', 350],
  ['Golden Penny Noodles', 'SPAGHETTI AND NOODLES', 'Standard Small Pack', 350],
  ['Kings Oil', 'COOKING OIL AND EGGS', '1 Litre', 3200],
  ['Power Oil', 'COOKING OIL AND EGGS', '1 Litre', 3000],
  ['Mamador', 'COOKING OIL AND EGGS', '1 Litre', 3000],
  ['Palm Oil', 'COOKING OIL AND EGGS', '75cl Bottle', 1500],
  ['Egg', 'COOKING OIL AND EGGS', '1 Piece', 200],
  ['Blue Band', 'BUTTER AND MARGARINE', '250g', 1500],
  ['Golden Penny Butter', 'BUTTER AND MARGARINE', '250g', 1300],
  ['Maggi', 'SEASONING CUBES AND SALT', 'Small Sachet', 100],
  ['Knorr', 'SEASONING CUBES AND SALT', 'Small Sachet', 100],
  ['Terra Seasoning', 'SEASONING CUBES AND SALT', 'Small Pack', 150],
  ['Chicken Flavour Seasoning', 'SEASONING CUBES AND SALT', 'Small Sachet', 100],
  ['Dangote Salt', 'SEASONING CUBES AND SALT', '1kg', 600],
  ['Golden Penny Salt', 'SEASONING CUBES AND SALT', '1kg', 600],
  ['Semovita', 'SEMOLINA', '1kg', 2300],
  ['Mama Gold', 'SEMOLINA', '1kg', 2200],
  ['Gino Tomato Paste', 'TOMATO PASTE', 'Small Sachet', 200],
  ['Terra Tomato Paste', 'TOMATO PASTE', 'Small Sachet', 200],
  ['Party Jollof', 'TOMATO PASTE', 'Small Sachet', 200],
  ['Derica Tomato Paste', 'TOMATO PASTE', 'Small Sachet', 200],
  ['Scotch Bonnet Pepper (Rodo)', 'FRESH VEGETABLES AND PEPPERS', '1kg', 3700],
  ['Tomatoes', 'FRESH VEGETABLES AND PEPPERS', '1kg', 1200],
  ['Bell Pepper (Tatashe)', 'FRESH VEGETABLES AND PEPPERS', '1kg', 3800],
  ['Cayenne Pepper (Shombo)', 'FRESH VEGETABLES AND PEPPERS', '1kg', 3800],
  ['Onions', 'FRESH VEGETABLES AND PEPPERS', '1kg', 1700],
  ['Curry Powder', 'SPICES AND COOKING INGREDIENTS', 'Small Sachet', 150],
  ['Thyme', 'SPICES AND COOKING INGREDIENTS', 'Small Sachet', 150],
  ['Curry Masala', 'SPICES AND COOKING INGREDIENTS', 'Small Sachet', 200],
  ['Garlic Flavour Spice', 'SPICES AND COOKING INGREDIENTS', 'Small Sachet', 150],
  ['Ginger Flavour Spice', 'SPICES AND COOKING INGREDIENTS', 'Small Sachet', 150],
  ['Sardines', 'CANNED FISH', '1 Small Tin', 1500],
  ['Titus', 'CANNED FISH', '1 Small Tin', 1500],
  ['Geisha', 'CANNED FISH', '1 Small Tin', 1500],
  ['Dano Milk', 'BEVERAGES AND BREAKFAST PRODUCTS', 'Small Sachet', 200],
  ['Peak Milk', 'BEVERAGES AND BREAKFAST PRODUCTS', 'Small Sachet', 250],
  ['Three Crowns Milk', 'BEVERAGES AND BREAKFAST PRODUCTS', 'Small Sachet', 200],
  ['Cowbell Milk', 'BEVERAGES AND BREAKFAST PRODUCTS', 'Small Sachet', 200],
  ['Milo', 'BEVERAGES AND BREAKFAST PRODUCTS', '400g Refill Pack', 3500],
  ['Bonavita', 'BEVERAGES AND BREAKFAST PRODUCTS', '400g Pack', 2500],
  ['Ovaltine', 'BEVERAGES AND BREAKFAST PRODUCTS', '400g Refill Pack', 3500],
  ['Cornflakes', 'BEVERAGES AND BREAKFAST PRODUCTS', '500g Pack', 3000],
  ['Golden Morn', 'BEVERAGES AND BREAKFAST PRODUCTS', '500g Pack', 2500],
  ['Coco Pops', 'BEVERAGES AND BREAKFAST PRODUCTS', '350g Pack', 3500],
];

async function main() {
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const [p, c, u, i] = await Promise.all([
    sb.from('Product').select('id,name,sku,priceCents,isActive,imageUrl,categoryId,unitId'),
    sb.from('Category').select('id,name'),
    sb.from('Unit').select('id,name'),
    sb.from('Inventory').select('productId,quantity'),
  ]);

  const catMap = Object.fromEntries((c.data || []).map((x) => [x.id, x.name]));
  const unitMap = Object.fromEntries((u.data || []).map((x) => [x.id, x.name]));
  const invMap = Object.fromEntries((i.data || []).map((x) => [x.productId, Number(x.quantity)]));

  const active = (p.data || []).filter((x) => x.isActive);
  const inactive = (p.data || []).filter((x) => !x.isActive);

  let pass = 0;
  let fail = 0;
  const needsImg = [];
  const catCounts = {};

  for (const [name, cat, unit, naira] of expected) {
    const row = active.find((x) => x.name === name);
    const ok =
      !!row &&
      catMap[row.categoryId] === cat &&
      unitMap[row.unitId] === unit &&
      Number(row.priceCents) === naira * 100 &&
      (invMap[row.id] ?? 0) > 0;
    if (ok) {
      pass++;
      catCounts[cat] = (catCounts[cat] || 0) + 1;
      if (!row.imageUrl) needsImg.push(`${name} (${cat})`);
    } else {
      fail++;
      console.log('FAIL:', name, row ? { cat: catMap[row.categoryId], unit: unitMap[row.unitId], price: Number(row.priceCents) / 100, stock: invMap[row.id] } : 'NOT FOUND');
    }
  }

  console.log(
    JSON.stringify(
      {
        totalProductsInDb: (p.data || []).length,
        activeCount: active.length,
        inactiveBundleDeps: inactive.map((x) => x.name),
        pass,
        fail,
        catCounts,
        needsImageCount: needsImg.length,
        needsImg,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
