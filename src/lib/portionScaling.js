export const PORTION_UNITS = ['Portion', 'gram', 'kg', 'ml', 'litre', 'pcs'];

export const PORTION_QUICK_PRESETS = [
  { label: '200 gram', shortLabel: '200g', amount: 200, unit: 'gram' },
  { label: '300 gram', shortLabel: '300g', amount: 300, unit: 'gram' },
  { label: '500 gram', shortLabel: '500g', amount: 500, unit: 'gram' },
  { label: '1 Portion', shortLabel: '1 Portion', amount: 1, unit: 'Portion' },
];

const UNIT_ALIASES = {
  portion: { unit: 'Portion', family: 'portion', factor: 1 },
  portions: { unit: 'Portion', family: 'portion', factor: 1 },
  serving: { unit: 'Portion', family: 'portion', factor: 1 },
  servings: { unit: 'Portion', family: 'portion', factor: 1 },
  g: { unit: 'gram', family: 'weight', factor: 1 },
  gm: { unit: 'gram', family: 'weight', factor: 1 },
  gms: { unit: 'gram', family: 'weight', factor: 1 },
  gram: { unit: 'gram', family: 'weight', factor: 1 },
  grams: { unit: 'gram', family: 'weight', factor: 1 },
  kg: { unit: 'kg', family: 'weight', factor: 1000 },
  kgs: { unit: 'kg', family: 'weight', factor: 1000 },
  kilogram: { unit: 'kg', family: 'weight', factor: 1000 },
  kilograms: { unit: 'kg', family: 'weight', factor: 1000 },
  ml: { unit: 'ml', family: 'volume', factor: 1 },
  milliliter: { unit: 'ml', family: 'volume', factor: 1 },
  milliliters: { unit: 'ml', family: 'volume', factor: 1 },
  millilitre: { unit: 'ml', family: 'volume', factor: 1 },
  millilitres: { unit: 'ml', family: 'volume', factor: 1 },
  l: { unit: 'litre', family: 'volume', factor: 1000 },
  lt: { unit: 'litre', family: 'volume', factor: 1000 },
  ltr: { unit: 'litre', family: 'volume', factor: 1000 },
  liter: { unit: 'litre', family: 'volume', factor: 1000 },
  liters: { unit: 'litre', family: 'volume', factor: 1000 },
  litre: { unit: 'litre', family: 'volume', factor: 1000 },
  litres: { unit: 'litre', family: 'volume', factor: 1000 },
  pc: { unit: 'pcs', family: 'count', factor: 1 },
  pcs: { unit: 'pcs', family: 'count', factor: 1 },
  piece: { unit: 'pcs', family: 'count', factor: 1 },
  pieces: { unit: 'pcs', family: 'count', factor: 1 },
};

const PORTION_PATTERN =
  /(\d+(?:\.\d+)?)\s*(kilograms?|kgs?|kg|grams?|gms?|gm|g|millilitres?|milliliters?|ml|litres?|liters?|ltr|lt|l|pieces?|pcs?|pc|portions?|servings?)\b/i;

function roundClean(value) {
  return Math.round(value * 10000) / 10000;
}

export function formatPortionNumber(amount) {
  if (!Number.isFinite(amount) || amount <= 0) return '1';
  const rounded = roundClean(amount);
  return String(rounded);
}

export function formatPortionLabel(amount, unit) {
  const numericAmount = typeof amount === 'number' ? amount : Number.parseFloat(String(amount || ''));
  const safeAmount = Number.isFinite(numericAmount) && numericAmount > 0 ? numericAmount : 1;
  return `${formatPortionNumber(safeAmount)} ${unit || 'Portion'}`;
}

export function parsePortionSpec(label) {
  if (!label || typeof label !== 'string') return null;
  const trimmed = label.trim();
  if (!trimmed) return null;

  const anchoredMatch = trimmed.match(new RegExp(`^${PORTION_PATTERN.source}`, 'i'));
  const match = anchoredMatch || trimmed.match(PORTION_PATTERN);
  if (!match) return null;

  const amount = Number.parseFloat(match[1]);
  const unitKey = match[2].toLowerCase();
  const meta = UNIT_ALIASES[unitKey];
  if (!meta || !Number.isFinite(amount) || amount <= 0) return null;

  return {
    amount: roundClean(amount),
    unit: meta.unit,
    family: meta.family,
    baseAmount: roundClean(amount * meta.factor),
    displayLabel: formatPortionLabel(amount, meta.unit),
  };
}

export function computePortionScaleRatio(fromLabel, toLabel) {
  const fromSpec = parsePortionSpec(fromLabel);
  const toSpec = parsePortionSpec(toLabel);
  if (!fromSpec || !toSpec) return null;
  if (fromSpec.family !== toSpec.family) return null;
  if (fromSpec.baseAmount <= 0 || toSpec.baseAmount <= 0) return null;
  return roundClean(toSpec.baseAmount / fromSpec.baseAmount);
}

export function scaleIngredientQuantity(quantity, ratio) {
  const numericQty = typeof quantity === 'number' ? quantity : Number.parseFloat(String(quantity ?? '0'));
  if (!Number.isFinite(numericQty) || numericQty <= 0 || !Number.isFinite(ratio) || ratio <= 0) {
    return 0;
  }
  return roundClean(numericQty * ratio);
}

export function scaleRecipeIngredients(ingredients, ratio) {
  if (!Array.isArray(ingredients) || !Number.isFinite(ratio) || ratio <= 0) {
    return Array.isArray(ingredients) ? ingredients.map((row) => ({ ...row })) : [];
  }

  return ingredients.map((row) => {
    const next = { ...row };
    if ('quantity_needed' in next && next.quantity_needed !== undefined) {
      next.quantity_needed = scaleIngredientQuantity(next.quantity_needed, ratio);
    }
    if ('quantity' in next && next.quantity !== undefined) {
      next.quantity = scaleIngredientQuantity(next.quantity, ratio);
    }
    if ('suggestedQuantity' in next && next.suggestedQuantity !== undefined) {
      next.suggestedQuantity = scaleIngredientQuantity(next.suggestedQuantity, ratio);
    }
    return next;
  });
}
