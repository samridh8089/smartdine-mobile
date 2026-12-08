/**
 * Recipe Batch Stock Planner & 1-Click Bulk Stock-In Service (Mobile APK)
 *
 * Mirrors `src/lib/recipeStockPlanner.ts` and frozen unit/WAC rules for React Native Expo.
 * Pure ESM JavaScript with optional injected Supabase client for direct Node contract testing.
 */

import { findAliasMatchingInventoryItem } from './aiRecipeHinglish.js';

const UNIT_MAP = {
  gram: { category: 'mass', toBaseFactor: 1 },
  g: { category: 'mass', toBaseFactor: 1 },
  kg: { category: 'mass', toBaseFactor: 1000 },
  kilogram: { category: 'mass', toBaseFactor: 1000 },
  mg: { category: 'mass', toBaseFactor: 0.001 },
  milligram: { category: 'mass', toBaseFactor: 0.001 },

  ml: { category: 'volume', toBaseFactor: 1 },
  millilitre: { category: 'volume', toBaseFactor: 1 },
  litre: { category: 'volume', toBaseFactor: 1000 },
  l: { category: 'volume', toBaseFactor: 1000 },
  tbsp: { category: 'volume', toBaseFactor: 15 },
  tablespoon: { category: 'volume', toBaseFactor: 15 },
  tsp: { category: 'volume', toBaseFactor: 5 },
  teaspoon: { category: 'volume', toBaseFactor: 5 },

  piece: { category: 'count', toBaseFactor: 1 },
  pcs: { category: 'count', toBaseFactor: 1 },
  unit: { category: 'count', toBaseFactor: 1 },
  dozen: { category: 'count', toBaseFactor: 12 },

  packet: { category: 'count', toBaseFactor: 1 },
  box: { category: 'count', toBaseFactor: 1 },
  bottle: { category: 'count', toBaseFactor: 1 },
  can: { category: 'count', toBaseFactor: 1 },
  jar: { category: 'count', toBaseFactor: 1 },
  bag: { category: 'count', toBaseFactor: 1 },
  pouch: { category: 'count', toBaseFactor: 1 },
  tray: { category: 'count', toBaseFactor: 1 },
  crate: { category: 'count', toBaseFactor: 1 }
};

const APPROX_MANDI_RATES = [
  { keywords: ['saffron', 'kesar'], rate: 180, unit: 'gram' },
  { keywords: ['green cardamom', 'cardamom', 'elaichi'], rate: 2200, unit: 'kg' },
  { keywords: ['ginger garlic paste', 'ginger-garlic'], rate: 150, unit: 'kg' },
  { keywords: ['pure desi ghee', 'desi ghee', 'ghee'], rate: 650, unit: 'litre' },
  { keywords: ['tomato puree', 'onion gravy', 'makhani gravy', 'gravy'], rate: 95, unit: 'litre' },
  { keywords: ['pizza sauce', 'pasta sauce', 'tomato ketchup', 'ketchup', 'mayonnaise', 'sauce'], rate: 160, unit: 'kg' },
  { keywords: ['soy sauce', 'vinegar'], rate: 110, unit: 'litre' },
  { keywords: ['olive oil'], rate: 750, unit: 'litre' },
  { keywords: ['cooking oil', 'refined oil', 'mustard oil', 'sunflower oil', 'oil', 'tel'], rate: 145, unit: 'litre' },
  { keywords: ['fresh cream', 'cream', 'malai'], rate: 220, unit: 'litre' },
  { keywords: ['full cream milk', 'milk', 'doodh'], rate: 66, unit: 'litre' },
  { keywords: ['condensed milk', 'khoya', 'mawa'], rate: 360, unit: 'kg' },
  { keywords: ['paneer', 'cottage cheese'], rate: 380, unit: 'kg' },
  { keywords: ['mozzarella', 'cheddar', 'cheese'], rate: 480, unit: 'kg' },
  { keywords: ['butter', 'makhan'], rate: 540, unit: 'kg' },
  { keywords: ['curd', 'yogurt', 'dahi'], rate: 80, unit: 'kg' },
  { keywords: ['basmati rice', 'basmati'], rate: 110, unit: 'kg' },
  { keywords: ['rice', 'chawal'], rate: 65, unit: 'kg' },
  { keywords: ['maida', 'refined flour', 'wheat flour', 'atta', 'flour'], rate: 42, unit: 'kg' },
  { keywords: ['besan', 'gram flour'], rate: 90, unit: 'kg' },
  { keywords: ['urad dal', 'moong dal', 'toor dal', 'dal', 'lentil', 'rajma', 'chana', 'chole'], rate: 135, unit: 'kg' },
  { keywords: ['cashew', 'kaju'], rate: 850, unit: 'kg' },
  { keywords: ['almond', 'badam'], rate: 780, unit: 'kg' },
  { keywords: ['pistachio', 'pista'], rate: 1100, unit: 'kg' },
  { keywords: ['raisin', 'kishmish'], rate: 380, unit: 'kg' },
  { keywords: ['kasuri methi'], rate: 450, unit: 'kg' },
  { keywords: ['garam masala', 'biryani masala', 'kitchen king', 'chili powder', 'chilli powder', 'turmeric', 'haldi', 'cumin', 'jeera', 'spices', 'masala'], rate: 520, unit: 'kg' },
  { keywords: ['baking powder', 'baking soda'], rate: 320, unit: 'kg' },
  { keywords: ['sugar syrup'], rate: 90, unit: 'litre' },
  { keywords: ['sugar', 'cheeni', 'jaggery', 'gur'], rate: 45, unit: 'kg' },
  { keywords: ['salt', 'namak'], rate: 22, unit: 'kg' },
  { keywords: ['fried onion', 'birista'], rate: 260, unit: 'kg' },
  { keywords: ['onion', 'pyaz'], rate: 35, unit: 'kg' },
  { keywords: ['tomato', 'tamatar'], rate: 40, unit: 'kg' },
  { keywords: ['potato', 'aloo'], rate: 28, unit: 'kg' },
  { keywords: ['carrot', 'gajar'], rate: 45, unit: 'kg' },
  { keywords: ['capsicum', 'shimla mirch', 'bell pepper'], rate: 70, unit: 'kg' },
  { keywords: ['mushroom'], rate: 180, unit: 'kg' },
  { keywords: ['ginger', 'adrak'], rate: 140, unit: 'kg' },
  { keywords: ['garlic', 'lehsun'], rate: 160, unit: 'kg' },
  { keywords: ['green chilli', 'hari mirch', 'chilli'], rate: 75, unit: 'kg' },
  { keywords: ['coriander', 'dhaniya', 'mint', 'pudina'], rate: 80, unit: 'kg' },
  { keywords: ['lemon', 'nimbu'], rate: 90, unit: 'kg' },
  { keywords: ['peas', 'matar'], rate: 90, unit: 'kg' },
  { keywords: ['spinach', 'palak', 'lettuce', 'cabbage', 'cauliflower', 'gobhi'], rate: 45, unit: 'kg' },
  { keywords: ['mixed vegetable', 'vegetables'], rate: 70, unit: 'kg' },
  { keywords: ['chicken'], rate: 240, unit: 'kg' },
  { keywords: ['mutton', 'lamb'], rate: 750, unit: 'kg' },
  { keywords: ['fish'], rate: 380, unit: 'kg' },
  { keywords: ['prawn'], rate: 550, unit: 'kg' },
  { keywords: ['egg', 'anda'], rate: 7, unit: 'piece' },
  { keywords: ['patty', 'tikki'], rate: 25, unit: 'piece' },
  { keywords: ['pizza base'], rate: 18, unit: 'piece' },
  { keywords: ['burger bun', 'bun', 'pav'], rate: 8, unit: 'piece' },
  { keywords: ['bread', 'loaf'], rate: 45, unit: 'packet' },
  { keywords: ['coffee', 'espresso'], rate: 900, unit: 'kg' },
  { keywords: ['tea', 'chai'], rate: 420, unit: 'kg' },
  { keywords: ['coke', 'pepsi', 'soda', 'soft drink'], rate: 30, unit: 'bottle' },
  { keywords: ['brownie'], rate: 450, unit: 'kg' },
  { keywords: ['ice cube', 'ice'], rate: 10, unit: 'kg' },
  { keywords: ['filtered water', 'water', 'pani'], rate: 0, unit: 'litre' }
];

export function normalizeUnit(unit) {
  if (!unit) return 'piece';
  const norm = String(unit).toLowerCase().trim();
  if (norm === 'g' || norm === 'grams') return 'gram';
  if (norm === 'kilograms') return 'kg';
  if (norm === 'milligrams') return 'mg';
  if (norm === 'l' || norm === 'litres' || norm === 'liters') return 'litre';
  if (norm === 'millilitres' || norm === 'milliliters') return 'ml';
  if (norm === 'pcs' || norm === 'pieces') return 'piece';
  if (norm === 'tbsp' || norm === 'tablespoons') return 'tablespoon';
  if (norm === 'tsp' || norm === 'teaspoons') return 'teaspoon';
  if (norm === 'packets' || norm === 'pack') return 'packet';
  if (norm === 'boxes') return 'box';
  if (norm === 'bottles') return 'bottle';
  if (norm === 'cans') return 'can';
  if (norm === 'jars') return 'jar';
  if (norm === 'bags') return 'bag';
  if (norm === 'pouches') return 'pouch';
  if (norm === 'trays') return 'tray';
  if (norm === 'crates') return 'crate';
  if (norm === 'dozens') return 'dozen';
  return norm;
}

export function areUnitsCompatible(unitA, unitB) {
  const normA = normalizeUnit(unitA);
  const normB = normalizeUnit(unitB);
  if (normA === normB) return true;
  const mapA = UNIT_MAP[normA];
  const mapB = UNIT_MAP[normB];
  if (!mapA || !mapB) return false;
  return mapA.category === mapB.category;
}

export function convertUnit(quantity, fromUnit, toUnit) {
  if (isNaN(quantity) || quantity === 0) return 0;
  const normFrom = normalizeUnit(fromUnit);
  const normTo = normalizeUnit(toUnit);
  if (normFrom === normTo) return quantity;
  const mapFrom = UNIT_MAP[normFrom];
  const mapTo = UNIT_MAP[normTo];
  if (!mapFrom || !mapTo || mapFrom.category !== mapTo.category) {
    throw new Error(`Incompatible unit conversion from "${fromUnit}" to "${toUnit}".`);
  }
  const inBase = quantity * mapFrom.toBaseFactor;
  return parseFloat((inBase / mapTo.toBaseFactor).toFixed(6));
}

function roundTo(val, decimals = 4) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return parseFloat(num.toFixed(decimals));
}

function roundCurrency(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return parseFloat(num.toFixed(2));
}

export function formatStock(val) {
  const num = Number(val || 0);
  return parseFloat(num.toFixed(3)).toString();
}

export function formatCurrency(val) {
  const num = Number(val || 0);
  if (num > 0 && num < 0.01) {
    return (Math.round((num + Number.EPSILON) * 10000) / 10000).toFixed(4);
  }
  return (Math.round((num + Number.EPSILON) * 100) / 100).toFixed(2);
}

export function calculateWeightedAverageCost(oldStock, oldCost, newStock, newCost) {
  const cleanOldStock = Math.max(0, Number(oldStock || 0));
  const cleanOldCost = Math.max(0, Number(oldCost || 0));
  const cleanNewStock = Math.max(0, Number(newStock || 0));
  const cleanNewCost = Math.max(0, Number(newCost || 0));
  const totalStock = cleanOldStock + cleanNewStock;

  if (cleanOldStock > 0 && cleanOldCost > 0 && totalStock > 0) {
    const totalValue = cleanOldStock * cleanOldCost + cleanNewStock * cleanNewCost;
    return parseFloat((totalValue / totalStock).toFixed(6));
  }
  return cleanNewCost > 0 ? parseFloat(cleanNewCost.toFixed(6)) : parseFloat(cleanOldCost.toFixed(6));
}

export function convertQuantitySafe(qty, fromUnit, toUnit) {
  const val = Number(qty || 0);
  if (!Number.isFinite(val) || val === 0) {
    return { quantity: 0, hasUnitMismatch: !areUnitsCompatible(fromUnit, toUnit) };
  }
  const normFrom = normalizeUnit(fromUnit);
  const normTo = normalizeUnit(toUnit);
  if (normFrom === normTo) return { quantity: val, hasUnitMismatch: false };
  if (areUnitsCompatible(normFrom, normTo)) {
    return { quantity: convertUnit(val, normFrom, normTo), hasUnitMismatch: false };
  }

  const catFrom = UNIT_MAP[normFrom]?.category;
  const catTo = UNIT_MAP[normTo]?.category;
  if ((catFrom === 'volume' && catTo === 'mass') || (catFrom === 'mass' && catTo === 'volume')) {
    const inBase = val * (UNIT_MAP[normFrom]?.toBaseFactor || 1);
    const out = inBase / (UNIT_MAP[normTo]?.toBaseFactor || 1);
    return { quantity: roundTo(out, 6), hasUnitMismatch: true };
  }
  return { quantity: val, hasUnitMismatch: true };
}

export function convertRateBetweenUnits(rate, fromRateUnit, toRateUnit) {
  const r = Number(rate || 0);
  if (!Number.isFinite(r) || r <= 0) return 0;
  const normFrom = normalizeUnit(fromRateUnit);
  const normTo = normalizeUnit(toRateUnit);
  if (normFrom === normTo) return roundTo(r, 4);

  if (areUnitsCompatible(normFrom, normTo)) {
    const factor = convertUnit(1, normTo, normFrom);
    return roundTo(r * factor, 4);
  }
  const catFrom = UNIT_MAP[normFrom]?.category;
  const catTo = UNIT_MAP[normTo]?.category;
  if ((catFrom === 'volume' && catTo === 'mass') || (catFrom === 'mass' && catTo === 'volume')) {
    const factor = (UNIT_MAP[normTo]?.toBaseFactor || 1) / (UNIT_MAP[normFrom]?.toBaseFactor || 1);
    return roundTo(r * factor, 4);
  }
  return roundTo(r, 4);
}

export function getPlannerCompatibleUnits(itemUnit) {
  const norm = normalizeUnit(itemUnit);
  const mapping = UNIT_MAP[norm];
  if (!mapping) return [{ value: itemUnit || 'unit', label: itemUnit || 'unit' }];

  if (mapping.category === 'mass') {
    return [
      { value: 'kg', label: 'kg' },
      { value: 'gram', label: 'gram' },
      { value: 'mg', label: 'mg' }
    ];
  }
  if (mapping.category === 'volume') {
    return [
      { value: 'litre', label: 'litre' },
      { value: 'ml', label: 'ml' },
      { value: 'tbsp', label: 'tbsp' },
      { value: 'tsp', label: 'tsp' }
    ];
  }
  const baseCount = [
    { value: 'piece', label: 'piece' },
    { value: 'dozen', label: 'dozen (12)' },
    { value: 'packet', label: 'packet' },
    { value: 'bottle', label: 'bottle' },
    { value: 'box', label: 'box' }
  ];
  if (!baseCount.some(u => u.value === norm)) {
    return [{ value: itemUnit, label: itemUnit }, ...baseCount];
  }
  return baseCount;
}

export function choosePracticalBuyUnit(totalInItemUnit, itemUnit) {
  const norm = normalizeUnit(itemUnit);
  const mapping = UNIT_MAP[norm];
  if (!mapping) return itemUnit || 'unit';

  if (mapping.category === 'mass') {
    const totalGrams = convertUnit(Math.max(0, totalInItemUnit), norm, 'gram');
    if (norm === 'kg' || totalGrams >= 500) return 'kg';
    return 'gram';
  }
  if (mapping.category === 'volume') {
    const totalMl = convertUnit(Math.max(0, totalInItemUnit), norm, 'ml');
    if (norm === 'litre' || totalMl >= 500) return 'litre';
    return 'ml';
  }
  return itemUnit || 'piece';
}

export function chooseDefaultRateUnit(unit) {
  const norm = normalizeUnit(unit);
  const mapping = UNIT_MAP[norm];
  if (!mapping) return unit || 'piece';
  if (mapping.category === 'mass') return 'kg';
  if (mapping.category === 'volume') return 'litre';
  return norm;
}

function matchesRateKeyword(text, keyword) {
  if (!text || !keyword) return false;
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:s|es)?(?:[^a-z0-9]|$)`, 'i');
  return regex.test(text);
}

export function resolveApproxMarketRate(itemName, savedCostPerUnit, itemUnit, targetBuyUnit) {
  const saved = Number(savedCostPerUnit || 0);
  if (Number.isFinite(saved) && saved > 0) {
    return {
      rate: roundCurrency(convertRateBetweenUnits(saved, itemUnit, targetBuyUnit)),
      source: 'saved'
    };
  }

  const clean = (itemName || '').toLowerCase().trim();
  if (clean) {
    for (const entry of APPROX_MANDI_RATES) {
      if (entry.keywords.some(kw => matchesRateKeyword(clean, kw))) {
        if (entry.rate === 0) return { rate: 0, source: 'approx' };
        return {
          rate: roundCurrency(convertRateBetweenUnits(entry.rate, entry.unit, targetBuyUnit)),
          source: 'approx'
        };
      }
    }
  }
  return { rate: 0, source: 'missing' };
}

export function computePlannerLineTotal(buyQty, buyUnit, approxRate, rateUnit) {
  const q = Number(buyQty || 0);
  const r = Number(approxRate || 0);
  if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(r) || r < 0) return 0;
  const { quantity: qtyInRateUnit } = convertQuantitySafe(q, buyUnit, rateUnit || buyUnit);
  return roundCurrency(qtyInRateUnit * r);
}

export function getRecipeDisplayLabel(recipe, menuItems = []) {
  const dish = menuItems.find(m => m.id === recipe.menu_item_id) || recipe.menu_items;
  const dishName = dish?.name || 'Recipe';
  if (recipe.variant_id && dish?.variants) {
    const variant = dish.variants.find(v => v.id === recipe.variant_id);
    if (variant?.name) return `${dishName} (${variant.name})`;
  }
  if (recipe.serving_size && recipe.serving_size !== '1 Portion') {
    return `${dishName} (${recipe.serving_size})`;
  }
  return dishName;
}

export function buildRecipeBatchShoppingList({
  batches,
  recipes,
  menuItems = [],
  inventoryItems,
  qtyMode = 'exact'
}) {
  const itemMap = new Map();
  (inventoryItems || []).forEach(item => {
    if (item?.id) {
      itemMap.set(item.id, item);
    }
  });

  const aggregated = new Map();

  for (const batch of batches || []) {
    const portions = Number(batch.portions || 0);
    if (!batch.recipeId || !Number.isFinite(portions) || portions <= 0) continue;

    const recipe = (recipes || []).find(r => r.id === batch.recipeId);
    if (!recipe || !Array.isArray(recipe.inventory_recipe_ingredients)) continue;

    const dishLabel = getRecipeDisplayLabel(recipe, menuItems);

    for (const ing of recipe.inventory_recipe_ingredients) {
      const invItem = itemMap.get(ing.inventory_item_id);
      if (!invItem) continue;

      const perPortionQty = Number(ing.quantity || 0);
      if (!Number.isFinite(perPortionQty) || perPortionQty <= 0) continue;

      const scaledRecipeQty = perPortionQty * portions;
      const { quantity: qtyInItemUnit, hasUnitMismatch } = convertQuantitySafe(
        scaledRecipeQty,
        ing.unit || invItem.unit,
        invItem.unit
      );

      const existing = aggregated.get(invItem.id);
      if (existing) {
        existing.requiredInItemUnit += qtyInItemUnit;
        existing.hasUnitMismatch = existing.hasUnitMismatch || hasUnitMismatch;
        existing.rawBreakdowns.push({ recipeId: recipe.id, dishLabel, portions, qtyInItemUnit });
      } else {
        aggregated.set(invItem.id, {
          item: invItem,
          requiredInItemUnit: qtyInItemUnit,
          hasUnitMismatch,
          rawBreakdowns: [{ recipeId: recipe.id, dishLabel, portions, qtyInItemUnit }]
        });
      }
    }
  }

  const rows = [];
  for (const entry of aggregated.values()) {
    const { item, requiredInItemUnit, hasUnitMismatch, rawBreakdowns } = entry;
    const buyUnit = choosePracticalBuyUnit(requiredInItemUnit, item.unit);
    const rateUnit = chooseDefaultRateUnit(item.unit || buyUnit);

    const { quantity: requiredInBuyUnitRaw } = convertQuantitySafe(requiredInItemUnit, item.unit, buyUnit);
    const currentStockInItemUnit = Math.max(0, Number(item.current_stock || 0));
    const { quantity: currentStockInBuyUnitRaw } = convertQuantitySafe(currentStockInItemUnit, item.unit, buyUnit);

    const requiredInBuyUnit = roundTo(requiredInBuyUnitRaw, 4);
    const currentStockInBuyUnit = roundTo(currentStockInBuyUnitRaw, 4);
    const shortfallInBuyUnit = roundTo(Math.max(0, requiredInBuyUnit - currentStockInBuyUnit), 4);
    const buyQty = qtyMode === 'shortfall' ? shortfallInBuyUnit : requiredInBuyUnit;

    const rateInfo = resolveApproxMarketRate(
      item.name,
      Number(item.cost_per_unit || 0),
      item.unit,
      rateUnit
    );
    const lineTotal = computePlannerLineTotal(buyQty, buyUnit, rateInfo.rate, rateUnit);

    rows.push({
      inventoryItemId: item.id,
      itemName: item.name,
      category: item.category || 'General',
      itemUnit: item.unit,
      currentStockInItemUnit: roundTo(currentStockInItemUnit, 4),
      currentStockInBuyUnit,
      requiredInItemUnit: roundTo(requiredInItemUnit, 4),
      requiredInBuyUnit,
      shortfallInBuyUnit,
      buyQty,
      buyUnit,
      approxRate: rateInfo.rate,
      rateUnit,
      rateSource: rateInfo.source,
      lineTotal,
      included: buyQty > 0,
      hasUnitMismatch,
      recipeBreakdown: rawBreakdowns.map(b => ({
        recipeId: b.recipeId,
        dishLabel: b.dishLabel,
        portions: b.portions,
        qtyInBuyUnit: roundTo(convertQuantitySafe(b.qtyInItemUnit, item.unit, buyUnit).quantity, 4)
      }))
    });
  }

  return rows.sort((a, b) => a.itemName.localeCompare(b.itemName));
}

export function updatePlannerRowUnit(row, newBuyUnit) {
  const { quantity: reqConverted } = convertQuantitySafe(row.requiredInItemUnit, row.itemUnit, newBuyUnit);
  const { quantity: stockConverted } = convertQuantitySafe(row.currentStockInItemUnit, row.itemUnit, newBuyUnit);
  const { quantity: buyConverted } = convertQuantitySafe(row.buyQty, row.buyUnit, newBuyUnit);

  const requiredInBuyUnit = roundTo(reqConverted, 4);
  const currentStockInBuyUnit = roundTo(stockConverted, 4);
  const shortfallInBuyUnit = roundTo(Math.max(0, requiredInBuyUnit - currentStockInBuyUnit), 4);
  const buyQty = roundTo(buyConverted, 4);

  const nextRateUnit = chooseDefaultRateUnit(newBuyUnit);
  const oldRateUnit = row.rateUnit || row.buyUnit || row.itemUnit;

  const newRate =
    row.approxRate > 0
      ? roundCurrency(convertRateBetweenUnits(row.approxRate, oldRateUnit, nextRateUnit))
      : 0;

  const lineTotal = computePlannerLineTotal(buyQty, newBuyUnit, newRate, nextRateUnit);

  return {
    ...row,
    buyUnit: newBuyUnit,
    rateUnit: nextRateUnit,
    requiredInBuyUnit,
    currentStockInBuyUnit,
    shortfallInBuyUnit,
    buyQty,
    approxRate: newRate,
    lineTotal,
    recipeBreakdown: (row.recipeBreakdown || []).map(b => ({
      ...b,
      qtyInBuyUnit: roundTo(convertQuantitySafe(b.qtyInBuyUnit, row.buyUnit, newBuyUnit).quantity, 4)
    }))
  };
}

export function updatePlannerRowAmount(row, newLineTotal) {
  const safeTotal = Number.isFinite(newLineTotal) && newLineTotal >= 0 ? roundCurrency(newLineTotal) : 0;
  const nextRateUnit = chooseDefaultRateUnit(row.rateUnit || row.itemUnit || row.buyUnit);
  const { quantity: qtyInRateUnit } = convertQuantitySafe(Number(row.buyQty || 0), row.buyUnit, nextRateUnit);
  const nextRate = qtyInRateUnit > 0 ? roundCurrency(safeTotal / qtyInRateUnit) : row.approxRate;

  return {
    ...row,
    rateUnit: nextRateUnit,
    approxRate: nextRate,
    lineTotal: safeTotal,
    rateSource: safeTotal > 0 ? 'manual' : row.rateSource
  };
}

export function normalizePlannerRowRates(row) {
  const currentRateUnit = row.rateUnit || row.buyUnit || row.itemUnit;
  const targetRateUnit = chooseDefaultRateUnit(currentRateUnit);
  if (normalizeUnit(currentRateUnit) === normalizeUnit(targetRateUnit)) {
    return { ...row, rateUnit: targetRateUnit };
  }
  const convertedRate =
    Number(row.approxRate || 0) > 0
      ? roundCurrency(convertRateBetweenUnits(row.approxRate, currentRateUnit, targetRateUnit))
      : 0;
  const convertedPlannedRate =
    row.plannedRate !== undefined && Number(row.plannedRate) > 0
      ? roundCurrency(convertRateBetweenUnits(row.plannedRate, currentRateUnit, targetRateUnit))
      : row.plannedRate;

  return {
    ...row,
    rateUnit: targetRateUnit,
    approxRate: convertedRate,
    plannedRate: convertedPlannedRate
  };
}

export function formatShoppingListText(rows, selectedBatchLabels = []) {
  const activeRows = (rows || []).filter(r => r.included && Number(r.buyQty) > 0);
  const grandTotal = activeRows.reduce((sum, r) => sum + Number(r.lineTotal || 0), 0);

  const lines = ['Bazaar Purchase List'];
  if (selectedBatchLabels.length > 0) {
    lines.push(`Plan: ${selectedBatchLabels.join(', ')}`);
  }
  lines.push('');

  activeRows.forEach((row, idx) => {
    const ratePart =
      row.approxRate > 0
        ? ` | Approx Rs.${formatCurrency(row.approxRate)}/${row.rateUnit} = Rs.${formatCurrency(row.lineTotal)}`
        : '';
    lines.push(`${idx + 1}. ${row.itemName}: ${formatStock(row.buyQty)} ${row.buyUnit}${ratePart}`);
  });

  lines.push('');
  lines.push(`Estimated Total (${activeRows.length} items): Rs.${formatCurrency(grandTotal)}`);
  return lines.join('\n');
}

export async function executeBulkRecipePurchase(params, supabaseClient) {
  const {
    restaurantId,
    rows,
    supplierName,
    invoiceNumber,
    notes,
    actorRole,
    batchIdempotencyKey,
    plannedRecipesSummary
  } = params;

  if (!supabaseClient) {
    return { success: false, error: 'Missing database client.' };
  }
  if (!restaurantId || !batchIdempotencyKey) {
    return { success: false, error: 'Missing restaurant or batch idempotency key.' };
  }

  const selectedRows = (rows || []).filter(r => r.included && Number(r.buyQty) > 0);
  if (selectedRows.length === 0) {
    return { success: false, error: 'Select at least one item with quantity greater than 0.' };
  }

  for (const row of selectedRows) {
    if (isNaN(Number(row.buyQty)) || Number(row.buyQty) <= 0 || isNaN(Number(row.approxRate)) || Number(row.approxRate) < 0) {
      return { success: false, error: `Invalid quantity or rate for "${row.itemName}".` };
    }
  }

  try {
    const { data: existingTx } = await supabaseClient
      .from('inventory_transactions')
      .select('id, reference_id')
      .eq('restaurant_id', restaurantId)
      .ilike('idempotency_key', `${batchIdempotencyKey}%`)
      .limit(1);

    if (existingTx && existingTx.length > 0) {
      return {
        success: true,
        skipped: true,
        purchaseId: existingTx[0].reference_id || undefined
      };
    }

    const itemIds = Array.from(new Set(selectedRows.map(r => r.inventoryItemId)));
    const { data: freshItems, error: fetchErr } = await supabaseClient
      .from('inventory_items')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .in('id', itemIds);

    if (fetchErr || !freshItems || freshItems.length === 0) {
      return { success: false, error: fetchErr?.message || 'Failed to load fresh inventory items.' };
    }

    const freshMap = new Map();
    freshItems.forEach(fi => freshMap.set(fi.id, fi));

    const preparedLines = [];
    for (const row of selectedRows) {
      const freshItem = freshMap.get(row.inventoryItemId);
      if (!freshItem) continue;

      const { quantity: qtyInItemUnitRaw } = convertQuantitySafe(
        Number(row.buyQty),
        row.buyUnit || freshItem.unit,
        freshItem.unit
      );
      const qtyInItemUnit = parseFloat(Number(qtyInItemUnitRaw || 0).toFixed(6));
      if (qtyInItemUnit <= 0) continue;

      const computedTotal = computePlannerLineTotal(
        Number(row.buyQty),
        row.buyUnit || freshItem.unit,
        Number(row.approxRate),
        row.rateUnit || row.buyUnit || freshItem.unit
      );
      const lineTotal =
        row.lineTotal !== undefined && Number.isFinite(Number(row.lineTotal)) && Number(row.lineTotal) >= 0
          ? roundCurrency(Number(row.lineTotal))
          : computedTotal;
      const costInItemUnit = parseFloat((lineTotal / qtyInItemUnit).toFixed(6));
      preparedLines.push({ row, freshItem, qtyInItemUnit, lineTotal, costInItemUnit });
    }

    if (preparedLines.length === 0) {
      return { success: false, error: 'No valid purchase lines to record.' };
    }

    const grandTotal = roundCurrency(preparedLines.reduce((sum, l) => sum + l.lineTotal, 0));
    const actorLabel =
      actorRole === 'owner'
        ? 'Owner'
        : actorRole === 'head_chef' || actorRole === 'chef' || actorRole === 'kitchen'
        ? 'Chef'
        : 'Manager';
    const combinedNotes = [
      plannedRecipesSummary ? `Recipe Batch: ${plannedRecipesSummary}` : '',
      notes ? String(notes).trim() : ''
    ]
      .filter(Boolean)
      .join(' | ');

    const { data: purchaseRows, error: purchErr } = await supabaseClient
      .from('inventory_purchases')
      .insert({
        restaurant_id: restaurantId,
        supplier_name: supplierName ? String(supplierName).trim() : 'Local Market / Bazaar',
        invoice_number: invoiceNumber ? String(invoiceNumber).trim() : `BZ-${Date.now().toString().slice(-6)}`,
        total_amount: grandTotal,
        notes: combinedNotes || 'Recipe Batch Stock-In from Mobile APK',
        created_by: actorLabel
      })
      .select();

    if (purchErr || !purchaseRows || purchaseRows.length === 0) {
      return { success: false, error: purchErr?.message || 'Failed to create purchase bill.' };
    }

    const purchaseId = purchaseRows[0].id;

    const purchaseItemsPayload = preparedLines.map(line => ({
      purchase_id: purchaseId,
      inventory_item_id: line.freshItem.id,
      quantity: line.qtyInItemUnit,
      unit: line.freshItem.unit,
      unit_cost: line.costInItemUnit,
      total_cost: line.lineTotal
    }));

    const { error: pItemsErr } = await supabaseClient
      .from('inventory_purchase_items')
      .insert(purchaseItemsPayload);
    if (pItemsErr) {
      console.log('[MobileRecipePlanner] purchase items warning:', pItemsErr.message);
    }

    const errors = [];
    const txPayload = [];
    let updatedItemsCount = 0;

    for (const line of preparedLines) {
      const { row, freshItem, qtyInItemUnit, lineTotal, costInItemUnit } = line;
      const beforeStock = parseFloat(Number(freshItem.current_stock || 0).toFixed(6));
      const afterStock = parseFloat((beforeStock + qtyInItemUnit).toFixed(6));
      const oldCost = parseFloat(Number(freshItem.cost_per_unit || 0).toFixed(6));
      const finalCostPerUnit =
        lineTotal > 0
          ? calculateWeightedAverageCost(beforeStock, oldCost, qtyInItemUnit, costInItemUnit)
          : oldCost;

      const { error: updErr } = await supabaseClient
        .from('inventory_items')
        .update({
          current_stock: afterStock,
          cost_per_unit: finalCostPerUnit,
          supplier: supplierName ? String(supplierName).trim() : freshItem.supplier,
          updated_at: new Date().toISOString()
        })
        .eq('id', freshItem.id)
        .eq('restaurant_id', restaurantId);

      if (updErr) {
        errors.push(`${freshItem.name}: ${updErr.message}`);
        continue;
      }

      updatedItemsCount++;
      txPayload.push({
        restaurant_id: restaurantId,
        inventory_item_id: freshItem.id,
        quantity: qtyInItemUnit,
        unit: freshItem.unit,
        before_stock: beforeStock,
        after_stock: afterStock,
        transaction_type: 'PURCHASE',
        reference_type: 'purchase',
        reference_id: purchaseId,
        idempotency_key: `${batchIdempotencyKey}_${freshItem.id}`,
        user_name: actorLabel,
        notes: `Recipe batch stock-in: +${formatStock(row.buyQty)} ${row.buyUnit} @ Rs.${formatCurrency(row.approxRate)}/${row.rateUnit} (Total Rs.${formatCurrency(lineTotal)})${combinedNotes ? ` - ${combinedNotes}` : ''}`
      });
    }

    if (txPayload.length > 0) {
      const { error: txErr } = await supabaseClient
        .from('inventory_transactions')
        .insert(txPayload);
      if (txErr) {
        console.log('[MobileRecipePlanner] tx ledger warning:', txErr.message);
      }
    }

    return {
      success: errors.length === 0,
      purchaseId,
      totalAmount: grandTotal,
      updatedItemsCount,
      errors: errors.length > 0 ? errors : undefined
    };
  } catch (err) {
    return { success: false, error: err?.message || 'Unexpected error during bulk purchase.' };
  }
}

export function createBazaarListDraft({
  id,
  title,
  qtyMode,
  selectedBatchLabels = [],
  supplierName,
  invoiceNumber,
  notes,
  createdBy,
  rows = []
}) {
  const now = new Date().toISOString();
  const snapRows = rows.map(rawRow => {
    const row = normalizePlannerRowRates(rawRow);
    return {
      ...row,
      plannedQty: row.plannedQty ?? row.buyQty,
      plannedUnit: row.plannedUnit ?? row.buyUnit,
      plannedRate: row.plannedRate ?? row.approxRate,
      plannedTotal: row.plannedTotal ?? row.lineTotal
    };
  });

  const estimatedTotal = roundCurrency(
    snapRows
      .filter(r => r.included && Number(r.plannedQty ?? r.buyQty) > 0)
      .reduce((sum, r) => sum + Number(r.plannedTotal ?? r.lineTotal ?? 0), 0)
  );

  const defaultTitle =
    selectedBatchLabels.length > 0
      ? selectedBatchLabels.join(', ')
      : `Bazaar List (${snapRows.filter(r => r.included).length} items)`;

  return {
    id: id || `bz_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: title ? String(title).trim() : defaultTitle,
    status: 'pending',
    qtyMode: qtyMode || 'exact',
    selectedBatchLabels,
    supplierName: supplierName ? String(supplierName).trim() : 'Local Market / Bazaar',
    invoiceNumber: invoiceNumber ? String(invoiceNumber).trim() : '',
    notes: notes ? String(notes).trim() : '',
    estimatedTotal,
    createdAt: now,
    updatedAt: now,
    createdBy: createdBy || 'Owner',
    rows: snapRows
  };
}

export function computeTallySummary(rows = []) {
  let estimatedTotal = 0;
  let actualTotal = 0;
  let receivedCount = 0;
  let skippedCount = 0;
  let adjustedCount = 0;

  for (const row of rows) {
    const plannedTotal = Number(row.plannedTotal ?? row.lineTotal ?? 0);
    if (Number(row.plannedQty ?? 0) > 0) {
      estimatedTotal += plannedTotal;
    }
    if (row.included && Number(row.buyQty) > 0) {
      receivedCount++;
      actualTotal += Number(row.lineTotal || 0);
      const qtyChanged = row.plannedQty !== undefined && Math.abs(Number(row.buyQty) - Number(row.plannedQty)) > 0.0001;
      const rateChanged = row.plannedRate !== undefined && Math.abs(Number(row.approxRate) - Number(row.plannedRate)) > 0.01;
      if (qtyChanged || rateChanged) adjustedCount++;
    } else {
      skippedCount++;
    }
  }

  return {
    estimatedTotal: roundCurrency(estimatedTotal),
    actualTotal: roundCurrency(actualTotal),
    variance: roundCurrency(actualTotal - estimatedTotal),
    receivedCount,
    skippedCount,
    adjustedCount
  };
}

function normalizeListObject(l) {
  return {
    ...l,
    rows: Array.isArray(l?.rows) ? l.rows.map(normalizePlannerRowRates) : []
  };
}

function compactLists(lists = []) {
  const pending = lists
    .filter(l => l && l.status !== 'completed')
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
    .slice(0, 50)
    .map(normalizeListObject);
  const completed = lists
    .filter(l => l && l.status === 'completed')
    .sort((a, b) => String(b.completedAt || b.updatedAt || '').localeCompare(String(a.completedAt || a.updatedAt || '')))
    .slice(0, 30)
    .map(normalizeListObject);
  return [...pending, ...completed];
}

export async function fetchBazaarLists(restaurantId, supabaseClient, apiBaseUrl = 'https://www.cleverops.in') {
  if (!restaurantId || !supabaseClient) return [];
  try {
    const { data: rest } = await supabaseClient
      .from('restaurants')
      .select('settings')
      .eq('id', restaurantId)
      .maybeSingle();
    const raw = rest?.settings?.bazaar_lists;
    if (Array.isArray(raw)) return compactLists(raw);
  } catch {}

  try {
    const { data: sessionData } = await supabaseClient.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (token) {
      const res = await fetch(`${apiBaseUrl}/api/staff/bazaar-lists?restaurantId=${encodeURIComponent(restaurantId)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.lists)) return compactLists(json.lists);
      }
    }
  } catch {}
  return [];
}

export async function saveBazaarList(restaurantId, list, supabaseClient, apiBaseUrl = 'https://www.cleverops.in') {
  if (!restaurantId || !list?.id || !supabaseClient) {
    return { success: false, lists: [], error: 'Missing required details' };
  }

  // 1. Prefer server API (atomic JSONB patch + role check) when an authenticated session is available
  try {
    const sessionData = supabaseClient.auth?.getSession ? (await supabaseClient.auth.getSession())?.data : null;
    const token = sessionData?.session?.access_token;
    if (token) {
      const res = await fetch(`${apiBaseUrl}/api/staff/bazaar-lists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ restaurantId, action: 'upsert', list })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        return { success: true, lists: compactLists(data.lists || []) };
      }
      if (res.status >= 400 && res.status < 500) {
        return { success: false, lists: [], error: data?.error || 'Failed to save bazaar list' };
      }
    }
  } catch {}

  // 2. Fallback via staff-gated atomic RPC (or fresh read-modify-write if RPC unavailable / mock client)
  try {
    const { data: rest } = await supabaseClient
      .from('restaurants')
      .select('settings')
      .eq('id', restaurantId)
      .maybeSingle();
    const curSettings = rest?.settings && typeof rest.settings === 'object' ? rest.settings : {};
    const existing = Array.isArray(curSettings.bazaar_lists) ? curSettings.bazaar_lists : [];
    const updatedList = { ...list, updatedAt: new Date().toISOString() };
    const idx = existing.findIndex(l => l?.id === updatedList.id);
    const next = compactLists(
      idx >= 0 ? existing.map((l, i) => (i === idx ? updatedList : l)) : [updatedList, ...existing]
    );

    const { error: rpcError } = typeof supabaseClient.rpc === 'function'
      ? await supabaseClient.rpc('patch_restaurant_settings_key_staff', {
          p_restaurant_id: restaurantId,
          p_key: 'bazaar_lists',
          p_value: next
        })
      : { error: { code: 'PGRST202' } };

    if (!rpcError) return { success: true, lists: next };

    const msg = String(rpcError?.message || '').toLowerCase();
    const isMissingRpc = rpcError?.code === 'PGRST202' || rpcError?.code === '42883' || msg.includes('patch_restaurant_settings_key_staff');
    if (isMissingRpc) {
      const { error } = await supabaseClient
        .from('restaurants')
        .update({ settings: { ...curSettings, bazaar_lists: next } })
        .eq('id', restaurantId);
      if (!error) return { success: true, lists: next };
      return { success: false, lists: existing, error: error.message };
    }
    return { success: false, lists: existing, error: rpcError.message || 'Failed to save bazaar list' };
  } catch (err) {
    return { success: false, lists: [], error: err?.message || 'Failed to save bazaar list' };
  }
}

export async function deleteBazaarList(restaurantId, listId, supabaseClient, apiBaseUrl = 'https://www.cleverops.in') {
  if (!restaurantId || !listId || !supabaseClient) return { success: false, lists: [] };

  try {
    const sessionData = supabaseClient.auth?.getSession ? (await supabaseClient.auth.getSession())?.data : null;
    const token = sessionData?.session?.access_token;
    if (token) {
      const res = await fetch(`${apiBaseUrl}/api/staff/bazaar-lists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ restaurantId, action: 'delete', listId })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        return { success: true, lists: compactLists(data.lists || []) };
      }
      if (res.status >= 400 && res.status < 500) {
        return { success: false, lists: [], error: data?.error || 'Failed to delete bazaar list' };
      }
    }
  } catch {}

  try {
    const { data: rest } = await supabaseClient
      .from('restaurants')
      .select('settings')
      .eq('id', restaurantId)
      .maybeSingle();
    const curSettings = rest?.settings && typeof rest.settings === 'object' ? rest.settings : {};
    const existing = Array.isArray(curSettings.bazaar_lists) ? curSettings.bazaar_lists : [];
    const next = compactLists(existing.filter(l => l?.id !== listId));

    const { error: rpcError } = typeof supabaseClient.rpc === 'function'
      ? await supabaseClient.rpc('patch_restaurant_settings_key_staff', {
          p_restaurant_id: restaurantId,
          p_key: 'bazaar_lists',
          p_value: next
        })
      : { error: { code: 'PGRST202' } };

    if (!rpcError) return { success: true, lists: next };

    const msg = String(rpcError?.message || '').toLowerCase();
    const isMissingRpc = rpcError?.code === 'PGRST202' || rpcError?.code === '42883' || msg.includes('patch_restaurant_settings_key_staff');
    if (isMissingRpc) {
      const { error } = await supabaseClient
        .from('restaurants')
        .update({ settings: { ...curSettings, bazaar_lists: next } })
        .eq('id', restaurantId);
      if (!error) return { success: true, lists: next };
    }
  } catch {}

  return { success: false, lists: [] };
}

export async function provisionAiDraftIngredientsToInventory(params, supabaseClient) {
  const {
    restaurantId,
    draftIngredients,
    detectCategory,
    getDefaultRecipeUnitFn,
    defaultMinimumStock = 5
  } = params || {};
  const db = supabaseClient;

  if (!db || !restaurantId) {
    return {
      activeItems: [],
      allItems: [],
      mappedIngredients: [],
      createdCount: 0,
      reactivatedCount: 0,
      reusedCount: 0,
      failedItems: [],
      error: 'Missing database client or restaurantId'
    };
  }

  const { data: latestItems, error: fetchErr } = await db
    .from('inventory_items')
    .select('*')
    .eq('restaurant_id', restaurantId);

  if (fetchErr) {
    return {
      activeItems: [],
      allItems: [],
      mappedIngredients: [],
      createdCount: 0,
      reactivatedCount: 0,
      reusedCount: 0,
      failedItems: [],
      error: fetchErr.message || 'Failed to load inventory items'
    };
  }

  const allRows = Array.isArray(latestItems) ? [...latestItems] : [];
  const activePool = allRows.filter(i => i.is_active !== false);
  const inactivePool = allRows.filter(i => i.is_active === false);

  const normalizeDraftUnit = rawUnit => {
    const clean = String(rawUnit || 'gram').trim().toLowerCase();
    const aliases = {
      g: 'gram',
      gm: 'gram',
      gms: 'gram',
      grams: 'gram',
      kilogram: 'kg',
      kgs: 'kg',
      l: 'litre',
      ltr: 'litre',
      liter: 'litre',
      liters: 'litre',
      litres: 'litre',
      pc: 'piece',
      pcs: 'piece',
      pieces: 'piece'
    };
    const mapped = aliases[clean] || clean;
    const norm = normalizeUnit(mapped);
    return UNIT_MAP[norm] ? norm : 'gram';
  };

  const fallbackRecipeUnit = itemUnit => {
    if (getDefaultRecipeUnitFn) return getDefaultRecipeUnitFn(itemUnit);
    const norm = normalizeUnit(itemUnit);
    if (norm === 'kg') return 'gram';
    if (norm === 'litre') return 'ml';
    return itemUnit || 'gram';
  };

  const mappedRaw = [];
  const failedItems = [];
  let createdCount = 0;
  let reactivatedCount = 0;
  let reusedCount = 0;

  for (const ing of draftIngredients || []) {
    const rawName = String(ing?.name || '').trim();
    if (!rawName) continue;

    let matched =
      (ing.matchedInventoryItemId ? activePool.find(i => i.id === ing.matchedInventoryItemId) : undefined) ||
      findAliasMatchingInventoryItem(rawName, activePool);

    if (matched) {
      reusedCount++;
    } else {
      const softDeletedMatch =
        (ing.matchedInventoryItemId ? inactivePool.find(i => i.id === ing.matchedInventoryItemId) : undefined) ||
        findAliasMatchingInventoryItem(rawName, inactivePool);

      if (softDeletedMatch) {
        const { data: reactivatedRows, error: reactErr } = await db
          .from('inventory_items')
          .update({
            is_active: true,
            category: softDeletedMatch.category || (detectCategory ? detectCategory(rawName) : 'General'),
            updated_at: new Date().toISOString()
          })
          .eq('id', softDeletedMatch.id)
          .eq('restaurant_id', restaurantId)
          .select();

        if (reactErr) {
          failedItems.push({ name: rawName, reason: reactErr.message || 'Failed to reactivate deleted item' });
        } else {
          const revived = (reactivatedRows && reactivatedRows[0]) || { ...softDeletedMatch, is_active: true };
          matched = revived;
          const idx = inactivePool.findIndex(i => i.id === revived.id);
          if (idx >= 0) inactivePool.splice(idx, 1);
          activePool.push(revived);
          reactivatedCount++;
        }
      } else {
        const newUnit = normalizeDraftUnit(ing.suggestedUnit || 'gram');
        const newCategory = detectCategory ? detectCategory(rawName) : 'General';
        const { data: createdRows, error: createErr } = await db
          .from('inventory_items')
          .insert([{
            restaurant_id: restaurantId,
            name: rawName,
            category: newCategory,
            unit: newUnit,
            current_stock: 0,
            minimum_stock: Number.isFinite(Number(defaultMinimumStock)) ? Number(defaultMinimumStock) : 5,
            cost_per_unit: 0,
            is_active: true
          }])
          .select();

        if (createErr || !createdRows || createdRows.length === 0) {
          failedItems.push({ name: rawName, reason: createErr?.message || 'Insert returned empty result' });
        } else {
          matched = createdRows[0];
          activePool.push(createdRows[0]);
          createdCount++;
        }
      }
    }

    if (matched) {
      let finalUnit = String(ing.suggestedUnit || matched.unit || 'gram');
      if (!areUnitsCompatible(finalUnit, matched.unit)) {
        finalUnit = fallbackRecipeUnit(matched.unit);
      }
      mappedRaw.push({
        inventory_item_id: matched.id,
        ingredientName: matched.name,
        name: matched.name,
        quantity: Number(ing.suggestedQuantity || 100),
        unit: finalUnit,
        cost_per_unit: Number(matched.cost_per_unit || 0),
        isMatched: true
      });
    }
  }

  const dedupMap = new Map();
  for (const row of mappedRaw) {
    const prev = dedupMap.get(row.inventory_item_id);
    if (prev) {
      const addQty = areUnitsCompatible(row.unit, prev.unit)
        ? convertQuantitySafe(Number(row.quantity), row.unit, prev.unit).quantity
        : 0;
      prev.quantity = parseFloat((Number(prev.quantity) + addQty).toFixed(4));
    } else {
      dedupMap.set(row.inventory_item_id, { ...row });
    }
  }

  return {
    activeItems: activePool,
    allItems: [...activePool, ...inactivePool],
    mappedIngredients: Array.from(dedupMap.values()),
    createdCount,
    reactivatedCount,
    reusedCount,
    failedItems
  };
}
