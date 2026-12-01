import { getTodayDateString, getDayRangeInTimezone } from './timestamp';

/**
 * SmartDine Mobile Order Utilities
 * Mirrors the unified logic of packages/core/orders.ts for React Native Expo.
 * Ensures identical order ID formatting, transitions, and customer parsing across platforms.
 */

export const VALID_ORDER_TRANSITIONS = {
  new: ['accepted', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['served', 'completed', 'cancelled'],
  served: ['completed'],
  completed: [],
  cancelled: []
};

export const ALLOWED_PRIOR_STATUSES = {
  new: [],
  accepted: ['new'],
  preparing: ['accepted'],
  ready: ['preparing'],
  served: ['ready'],
  completed: ['served', 'ready'],
  cancelled: ['new', 'accepted', 'preparing', 'ready']
};

export function getOrderStatusLabel(status, orderType) {
  if (orderType === 'takeaway') {
    switch (status) {
      case 'new': return 'New';
      case 'accepted': return 'Accepted';
      case 'preparing': return 'Preparing';
      case 'ready': return 'Ready for Pickup';
      case 'served': return 'Handed Over';
      case 'completed': return 'Completed';
      case 'cancelled': return 'Cancelled';
      default: return status;
    }
  }
  switch (status) {
    case 'new': return 'New';
    case 'accepted': return 'Accepted';
    case 'preparing': return 'Preparing';
    case 'ready': return 'Ready';
    case 'served': return 'Served';
    case 'completed': return 'Completed';
    case 'cancelled': return 'Cancelled';
    default: return status;
  }
}

export function getDeterministicRestaurantCode(restaurantIdOrName = '') {
  const clean = String(restaurantIdOrName).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (clean === 'THEFOODYHUBJAIPUR' || clean === 'FOODYHUBJAIPUR') return 'Q4M';
  if (clean === 'THEFOODYHUBDELHI' || clean === 'FOODYHUBDELHI') return 'X9R';
  if (clean.includes('81FA8201') || clean === 'THEFOODYHUBUDAIPUR' || clean === 'FOODYHUBUDAIPUR' || clean === 'FOODYHUB' || clean === 'THEFOODYHUB') {
    return 'A7K';
  }
  if (!clean) return 'A7K';
  
  const CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let hash = 5381;
  for (let i = 0; i < clean.length; i++) {
    hash = ((hash << 5) + hash) ^ clean.charCodeAt(i);
  }
  const h1 = Math.abs(hash) % CHARSET.length;
  const h2 = Math.abs(Math.floor(hash / CHARSET.length)) % CHARSET.length;
  const h3 = Math.abs(Math.floor(hash / (CHARSET.length * CHARSET.length))) % CHARSET.length;
  return `${CHARSET[h1]}${CHARSET[h2]}${CHARSET[h3]}`;
}

export function getFormattedOrderId(order, restaurantName = '', allOrders = [], isCustomerFacing = false) {
  try {
    if (!order) {
      return isCustomerFacing ? 'Order #26D0001' : 'A7K-26D0001';
    }

    const existingCode = order.display_order_id || order.order_number;
    const match = existingCode && String(existingCode).match(/^([A-Z0-9]{3,4})-(\d{2}[DTRP]\d{4,})$/);
    if (match) {
      return isCustomerFacing ? `Order #${match[2]}` : `${match[1]}-${match[2]}`;
    }

    let restCode = order.restaurant_code 
      || order.restaurant?.settings?.restaurant_code 
      || order.restaurant?.restaurant_code;

    if (!restCode) {
      const restKey = order.restaurant_id || order.restaurant?.id || restaurantName || 'The Foody Hub';
      restCode = getDeterministicRestaurantCode(restKey);
    }
    restCode = String(restCode).toUpperCase().slice(0, 4);

    const orderDate = new Date(order.created_at || Date.now());
    const validDate = isNaN(orderDate.getTime()) ? new Date() : orderDate;
    const yy = String(validDate.getFullYear()).slice(-2);

    let typeChar = 'D';
    const rawType = String(order.order_type || '').toLowerCase();
    const rawTable = String(order.table_name || order.table?.name || '').toLowerCase();

    if (rawType === 'takeaway' || rawTable.includes('takeaway')) {
      typeChar = 'T';
    } else if (rawType === 'reservation' || rawTable.includes('reservation')) {
      typeChar = 'R';
    } else if (rawType === 'punch') {
      typeChar = 'P';
    } else {
      typeChar = 'D';
    }

    let sequence = 1;
    if (order.daily_sequence || order.order_sequence || order.order_number) {
      sequence = Number(order.daily_sequence || order.order_sequence || order.order_number);
    } else if (Array.isArray(allOrders) && allOrders.length > 0) {
      const index = allOrders.findIndex(o => o?.id === order.id || o?.order_id === order.id);
      if (index >= 0) {
        sequence = index + 1;
      }
    } else if (order.id) {
      const numOnly = String(order.id).replace(/\D/g, '');
      sequence = numOnly ? (parseInt(numOnly.slice(-4), 10) || 1) : 1;
    }
    const seqStr = String(sequence).padStart(4, '0');
    const suffix = `${yy}${typeChar}${seqStr}`;

    if (isCustomerFacing) {
      return `Order #${suffix}`;
    }

    return `${restCode}-${suffix}`;
  } catch (err) {
    return isCustomerFacing ? 'Order #26D0001' : 'A7K-26D0001';
  }
}

export function getCustomerFacingOrderId(order, restaurantName = '', allOrders = []) {
  return getFormattedOrderId(order, restaurantName, allOrders, true);
}

export function parseCustomerDetailsFromOrder(order) {
  if (!order) return { name: '', phone: '', notes: '' };

  let name = order.customer_name || order.customerName || '';
  let phone = order.customer_phone || order.customerPhone || order.phone || '';
  let notes = order.takeaway_notes || order.customer_note || order.customerNote || '';
  let arrivalMinutes = order.customer_arrival_minutes || order.arrivalMinutes;

  const textBlob = `${order.special_instructions || ''} | ${order.customer_notes || ''} | ${order.notes || ''}`;

  if (!name) {
    const nameMatch = textBlob.match(/(?:CUSTOMER|Name|Guest):\s*([^|]+)/i);
    if (nameMatch) name = nameMatch[1].trim();
  }
  if (!phone) {
    const phoneMatch = textBlob.match(/(?:PHONE|Contact|Mobile):\s*([^|]+)/i);
    if (phoneMatch) phone = phoneMatch[1].trim();
  }
  if (!notes) {
    const notesMatch = textBlob.match(/(?:NOTES|Notes):\s*([^|]+)/i);
    if (notesMatch) notes = notesMatch[1].trim();
  }
  if (!arrivalMinutes) {
    const arrivalMatch = textBlob.match(/ARRIVAL:\s*(\d+)/i);
    if (arrivalMatch) arrivalMinutes = parseInt(arrivalMatch[1], 10);
  }

  return { name, phone, notes, arrivalMinutes };
}

export function matchesOrderSearchQuery(order, query, restaurantName = '', allOrders = []) {
  if (!query || !query.trim()) return true;
  const q = query.trim().toLowerCase();
  const qClean = q.replace(/^#/, '');

  const fullId = getFormattedOrderId(order, restaurantName, allOrders, false).toLowerCase();
  const shortId = fullId.split('-')[1] || fullId;
  const seqOnly = shortId.replace(/^[0-9]{2}[A-Z]/i, '');

  if (fullId.includes(q) || fullId.includes(qClean)) return true;
  if (shortId.includes(q) || shortId.includes(qClean)) return true;
  if (seqOnly && (seqOnly.includes(qClean) || parseInt(seqOnly, 10) === parseInt(qClean, 10))) return true;

  if (order.id && String(order.id).toLowerCase().includes(q)) return true;

  const cust = parseCustomerDetailsFromOrder(order);
  if (cust.name && cust.name.toLowerCase().includes(q)) return true;
  if (cust.phone && cust.phone.replace(/\s+/g, '').includes(q.replace(/\s+/g, ''))) return true;

  const tblNum = order.table_number || order.table?.table_number;
  const tblName = String(order.table_name || order.table?.name || '').toLowerCase();
  const tblDisplay = tblNum ? `table ${tblNum}` : '';
  if (tblName) {
    if (tblName.includes(q)) return true;
    try {
      const escaped = tblName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(q)) return true;
    } catch (e) {}
  }
  if (tblNum) {
    if (String(tblNum) === qClean) return true;
    if (tblDisplay && tblDisplay.includes(q)) return true;
    try {
      if (tblDisplay && new RegExp(`\\b${tblDisplay.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(q)) return true;
    } catch (e) {}
  }

  if (Array.isArray(order.items)) {
    if (order.items.some(it => (it.menu_item_name || it.name || '').toLowerCase().includes(q))) {
      return true;
    }
  }

  return false;
}

export function getOrderDeliveryFee(order) {
  if (!order) return 0;
  const rawType = String(order.order_type || '').toLowerCase();
  const rawTable = String(order.table_name || '').toLowerCase();
  const rawNotes = String(order.takeaway_notes || order.special_instructions || '');
  const isDelivery = rawType === 'delivery' || rawTable.includes('delivery') || rawNotes.includes('[DELIVERY]');
  if (!isDelivery) return 0;
  const match = rawNotes.match(/DELIVERY_FEE:\s*(\d+(?:\.\d+)?)/i);
  if (!match) return 0;
  const fee = parseFloat(Number(match[1]).toFixed(2));
  return Number.isFinite(fee) && fee > 0 ? fee : 0;
}

export function getAuthoritativeOrderTotal(order) {
  if (!order) return 0;
  const grand = Number(order.grand_total);
  const tot = Number(order.total);
  const fee = getOrderDeliveryFee(order);

  let val = (!isNaN(grand) && grand > 0)
    ? grand
    : (!isNaN(tot) && tot > 0 ? tot : (!isNaN(Number(order.subtotal)) ? Number(order.subtotal) : 0));

  const hasPromo = Boolean(
    order.offer_code ||
    (order.special_instructions && /PROMO OFFER/i.test(order.special_instructions))
  );

  if (fee > 0 && order.subtotal != null && (!hasPromo || order.discount_total !== undefined)) {
    const grandMissingOrSameAsTotal = isNaN(grand) || grand <= 0 || Math.abs(grand - tot) < 0.05;
    if (grandMissingOrSameAsTotal) {
      const preFee = Number(order.subtotal || 0)
        + Number(order.gst ?? order.tax_total ?? 0)
        + Number(order.service_charge || 0)
        - Number(order.discount_total || order.discount_amount || 0);
      if (preFee > 0 && Math.abs(val - preFee) < 1.0 && val < preFee + fee - 0.5) {
        val = parseFloat((val + fee).toFixed(2));
      }
    }
  }

  return parseFloat(Number(val || 0).toFixed(2));
}

const DISPATCH_STATUS_RANK = {
  draft: 0,
  searching: 0,
  assigned: 1,
  picked_up: 2,
  in_transit: 3,
  arrived: 4,
  delivered: 5,
};

export function getOrderDispatchStatus(order) {
  if (!order) return 'assigned';
  if (order.status === 'completed' || order.status === 'delivered') return 'delivered';
  if (order.status === 'cancelled') return 'cancelled';

  const notes = String(order.takeaway_notes || '');
  const match = notes.match(/DISPATCH_STATUS:\s*(assigned|picked_up|in_transit|arrived|delivered)/i);
  let best = match ? match[1].toLowerCase() : 'assigned';

  if (/TRANSIT:\s*\d+/i.test(notes) && (DISPATCH_STATUS_RANK[best] || 0) < DISPATCH_STATUS_RANK.arrived) {
    best = 'arrived';
  }
  if (order.status === 'served' && (DISPATCH_STATUS_RANK[best] || 0) < DISPATCH_STATUS_RANK.in_transit) {
    best = 'in_transit';
  }
  return best;
}

export function withUpdatedDispatchStatusNote(notes = '', nextStatus) {
  const cleaned = String(notes || '')
    .split('|')
    .map(part => part.trim())
    .filter(part => part && !/^DISPATCH_STATUS:\s*/i.test(part));
  if (nextStatus) {
    cleaned.push(`DISPATCH_STATUS: ${nextStatus}`);
  }
  return cleaned.join(' | ');
}

function roundMoney(v) {
  return Math.round(Number(v || 0) * 100) / 100;
}

export function calculateRiderFloatingSummary({ orders = [], restaurantSettings = null, profile = null }) {
  const timezone = restaurantSettings?.timezone || 'Asia/Kolkata';
  const todayStr = getTodayDateString(timezone);
  const { startIso, endIso } = getDayRangeInTimezone(todayStr, timezone);
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();

  const staffMeta = restaurantSettings?.staff_metadata || {};
  const activeRiders = Object.values(staffMeta).filter(s => s && s.role === 'rider' && s.is_active !== false);
  const isSingleRider = activeRiders.length <= 1;

  const aliases = new Set();
  const addAlias = (v) => {
    if (typeof v === 'string' && v.trim()) aliases.add(v.trim().toLowerCase());
  };
  addAlias(profile?.full_name);
  addAlias(profile?.name);
  addAlias(profile?.email);
  if (profile?.id && staffMeta[profile.id]) {
    addAlias(staffMeta[profile.id].full_name);
    addAlias(staffMeta[profile.id].name);
    addAlias(staffMeta[profile.id].email);
  }
  if (isSingleRider) {
    addAlias('in-house rider');
    addAlias('deepak soni (bistro rider)');
    if (activeRiders[0]) {
      addAlias(activeRiders[0].full_name);
      addAlias(activeRiders[0].name);
    }
  }

  let codCashInHand = 0;
  let codHandedOver = 0;
  let pendingOrdersCount = 0;

  for (const ord of orders || []) {
    if (!ord) continue;
    const status = ord.orderStatus ?? ord.status;
    if (status === 'cancelled') continue;
    if (status !== 'completed') continue;

    const createdMs = new Date(ord.createdAt ?? ord.created_at ?? 0).getTime();
    if (!Number.isFinite(createdMs) || createdMs < startMs || createdMs > endMs) continue;

    const notes = String(ord.rawTakeawayNotes ?? ord.takeaway_notes ?? '');
    const method = String(ord.paymentMethod ?? ord.payment_method ?? '').toLowerCase().trim();
    const isExplicitOnline = ['upi', 'card', 'online', 'razorpay', 'split'].includes(method) ||
      (/PAYMENT:\s*(?:UPI|ONLINE|RAZORPAY|CARD)/i.test(notes) && method !== 'cash');
    if (isExplicitOnline) continue;

    const isCash = Boolean(ord.isCod) ||
      method === 'cash' ||
      notes.includes('PAYMENT: COD') ||
      notes.includes('PAYMENT_METHOD: Cash') ||
      notes.includes('CASH_COLLECTED_BY:');
    if (!isCash) continue;

    const collectorMatch = notes.match(/CASH_COLLECTED_BY:\s*([^|\[]+)/i);
    const collectorName = collectorMatch ? collectorMatch[1].trim().toLowerCase() : '';
    const matchesRider = isSingleRider || !collectorName || aliases.has(collectorName);
    if (!matchesRider) continue;

    const amt = roundMoney(
      ord.totalAmount !== undefined
        ? Number(ord.totalAmount)
        : getAuthoritativeOrderTotal(ord)
    );
    const isHandedOver = notes.includes('CASH_HANDED_OVER');
    if (isHandedOver) {
      codHandedOver = roundMoney(codHandedOver + amt);
    } else {
      codCashInHand = roundMoney(codCashInHand + amt);
      pendingOrdersCount += 1;
    }
  }

  const rawAdvances = Array.isArray(restaurantSettings?.rider_advances)
    ? restaurantSettings.rider_advances
    : [];

  let advanceInHand = 0;
  let advanceSettled = 0;
  let pendingAdvancesCount = 0;
  const pendingAdvances = [];

  for (const adv of rawAdvances) {
    if (!adv || Number(adv.amount) <= 0) continue;
    const bDate = String(adv.businessDate || '');
    const isPendingCarryOver = adv.status === 'pending' && bDate <= todayStr;
    const isTodayRecord = bDate === todayStr;
    if (!isPendingCarryOver && !isTodayRecord) continue;

    const advNameNorm = String(adv.riderName || '').trim().toLowerCase();
    const matchesRider =
      (profile?.id && adv.riderId === profile.id) ||
      (advNameNorm && aliases.has(advNameNorm)) ||
      (isSingleRider && !adv.riderId);
    if (!matchesRider) continue;

    const amt = roundMoney(Number(adv.amount));
    if (adv.status === 'pending') {
      advanceInHand = roundMoney(advanceInHand + amt);
      pendingAdvancesCount += 1;
      pendingAdvances.push({ ...adv, amount: amt });
    } else if (adv.status === 'settled' && isTodayRecord) {
      advanceSettled = roundMoney(advanceSettled + amt);
    }
  }

  return {
    codCashInHand,
    codHandedOver,
    advanceInHand,
    advanceSettled,
    totalCashInHand: roundMoney(codCashInHand + advanceInHand),
    totalHandedOver: roundMoney(codHandedOver + advanceSettled),
    pendingOrdersCount,
    pendingAdvancesCount,
    pendingAdvances,
  };
}
