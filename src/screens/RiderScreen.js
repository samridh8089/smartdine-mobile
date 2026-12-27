import React, { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import { useUiLanguage } from '../lib/uiCopy';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  AppState,
  RefreshControl,
  Platform,
  Linking,
  Alert,
  StatusBar,
  Modal,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { fetchWithAuth } from '../lib/apiClient';
import { CONFIG } from '../shared/config';
import {
  getAuthoritativeOrderTotal,
  getOrderDeliveryFee,
  getOrderDispatchStatus,
  withUpdatedDispatchStatusNote,
  calculateRiderFloatingSummary,
  doesOrderBelongToRider,
  formatAdvanceSourceLabel,
  formatAdvanceModeLabel,
  resolveDropCoordinates,
  resolveDeliveryDistanceKm,
  resolveOrderTimingAndSla,
  getHistoryRangeWindow,
  formatShortOrderTime,
} from '../lib/orderUtils';

const HISTORY_RANGES = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '90d', label: '3M' },
  { key: '1y', label: '1Y' },
];

const RIDER_PROGRESS_STAGES = [
  { key: 'picked_up', label: 'Pick Up' },
  { key: 'in_transit', label: 'On Way' },
  { key: 'arrived', label: 'Arrived' },
  { key: 'delivered', label: 'Delivered' },
];

const DISPATCH_STAGE_META = {
  assigned: { rank: 0, badge: 'Ready' },
  picked_up: { rank: 1, badge: 'Picked Up' },
  in_transit: { rank: 2, badge: 'Out for Delivery' },
  arrived: { rank: 3, badge: 'At Location' },
  delivered: { rank: 4, badge: 'Delivered' },
};

function formatRiderAmount(amount) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
}

function getFormattedRiderOrderId(order) {
  try {
    const existingCode = order.display_order_id || order.order_number;
    const match = existingCode && String(existingCode).match(/^(?:[A-Z0-9]{3,4}-)?([#0-9]{2,3}[DTRP]\d{4,})$/);
    if (match) return `#${match[1].replace(/^#/, '')}`;

    const orderDate = new Date(order.created_at || Date.now());
    const validDate = isNaN(orderDate.getTime()) ? new Date() : orderDate;
    const yy = String(validDate.getFullYear()).slice(-2);
    const typeChar = 'T';

    let sequence = 1;
    if (order.daily_sequence || order.order_sequence || order.order_number) {
      sequence = Number(order.daily_sequence || order.order_sequence || order.order_number);
    } else if (order.id) {
      const numOnly = String(order.id).replace(/\D/g, '');
      if (numOnly.length >= 4) {
        sequence = parseInt(numOnly.slice(-4), 10) || 1;
      } else {
        let hash = 0;
        const idStr = String(order.id);
        for (let i = 0; i < idStr.length; i++) {
          hash = ((hash << 5) - hash) + idStr.charCodeAt(i);
          hash |= 0;
        }
        sequence = (Math.abs(hash) % 9000) + 1000;
      }
    }
    const seqStr = String(sequence).padStart(4, '0');
    return `#${yy}${typeChar}${seqStr}`;
  } catch {
    return '#26T0001';
  }
}

export default function RiderScreen({ navigation, route }) {
  const { t } = useUiLanguage();
  // 1. useState (strict hook ordering)
  const [resolvedProfile, setResolvedProfile] = useState(() => route?.params?.profile ?? {});
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState('active'); // 'active' | 'completed'
  const [historyRange, setHistoryRange] = useState('today');
  const [actionLoading, setActionLoading] = useState({});
  const [toastMsg, setToastMsg] = useState(null);
  const [restaurantSettings, setRestaurantSettings] = useState(null);
  const [showCashModal, setShowCashModal] = useState(false);
  const [syncDiag, setSyncDiag] = useState('');

  const profile = resolvedProfile;

  // 2. useRef
  const isMountedRef = useRef(true);
  const toastTimerRef = useRef(null);
  const historyRangeRef = useRef(historyRange);
  historyRangeRef.current = historyRange;
  const profileRef = useRef(resolvedProfile);
  profileRef.current = resolvedProfile;

  // 3. useMemo
  const restaurantId = useMemo(() => {
    return resolvedProfile?.restaurant_id || resolvedProfile?.restaurants?.id || null;
  }, [resolvedProfile]);

  const timezone = useMemo(() => {
    return restaurantSettings?.timezone || 'Asia/Kolkata';
  }, [restaurantSettings]);

  const rangeWindow = useMemo(() => {
    return getHistoryRangeWindow(historyRange, timezone);
  }, [historyRange, timezone]);

  const activeOrders = useMemo(() => {
    return orders.filter(o => o.orderStatus !== 'completed' && o.orderStatus !== 'cancelled' && o.dispatchStatus !== 'delivered');
  }, [orders]);

  const completedOrders = useMemo(() => {
    const startMs = new Date(rangeWindow.startIso).getTime();
    const endMs = new Date(rangeWindow.endIso).getTime();
    return orders.filter(o => {
      if (o.orderStatus !== 'completed' && o.dispatchStatus !== 'delivered') return false;
      const ms = new Date(o.createdAt || 0).getTime();
      return Number.isFinite(ms) && ms >= startMs && ms <= endMs;
    });
  }, [orders, rangeWindow]);

  const slaSummary = useMemo(() => {
    const onTimeCount = completedOrders.filter(o => o.slaStatus === 'on_time').length;
    const delayedCount = completedOrders.filter(o => o.slaStatus === 'delayed').length;
    return {
      totalDelivered: completedOrders.length,
      onTimeCount,
      delayedCount,
    };
  }, [completedOrders]);

  const floatingSummary = useMemo(() => {
    return calculateRiderFloatingSummary({ orders, restaurantSettings, profile });
  }, [orders, restaurantSettings, profile]);

  // 4. useCallback
  const showToast = useCallback((message) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMsg(message);
    toastTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setToastMsg(null);
    }, 3000);
  }, []);

  const ensureRiderProfile = useCallback(async () => {
    let cur = profileRef.current || {};
    if (cur?.id && cur?.restaurant_id && cur?.full_name) {
      return cur;
    }

    try {
      const cachedRaw = await AsyncStorage.getItem('@smartdine_auth_profile');
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && typeof cached === 'object') {
          cur = { ...cached, ...cur, id: cur.id || cached.id, restaurant_id: cur.restaurant_id || cached.restaurant_id, full_name: cur.full_name || cached.full_name };
        }
      }
    } catch {}

    if (!cur?.id || !cur?.restaurant_id || !cur?.full_name) {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user?.id) {
          const { data: prof } = await supabase
            .from('profiles')
            .select('*, restaurants(name, settings)')
            .eq('id', user.id)
            .maybeSingle();

          if (prof) {
            const staffMeta = prof.restaurants?.settings?.staff_metadata?.[user.id] || {};
            cur = {
              ...prof,
              ...cur,
              id: prof.id || user.id,
              restaurant_id: cur.restaurant_id || prof.restaurant_id,
              full_name: cur.full_name || staffMeta.full_name || prof.full_name || user.email?.split('@')[0] || 'Rider',
              role: cur.role || staffMeta.role || prof.role || 'rider',
            };
            if (isMountedRef.current && prof.restaurants?.settings) {
              setRestaurantSettings(prof.restaurants.settings);
            }
            AsyncStorage.setItem('@smartdine_auth_profile', JSON.stringify(cur)).catch(() => {});
          }
        }
      } catch (e) {
        console.log('[RiderScreen] Profile hydrate warning:', e?.message);
      }
    }

    if (isMountedRef.current && (cur?.id !== profileRef.current?.id || cur?.restaurant_id !== profileRef.current?.restaurant_id || cur?.full_name !== profileRef.current?.full_name)) {
      profileRef.current = cur;
      setResolvedProfile(cur);
    }

    return cur;
  }, []);

  const loadOrders = useCallback(async (isPullToRefresh = false, overrideRange = null) => {
    if (isPullToRefresh) setRefreshing(true);
    try {
      const curProfile = await ensureRiderProfile();
      const activeRestaurantId = curProfile?.restaurant_id || curProfile?.restaurants?.id || restaurantId;
      if (!activeRestaurantId) {
        if (isMountedRef.current) {
          setSyncDiag('Profile missing restaurantId');
        }
        return;
      }

      const selectedRange = overrideRange || historyRangeRef.current || 'today';
      const orderSelect =
        'id, order_type, table_name, status, payment_status, payment_method, subtotal, gst, tax_total, service_charge, discount_total, total, grand_total, takeaway_notes, special_instructions, created_at, completed_at, updated_at, order_batches(accepted_at, ready_at, served_at), order_items(id, menu_item_name, price, quantity)';
      const fallbackOrderSelect =
        'id, order_type, table_name, status, payment_status, payment_method, subtotal, gst, tax_total, service_charge, discount_total, total, grand_total, takeaway_notes, special_instructions, created_at, completed_at, updated_at, order_items(id, menu_item_name, price, quantity)';

      // Fetch restaurant settings first so timezone, advances & geofence coords resolve cleanly
      // Note: Supabase PostgrestBuilder is PromiseLike (has .then, no .catch), so wrap in try/catch.
      let restRes = { data: null };
      try {
        restRes = await supabase
          .from('restaurants')
          .select('name, settings')
          .eq('id', activeRestaurantId)
          .maybeSingle();
      } catch {
        restRes = { data: null };
      }

      const restSettings = restRes?.data?.settings || curProfile?.restaurants?.settings || null;
      if (isMountedRef.current && restSettings) {
        setRestaurantSettings(restSettings);
      }

      const tz = restSettings?.timezone || 'Asia/Kolkata';
      const win = getHistoryRangeWindow(selectedRange, tz);

      // Primary source (matches Web /rider portal): Server API using admin privileges,
      // bypassing order RLS restrictions on riders & merging delivery_dispatches + aliases.
      let serverApiLoaded = false;
      let apiFailureDiag = '';
      try {
        const riderQuery = `&riderId=${encodeURIComponent(curProfile?.id || '')}&riderName=${encodeURIComponent(curProfile?.full_name || curProfile?.name || '')}`;
        const apiResp = await fetchWithAuth(
          `/api/delivery/rider-orders?restaurantId=${encodeURIComponent(activeRestaurantId)}&range=${encodeURIComponent(win.preset)}${riderQuery}`,
          { method: 'GET' }
        );
        if (apiResp.ok) {
          const apiJson = await apiResp.json();
          if (apiJson?.success && Array.isArray(apiJson.orders)) {
            serverApiLoaded = true;
            const d = apiJson.diagnostics;
            const diagSummary = d
              ? `API ${apiJson.orders.length}/${d.totalRows} (new:${d.skippedNew} · unassg:${d.skippedUnassigned} · other:${d.skippedOtherRider})`
              : `API ${apiJson.orders.length}`;
            if (isMountedRef.current) {
              setOrders(apiJson.orders);
              setSyncDiag(diagSummary);
            }
          } else {
            apiFailureDiag = `API payload: ${apiJson?.error || 'invalid'}`;
          }
        } else {
          let errBody = '';
          try {
            const errJson = await apiResp.json();
            errBody = errJson?.error || '';
          } catch {}
          apiFailureDiag = `API ${apiResp.status}${errBody ? `: ${errBody}` : ''}`;
        }
      } catch (apiErr) {
        apiFailureDiag = `API net: ${apiErr?.message || 'failed'}`;
        console.log('[RiderScreen] Primary API load fallback to direct DB:', apiErr?.message);
      }

      if (serverApiLoaded) {
        return;
      }

      const historyLimit = win.preset === 'today' ? 120 : 500;
      const pickupLat = Number(restSettings?.geofence?.latitude ?? restSettings?.attendo?.latitude ?? 24.593376);
      const pickupLng = Number(restSettings?.geofence?.longitude ?? restSettings?.attendo?.longitude ?? 73.705274);
      const slaMinutesOverride = Number(restSettings?.delivery_sla_minutes || 0) > 0
        ? Number(restSettings.delivery_sla_minutes)
        : null;
      const fallbackOrFilter =
        'order_type.eq.delivery,table_name.ilike.%delivery%,takeaway_notes.ilike.%[DELIVERY]%,takeaway_notes.ilike.%RIDER_ID:%';

      // Offline / network fallback: direct Supabase query + delivery_dispatches join
      let [activeRes, historyRes] = await Promise.all([
        supabase
          .from('orders')
          .select(orderSelect)
          .eq('restaurant_id', activeRestaurantId)
          .or(fallbackOrFilter)
          .neq('status', 'completed')
          .neq('status', 'cancelled')
          .order('created_at', { ascending: false })
          .limit(80),
        supabase
          .from('orders')
          .select(orderSelect)
          .eq('restaurant_id', activeRestaurantId)
          .or(fallbackOrFilter)
          .gte('created_at', win.startIso)
          .lte('created_at', win.endIso)
          .order('created_at', { ascending: false })
          .limit(historyLimit),
      ]);

      // Retry without order_batches join if schema cache or batch RLS rejects join
      if (activeRes.error || historyRes.error) {
        [activeRes, historyRes] = await Promise.all([
          supabase
            .from('orders')
            .select(fallbackOrderSelect)
            .eq('restaurant_id', activeRestaurantId)
            .or(fallbackOrFilter)
            .neq('status', 'completed')
            .neq('status', 'cancelled')
            .order('created_at', { ascending: false })
            .limit(80),
          supabase
            .from('orders')
            .select(fallbackOrderSelect)
            .eq('restaurant_id', activeRestaurantId)
            .or(fallbackOrFilter)
            .gte('created_at', win.startIso)
            .lte('created_at', win.endIso)
            .order('created_at', { ascending: false })
            .limit(historyLimit),
        ]);
      }

      if (activeRes.error && historyRes.error) {
        console.log('[RiderScreen] Fetch error:', activeRes.error.message);
        if (isMountedRef.current) {
          setSyncDiag(`${apiFailureDiag ? `${apiFailureDiag} · ` : ''}DB: ${activeRes.error.message}`);
        }
        return;
      }

      const mergedMap = new Map();
      for (const row of activeRes.data || []) mergedMap.set(row.id, row);
      for (const row of historyRes.data || []) mergedMap.set(row.id, row);

      const orderIds = Array.from(mergedMap.keys());
      const dispatchByOrderId = {};
      if (orderIds.length > 0) {
        try {
          const { data: dispatchRows } = await supabase
            .from('delivery_dispatches')
            .select('order_id, provider, rider_name, rider_phone, delivery_status, delivery_fee, drop_address')
            .in('order_id', orderIds);
          for (const d of dispatchRows || []) {
            dispatchByOrderId[d.order_id] = d;
          }
        } catch {}
      }

      const rawOrders = Array.from(mergedMap.values())
        .map(order => ({ ...order, delivery_dispatch: dispatchByOrderId[order.id] || null }))
        .filter(order => doesOrderBelongToRider({ order, profile: curProfile, restaurantSettings: restSettings }))
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      if (isMountedRef.current) {
        setSyncDiag(`${apiFailureDiag ? `${apiFailureDiag} · ` : ''}DB ${rawOrders.length}/${mergedMap.size}`);
      }

      const formatted = rawOrders.map(order => {
        const notes = order.takeaway_notes || '';
        const customerMatch = notes.match(/CUSTOMER:\s*([^|]+)/i);
        const phoneMatch = notes.match(/PHONE:\s*([^|]+)/i);
        const addressMatch = notes.match(/ADDRESS:\s*([^|]+)/i);

        const cleanAddress = addressMatch
          ? addressMatch[1].trim()
          : notes.replace(/\[DELIVERY\]\s*/i, '').replace(/\|.*/, '').trim() || 'Customer Address';

        const { lat: customerLat, lng: customerLng } = resolveDropCoordinates({
          notes,
          customerLat: order.delivery_dispatch?.drop_address?.latitude ?? order.delivery_dispatch?.customer_lat,
          customerLng: order.delivery_dispatch?.drop_address?.longitude ?? order.delivery_dispatch?.customer_lng,
          deliveryAddress: cleanAddress,
          pickupLat,
          pickupLng,
        });

        const customerName = customerMatch ? customerMatch[1].trim() : 'Customer';
        const customerPhone = phoneMatch ? phoneMatch[1].trim() : '';
        const formattedOrderId = getFormattedRiderOrderId(order);
        const deliveryFee = getOrderDeliveryFee(order);
        const totalAmount = getAuthoritativeOrderTotal(order);
        const dispatchStatus = getOrderDispatchStatus(order);
        const distanceKm = resolveDeliveryDistanceKm({
          notes,
          customerLat,
          customerLng,
          deliveryAddress: cleanAddress,
          restaurantSettings: restSettings,
        });
        const timing = resolveOrderTimingAndSla({
          order,
          dispatchStatus,
          distanceKm,
          slaMinutesOverride,
        });

        const payStatusNorm = String(order.payment_status || '').toLowerCase().trim();
        const isSettledOrRefunded = ['paid', 'completed', 'partially_refunded', 'refunded'].includes(payStatusNorm);
        const isExplicitOnline =
          /PAYMENT:\s*(ONLINE|UPI|PREPAID|RAZORPAY)/i.test(notes) ||
          ['upi', 'online', 'razorpay', 'razorpay_upi', 'card', 'netbanking', 'wallet', 'emi', 'paylater', 'split'].includes(String(order.payment_method || '').toLowerCase()) ||
          order.payment_status === 'customer_marked_paid';
        const isCod = !isExplicitOnline && (
          /PAYMENT:\s*COD/i.test(notes) ||
          /PAYMENT_METHOD:\s*Cash/i.test(notes) ||
          /CASH_COLLECTED_BY:/i.test(notes) ||
          order.payment_method === 'cash' ||
          !isSettledOrRefunded
        );

        return {
          id: order.id,
          orderNumber: formattedOrderId,
          createdAt: order.created_at,
          updatedAt: order.updated_at,
          orderStatus: order.status,
          dispatchStatus,
          paymentStatus: order.payment_status,
          paymentMethod: order.payment_method || null,
          isCod,
          isCashHandedOver: notes.includes('CASH_HANDED_OVER'),
          deliveryFee,
          totalAmount,
          distanceKm,
          assignedAt: timing.assignedAt,
          pickedUpAt: timing.pickedUpAt,
          deliveredAt: timing.deliveredAt,
          clockStarted: timing.clockStarted,
          durationMinutes: timing.durationMinutes,
          slaLimitMinutes: timing.slaLimitMinutes,
          slaStatus: timing.slaStatus,
          delayMinutes: timing.delayMinutes,
          rawTakeawayNotes: notes,
          customerName,
          customerPhone,
          deliveryAddress: cleanAddress,
          customerLat,
          customerLng,
          delivery_dispatch: order.delivery_dispatch || null,
          items: (order.order_items || []).map(it => ({
            name: it.menu_item_name,
            quantity: it.quantity,
            price: it.price,
          })),
        };
      });

      if (isMountedRef.current) {
        setOrders(formatted);
      }
    } catch (e) {
      console.log('[RiderScreen] load error:', e?.message);
      if (isMountedRef.current) {
        setSyncDiag(`Sync error: ${e?.message || 'loadOrders failed'}`);
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [restaurantId, ensureRiderProfile]);

  const handleUpdateStatus = useCallback(async (orderId, targetStatus) => {
    setActionLoading(prev => ({ ...prev, [orderId]: true }));
    const targetOrder = orders.find(o => o.id === orderId);
    const now = new Date().toISOString();
    const riderName = profile?.full_name || 'Rider';
    const existingNotes = targetOrder?.rawTakeawayNotes || '';

    const syncServerDeliveryStatus = async (statusVal) => {
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
        const resp = await fetchWithAuth('/api/delivery/status', {
          method: 'POST',
          body: JSON.stringify({ orderId, status: statusVal, riderName }),
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (timer) clearTimeout(timer);
        return resp.ok;
      } catch {
        return false;
      }
    };

    try {
      let nextNotes = withUpdatedDispatchStatusNote(existingNotes, targetStatus, now);
      let orderUpdatePayload = {
        takeaway_notes: nextNotes,
        updated_at: now,
      };
      let nextOrderStatus = targetOrder?.orderStatus;
      let nextPaymentStatus = targetOrder?.paymentStatus;

      if (targetStatus === 'in_transit') {
        nextOrderStatus = 'served';
        orderUpdatePayload.status = 'served';
      } else if (targetStatus === 'arrived') {
        if (!nextNotes.includes('TRANSIT:') && targetOrder?.updatedAt) {
          const departMs = new Date(targetOrder.updatedAt).getTime();
          if (Number.isFinite(departMs)) {
            const mins = Math.max(1, Math.round((Date.now() - departMs) / 60000));
            nextNotes = `${nextNotes} | TRANSIT: ${mins} mins`;
            orderUpdatePayload.takeaway_notes = nextNotes;
          }
        }
      } else if (targetStatus === 'delivered') {
        const isCod = Boolean(targetOrder?.isCod);
        if (isCod) {
          nextNotes = (!nextNotes.includes('CASH_COLLECTED_BY:'))
            ? `${nextNotes} | PAYMENT_METHOD: Cash | CASH_COLLECTED_BY: ${riderName}`
            : nextNotes;
          nextPaymentStatus = 'paid';
          orderUpdatePayload.payment_status = 'paid';
          orderUpdatePayload.payment_method = 'cash';
          orderUpdatePayload.paid_at = now;
        } else {
          const curPay = String(targetOrder?.paymentStatus || '').toLowerCase().trim();
          nextPaymentStatus = ['partially_refunded', 'refunded'].includes(curPay)
            ? curPay
            : (targetOrder?.paymentStatus === 'customer_marked_paid' ? 'customer_marked_paid' : 'paid');
          orderUpdatePayload.payment_status = nextPaymentStatus;
          orderUpdatePayload.payment_method = targetOrder?.paymentMethod || 'upi';
          if (nextPaymentStatus === 'paid') orderUpdatePayload.paid_at = now;
        }
        nextOrderStatus = 'completed';
        orderUpdatePayload = {
          ...orderUpdatePayload,
          status: 'completed',
          takeaway_notes: nextNotes,
          completed_at: now,
        };
      }

      // Optimistic local state update including timing + SLA recalc
      setOrders(prev => prev.map(o => {
        if (o.id !== orderId) return o;
        const nextTiming = resolveOrderTimingAndSla({
          order: {
            created_at: o.createdAt,
            updated_at: now,
            completed_at: targetStatus === 'delivered' ? now : null,
            status: nextOrderStatus ?? o.orderStatus,
            takeaway_notes: nextNotes,
          },
          dispatchStatus: targetStatus,
          distanceKm: o.distanceKm || 1,
          slaMinutesOverride: Number(restaurantSettings?.delivery_sla_minutes || 0) > 0
            ? Number(restaurantSettings.delivery_sla_minutes)
            : null,
        });
        return {
          ...o,
          dispatchStatus: targetStatus,
          orderStatus: nextOrderStatus ?? o.orderStatus,
          paymentStatus: nextPaymentStatus ?? o.paymentStatus,
          rawTakeawayNotes: nextNotes,
          updatedAt: now,
          ...nextTiming,
        };
      }));

      const { error: updateErr } = await supabase
        .from('orders')
        .update(orderUpdatePayload)
        .eq('id', orderId);

      if (updateErr) {
        const apiSynced = await syncServerDeliveryStatus(targetStatus);
        if (!apiSynced) {
          throw updateErr;
        }
      } else {
        if (targetStatus === 'in_transit' || targetStatus === 'delivered') {
          try {
            const batchPayload = targetStatus === 'in_transit'
              ? { status: 'served', served_at: now, served_by: riderName, updated_at: now }
              : { status: 'completed', updated_at: now };
            await supabase.from('order_batches').update(batchPayload).eq('order_id', orderId);
          } catch {}
        }
        syncServerDeliveryStatus(targetStatus);
      }

      if (targetStatus === 'picked_up') {
        showToast('Picked up — delivery timer started');
      } else if (targetStatus === 'in_transit') {
        showToast('Out for delivery');
      } else if (targetStatus === 'arrived') {
        showToast('Marked at location');
      } else if (targetStatus === 'delivered') {
        Alert.alert('Delivered', 'Order marked as delivered.');
      }

      loadOrders();
    } catch (err) {
      loadOrders();
      Alert.alert('Update Failed', err?.message || 'Could not update status');
    } finally {
      if (isMountedRef.current) {
        setActionLoading(prev => ({ ...prev, [orderId]: false }));
      }
    }
  }, [orders, profile?.full_name, restaurantSettings, loadOrders, showToast]);

  const handleSignOut = useCallback(async () => {
    const navigateToAuth = () => {
      navigation.replace('Login', { skipSplash: true });
    };

    try {
      await AsyncStorage.removeItem('@smartdine_auth_profile');
      await AsyncStorage.removeItem('@cleverops_rider_profile');
      await supabase.auth.signOut();
      navigateToAuth();
    } catch {
      navigateToAuth();
    }
  }, [navigation]);

  // 5. useEffect
  useFocusEffect(
    useCallback(() => {
      loadOrders(false, historyRangeRef.current);
    }, [loadOrders])
  );

  useEffect(() => {
    isMountedRef.current = true;
    loadOrders(false, historyRange);

    let channel = null;
    let broadcastChannel = null;
    if (restaurantId) {
      channel = supabase
        .channel(`rider-delivery-${restaurantId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantId}` },
          () => {
            loadOrders();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'delivery_dispatches', filter: `restaurant_id=eq.${restaurantId}` },
          () => {
            loadOrders();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'restaurants', filter: `id=eq.${restaurantId}` },
          () => {
            loadOrders();
          }
        )
        .subscribe();

      broadcastChannel = supabase
        .channel(`rider_portal_${restaurantId}`)
        .on('broadcast', { event: 'order-status-updated' }, () => {
          loadOrders(false);
        })
        .subscribe();
    }

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        loadOrders(false);
      }
    });

    const pollInterval = setInterval(() => {
      loadOrders(false);
    }, 10000);

    return () => {
      isMountedRef.current = false;
      clearInterval(pollInterval);
      appStateSub?.remove?.();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (channel) supabase.removeChannel(channel);
      if (broadcastChannel) supabase.removeChannel(broadcastChannel);
    };
  }, [loadOrders, restaurantId, historyRange]);

  const renderOrderItem = ({ item }) => {
    const dispatchStatus = item.dispatchStatus || getOrderDispatchStatus({
      status: item.orderStatus,
      takeaway_notes: item.rawTakeawayNotes,
    });
    const stageMeta = DISPATCH_STAGE_META[dispatchStatus] || DISPATCH_STAGE_META.assigned;
    const isActionLoading = Boolean(actionLoading[item.id]);
    const deliverLabel = ['paid', 'completed', 'partially_refunded', 'refunded'].includes(String(item.paymentStatus || '').toLowerCase()) || !item.isCod
      ? 'Mark Delivered'
      : `Collect ₹${formatRiderAmount(item.totalAmount)} Cash & Deliver`;

    const primaryStageButton =
      dispatchStatus === 'assigned'
        ? {
            nextStatus: 'picked_up',
            label: 'Pick Up Food',
            icon: <MaterialCommunityIcons name="package-variant-closed" size={16} color="#ffffff" style={{ marginRight: 6 }} />,
          }
        : dispatchStatus === 'picked_up'
        ? {
            nextStatus: 'in_transit',
            label: 'Start Delivery',
            icon: <Ionicons name="navigate-outline" size={16} color="#ffffff" style={{ marginRight: 6 }} />,
          }
        : dispatchStatus === 'in_transit'
        ? {
            nextStatus: 'arrived',
            label: 'At Location',
            icon: <Ionicons name="location-outline" size={16} color="#ffffff" style={{ marginRight: 6 }} />,
          }
        : null;

    const isDelayed = item.slaStatus === 'delayed';
    const isCompletedCard = item.orderStatus === 'completed' || dispatchStatus === 'delivered';

    return (
      <View style={styles.card}>
        {/* Header */}
        <View style={styles.cardHeader}>
          <View style={styles.badgeRow}>
            <Text style={styles.orderNumber}>
              {String(item.orderNumber).startsWith('#') ? item.orderNumber : `#${item.orderNumber}`}
            </Text>
            <Text style={{ fontSize: 11, fontWeight: '700', color: '#0369a1' }}>
              · {stageMeta.badge}
            </Text>
            <Text style={styles.distanceText}>
              {item.distanceKm !== undefined ? `${item.distanceKm} km` : '--'}
            </Text>
          </View>

          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.orderAmount}>₹{formatRiderAmount(item.totalAmount)}</Text>
            <Text
              style={[
                styles.paymentStatusText,
                item.isCashHandedOver && { color: '#047857' },
                !item.isCashHandedOver && isCompletedCard && item.isCod && { color: '#b45309' },
                !isCompletedCard && !['paid', 'completed', 'partially_refunded', 'refunded'].includes(String(item.paymentStatus || '').toLowerCase()) && item.isCod && { color: '#be123c' },
              ]}
            >
              {item.isCashHandedOver
                ? 'Settled'
                : isCompletedCard && item.isCod
                ? 'COD Pending'
                : ['partially_refunded', 'refunded'].includes(String(item.paymentStatus || '').toLowerCase())
                ? (item.paymentStatus === 'partially_refunded' ? 'Partially Refunded' : 'Refunded')
                : ['paid', 'completed'].includes(String(item.paymentStatus || '').toLowerCase())
                ? (item.isCod ? 'Cash Paid' : 'Prepaid')
                : item.isCod
                ? 'Collect Cash'
                : 'Verify UPI'}
            </Text>
          </View>
        </View>

        {/* Order Timing, Distance & SLA Strip */}
        <View style={styles.timingStrip}>
          <View style={styles.timingLeft}>
            <Text style={styles.timingMeta}>
              Got {formatShortOrderTime(item.assignedAt, timezone)}
              {item.clockStarted ? `  ·  Picked ${formatShortOrderTime(item.pickedUpAt, timezone)}` : ''}
              {isCompletedCard && item.deliveredAt ? `  ·  Del ${formatShortOrderTime(item.deliveredAt, timezone)}` : ''}
            </Text>
          </View>
          <View style={styles.timingRight}>
            {item.clockStarted ? (
              <Text style={[styles.slaText, isDelayed ? styles.slaDelayedText : styles.slaOnTimeText]}>
                {item.durationMinutes ?? 0}m / {item.slaLimitMinutes ?? 20}m ·{' '}
                {isDelayed
                  ? `Delayed +${item.delayMinutes || 0}m`
                  : isCompletedCard
                  ? 'On Time'
                  : 'On Track'}
              </Text>
            ) : (
              <Text style={styles.slaWaitingText}>
                SLA {item.slaLimitMinutes ?? 20}m after pickup
              </Text>
            )}
          </View>
        </View>

        {/* Minimal Neutral Progress Strip (Active Deliveries) */}
        {tab === 'active' && (
          <View style={styles.progressBarRow}>
            {RIDER_PROGRESS_STAGES.map((stage, idx) => {
              const isDoneOrCurrent = stageMeta.rank >= idx;
              return (
                <View key={stage.key} style={styles.progressStageCol}>
                  <View
                    style={[
                      styles.progressStageTrack,
                      { backgroundColor: isDoneOrCurrent ? '#0f172a' : '#e2e8f0' },
                    ]}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.progressStageLabel,
                      { color: isDoneOrCurrent ? '#0f172a' : '#94a3b8', fontWeight: isDoneOrCurrent ? '700' : '500' },
                    ]}
                  >
                    {stage.label}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        {/* Customer & Call */}
        <View style={styles.sectionBox}>
          <View style={{ flex: 1 }}>
            <Text style={styles.customerName}>{item.customerName}</Text>
            {item.customerPhone ? <Text style={styles.customerPhone}>{item.customerPhone}</Text> : null}
          </View>
          {item.customerPhone ? (
            <TouchableOpacity
              style={styles.callButton}
              onPress={() => Linking.openURL(`tel:${item.customerPhone}`)}
            >
              <Ionicons name="call-outline" size={14} color="#0f172a" style={{ marginRight: 4 }} />
              <Text style={styles.callButtonText}>Call</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Address & Navigation */}
        <View style={styles.addressBox}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: tab === 'active' ? 8 : 0 }}>
            <Ionicons name="location-outline" size={15} color="#64748b" style={{ marginRight: 6, marginTop: 1 }} />
            <Text style={[styles.addressText, { flex: 1 }]}>{item.deliveryAddress}</Text>
          </View>

          {tab === 'active' && (
            <TouchableOpacity
              style={styles.navButton}
              onPress={() => {
                const lat = item.customerLat;
                const lng = item.customerLng;
                const label = encodeURIComponent(item.deliveryAddress || 'Customer Location');
                const geoUrl = `geo:${lat},${lng}?q=${lat},${lng}(${label})`;
                const mapsUrl = `https://maps.google.com/?q=${lat},${lng}`;
                Linking.canOpenURL(geoUrl)
                  .then(supported => Linking.openURL(supported ? geoUrl : mapsUrl))
                  .catch(() => Linking.openURL(mapsUrl));
              }}
            >
              <Ionicons name="navigate-outline" size={15} color="#0f172a" style={{ marginRight: 6 }} />
              <Text style={styles.navButtonText}>Navigate</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Compact Items Summary (Quantity & Name only) */}
        <View style={styles.itemsBox}>
          {item.items.map((it, idx) => (
            <View key={idx} style={styles.itemRow}>
              <Text style={styles.itemText}>
                <Text style={styles.itemQty}>{it.quantity}x </Text>
                {it.name}
              </Text>
            </View>
          ))}
        </View>

        {/* Action Buttons */}
        {tab === 'active' && (
          <View style={styles.actionsStack}>
            {primaryStageButton && (
              <TouchableOpacity
                style={[styles.actionBtn, styles.primaryCtaBtn]}
                disabled={isActionLoading}
                onPress={() => handleUpdateStatus(item.id, primaryStageButton.nextStatus)}
              >
                {isActionLoading ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <>
                    {primaryStageButton.icon}
                    <Text style={styles.actionBtnText}>{primaryStageButton.label}</Text>
                  </>
                )}
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[
                styles.actionBtn,
                primaryStageButton ? styles.secondaryOutlineBtn : styles.primaryCtaBtn,
              ]}
              disabled={isActionLoading}
              onPress={() => handleUpdateStatus(item.id, 'delivered')}
            >
              {isActionLoading && !primaryStageButton ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <>
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={16}
                    color={primaryStageButton ? '#0f172a' : '#ffffff'}
                    style={{ marginRight: 6 }}
                  />
                  <Text style={primaryStageButton ? styles.secondaryOutlineBtnText : styles.actionBtnText}>
                    {deliverLabel}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />

      {/* Minimal Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>{profile?.full_name || 'Rider'}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 8 }}>
            <View style={styles.dutyDot} />
            <Text style={styles.dutyText}>On Duty</Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.cashHeaderBtn}
            onPress={() => setShowCashModal(true)}
          >
            <Ionicons name="cash-outline" size={14} color="#0f172a" />
            <Text style={styles.cashHeaderBtnText}>₹{formatRiderAmount(floatingSummary.totalCashInHand)}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerIconBtn}
            onPress={() => loadOrders(true)}
            disabled={refreshing}
          >
            <Ionicons name="refresh" size={18} color="#475569" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.headerIconBtn} onPress={handleSignOut}>
            <Ionicons name="log-out-outline" size={18} color="#475569" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Subtle Toast */}
      {toastMsg ? (
        <View style={styles.toastBanner}>
          <Text style={styles.toastText}>{toastMsg}</Text>
        </View>
      ) : null}

      {/* History Range Filter & On-Time / Delayed Summary */}
      <View style={styles.filterBarCard}>
        <View style={styles.filterChipsRow}>
          {HISTORY_RANGES.map(opt => {
            const active = historyRange === opt.key;
            return (
              <TouchableOpacity
                key={opt.key}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => setHistoryRange(opt.key)}
              >
                <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={styles.slaCountsRow}>
          <Text style={styles.onTimeCountText}>On-Time: {slaSummary.onTimeCount}</Text>
          <Text style={[styles.delayedCountText, slaSummary.delayedCount > 0 && { color: '#be123c' }]}>
            Delayed: {slaSummary.delayedCount}
          </Text>
        </View>
      </View>

      {/* Tab Switcher */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tabBtn, tab === 'active' && styles.tabBtnActive]}
          onPress={() => setTab('active')}
        >
          <Text style={[styles.tabText, tab === 'active' && styles.tabTextActive]}>
            Active ({activeOrders.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, tab === 'completed' && styles.tabBtnActive]}
          onPress={() => setTab('completed')}
        >
          <Text style={[styles.tabText, tab === 'completed' && styles.tabTextActive]}>
            Delivered ({completedOrders.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* List */}
      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color="#0f172a" size="large" />
          <Text style={styles.loadingText}>Loading deliveries...</Text>
        </View>
      ) : (
        <FlatList
          data={tab === 'active' ? activeOrders : completedOrders}
          keyExtractor={item => item.id}
          renderItem={renderOrderItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadOrders(true)}
              tintColor="#0f172a"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <MaterialCommunityIcons name="package-variant" size={40} color="#cbd5e1" style={{ marginBottom: 8 }} />
              <Text style={styles.emptyTitle}>
                {tab === 'active' ? t('allCaughtUp') : t('deliveredOrdersHere')}
              </Text>
              {syncDiag ? (
                <Text style={{ marginTop: 8, fontSize: 11, color: '#94a3b8', textAlign: 'center', paddingHorizontal: 16 }}>
                  {syncDiag}
                </Text>
              ) : null}
            </View>
          }
        />
      )}

      {/* Floating Cash Modal */}
      <Modal
        visible={showCashModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowCashModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.floatingEyebrow}>FLOATING CASH</Text>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowCashModal(false)}
              >
                <Ionicons name="close" size={18} color="#475569" />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody} bounces={false}>
              <View style={styles.floatingHeaderRow}>
                <Text style={styles.floatingTotalValue}>
                  ₹{formatRiderAmount(floatingSummary.totalCashInHand)}
                </Text>
                <View style={styles.floatingCountBadge}>
                  <Text style={styles.floatingCountText}>
                    {floatingSummary.pendingOrdersCount} COD · {floatingSummary.pendingAdvancesCount} Adv
                  </Text>
                </View>
              </View>

              <View style={styles.floatingMetricsRow}>
                <View style={styles.floatingMetricBox}>
                  <Text style={styles.floatingMetricLabel}>COD</Text>
                  <Text style={styles.floatingMetricValue}>
                    ₹{formatRiderAmount(floatingSummary.codCashInHand)}
                  </Text>
                </View>
                <View style={styles.floatingMetricBox}>
                  <Text style={styles.floatingMetricLabel}>
                    {floatingSummary.carryOverInHand > 0 ? 'Adv/Carry' : 'Advance'}
                  </Text>
                  <Text
                    style={[
                      styles.floatingMetricValue,
                      floatingSummary.advanceInHand > 0 && { color: '#b45309' },
                    ]}
                  >
                    ₹{formatRiderAmount(floatingSummary.advanceInHand)}
                  </Text>
                </View>
                <View style={styles.floatingMetricBox}>
                  <Text style={styles.floatingMetricLabel}>Settled</Text>
                  <Text style={styles.floatingMetricValue}>
                    ₹{formatRiderAmount(floatingSummary.totalHandedOver)}
                  </Text>
                </View>
              </View>

              {floatingSummary.pendingAdvances.length > 0 ? (
                <View style={styles.floatingAdvancesList}>
                  {floatingSummary.pendingAdvances.map((adv, idx) => (
                    <View key={adv.id || String(idx)} style={styles.floatingAdvanceRow}>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={styles.floatingAdvanceNote} numberOfLines={1}>
                          {adv.note || 'Advance'}
                        </Text>
                        <Text style={styles.floatingAdvanceMeta} numberOfLines={2}>
                          By: {adv.givenBy || 'Desk'} · {formatAdvanceSourceLabel(adv.source)} · {formatAdvanceModeLabel(adv.paymentMode)} · {formatShortOrderTime(adv.givenAt, timezone)}
                        </Text>
                      </View>
                      <Text style={styles.floatingAdvanceAmount}>
                        ₹{formatRiderAmount(adv.amount)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
    marginRight: 8,
  },
  dutyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  dutyDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#059669',
    marginRight: 5,
  },
  dutyText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#475569',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cashHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
  },
  cashHeaderBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0f172a',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    overflow: 'hidden',
    maxHeight: '80%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    backgroundColor: '#f8fafc',
  },
  modalCloseBtn: {
    padding: 4,
    borderRadius: 8,
  },
  modalBody: {
    padding: 14,
  },
  headerIconBtn: {
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  toastBanner: {
    marginHorizontal: 14,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#0f172a',
  },
  toastText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#ffffff',
  },
  floatingCard: {
    marginHorizontal: 14,
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  floatingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  floatingEyebrow: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: '#64748b',
  },
  floatingTotalValue: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0f172a',
    marginTop: 1,
  },
  floatingCountBadge: {
    paddingVertical: 2,
  },
  floatingCountText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748b',
  },
  floatingMetricsRow: {
    flexDirection: 'row',
    gap: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  floatingMetricBox: {
    flex: 1,
    paddingVertical: 2,
  },
  floatingMetricLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748b',
  },
  floatingMetricValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0f172a',
    marginTop: 1,
  },
  floatingAdvancesList: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    gap: 4,
  },
  floatingAdvanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  floatingAdvanceNote: {
    fontSize: 11,
    fontWeight: '600',
    color: '#0f172a',
  },
  floatingAdvanceMeta: {
    fontSize: 10,
    fontWeight: '500',
    color: '#64748b',
    marginTop: 2,
  },
  floatingAdvanceAmount: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0f172a',
  },
  filterBarCard: {
    marginHorizontal: 14,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  filterChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#f1f5f9',
  },
  filterChipActive: {
    backgroundColor: '#0f172a',
  },
  filterChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  filterChipTextActive: {
    color: '#ffffff',
  },
  slaCountsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  onTimeCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#047857',
  },
  delayedCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748b',
  },
  tabContainer: {
    flexDirection: 'row',
    marginHorizontal: 14,
    marginVertical: 10,
    backgroundColor: '#e2e8f0',
    borderRadius: 10,
    padding: 3,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
  },
  tabBtnActive: {
    backgroundColor: '#ffffff',
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748b',
  },
  tabTextActive: {
    color: '#0f172a',
    fontWeight: '700',
  },
  listContent: {
    paddingHorizontal: 14,
    paddingBottom: 24,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 12,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    paddingBottom: 8,
    marginBottom: 8,
  },
  badgeRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginRight: 8,
  },
  orderNumber: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0f172a',
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#334155',
  },
  distanceText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  orderAmount: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0f172a',
  },
  paymentStatusText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748b',
    textTransform: 'uppercase',
    marginTop: 1,
  },
  timingStrip: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    marginBottom: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  timingLeft: {
    flexShrink: 1,
  },
  timingRight: {
    flexShrink: 0,
  },
  timingMeta: {
    fontSize: 11,
    fontWeight: '500',
    color: '#475569',
  },
  slaText: {
    fontSize: 11,
    fontWeight: '700',
  },
  slaOnTimeText: {
    color: '#047857',
  },
  slaDelayedText: {
    color: '#be123c',
  },
  slaWaitingText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748b',
  },
  progressBarRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8,
  },
  progressStageCol: {
    flex: 1,
    alignItems: 'center',
  },
  progressStageTrack: {
    height: 3,
    width: '100%',
    borderRadius: 3,
    marginBottom: 3,
  },
  progressStageLabel: {
    fontSize: 9,
    textAlign: 'center',
  },
  sectionBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    padding: 9,
    marginBottom: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  addressBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    padding: 9,
    marginBottom: 6,
  },
  customerName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0f172a',
  },
  customerPhone: {
    fontSize: 11,
    color: '#64748b',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    marginTop: 1,
  },
  callButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
  },
  callButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
  },
  addressText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#334155',
    lineHeight: 16,
  },
  navButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingVertical: 7,
  },
  navButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
  },
  itemsBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    padding: 9,
    marginBottom: 8,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 3,
  },
  itemText: {
    fontSize: 12,
    color: '#334155',
  },
  itemQty: {
    fontWeight: '700',
    color: '#0f172a',
  },
  itemPrice: {
    fontSize: 11,
    color: '#64748b',
  },
  itemFeeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  actionsStack: {
    marginTop: 4,
    gap: 8,
  },
  actionBtn: {
    borderRadius: 9,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  primaryCtaBtn: {
    backgroundColor: '#0f172a',
  },
  secondaryOutlineBtn: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
  },
  secondaryOutlineBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
  },
  centerBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 60,
  },
  loadingText: {
    color: '#64748b',
    fontSize: 12,
    marginTop: 10,
  },
  emptyBox: {
    paddingVertical: 50,
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  emptyTitle: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
});
