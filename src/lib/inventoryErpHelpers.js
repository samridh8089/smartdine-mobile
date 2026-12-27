/**
 * Pure JS Parity Mirror of `src/lib/inventoryErpEngine.ts` for SmartDine Mobile APK.
 * Handles both Web units (`gram`, `litre`, `piece`, `packet`) and Mobile short units (`g`, `l`, `pcs`, `pack`).
 */

const UNIT_FACTORS = {
  // Mass (base: gram)
  mg: { cat: 'mass', factor: 0.001 },
  g: { cat: 'mass', factor: 1 },
  gm: { cat: 'mass', factor: 1 },
  gram: { cat: 'mass', factor: 1 },
  grams: { cat: 'mass', factor: 1 },
  kg: { cat: 'mass', factor: 1000 },
  kgs: { cat: 'mass', factor: 1000 },
  kilogram: { cat: 'mass', factor: 1000 },
  // Volume (base: ml)
  ml: { cat: 'volume', factor: 1 },
  millilitre: { cat: 'volume', factor: 1 },
  l: { cat: 'volume', factor: 1000 },
  ltr: { cat: 'volume', factor: 1000 },
  litre: { cat: 'volume', factor: 1000 },
  liter: { cat: 'volume', factor: 1000 },
  tbsp: { cat: 'volume', factor: 15 },
  tsp: { cat: 'volume', factor: 5 },
  // Count (base: piece)
  pc: { cat: 'count', factor: 1 },
  pcs: { cat: 'count', factor: 1 },
  piece: { cat: 'count', factor: 1 },
  pieces: { cat: 'count', factor: 1 },
  unit: { cat: 'count', factor: 1 },
  dozen: { cat: 'count', factor: 12 },
  doz: { cat: 'count', factor: 12 },
  pack: { cat: 'count', factor: 1 },
  packet: { cat: 'count', factor: 1 },
  box: { cat: 'count', factor: 1 },
  bottle: { cat: 'count', factor: 1 },
  can: { cat: 'count', factor: 1 },
  tin: { cat: 'count', factor: 1 },
  jar: { cat: 'count', factor: 1 },
  bag: { cat: 'count', factor: 1 },
  tray: { cat: 'count', factor: 1 },
};

export function normalizeErpUnit(rawUnit) {
  const c = String(rawUnit || 'gram').trim().toLowerCase();
  const map = {
    g: 'gram',
    gm: 'gram',
    gms: 'gram',
    grams: 'gram',
    kgs: 'kg',
    kilogram: 'kg',
    kilograms: 'kg',
    l: 'litre',
    ltr: 'litre',
    liter: 'litre',
    liters: 'litre',
    litres: 'litre',
    millilitre: 'ml',
    milliliter: 'ml',
    pc: 'piece',
    pcs: 'piece',
    pieces: 'piece',
    pack: 'packet',
    pkt: 'packet',
    packets: 'packet',
    carton: 'box',
    case: 'box',
    bundle: 'packet',
    roll: 'packet',
    tin: 'can',
    doz: 'dozen',
  };
  return map[c] || c;
}

export function inferKitchenUnitFromName(rawName) {
  const n = String(rawName || '').toLowerCase().trim();
  if (!n) return null;
  if (/\b(?:oil|tel|ghee|milk|doodh|dudh|cream|vinegar|sirka|gravy|buttermilk|lassi|juice|syrup|water)\b/.test(n)) {
    return 'litre';
  }
  if (/\b(?:harpic|lizol|colin|phenyl|fenil|sanitizer|handwash|liquid|ketchup|sauce)\b/.test(n)) {
    return 'bottle';
  }
  if (/\b(?:soap|sabun|egg|anda|bun|pav|bread|muffin|scrubber|juna|mop|wiper|broom|jhadu|napkin|sponge|glove)\b/.test(n)) {
    return 'piece';
  }
  if (/\b(?:masala|haldi|turmeric|mirch|mirchi|jeera|cumin|elaichi|cardamom|clove|laung|cinnamon|dalchini|pepper|hing|kesar|saffron|kasuri|paste|garlic|lahsun|ginger|adrak|coriander|dhaniya|tea|chai|chay|coffee)\b/.test(n)) {
    return 'gram';
  }
  if (/\b(?:rice|chawal|chaval|dal|daal|sugar|cheeni|chini|atta|maida|besan|suji|rava|flour|paneer|cheese|butter|makkhan|detergent|surf|washing\s*powder|onion|pyaaz|tomato|tamatar|potato|aloo)\b/.test(n)) {
    return 'kg';
  }
  if (/\b(?:biscuit|noodle|maggi|pasta|chips|tissue|foil|container|cup|plate|bag)\b/.test(n)) {
    return 'packet';
  }
  return null;
}

export function roundStockPrecision(val) {
  return parseFloat(Number(val || 0).toFixed(6));
}

export function convertErpQtySafe(qty, fromUnit, toUnit) {
  const num = Number(qty || 0);
  const f = normalizeErpUnit(fromUnit);
  const t = normalizeErpUnit(toUnit);
  const mFrom = UNIT_FACTORS[f];
  const mTo = UNIT_FACTORS[t];
  const compatible = f === t || Boolean(mFrom && mTo && mFrom.cat === mTo.cat);

  if (!Number.isFinite(num) || num === 0) return { quantity: 0, compatible };
  if (f === t) return { quantity: roundStockPrecision(num), compatible: true };
  if (mFrom && mTo && mFrom.cat === mTo.cat) {
    return {
      quantity: roundStockPrecision((num * mFrom.factor) / mTo.factor),
      compatible: true,
    };
  }
  return { quantity: roundStockPrecision(num), compatible: false };
}

export function computeLandedPurchaseCost({
  qty,
  unitRate,
  gstPercent = 0,
  gstExcludedFromCost = true,
  proratedFreight = 0,
  proratedDiscount = 0,
}) {
  const q = Math.max(0, Number(qty || 0));
  const rate = Math.max(0, Number(unitRate || 0));
  const gstPct = Math.min(28, Math.max(0, Number(gstPercent || 0)));
  const freight = Math.max(0, Number(proratedFreight || 0));
  const discount = Math.max(0, Number(proratedDiscount || 0));
  const grossFood = Math.max(0, q * rate - discount);
  const gstAmount = Number(((grossFood * gstPct) / 100).toFixed(2));
  const baseTotal = gstExcludedFromCost !== false ? grossFood : grossFood + gstAmount;
  const landedTotal = Number(Math.max(0, baseTotal + freight).toFixed(2));
  const landedRatePerBuyUnit = q > 0 ? parseFloat((landedTotal / q).toFixed(6)) : 0;
  return {
    taxableSubtotal: Number(grossFood.toFixed(2)),
    gstAmount,
    landedTotal,
    landedRatePerBuyUnit,
  };
}

function parseYmdToUtcDayMs(ymd) {
  const m = String(ymd || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function computeDerivedBatchAvailability(batches, currentStock, referenceDateYmd) {
  const todayYmd =
    referenceDateYmd && /^\d{4}-\d{2}-\d{2}/.test(referenceDateYmd)
      ? referenceDateYmd.slice(0, 10)
      : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const todayUtcMs = parseYmdToUtcDayMs(todayYmd) ?? Date.now();

  const sortedNewestFirst = [...(batches || [])].sort((a, b) =>
    String(b.created_at || '').localeCompare(String(a.created_at || ''))
  );
  let remainingPool = Math.max(0, Number(currentStock || 0));

  const out = sortedNewestFirst.map((batch) => {
    const received = Math.max(0, Number(batch.received_qty || 0));
    const disposed = Math.max(0, Number(batch.disposed_qty || 0));
    const maxHoldable = Math.max(0, received - disposed);
    const expMs = parseYmdToUtcDayMs(batch.expiry_date);
    const daysToExpiry =
      expMs !== null ? Math.round((expMs - todayUtcMs) / (24 * 60 * 60 * 1000)) : null;

    if (batch.status === 'disposed' || maxHoldable <= 0.0001) {
      return {
        ...batch,
        derivedRemainingQty: 0,
        estimatedRemainingValueInr: 0,
        daysToExpiry,
        expiryState: 'disposed',
      };
    }

    const allocated =
      batch.status === 'active' ? roundStockPrecision(Math.min(remainingPool, maxHoldable)) : 0;
    if (batch.status === 'active' && allocated > 0) {
      remainingPool = roundStockPrecision(Math.max(0, remainingPool - allocated));
    }

    let expiryState = 'healthy';
    if (allocated <= 0.0001) expiryState = 'depleted';
    else if (daysToExpiry !== null) {
      if (daysToExpiry < 0) expiryState = 'expired';
      else if (daysToExpiry <= 3) expiryState = 'expiring_3d';
      else if (daysToExpiry <= 7) expiryState = 'expiring_7d';
    }

    return {
      ...batch,
      derivedRemainingQty: allocated,
      estimatedRemainingValueInr: Number((allocated * Math.max(0, Number(batch.unit_cost || 0))).toFixed(2)),
      daysToExpiry,
      expiryState,
    };
  });

  return out.sort((a, b) => {
    if (a.expiry_date && b.expiry_date) return a.expiry_date.localeCompare(b.expiry_date);
    if (a.expiry_date) return -1;
    if (b.expiry_date) return 1;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });
}

export function buildPurchaseOrderWhatsAppText({ restaurantName, po }) {
  const items = po?.items || [];
  const header = [
    `*PURCHASE ORDER — ${po.po_number}*`,
    restaurantName ? `From: ${restaurantName}` : '',
    `To: ${po.vendor_name}`,
    po.expected_date ? `Expected Delivery: ${po.expected_date}` : '',
    '',
    '*Items Required:*',
  ].filter(Boolean);

  const lines = items.map(
    (it, i) =>
      `${i + 1}. ${it.item_name} — *${Number(it.ordered_qty || 0)} ${it.unit}*` +
      (Number(it.estimated_unit_cost || 0) > 0
        ? ` (@ Rs.${Number(it.estimated_unit_cost).toFixed(2)}/${it.unit})`
        : '')
  );

  const footer = [
    '',
    Number(po.total_estimated || 0) > 0
      ? `*Estimated Total:* Rs.${Number(po.total_estimated).toFixed(2)}`
      : '',
    po.notes ? `Note: ${po.notes}` : '',
    'Please confirm availability & delivery time.',
  ].filter(Boolean);

  return [...header, ...lines, ...footer].join('\n');
}

export function getIstDateYmdOffset(days = 0) {
  const ms = Date.now() + Number(days || 0) * 24 * 60 * 60 * 1000;
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export function recalculateScannedBillDraft({
  lines = [],
  freightCharge = 0,
  discountTotal = 0,
  gstExcludedFromCost = true,
  inventoryItems = [],
}) {
  const freight = Math.max(0, Number(freightCharge || 0));
  const discount = Math.max(0, Number(discountTotal || 0));
  const excludeGst = gstExcludedFromCost !== false;
  const invMap = new Map((inventoryItems || []).map((i) => [i.id, i]));

  const includedGross = lines.reduce((s, l) => {
    if (l.included === false || Number(l.buyQty || 0) <= 0) return s;
    return s + Math.max(0, Number(l.buyQty || 0) * Number(l.unitRate || 0));
  }, 0);
  const incCount = Math.max(1, lines.filter((l) => l.included !== false && Number(l.buyQty || 0) > 0).length);

  let taxableSubtotal = 0;
  let totalGstAmount = 0;
  let stockCostTotal = 0;

  const updated = lines.map((line) => {
    const matched = line.matchedInventoryItemId ? invMap.get(line.matchedInventoryItemId) : null;
    const buyQty = roundStockPrecision(Math.max(0, Number(line.buyQty || 0)));
    const packSize = roundStockPrecision(Math.max(0.0001, Number(line.packSize || 1)));
    const buyUnit = normalizeErpUnit(line.buyUnit || 'kg');
    const unitRate = Math.max(0, Number(line.unitRate || 0));
    const gstPercent = Math.min(28, Math.max(0, Number(line.gstPercent || 0)));

    const rawRow = Math.max(0, buyQty * unitRate);
    const active = line.included !== false && buyQty > 0;
    const share = !active ? 0 : includedGross > 0 ? rawRow / includedGross : 1 / incCount;

    const proratedFreight = Number((freight * share).toFixed(2));
    const proratedDiscount = Number((discount * share).toFixed(2));
    const landed = computeLandedPurchaseCost({
      qty: buyQty,
      unitRate,
      gstPercent,
      gstExcludedFromCost: excludeGst,
      proratedFreight,
      proratedDiscount,
    });

    const totalContentQty = roundStockPrecision(buyQty * packSize);
    const targetUnit =
      matched && line.convertCatalogUnitTo
        ? normalizeErpUnit(line.convertCatalogUnitTo)
        : matched
        ? normalizeErpUnit(matched.unit)
        : normalizeErpUnit(line.newItemUnit || buyUnit);
    const conv = convertErpQtySafe(totalContentQty, buyUnit, targetUnit);

    if (active) {
      taxableSubtotal += landed.taxableSubtotal;
      totalGstAmount += landed.gstAmount;
      stockCostTotal += landed.landedTotal;
    }

    return {
      ...line,
      buyQty,
      packSize,
      buyUnit,
      unitRate,
      gstPercent,
      matchedItemName: matched?.name || null,
      matchedItemUnit: matched ? normalizeErpUnit(matched.unit) : null,
      taxableAmount: landed.taxableSubtotal,
      gstAmount: landed.gstAmount,
      proratedFreight,
      proratedDiscount,
      landedTotal: landed.landedTotal,
      qtyInItemUnit: conv.quantity,
      compatibleUnit: conv.compatible,
    };
  });

  const cleanTax = Number(taxableSubtotal.toFixed(2));
  const cleanGst = Number(totalGstAmount.toFixed(2));
  const cleanStock = Number(stockCostTotal.toFixed(2));
  return {
    lines: updated,
    summary: {
      taxableSubtotal: cleanTax,
      totalGstAmount: cleanGst,
      freightCharge: Number(freight.toFixed(2)),
      discountTotal: Number(discount.toFixed(2)),
      invoiceGrandTotal: Number(Math.max(0, cleanTax + cleanGst + freight).toFixed(2)),
      stockCostTotal: cleanStock,
    },
  };
}
