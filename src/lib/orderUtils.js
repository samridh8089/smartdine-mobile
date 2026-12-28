import { getTodayDateString, getDayRangeInTimezone } from './timestamp.js';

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

export function upsertTakeawayNoteTag(notes = '', key, value) {
  const cleanKey = String(key || '').trim();
  const re = new RegExp(`^${cleanKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`, 'i');
  const cleaned = String(notes || '')
    .split('|')
    .map(part => part.trim())
    .filter(part => part && !re.test(part));
  if (value !== undefined && value !== null && String(value).trim() !== '') {
    cleaned.push(`${cleanKey}: ${String(value).trim()}`);
  }
  return cleaned.join(' | ');
}

export function extractTakeawayNoteTag(notes = '', key) {
  const cleanKey = String(key || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = String(notes || '').match(new RegExp(`(?:^|\\|)\\s*${cleanKey}:\\s*([^|]+)`, 'i'));
  return m ? m[1].trim() : null;
}

export function formatAdvanceSourceLabel(source) {
  switch (source) {
    case 'carry_over': return 'Prev Day Carry-Over';
    case 'petty_cash_safe': return 'Safe / Petty Cash';
    case 'owner_pocket': return 'Owner Pocket';
    case 'bank_account': return 'Bank';
    case 'counter_drawer':
    default:
      return 'Counter Drawer';
  }
}

export function formatAdvanceModeLabel(mode) {
  switch (mode) {
    case 'upi': return 'UPI';
    case 'bank_transfer': return 'Bank';
    case 'cash':
    default:
      return 'Cash';
  }
}

export function formatCustomerRequestDisplay(req) {
  const rawTable = String(req?.table_name || `Table ${req?.table_id || ''}`).trim();
  const rawNote = String(req?.note || req?.request_note || '').trim();
  const isBill = req?.type === 'request_bill' || req?.request_type === 'bill';
  let cleanTableName = rawTable;
  let requestLabel = rawNote;

  const fallbackMatch = rawTable.match(/\s*\((?:Need|Req):\s*([^)]+)\)\s*$/i);
  if (fallbackMatch) {
    cleanTableName = rawTable.slice(0, fallbackMatch.index).trim() || rawTable;
    if (!requestLabel) {
      requestLabel = fallbackMatch[1].trim();
    }
  }

  if (!requestLabel) {
    requestLabel = isBill ? 'Requested Bill & Payment' : 'Waiter Assistance';
  } else if (isBill && !/bill/i.test(requestLabel)) {
    requestLabel = `Bill: ${requestLabel}`;
  }

  return { cleanTableName, requestLabel, isBill };
}

export function hasConfiguredMobilePickupCoordinates(restaurant) {
  const s = restaurant?.settings || {};
  const lat = Number(s?.geofence?.latitude ?? s?.attendo?.latitude);
  const lng = Number(s?.geofence?.longitude ?? s?.attendo?.longitude);
  const pincode = String(s?.pincode || '').trim();
  const hasAddress = Boolean(String(restaurant?.address || s?.address || '').trim());
  return Boolean(
    s?.delivery_location_verified_v2 === true &&
      Number.isFinite(lat) &&
      lat !== 0 &&
      Number.isFinite(lng) &&
      lng !== 0 &&
      /^\d{6}$/.test(pincode) &&
      hasAddress
  );
}

export function shouldShowMobileOwnerLocationGate(restaurant, dismissedLocally = false) {
  if (!restaurant || dismissedLocally) return false;
  if (restaurant?.settings?.delivery_location_gate_dismissed === true) return false;
  return !hasConfiguredMobilePickupCoordinates(restaurant);
}

export function doesOrderBelongToRider({ order, profile = null, restaurantSettings = null }) {
  if (!order) return false;
  const status = String(order.orderStatus ?? order.status ?? '').toLowerCase();
  if (status === 'new' || status === 'cancelled') return false;

  const notes = String(order.rawTakeawayNotes ?? order.takeaway_notes ?? '');
  const dispatch = order.delivery_dispatch || order.dbDispatch || null;
  const dispatchProvider = String(
    dispatch?.provider || order.deliveryProvider || order.delivery_provider || order.provider || ''
  ).toLowerCase();
  if (
    dispatchProvider === 'borzo' ||
    dispatchProvider === 'shiprocket_quick' ||
    dispatchProvider === 'rapido' ||
    /COURIER\s*:\s*(?:Rapido|Borzo|Shiprocket)/i.test(notes)
  ) {
    return false;
  }
  const assignedRiderId = extractTakeawayNoteTag(notes, 'RIDER_ID') || dispatch?.rider_id || null;
  const assignedRiderName = extractTakeawayNoteTag(notes, 'RIDER') || extractTakeawayNoteTag(notes, 'CASH_COLLECTED_BY') || dispatch?.rider_name || null;

  if (!assignedRiderId && (!assignedRiderName || assignedRiderName.toLowerCase() === 'unassigned')) {
    return false;
  }

  const profileId = profile?.id ? String(profile.id).trim().toLowerCase() : null;
  if (assignedRiderId) {
    if (profileId && assignedRiderId.toLowerCase() === profileId) return true;
    if (profileId) return false;
  }

  const staffMeta = restaurantSettings?.staff_metadata || {};
  const activeRiders = Object.entries(staffMeta)
    .filter(([, s]) => {
      if (!s || s.is_active === false) return false;
      const r = String(s.role || '').toLowerCase().trim();
      const d = String(s.department || '').toLowerCase().trim();
      return ['rider', 'delivery', 'delivery_boy'].includes(r) || (d === 'delivery' && !['owner', 'manager', 'supervisor', 'super_admin'].includes(r));
    })
    .map(([k, s]) => ({ id: String(s.id || k).toLowerCase(), ...s }));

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

  const isSingleAssignedOwner =
    activeRiders.length === 1 &&
    profileId &&
    activeRiders[0].id === profileId;

  if (isSingleAssignedOwner) {
    addAlias('in-house rider');
    addAlias('deepak soni (bistro rider)');
    addAlias(activeRiders[0].full_name);
    addAlias(activeRiders[0].name);
  }

  const normAssigned = String(assignedRiderName || '').trim().toLowerCase();
  if (!normAssigned || normAssigned === 'unassigned') return false;
  return aliases.has(normAssigned);
}

export function withUpdatedDispatchStatusNote(notes = '', nextStatus, timestampIso) {
  let updated = upsertTakeawayNoteTag(notes, 'DISPATCH_STATUS', nextStatus);
  const nowIso = timestampIso || new Date().toISOString();
  const st = String(nextStatus || '').toLowerCase();

  if (st === 'assigned' && !extractTakeawayNoteTag(updated, 'ASSIGNED_AT')) {
    updated = upsertTakeawayNoteTag(updated, 'ASSIGNED_AT', nowIso);
  } else if (st === 'picked_up' && !extractTakeawayNoteTag(updated, 'PICKED_UP_AT')) {
    updated = upsertTakeawayNoteTag(updated, 'PICKED_UP_AT', nowIso);
  } else if (st === 'in_transit') {
    if (!extractTakeawayNoteTag(updated, 'DEPARTED_AT')) {
      updated = upsertTakeawayNoteTag(updated, 'DEPARTED_AT', nowIso);
    }
  } else if (st === 'arrived' && !extractTakeawayNoteTag(updated, 'ARRIVED_AT')) {
    updated = upsertTakeawayNoteTag(updated, 'ARRIVED_AT', nowIso);
  } else if (st === 'delivered' && !extractTakeawayNoteTag(updated, 'DELIVERED_AT')) {
    updated = upsertTakeawayNoteTag(updated, 'DELIVERED_AT', nowIso);
  }

  return updated;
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
  const activeRiders = Object.entries(staffMeta)
    .filter(([, s]) => s && s.role === 'rider' && s.is_active !== false)
    .map(([k, s]) => ({ id: String(s.id || k).toLowerCase(), ...s }));
  const profileIdLower = profile?.id ? String(profile.id).trim().toLowerCase() : null;
  const isSingleRiderMatch =
    activeRiders.length === 1 &&
    profileIdLower &&
    activeRiders[0].id === profileIdLower;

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
  if (isSingleRiderMatch) {
    addAlias('in-house rider');
    addAlias('deepak soni (bistro rider)');
    addAlias(activeRiders[0].full_name);
    addAlias(activeRiders[0].name);
  }

  let codCashInHand = 0;
  let codHandedOver = 0;
  let pendingOrdersCount = 0;

  for (const ord of orders || []) {
    if (!ord) continue;
    const dispatchProvider = String(
      ord.delivery_dispatch?.provider || ord.dbDispatch?.provider || ord.deliveryProvider || ord.delivery_provider || ord.provider || ''
    ).toLowerCase();
    if (dispatchProvider === 'borzo' || dispatchProvider === 'shiprocket_quick' || dispatchProvider === 'rapido') continue;
    const status = ord.orderStatus ?? ord.status;
    if (status === 'cancelled') continue;
    if (status !== 'completed') continue;

    const createdMs = new Date(ord.createdAt ?? ord.created_at ?? 0).getTime();
    if (!Number.isFinite(createdMs) || createdMs > endMs) continue;

    const notes = String(ord.rawTakeawayNotes ?? ord.takeaway_notes ?? '');
    if (/COURIER\s*:\s*(?:Rapido|Borzo|Shiprocket)/i.test(notes)) continue;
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

    const noteRiderId = extractTakeawayNoteTag(notes, 'RIDER_ID');
    const collectorName = (extractTakeawayNoteTag(notes, 'CASH_COLLECTED_BY') || extractTakeawayNoteTag(notes, 'RIDER') || '').toLowerCase();
    const matchesRider = noteRiderId
      ? (profileIdLower && noteRiderId.toLowerCase() === profileIdLower)
      : (collectorName ? aliases.has(collectorName) : isSingleRiderMatch);
    if (!matchesRider) continue;

    const amt = roundMoney(
      ord.totalAmount !== undefined
        ? Number(ord.totalAmount)
        : getAuthoritativeOrderTotal(ord)
    );
    const isHandedOver = Boolean(ord.isCashHandedOver) || notes.includes('CASH_HANDED_OVER');
    if (isHandedOver) {
      const handedMatch = notes.match(/CASH_HANDED_OVER:\s*([^\s|\]]+)/i);
      const handedRaw = ord.handedOverAt ?? ord.handed_over_at ?? (handedMatch ? handedMatch[1] : null);
      const handedMs = handedRaw ? new Date(handedRaw).getTime() : NaN;
      const handedOverToday = (createdMs >= startMs && createdMs <= endMs) || (Number.isFinite(handedMs) && handedMs >= startMs && handedMs <= endMs);
      if (handedOverToday) {
        codHandedOver = roundMoney(codHandedOver + amt);
      }
    } else {
      codCashInHand = roundMoney(codCashInHand + amt);
      pendingOrdersCount += 1;
    }
  }

  const rawAdvances = Array.isArray(restaurantSettings?.rider_advances)
    ? restaurantSettings.rider_advances
    : [];

  let advanceInHand = 0;
  let carryOverInHand = 0;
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
      (isSingleRiderMatch && !adv.riderId);
    if (!matchesRider) continue;

    const amt = roundMoney(Number(adv.amount));
    if (adv.status === 'pending') {
      advanceInHand = roundMoney(advanceInHand + amt);
      if (adv.entryType === 'carry_over' || adv.source === 'carry_over') {
        carryOverInHand = roundMoney(carryOverInHand + amt);
      }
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
    carryOverInHand,
    advanceSettled,
    totalCashInHand: roundMoney(codCashInHand + advanceInHand),
    totalHandedOver: roundMoney(codHandedOver + advanceSettled),
    pendingOrdersCount,
    pendingAdvancesCount,
    pendingAdvances,
  };
}

const DEFAULT_STORE_LAT = 24.593376;
const DEFAULT_STORE_LNG = 73.705274;

function calcHaversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function resolveDropCoordinates({ notes = '', customerLat = null, customerLng = null, deliveryAddress = '', pickupLat = DEFAULT_STORE_LAT, pickupLng = DEFAULT_STORE_LNG }) {
  const gpsMatch = String(notes || '').match(/GPS:\s*(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)/);
  let lat = gpsMatch ? parseFloat(gpsMatch[1]) : (Number.isFinite(Number(customerLat)) ? Number(customerLat) : null);
  let lng = gpsMatch ? parseFloat(gpsMatch[2]) : (Number.isFinite(Number(customerLng)) ? Number(customerLng) : null);

  if (!lat || !lng || (Math.abs(lat - pickupLat) < 0.0005 && Math.abs(lng - pickupLng) < 0.0005)) {
    const addrLower = String(deliveryAddress || notes || '').toLowerCase();
    if (addrLower.includes('coral shubh') || addrLower.includes('shubh coral')) {
      lat = 24.62596;
      lng = 73.70414;
    } else if (addrLower.includes('bhuwana') || addrLower.includes('bhuvana')) {
      lat = 24.6260;
      lng = 73.7040;
    } else if (addrLower.includes('swami nagar')) {
      lat = 24.6160;
      lng = 73.7040;
    } else if (addrLower.includes('lodha') || addrLower.includes('court')) {
      lat = 24.58743;
      lng = 73.69654;
    } else if (addrLower.includes('riddhi') || addrLower.includes('ridhi')) {
      if (addrLower.includes('prabhat') || addrLower.includes('sec 5') || addrLower.includes('sector 5')) {
        lat = 24.5618;
        lng = 73.7235;
      } else {
        lat = 24.5937;
        lng = 73.6937;
      }
    } else if (addrLower.includes('chetak')) {
      lat = 24.5909;
      lng = 73.6902;
    } else if (addrLower.includes('shobhagpura') || addrLower.includes('sobhagpura')) {
      lat = 24.6120;
      lng = 73.7085;
    } else {
      lat = 24.6050;
      lng = 73.7110;
    }
  }

  return { lat, lng };
}

export function resolveDeliveryDistanceKm({ notes = '', customerLat = null, customerLng = null, deliveryAddress = '', restaurantSettings = null }) {
  const tagged = Number(extractTakeawayNoteTag(notes, 'DISTANCE_KM'));
  if (Number.isFinite(tagged) && tagged > 0) {
    return Math.round(tagged * 10) / 10;
  }

  const pickupLat = Number(restaurantSettings?.geofence?.latitude ?? restaurantSettings?.attendo?.latitude ?? DEFAULT_STORE_LAT);
  const pickupLng = Number(restaurantSettings?.geofence?.longitude ?? restaurantSettings?.attendo?.longitude ?? DEFAULT_STORE_LNG);
  const { lat, lng } = resolveDropCoordinates({ notes, customerLat, customerLng, deliveryAddress, pickupLat, pickupLng });
  const km = calcHaversineKm(pickupLat, pickupLng, lat, lng);
  return Math.max(0.1, Math.round(km * 10) / 10);
}

function parseValidIso(val) {
  if (!val) return null;
  const ms = new Date(val).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Post-pickup delivery SLA timing:
 * Clock starts when rider picks up the order (falling back to assigned / ready_at / accepted_at for history).
 * SLA limit = max(20 min, ceil(distanceKm * 4) min) unless overridden in settings.
 */
export function resolveOrderTimingAndSla({ order = {}, dispatchStatus = 'assigned', distanceKm = 1, slaMinutesOverride = null, nowMs = Date.now() }) {
  const notes = order.rawTakeawayNotes ?? order.takeaway_notes ?? '';
  const batches = Array.isArray(order.order_batches) ? order.order_batches : (order.batches || []);
  const firstBatch = batches[0] || {};

  const assignedTag = parseValidIso(extractTakeawayNoteTag(notes, 'ASSIGNED_AT'));
  const pickedTag = parseValidIso(extractTakeawayNoteTag(notes, 'PICKED_UP_AT'));
  const departedTag = parseValidIso(extractTakeawayNoteTag(notes, 'DEPARTED_AT'));
  const deliveredTag = parseValidIso(extractTakeawayNoteTag(notes, 'DELIVERED_AT'));

  const batchAccepted = parseValidIso(firstBatch.accepted_at);
  const batchReady = parseValidIso(firstBatch.ready_at);
  const batchServed = parseValidIso(firstBatch.served_at);

  const isCompleted = order.status === 'completed' || order.orderStatus === 'completed' || dispatchStatus === 'delivered';
  const deliveredAt = isCompleted
    ? (deliveredTag || parseValidIso(order.completed_at) || parseValidIso(order.updated_at || order.updatedAt))
    : null;
  const deliveredMs = deliveredAt ? new Date(deliveredAt).getTime() : null;

  const assignedAt = assignedTag || pickedTag || batchReady || batchAccepted || parseValidIso(order.accepted_at) || parseValidIso(order.created_at || order.createdAt);

  // Pick up time starts SLA clock; for legacy orders missing PICKED_UP_AT ensure start <= deliveredAt
  const pickupCandidates = [
    pickedTag,
    departedTag,
    assignedTag,
    batchReady,
    batchServed,
    batchAccepted,
    parseValidIso(order.accepted_at),
    parseValidIso(order.created_at || order.createdAt),
  ].filter(Boolean);

  let pickedUpAt = pickupCandidates[0] || assignedAt;
  if (deliveredMs) {
    const validPreDelivery = pickupCandidates.find(ts => new Date(ts).getTime() <= deliveredMs);
    if (validPreDelivery) pickedUpAt = validPreDelivery;
  }

  const slaLimitMinutes = (Number(slaMinutesOverride) > 0)
    ? Math.round(Number(slaMinutesOverride))
    : Math.max(20, Math.ceil((Number(distanceKm) || 0) * 4));

  const pickedMs = pickedUpAt ? new Date(pickedUpAt).getTime() : null;
  const clockStarted = Boolean(
    isCompleted ||
    pickedTag ||
    departedTag ||
    ['picked_up', 'in_transit', 'arrived', 'delivered'].includes(String(dispatchStatus || '').toLowerCase())
  );

  let durationMinutes = null;
  if (deliveredMs && pickedMs) {
    durationMinutes = Math.max(1, Math.round((deliveredMs - pickedMs) / 60000));
  } else if (clockStarted && pickedMs) {
    durationMinutes = Math.max(0, Math.round((nowMs - pickedMs) / 60000));
  }

  let delayMinutes = 0;
  let slaStatus = 'waiting_pickup';
  if (isCompleted && durationMinutes !== null) {
    delayMinutes = Math.max(0, durationMinutes - slaLimitMinutes);
    slaStatus = delayMinutes > 0 ? 'delayed' : 'on_time';
  } else if (clockStarted && durationMinutes !== null) {
    delayMinutes = Math.max(0, durationMinutes - slaLimitMinutes);
    slaStatus = delayMinutes > 0 ? 'delayed' : 'on_track';
  }

  return {
    assignedAt,
    pickedUpAt,
    deliveredAt,
    clockStarted,
    durationMinutes,
    slaLimitMinutes,
    slaStatus,
    delayMinutes,
  };
}

export function getHistoryRangeWindow(preset = 'today', timeZone = 'Asia/Kolkata') {
  const validPreset = ['today', '7d', '30d', '90d', '1y'].includes(preset) ? preset : 'today';
  const daysBack = validPreset === '7d' ? 6 : validPreset === '30d' ? 29 : validPreset === '90d' ? 89 : validPreset === '1y' ? 364 : 0;

  const todayStr = getTodayDateString(timeZone);
  const { endIso } = getDayRangeInTimezone(todayStr, timeZone);

  if (daysBack === 0) {
    const { startIso } = getDayRangeInTimezone(todayStr, timeZone);
    return { preset: validPreset, startIso, endIso };
  }

  const [y, m, d] = todayStr.split('-').map(Number);
  const startDateUtc = new Date(Date.UTC(y, m - 1, d - daysBack, 12, 0, 0));
  const startDateStr = startDateUtc.toISOString().slice(0, 10);
  const { startIso } = getDayRangeInTimezone(startDateStr, timeZone);

  return { preset: validPreset, startIso, endIso };
}

export function formatShortOrderTime(isoStr, timeZone = 'Asia/Kolkata') {
  if (!isoStr) return '--';
  const dt = new Date(isoStr);
  if (isNaN(dt.getTime())) return '--';
  const todayStr = getTodayDateString(timeZone);
  const { startIso, endIso } = getDayRangeInTimezone(todayStr, timeZone);
  const ms = dt.getTime();
  const isToday = ms >= new Date(startIso).getTime() && ms <= new Date(endIso).getTime();

  try {
    const timePart = new Intl.DateTimeFormat('en-IN', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
    if (isToday) return timePart;
    const datePart = new Intl.DateTimeFormat('en-IN', {
      timeZone,
      day: 'numeric',
      month: 'short',
    }).format(dt);
    return `${datePart}, ${timePart}`;
  } catch {
    return `${dt.getHours()}:${String(dt.getMinutes()).padStart(2, '0')}`;
  }
}

export const MOBILE_STATUS_RANK = {
  new: 0,
  pending: 0,
  accepted: 1,
  preparing: 2,
  ready: 3,
  served: 4,
  completed: 5,
  cancelled: 6,
};

export function isMonotonicOrderAdvance(incomingStatus, currentStatus) {
  if (!incomingStatus) return false;
  if (incomingStatus === 'cancelled') return currentStatus !== 'cancelled';
  const curRank = MOBILE_STATUS_RANK[currentStatus] ?? -1;
  const incRank = MOBILE_STATUS_RANK[incomingStatus] ?? -1;
  return incRank >= 0 && (curRank < 0 || incRank >= curRank);
}

/**
 * HTTP 4xx (especially 409 conflict / terminal state / 403 / 400) are authoritative
 * server rejections and MUST NOT fall back to direct client Supabase writes,
 * which would overwrite a newer status set on Web/another device backwards.
 */
export function shouldSkipDirectStatusFallback(httpStatus) {
  return typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus < 500;
}

/**
 * Merges incoming DB orders against an active optimistic map so stale snapshots
 * never cause flicker back to older statuses during cross-device transitions.
 */
export function mergeOptimisticOrders(rawOrders = [], optimisticMap, ttlMs = 15000, prevOrders = []) {
  const list = Array.isArray(rawOrders) ? rawOrders : [];
  const prevMap = Array.isArray(prevOrders) && prevOrders.length > 0
    ? new Map(prevOrders.map(p => [p?.id, p]))
    : null;
  if (!optimisticMap && !prevMap) return list;
  const now = Date.now();

  return list.map(o => {
    const prevOrder = prevMap ? prevMap.get(o.id) : null;
    const opt = optimisticMap ? optimisticMap.get(o.id) : null;

    let baseOrder = o;
    if (prevOrder && o.status !== 'cancelled') {
      const dbRank = MOBILE_STATUS_RANK[o.status] ?? -1;
      const prevRank = MOBILE_STATUS_RANK[prevOrder.status] ?? -1;
      if (prevRank > dbRank && dbRank >= 0) {
        const rawB = Array.isArray(o.order_batches) ? o.order_batches : (Array.isArray(o.batches) ? o.batches : null);
        const monoBatches = rawB
          ? rawB.map(b => (b.status === 'cancelled' || (MOBILE_STATUS_RANK[b.status] ?? -1) >= prevRank ? b : { ...b, status: prevOrder.status }))
          : rawB;
        baseOrder = {
          ...o,
          status: prevOrder.status,
          ...(Array.isArray(o.order_batches) ? { order_batches: monoBatches } : {}),
          ...(Array.isArray(o.batches) ? { batches: monoBatches } : {}),
        };
      }
    }

    if (!opt) return baseOrder;
    if (now - (opt.timestamp || 0) > ttlMs) {
      optimisticMap.delete(baseOrder.id);
      return baseOrder;
    }

    const dbRank = MOBILE_STATUS_RANK[baseOrder.status] ?? -1;
    const optRank = opt.status ? (MOBILE_STATUS_RANK[opt.status] ?? -1) : -1;
    const shouldHoldStatus = Boolean(
      opt.status &&
      optRank > dbRank &&
      baseOrder.status !== 'cancelled'
    );

    const nextStatus = shouldHoldStatus ? opt.status : baseOrder.status;
    const nextPaymentStatus = opt.payment_status && baseOrder.payment_status !== 'paid' ? opt.payment_status : baseOrder.payment_status;
    const nextPaymentMethod = opt.payment_method || baseOrder.payment_method;

    if (!shouldHoldStatus && (!opt.payment_status || baseOrder.payment_status === opt.payment_status)) {
      optimisticMap.delete(baseOrder.id);
      return baseOrder;
    }

    const rawBatches = Array.isArray(baseOrder.order_batches) ? baseOrder.order_batches : (Array.isArray(baseOrder.batches) ? baseOrder.batches : null);
    const patchedBatches = rawBatches && shouldHoldStatus
      ? rawBatches.map(b => (b.status === 'cancelled' || (MOBILE_STATUS_RANK[b.status] ?? -1) >= optRank ? b : { ...b, status: nextStatus }))
      : rawBatches;

    return {
      ...baseOrder,
      status: nextStatus,
      payment_status: nextPaymentStatus,
      payment_method: nextPaymentMethod,
      ...(Array.isArray(baseOrder.order_batches) ? { order_batches: patchedBatches } : {}),
      ...(Array.isArray(baseOrder.batches) ? { batches: patchedBatches } : {}),
    };
  });
}

/**
 * Resolves authoritative promo discount & offer code for a Web or Mobile order object.
 */
export function getOrderDiscountDetails(order) {
  if (!order) return { discountAmount: 0, offerCode: '' };
  let discountAmount = Number(
    Math.max(Number(order.discount_total || 0), Number(order.discount_amount || 0), 0).toFixed(2)
  );
  let offerCode = order.offer_code ? String(order.offer_code).trim() : '';

  const textBlob = `${order.special_instructions || ''} | ${order.notes || ''} | ${order.takeaway_notes || ''}`;
  const promoMatch = textBlob.match(/PROMO\s+OFFER:\s*([A-Z0-9_-]+)(?:\s*(?:\(\s*-?\s*[₹$€£]?|-\s*[₹$€£]?)\s*(\d+(?:\.\d+)?)\s*\)?)?/i);
  if (promoMatch) {
    if (!offerCode && promoMatch[1]) offerCode = promoMatch[1].trim();
    if (discountAmount <= 0 && promoMatch[2]) {
      const parsedAmt = Number(promoMatch[2]);
      if (Number.isFinite(parsedAmt) && parsedAmt > 0) {
        discountAmount = Number(parsedAmt.toFixed(2));
      }
    }
  }

  return { discountAmount, offerCode };
}

export function isRazorpayPaidOrder(order) {
  if (!order) return false;
  const pStatus = String(order.payment_status || '').toLowerCase().trim();
  if (pStatus !== 'paid' && pStatus !== 'completed' && pStatus !== 'partially_refunded') return false;
  const ref = String(order.payment_reference || '').trim();
  const method = String(order.payment_method || order.payment_mode || '').toLowerCase().trim();
  return (
    order.marked_paid_by === 'Razorpay' ||
    ref.startsWith('pay_') ||
    ['netbanking', 'wallet', 'emi', 'paylater', 'razorpay', 'razorpay_upi'].includes(method)
  );
}

export function willAutoCompleteOnServe(order) {
  if (!order) return false;
  const pStatus = String(order.payment_status || '').toLowerCase().trim();
  if (pStatus !== 'paid' && pStatus !== 'completed') return false;
  const orderType = String(order.order_type || 'dine_in').toLowerCase().trim();
  const tableNameLower = String(order.table_name || '').toLowerCase();
  const notes = `${String(order.takeaway_notes || '')} ${String(order.special_instructions || '')}`;
  const isDelivery = orderType === 'delivery' || tableNameLower.includes('delivery') || notes.includes('[DELIVERY]');
  return !isDelivery;
}

