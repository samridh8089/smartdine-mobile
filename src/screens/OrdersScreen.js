import { getFormattedOrderId, getAuthoritativeOrderTotal, mergeOptimisticOrders, getOrderDiscountDetails, MOBILE_STATUS_RANK, shouldSkipDirectStatusFallback, formatCustomerRequestDisplay, isRazorpayPaidOrder, willAutoCompleteOnServe } from '../lib/orderUtils';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useUiLanguage } from '../lib/uiCopy';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  ActivityIndicator, ScrollView, RefreshControl, Platform,
  Alert, TextInput, Modal, Vibration, Linking, Share, Clipboard, KeyboardAvoidingView, Animated,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { fetchWithAuth } from '../lib/apiClient';
import { startAlarm, stopAlarm, stopAllAlarms } from '../lib/alarmManager';
import { sendLocalNotification } from '../lib/notifications';
import {
  COLORS, FONTS, RADIUS, SHADOWS,
  formatCurrency, getStatusColor, getStatusLabel, timeAgo,
} from '../lib/theme';
import { fetchTableAssignments } from '../lib/tableAssignments';
import { getTodayDateString, getDayRangeInTimezone } from '../lib/timestamp';
import { mobileCache } from '../lib/mobileCache';
import { GlidingTabPill } from '../components/SpringMotion';

function CoinStatusBadge({ stage, isDelivery }) {
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.5, duration: 1000, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 1000, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  const map = {
    accepted: { label: 'Accepted', rim: '#4f46e5', text: '#3730a3', ring: '#e0e7ff', check: false },
    preparing: { label: 'Preparing', rim: '#d97706', text: '#92400e', ring: '#fef3c7', check: false },
    ready: { label: 'Ready', rim: '#059669', text: '#065f46', ring: '#d1fae5', check: false },
    served: { label: isDelivery ? 'Out for' : 'Served', sub: isDelivery ? 'Delivery' : null, rim: '#0d9488', text: '#115e59', ring: '#ccfbf1', check: true },
    completed: { label: 'Completed', rim: '#475569', text: '#1e293b', ring: '#e2e8f0', check: true },
    cancelled: { label: 'Cancelled', rim: '#e11d48', text: '#9f1239', ring: '#ffe4e6', check: false },
  };
  const coin = map[String(stage || '').toLowerCase()];
  if (!coin) return null;

  return (
    <Animated.View
      style={[
        styles.coinOuter,
        { backgroundColor: coin.ring, opacity },
      ]}
    >
      <View style={[styles.coinInner, { borderColor: coin.rim }]}>
        {coin.check && <Ionicons name="checkmark" size={14} color={coin.text} style={{ marginBottom: 1 }} />}
        <Text style={[styles.coinLabel, { color: coin.text }]}>{coin.label}</Text>
        {coin.sub ? <Text style={[styles.coinSub, { color: coin.text }]}>{coin.sub}</Text> : null}
      </View>
    </Animated.View>
  );
}

const ORDER_STATUSES = ['all', 'new', 'accepted', 'preparing', 'ready', 'served', 'completed', 'paid', 'cancelled'];
const PENDING_OWNER_ORDERS_KEY = '@smartdine_owner_pending_orders';

function isOrderPaymentSettled(status) {
  const s = String(status || '').toLowerCase().trim();
  return s === 'paid' || s === 'completed' || s === 'partially_refunded' || s === 'refunded';
}

function getMobileRapidoDetails(order) {
  if (!order) return { custName: 'Customer', custPhone: '', addr: 'Customer Address', formatted: '' };
  const notes = `${String(order.takeaway_notes || '')} | ${String(order.special_instructions || '')}`;
  const nameMatch = notes.match(/(?:CUSTOMER|NAME)\s*:\s*([^|\n]+)/i);
  const phoneMatch = notes.match(/PHONE\s*:\s*([+\d\s-]{8,20})/i);
  const addrMatch = notes.match(/ADDRESS\s*:\s*([^|\n]+)/i);
  const custName = String(order.customer_name || (nameMatch ? nameMatch[1] : '') || 'Customer').trim();
  const rawPhone = String(order.customer_phone || (phoneMatch ? phoneMatch[1] : '') || '').trim();
  const digits = rawPhone.replace(/\D/g, '');
  const custPhone = digits.length >= 10 ? digits.slice(-10) : rawPhone;
  const addr = String((addrMatch ? addrMatch[1] : '') || order.table_name || 'Customer Address')
    .replace(/\[DELIVERY\]\s*/i, '')
    .trim();
  return {
    custName,
    custPhone,
    addr,
    formatted: `Name: ${custName}\nPhone: ${custPhone || 'See Order'}\nDrop Address: ${addr}`,
  };
}

function getMobileRapidoCopyText(order) {
  return getMobileRapidoDetails(order).formatted;
}

function parseMobileRefundDetails(order) {
  if (!order) return { isRefunded: false, refundAmount: 0, entries: [] };
  const text = `${order.special_instructions || ''} ${order.notes || ''} ${order.cancellation_reason || ''}`;
  const matches = [...text.matchAll(/\[REFUND RECORDED:\s*[^0-9]*([0-9,]+(?:\.[0-9]+)?)\s*via\s*([A-Z_]+)([^\]]*)\]?/gi)];
  const entries = [];
  let refundAmount = 0;
  for (const m of matches) {
    const amt = parseFloat(String(m[1] || '0').replace(/,/g, '')) || 0;
    const method = String(m[2] || 'UPI').trim();
    const tail = String(m[3] || '');
    let reason;
    let notes;
    let gatewayRef;
    for (const seg of tail.split('|')) {
      const s = seg.trim();
      if (/^Reason:\s*/i.test(s)) reason = s.replace(/^Reason:\s*/i, '').trim();
      else if (/^Note:\s*/i.test(s)) notes = s.replace(/^Note:\s*/i, '').trim();
      else if (/^Gateway(?:\s+Refund)?\s+Ref:\s*/i.test(s)) gatewayRef = s.replace(/^Gateway(?:\s+Refund)?\s+Ref:\s*/i, '').trim();
    }
    refundAmount += amt;
    entries.push({ amount: amt, method, reason, notes, gatewayRef });
  }
  const s = String(order.payment_status || '').toLowerCase().trim();
  const isRefunded = entries.length > 0 || s === 'partially_refunded' || s === 'refunded';
  return { isRefunded, refundAmount, entries };
}

export default function OrdersScreen({ route }) {
  const { t } = useUiLanguage();
  const navigation = useNavigation();
  const profile = route?.params?.profile ?? {};
  // ─── 1. useState Declarations ─────────────────────────────────────────
  const [restaurantId, setRestaurantId] = useState(
    profile?.restaurant_id || profile?.restaurants?.id || null
  );
  const role = profile?.role ?? 'owner';

  const [assignedTableIds, setAssignedTableIds] = useState([]);
  const [assignedTableNames, setAssignedTableNames] = useState([]);
  const [tab, setTab] = useState('orders'); // 'orders' | 'calls'
  const cachedOrders = restaurantId ? mobileCache.get(`orders_${restaurantId}`) : null;
  const [orders, setOrders] = useState(() => cachedOrders || []);
  const [calls, setCalls] = useState([]);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedDate, setSelectedDate] = useState(() => getTodayDateString('Asia/Kolkata'));
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(() => !cachedOrders);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [statusActionOrderId, setStatusActionOrderId] = useState(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [aggUndoTarget, setAggUndoTarget] = useState(null);
  const [aggUndoReason, setAggUndoReason] = useState('Wrong punch');
  const [isOffline, setIsOffline] = useState(false);
  const [pendingQueue, setPendingQueue] = useState([]);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentTargetOrder, setPaymentTargetOrder] = useState(null);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState(null); // 'Cash' | 'UPI' | 'Card'
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [showRefundModal, setShowRefundModal] = useState(false);
  const [refundAmountInput, setRefundAmountInput] = useState('');
  const [refundMethodChoice, setRefundMethodChoice] = useState('original');
  const [refundReasonChoice, setRefundReasonChoice] = useState('Customer Dispute / Food Rejected');
  const [refundProcessing, setRefundProcessing] = useState(false);
  const [reconcilingRazorpayId, setReconcilingRazorpayId] = useState(null);
  const [dishReviews, setDishReviews] = useState([]);
  const [deliveryStatusState, setDeliveryStatusState] = useState(null);
  const [deliveryDispatchLoading, setDeliveryDispatchLoading] = useState(false);
  const [waRiderName, setWaRiderName] = useState('');
  const [waRiderPhone, setWaRiderPhone] = useState('');
  const [showWaRiderBox, setShowWaRiderBox] = useState(false);
  const [lastWaMagicUrl, setLastWaMagicUrl] = useState(null);
  const [deliveryQuoteState, setDeliveryQuoteState] = useState(null);
  const [deliveryQuoteLoading, setDeliveryQuoteLoading] = useState(false);
  const [selectedCourierProvider, setSelectedCourierProvider] = useState(null);
  const [showPreAcceptModal, setShowPreAcceptModal] = useState(false);
  const [showRapidoBox, setShowRapidoBox] = useState(false);
  const [rapidoFareInput, setRapidoFareInput] = useState('');
  const [rapidoRefInput, setRapidoRefInput] = useState('');
  const [rapidoTrackInput, setRapidoTrackInput] = useState('');
  const [rapidoSaving, setRapidoSaving] = useState(false);

  // ─── 2. useRef Declarations ───────────────────────────────────────────
  const selectedDateRef = useRef(selectedDate);
  const knownReadyIds = useRef(new Set());
  const knownCallIds = useRef(new Set());
  const isInitialOrdersLoadDone = useRef(false);
  const isInitialCallsLoadDone = useRef(false);
  const optimisticOrderUpdates = useRef(new Map()); // Map<orderId, { status: string, payment_status?: string, payment_method?: string, timestamp: number }>
  const isReloadingRef = useRef(false);
  const pendingReloadRef = useRef(false);
  const reloadTimerRef = useRef(null);
  const knownOrderIdsRef = useRef(new Set());
  const inFlightOrderActionsRef = useRef(new Set());
  const loadSeqRef = useRef(0);
  const checkedAutoHealIdsRef = useRef(new Set());
  const deliveryCheckOrderIdRef = useRef(null);
  const ordersRef = useRef(orders);
  ordersRef.current = orders;

  // ─── 3. useCallback Declarations ──────────────────────────────────────
  const savePendingQueue = useCallback(async (queue) => {
    setPendingQueue(queue);
    try {
      await AsyncStorage.setItem(PENDING_OWNER_ORDERS_KEY, JSON.stringify(queue));
    } catch (e) {
      console.log('[OrdersScreen] Save pending queue error:', e?.message);
    }
  }, []);

  const loadAssignedTables = useCallback(async () => {
    if (!restaurantId || !profile?.id) return;
    try {
      const assignments = await fetchTableAssignments(restaurantId);
      const myAssigns = (assignments || []).filter(a => a.waiter_id === profile.id && a.active !== false);
      setAssignedTableIds(myAssigns.map(a => a.table_id));
      setAssignedTableNames(myAssigns.map(a => a.table_name || 'Table'));
    } catch (e) {
      console.log('[OrdersScreen] loadAssignedTables error:', e?.message);
    }
  }, [restaurantId, profile?.id]);

  const loadOrders = useCallback(async (overrideDate) => {
    if (!restaurantId) { setLoading(false); setRefreshing(false); return; }
    if (isReloadingRef.current && overrideDate === undefined) {
      pendingReloadRef.current = true;
      return;
    }
    isReloadingRef.current = true;
    const reqSeq = ++loadSeqRef.current;
    try {
      const targetDate = overrideDate !== undefined ? overrideDate : selectedDateRef.current;
      let query = supabase
        .from('orders')
        .select('*, order_items(*), order_batches(*)')
        .eq('restaurant_id', restaurantId);

      if (targetDate) {
        const { startIso, endIso } = getDayRangeInTimezone(targetDate, 'Asia/Kolkata');
        query = query.gte('created_at', startIso).lte('created_at', endIso);
      }

      const { data, error } = await query
        .order('created_at', { ascending: false })
        .limit(200);

      if (reqSeq !== loadSeqRef.current && overrideDate === undefined) {
        return;
      }

      if (error) {
        console.log('Orders load DB error:', error.message);
        setIsOffline(true);
        return;
      }

      setIsOffline(false);
      const rawOrders = data || [];
      const nextKnownIds = new Set();
      rawOrders.forEach(o => { if (o?.id) nextKnownIds.add(o.id); });
      knownOrderIdsRef.current = nextKnownIds;

      const allOrders = mergeOptimisticOrders(rawOrders, optimisticOrderUpdates.current, 15000, ordersRef.current);
      ordersRef.current = allOrders;
      setOrders(allOrders);

      mobileCache.set(`orders_${restaurantId}`, allOrders);
      setSelectedOrder(prev => {
        if (!prev) return null;
        const freshSelected = allOrders.find(o => o.id === prev.id);
        return freshSelected || prev;
      });

      // Check for ready orders -> sound alert
      const readyOrders = allOrders.filter(o => o.status === 'ready');
      let hasNewReady = false;
      readyOrders.forEach(o => {
        if (!knownReadyIds.current.has(o.id)) {
          knownReadyIds.current.add(o.id);
          if (isInitialOrdersLoadDone.current) {
            hasNewReady = true;
          }
        }
      });
      isInitialOrdersLoadDone.current = true;
      if (hasNewReady && ['owner', 'manager', 'waiter'].includes(role)) {
        startAlarm('food_ready', 'Order Ready', 'Food is ready for pickup');
        Vibration.vibrate([0, 500, 250, 500]);
      }
      if (readyOrders.length === 0) stopAlarm('food_ready');

    } catch (e) {
      console.log('Orders load catch error:', e?.message);
      setIsOffline(true);
    } finally {
      isReloadingRef.current = false;
      setLoading(false);
      setRefreshing(false);
      if (pendingReloadRef.current) {
        pendingReloadRef.current = false;
        setTimeout(() => loadOrders(), 120);
      }
    }
  }, [restaurantId, role]);

  const loadReviews = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const res = await fetchWithAuth(`/api/staff/reviews?restaurantId=${encodeURIComponent(restaurantId)}`);
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        if (Array.isArray(json?.reviews)) {
          setDishReviews(json.reviews);
        }
      }
    } catch (_) {}
  }, [restaurantId]);

  const scheduleLoadOrders = useCallback(() => {
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    reloadTimerRef.current = setTimeout(() => {
      loadOrders();
    }, 250);
  }, [loadOrders]);

  const loadDeliveryStatusForOrder = useCallback(async (order) => {
    if (!order?.id || !restaurantId) return;
    const orderTypeLower = String(order.order_type || '').toLowerCase().trim();
    const notesStr = `${String(order.takeaway_notes || '')} ${String(order.special_instructions || '')}`;
    const isDeliv =
      orderTypeLower === 'delivery' ||
      String(order.table_name || '').toLowerCase().includes('delivery') ||
      notesStr.includes('[DELIVERY]');
    if (!isDeliv) {
      setDeliveryStatusState(null);
      setDeliveryQuoteState(null);
      setSelectedCourierProvider(null);
      return;
    }
    try {
      const res = await fetchWithAuth(
        `/api/delivery/status?orderId=${encodeURIComponent(order.id)}&restaurantId=${encodeURIComponent(restaurantId)}`
      );
      if (res?.ok) {
        const json = await res.json();
        setDeliveryStatusState(json);
        if (
          !json?.hasDispatch &&
          json?.thirdPartyAvailable !== false &&
          order.status !== 'cancelled' &&
          order.status !== 'completed'
        ) {
          setDeliveryQuoteLoading(true);
          try {
            const qRes = await fetchWithAuth('/api/delivery/quote', {
              method: 'POST',
              body: JSON.stringify({
                orderId: order.id,
                restaurantId,
                providerType: 'borzo',
                orderAmount: getAuthoritativeOrderTotal(order),
              }),
            });
            if (qRes?.ok) {
              const qJson = await qRes.json().catch(() => null);
              if (qJson?.success) {
                setDeliveryQuoteState(qJson);
                const avail = (Array.isArray(qJson.candidates) ? qJson.candidates : []).filter((c) => c.available);
                setSelectedCourierProvider((prev) => {
                  if (prev && avail.some((c) => c.provider === prev)) return prev;
                  const rec = avail.find((c) => c.isRecommended) || avail[0];
                  return rec ? rec.provider : null;
                });
              }
            }
          } catch (_) {
          } finally {
            setDeliveryQuoteLoading(false);
          }
        } else if (json?.hasDispatch) {
          setDeliveryQuoteState(null);
        }
        deliveryCheckOrderIdRef.current = order.id;
        return json;
      }
    } catch (_) {}
    return null;
  }, [restaurantId]);

  const handleMobileSendWaRiderLink = useCallback(async (order) => {
    const cleanPhone = String(waRiderPhone || '').replace(/\D/g, '').slice(-10);
    if (!waRiderName.trim()) {
      Alert.alert('Rider Name Required', 'Please enter the local delivery boy name.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      Alert.alert('Invalid Mobile', 'Enter a valid 10-digit WhatsApp mobile number.');
      return;
    }
    setDeliveryDispatchLoading(true);
    try {
      const res = await fetchWithAuth('/api/delivery/rider-link/create', {
        method: 'POST',
        body: JSON.stringify({
          orderId: order.id,
          restaurantId,
          riderName: waRiderName.trim(),
          riderPhone: cleanPhone,
        }),
      });
      const json = await res.json();
      if (!res?.ok || !json?.success) {
        throw new Error(json?.message || 'Failed to generate WhatsApp link');
      }
      setLastWaMagicUrl(json.waMeUrl || json.magicUrl);
      setShowWaRiderBox(false);
      await loadDeliveryStatusForOrder(order);
      if (json.waMeUrl) {
        Linking.openURL(json.waMeUrl).catch(() => {});
      }
    } catch (err) {
      Alert.alert('Error', err?.message || 'Could not generate WhatsApp rider link');
    } finally {
      setDeliveryDispatchLoading(false);
    }
  }, [loadDeliveryStatusForOrder, restaurantId, waRiderName, waRiderPhone]);

  const handleMobileAutoCourier = useCallback(async (order) => {
    setDeliveryDispatchLoading(true);
    try {
      const candidates = Array.isArray(deliveryQuoteState?.candidates) ? deliveryQuoteState.candidates : [];
      const avail = candidates.filter((c) => c.available);
      const picked =
        avail.find((c) => c.provider === selectedCourierProvider) ||
        avail.find((c) => c.isRecommended) ||
        avail[0];
      const chosenProvider = picked?.provider || selectedCourierProvider || 'borzo';

      const res = await fetchWithAuth('/api/delivery/dispatch', {
        method: 'POST',
        body: JSON.stringify({
          orderId: order.id,
          restaurantId,
          providerType: chosenProvider,
          ...(selectedCourierProvider ? { preferredProvider: selectedCourierProvider } : {}),
          orderAmount: getAuthoritativeOrderTotal(order),
        }),
      });
      const json = await res.json();
      if (!res?.ok || !json?.success) {
        throw new Error(json?.message || 'Courier dispatch failed');
      }
      Alert.alert('Courier Dispatched', json.dispatch?.courierPartnerName || '3rd-party courier requested!');
      await loadDeliveryStatusForOrder(order);
      loadOrders();
    } catch (err) {
      Alert.alert('Courier Error', err?.message || 'Unable to request courier');
    } finally {
      setDeliveryDispatchLoading(false);
    }
  }, [deliveryQuoteState, loadDeliveryStatusForOrder, loadOrders, restaurantId, selectedCourierProvider]);

  const copyMobileField = useCallback(async (text, label) => {
    if (!text) return false;
    let copied = false;
    try {
      if (Clipboard && typeof Clipboard.setString === 'function') {
        Clipboard.setString(text);
        copied = true;
      }
    } catch (_) {}
    if (!copied) {
      try {
        await Share.share({ message: text });
      } catch (_) {}
    } else {
      Alert.alert(`${label} Copied`, `${text}`);
    }
    return copied;
  }, []);

  const callMobileNumber = useCallback((rawPhone) => {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    const dial = digits.length >= 10 ? `+91${digits.slice(-10)}` : digits;
    if (!dial || dial.length < 7) {
      Alert.alert('Invalid Phone', 'Valid phone number is not available on this order.');
      return;
    }
    Linking.openURL(`tel:${dial}`).catch(() => {
      Alert.alert('Cannot Call', 'Phone dialer could not be opened on this device.');
    });
  }, []);

  const handleCopyAndOpenRapido = useCallback(async (order) => {
    const details = getMobileRapidoDetails(order);
    const copyText = details.addr || details.formatted;
    let copied = false;
    try {
      if (Clipboard && typeof Clipboard.setString === 'function') {
        Clipboard.setString(copyText);
        copied = true;
      }
    } catch (_) {}
    if (!copied) {
      try {
        await Share.share({ message: copyText });
      } catch (_) {}
    }
    const storeFallback = Platform.OS === 'ios'
      ? 'https://apps.apple.com/in/app/id1198464606'
      : 'https://play.google.com/store/apps/details?id=com.rapido.passenger';
    Linking.openURL('rapido://home_c2c_local?af_deeplink=true&af_dp=rapido%3A%2F%2Fhome_c2c_local')
      .catch(() => Linking.openURL('rapido://'))
      .catch(() => Linking.openURL('https://m.rapido.cc/Ewte/s9iw5nym'))
      .catch(() => (Platform.OS === 'android'
        ? Linking.openURL('market://details?id=com.rapido.passenger').catch(() => Linking.openURL(storeFallback))
        : Linking.openURL(storeFallback)))
      .catch(() => {
        Alert.alert('Rapido Not Opened', 'Please open the Rapido app manually and paste the copied drop address.');
      });
    if (copied) {
      Alert.alert('Address Copied', 'Drop address copied! Paste in Rapido Drop box, then enter fare below.');
    }
  }, []);

  const handleMobileSaveRapidoRecord = useCallback(async (order) => {
    if (!order?.id || !restaurantId) return;
    const parsedFare = Number(String(rapidoFareInput || '').trim());
    if (!String(rapidoFareInput || '').trim() || !Number.isFinite(parsedFare) || parsedFare < 0) {
      Alert.alert('Rapido Fare Required', 'Enter the Rapido fare amount paid (₹).');
      return;
    }
    setRapidoSaving(true);
    try {
      const res = await fetchWithAuth('/api/delivery/dispatch', {
        method: 'POST',
        body: JSON.stringify({
          orderId: order.id,
          restaurantId,
          providerType: 'rapido',
          courierFee: parsedFare,
          rapidoOrderId: rapidoRefInput.trim() || undefined,
          trackingUrl: rapidoTrackInput.trim() || undefined,
          orderAmount: getAuthoritativeOrderTotal(order),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res?.ok || !json?.success) {
        throw new Error(json?.message || 'Failed to save Rapido record');
      }
      setShowRapidoBox(false);
      setRapidoFareInput('');
      setRapidoRefInput('');
      setRapidoTrackInput('');
      Alert.alert('Rapido Saved', `Rapido Parcel recorded (₹${parsedFare}). Logged in Courier Ledger.`);
      await loadDeliveryStatusForOrder(order);
      loadOrders();
    } catch (err) {
      Alert.alert('Error', err?.message || 'Unable to save Rapido record');
    } finally {
      setRapidoSaving(false);
    }
  }, [loadDeliveryStatusForOrder, loadOrders, rapidoFareInput, rapidoRefInput, rapidoTrackInput, restaurantId]);

  // ─── 4. useEffect Declarations ────────────────────────────────────────
  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  useEffect(() => {
    setShowPreAcceptModal(false);
    deliveryCheckOrderIdRef.current = null;
    setLastWaMagicUrl(null);
    setShowWaRiderBox(false);
    setShowRapidoBox(false);
    setRapidoFareInput('');
    setRapidoRefInput('');
    setRapidoTrackInput('');
    setDeliveryQuoteState(null);
    setSelectedCourierProvider(null);
    if (selectedOrder?.id) {
      loadDeliveryStatusForOrder(selectedOrder);
    } else {
      setDeliveryStatusState(null);
    }
  }, [selectedOrder?.id, loadDeliveryStatusForOrder]);

  useEffect(() => {
    async function fetchMissingRestaurantId() {
      if (!restaurantId) {
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (user) {
            const { data: p } = await supabase
              .from('profiles')
              .select('restaurant_id')
              .eq('id', user.id)
              .maybeSingle();
            if (p?.restaurant_id) setRestaurantId(p.restaurant_id);
          }
        } catch (e) {
          console.log('[OrdersScreen] fetch restaurant_id error:', e?.message);
        }
      }
    }
    fetchMissingRestaurantId();
  }, [restaurantId]);

  useEffect(() => {
    if (role === 'waiter' || (role === 'supervisor' && profile?.department === 'waiter')) {
      loadAssignedTables();
    }
  }, [role, profile?.department, loadAssignedTables]);

  useEffect(() => {
    async function loadPendingQueue() {
      try {
        const stored = await AsyncStorage.getItem(PENDING_OWNER_ORDERS_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setPendingQueue(parsed);
          }
        }
      } catch (e) {
        console.log('[OrdersScreen] Load pending queue error:', e?.message);
      }
    }
    loadPendingQueue();
  }, []);

  const loadCalls = useCallback(async () => {
    if (!restaurantId) return;
    try {
      let allCalls = null;
      try {
        const res = await fetchWithAuth(`/api/staff/customer-requests?restaurantId=${encodeURIComponent(restaurantId)}`);
        if (res.ok) {
          const json = await res.json().catch(() => ({}));
          if (Array.isArray(json?.requests)) {
            allCalls = json.requests;
          }
        }
      } catch (_) {}

      if (allCalls === null) {
        const { data, error } = await supabase
          .from('customer_requests')
          .select('*')
          .eq('restaurant_id', restaurantId)
          .in('status', ['pending', 'accepted'])
          .order('created_at', { ascending: false });

        if (error) {
          console.log('Calls load error:', error.message);
          setIsOffline(true);
          return;
        }
        allCalls = data || [];
      }

      setCalls(allCalls);

      const pendingCalls = allCalls.filter(c => c.status === 'pending');
      let hasNew = false;
      pendingCalls.forEach(c => {
        if (!knownCallIds.current.has(c.id)) {
          knownCallIds.current.add(c.id);
          if (isInitialCallsLoadDone.current) {
            hasNew = true;
          }
        }
      });
      isInitialCallsLoadDone.current = true;
      if (hasNew && ['owner', 'manager', 'waiter'].includes(role)) {
        const latest = formatCustomerRequestDisplay(pendingCalls[0]);
        startAlarm(
          'waiter_call',
          latest.isBill ? 'Bill Request' : 'Customer Call',
          `${latest.cleanTableName}: ${latest.requestLabel}`
        );
        Vibration.vibrate([0, 300, 200, 300]);
      }
      if (pendingCalls.length === 0) stopAlarm('waiter_call');
    } catch (e) {
      console.log('Calls load catch error:', e?.message);
    }
  }, [restaurantId, role]);

  // Flush pending queue when online
  const flushPendingQueue = useCallback(async () => {
    if (pendingQueue.length === 0) return;
    console.log(`[OrdersScreen] Retrying ${pendingQueue.length} queued offline actions...`);
    const remaining = [];
    for (const item of pendingQueue) {
      try {
        if (item.type === 'update_order_status') {
          const now = new Date().toISOString();
          const updates = { status: item.newStatus, updated_at: now };
          if (item.newStatus === 'completed') updates.payment_status = 'paid';
          await supabase.from('orders').update(updates).eq('id', item.orderId);
          if (['accepted', 'preparing', 'ready', 'served', 'completed'].includes(item.newStatus)) {
            const batchUpdates = { status: item.newStatus === 'completed' ? 'served' : item.newStatus, updated_at: now };
            if (item.newStatus === 'accepted') batchUpdates.accepted_at = now;
            if (item.newStatus === 'preparing') batchUpdates.preparing_at = now;
            if (item.newStatus === 'ready') batchUpdates.ready_at = now;
            if (item.newStatus === 'served' || item.newStatus === 'completed') batchUpdates.served_at = now;
            const q = supabase.from('order_batches').update(batchUpdates).eq('order_id', item.orderId);
            if (item.newStatus === 'served') {
              await q.in('status', ['preparing', 'ready']);
            } else {
              await q.neq('status', 'cancelled');
            }
          }
        } else if (item.type === 'cancel_order') {
          const now = new Date().toISOString();
          await supabase.from('orders').update({ status: 'cancelled', cancellation_reason: item.cancelReason, cancelled_at: now }).eq('id', item.orderId);
          await supabase.from('order_batches').update({ status: 'cancelled', updated_at: now }).eq('order_id', item.orderId);
        }
      } catch (err) {
        console.log('[OrdersScreen] Failed retrying pending action:', err?.message);
        remaining.push(item);
      }
    }
    await savePendingQueue(remaining);
    await loadOrders();
  }, [pendingQueue, loadOrders]);

  useEffect(() => {
    if (!isOffline && pendingQueue.length > 0) {
      flushPendingQueue();
    }
  }, [isOffline, pendingQueue, flushPendingQueue]);

  useEffect(() => {
    loadOrders();
    loadCalls();
    loadReviews();

    if (!restaurantId) return;
    const channel = supabase
      .channel(`orders-screen-realtime-${restaurantId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantId}` }, scheduleLoadOrders)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_batches' }, (payload) => {
        const b = payload?.new || payload?.old;
        if (payload?.eventType === 'INSERT' || (b?.order_id && knownOrderIdsRef.current.has(b.order_id))) {
          scheduleLoadOrders();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customer_requests', filter: `restaurant_id=eq.${restaurantId}` }, loadCalls)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'restaurants', filter: `id=eq.${restaurantId}` }, () => {
        loadCalls();
        loadReviews();
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setIsOffline(false);
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setIsOffline(true);
        }
      });

    const timer = setInterval(() => {
      loadOrders();
      loadCalls();
      loadReviews();
    }, 30000);

    return () => {
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      stopAllAlarms();
      Vibration.cancel();
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [restaurantId, loadOrders, scheduleLoadOrders, loadCalls, loadReviews]);

  // Auto-heal stuck Served + Paid non-delivery orders on Mobile selection
  useEffect(() => {
    const ordId = selectedOrder?.id;
    const isPaid = selectedOrder?.payment_status === 'paid' || selectedOrder?.payment_status === 'completed';
    const orderType = String(selectedOrder?.order_type || 'dine_in').toLowerCase();
    const notes = `${String(selectedOrder?.takeaway_notes || '')} ${String(selectedOrder?.special_instructions || '')}`;
    const isDelivery = orderType === 'delivery' || notes.includes('[DELIVERY]');
    if (!ordId || !restaurantId || selectedOrder?.status !== 'served' || !isPaid || isDelivery || checkedAutoHealIdsRef.current.has(ordId)) {
      return;
    }
    checkedAutoHealIdsRef.current.add(ordId);
    let active = true;
    fetchWithAuth('/api/staff/reconcile-razorpay', {
      method: 'POST',
      body: JSON.stringify({ orderId: ordId, restaurantId, forceCheck: false }),
    })
      .then(res => (res.ok ? res.json().catch(() => null) : null))
      .then(json => {
        if ((json?.autoCompleted || json?.reconciled) && json?.order && active) {
          setOrders(prev => prev.map(o => (o.id === ordId ? { ...o, ...json.order } : o)));
          setSelectedOrder(prev => (prev?.id === ordId ? { ...prev, ...json.order } : prev));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedOrder?.id, selectedOrder?.status, selectedOrder?.payment_status, restaurantId]);

  const promptCollectPayment = (order) => {
    if (isOrderPaymentSettled(order?.payment_status)) {
      Alert.alert('Payment Settled', 'This order is already paid or refunded.');
      return;
    }
    setPaymentTargetOrder(order);
    setSelectedPaymentMethod(null);
    setShowPaymentModal(true);
  };

  const handleConfirmPayment = async () => {
    if (!paymentTargetOrder || !selectedPaymentMethod) {
      Alert.alert('Selection Required', 'Please select a payment method (Cash, UPI, or Card).');
      return;
    }

    const targetId = paymentTargetOrder.id;
    const settledAmount = getAuthoritativeOrderTotal(paymentTargetOrder);
    const chosenMethodLabel = selectedPaymentMethod;

    setPaymentProcessing(true);
    try {
      const now = new Date().toISOString();
      const staffName = profile?.full_name || profile?.name || (role === 'owner' ? 'Owner' : 'Staff');
      const staffRole = profile?.role ? (profile.role.charAt(0).toUpperCase() + profile.role.slice(1)) : 'Owner';
      const collectorStr = `${staffName} (${staffRole})`;
      const method = chosenMethodLabel.toLowerCase();
      const orderUpdates = {
        status: 'completed',
        payment_status: 'paid',
        payment_method: method,
        paid_at: now,
        completed_at: now,
        marked_paid_by: collectorStr,
        completed_by: collectorStr,
        updated_at: now,
      };

      // Instant optimistic lock prevents mid-sync flicker across batch/order realtime events
      optimisticOrderUpdates.current.set(targetId, {
        status: 'completed',
        payment_status: 'paid',
        payment_method: method,
        timestamp: Date.now(),
      });
      setOrders(prev => prev.map(o => o.id === targetId ? {
        ...o,
        ...orderUpdates,
        order_batches: (o.order_batches || []).map(b => b.status === 'cancelled' ? b : { ...b, status: 'completed' }),
        batches: (o.batches || []).map(b => b.status === 'cancelled' ? b : { ...b, status: 'completed' }),
      } : o));

      let apiSettled = false;
      let skipDirectFallback = false;
      try {
        const res = await fetchWithAuth('/api/staff/update-order-status', {
          method: 'POST',
          body: JSON.stringify({
            orderId: targetId,
            newStatus: 'completed',
            paymentStatus: 'paid',
            paymentMethod: method,
            staffName: collectorStr
          })
        });
        const apiJson = await res.json().catch(() => null);
        if (res.ok && (apiJson?.order || apiJson?.success)) {
          apiSettled = true;
          optimisticOrderUpdates.current.delete(targetId);
        } else if (shouldSkipDirectStatusFallback(res.status)) {
          skipDirectFallback = true;
          optimisticOrderUpdates.current.delete(targetId);
        }
      } catch (_) {}

      if (!apiSettled && !skipDirectFallback) {
        const { error } = await supabase
          .from('orders')
          .update(orderUpdates)
          .eq('id', targetId);
        if (error) throw error;

        await supabase
          .from('order_batches')
          .update({ status: 'completed', served_at: now, updated_at: now })
          .eq('order_id', targetId)
          .neq('status', 'cancelled');
      }

      setShowPaymentModal(false);
      setPaymentTargetOrder(null);
      setSelectedPaymentMethod(null);

      Alert.alert(
        'Payment Settled',
        `₹${settledAmount} collected via ${chosenMethodLabel} by ${collectorStr}.`
      );

      scheduleLoadOrders();
      if (selectedOrder?.id === targetId) {
        setSelectedOrder(prev => prev ? { ...prev, ...orderUpdates } : null);
      }
    } catch (e) {
      console.log('Payment collection error:', e?.message);
      Alert.alert('Payment Error', e?.message || 'Could not record payment');
    } finally {
      setPaymentProcessing(false);
    }
  };

  const toggleOrderUrgent = async (order, nextUrgent, alsoAccept = false) => {
    if (!order?.id || inFlightOrderActionsRef.current.has(`${order.id}:urgent`)) return;
    inFlightOrderActionsRef.current.add(`${order.id}:urgent`);
    if (alsoAccept && order.status === 'new') {
      stopAlarm('new_order');
      Vibration.cancel();
    }
    const prevUrgent = Boolean(order.is_urgent);
    const prevUrgentAt = order.urgent_at || null;
    const prevUrgentBy = order.urgent_by || null;
    const staffName = profile?.full_name || profile?.name || 'Manager';
    const nowIso = new Date().toISOString();

    const applyLocal = (patch) => {
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, ...patch } : o));
      setSelectedOrder(prev => prev?.id === order.id ? { ...prev, ...patch } : prev);
    };

    applyLocal({
      is_urgent: nextUrgent,
      urgent_at: nextUrgent ? nowIso : null,
      urgent_by: nextUrgent ? staffName : null,
      ...(alsoAccept && order.status === 'new' ? { status: 'accepted' } : {}),
    });

    try {
      const res = await fetchWithAuth('/api/staff/update-order-status', {
        method: 'POST',
        body: JSON.stringify({
          orderId: order.id,
          ...(alsoAccept && order.status === 'new' ? { newStatus: 'accepted' } : {}),
          isUrgent: nextUrgent,
          staffName,
          restaurantId,
        }),
      });
      const apiRes = await res.json().catch(() => null);
      if (!res.ok || !apiRes?.success) {
        throw new Error(apiRes?.message || apiRes?.error || 'Could not update urgent priority');
      }
      if (apiRes.order) {
        applyLocal({
          ...apiRes.order,
          order_items: apiRes.order.order_items || apiRes.order.items || order.order_items,
          order_batches: apiRes.order.order_batches || apiRes.order.batches || order.order_batches,
        });
      }
    } catch (err) {
      applyLocal({ is_urgent: prevUrgent, urgent_at: prevUrgentAt, urgent_by: prevUrgentBy });
      Alert.alert('Urgent Priority', err?.message || 'Failed to update urgent priority');
    } finally {
      inFlightOrderActionsRef.current.delete(`${order.id}:urgent`);
    }
  };

  const updateOrderStatus = async (orderId, newStatus) => {
    if (!orderId || inFlightOrderActionsRef.current.has(orderId)) return;
    const currentOrder = orders.find(o => o.id === orderId) || (selectedOrder?.id === orderId ? selectedOrder : null);
    if (currentOrder && newStatus !== 'cancelled') {
      const curRank = MOBILE_STATUS_RANK[currentOrder.status] ?? -1;
      const nextRank = MOBILE_STATUS_RANK[newStatus] ?? -1;
      if (curRank >= 0 && nextRank >= 0 && nextRank <= curRank) {
        return;
      }
    }

    inFlightOrderActionsRef.current.add(orderId);
    setStatusActionOrderId(orderId);
    if (newStatus === 'accepted' || newStatus === 'cancelled') {
      stopAlarm('new_order');
      Vibration.cancel();
    }
    // 1. Instant Optimistic UI Update (0ms perceived latency for staff / owner)
    const optimisticTargetStatus =
      newStatus === 'served' && willAutoCompleteOnServe(currentOrder)
        ? 'completed'
        : newStatus;
    optimisticOrderUpdates.current.set(orderId, {
      status: optimisticTargetStatus,
      timestamp: Date.now()
    });

    const shouldAdvanceBatchOptimistically = (b) => {
      if (!b || b.status === 'cancelled') return false;
      if ((optimisticTargetStatus === 'served' || optimisticTargetStatus === 'completed') && (b.status === 'new' || b.status === 'accepted')) {
        return false;
      }
      return true;
    };
    if (selectedOrder?.id === orderId) {
      setSelectedOrder(prev => prev ? {
        ...prev,
        status: optimisticTargetStatus,
        order_batches: (prev.order_batches || []).map(b => shouldAdvanceBatchOptimistically(b) ? { ...b, status: optimisticTargetStatus === 'completed' ? 'served' : optimisticTargetStatus } : b),
        batches: (prev.batches || []).map(b => shouldAdvanceBatchOptimistically(b) ? { ...b, status: optimisticTargetStatus === 'completed' ? 'served' : optimisticTargetStatus } : b),
      } : null);
    }
    setOrders(prev => prev.map(o => o.id === orderId ? {
      ...o,
      status: optimisticTargetStatus,
      order_batches: (o.order_batches || []).map(b => shouldAdvanceBatchOptimistically(b) ? { ...b, status: optimisticTargetStatus === 'completed' ? 'served' : optimisticTargetStatus } : b),
      batches: (o.batches || []).map(b => shouldAdvanceBatchOptimistically(b) ? { ...b, status: optimisticTargetStatus === 'completed' ? 'served' : optimisticTargetStatus } : b),
    } : o));

    // 2. Background worker to sync authoritative backend & database
    (async () => {
      try {
        const now = new Date().toISOString();
        const staffName = profile?.full_name || profile?.name || 'Staff';

        let apiSuccess = false;
        let skipDirectFallback = false;
        try {
          const res = await fetchWithAuth('/api/staff/update-order-status', {
            method: 'POST',
            body: JSON.stringify({
              orderId,
              newStatus,
              staffName
            })
          });
          const apiRes = await res.json().catch(() => null);

          if (res.ok && apiRes && (apiRes.success || apiRes.order || apiRes.batch)) {
            apiSuccess = true;
            optimisticOrderUpdates.current.delete(orderId);
            if (apiRes.order) {
              const mergeFreshOrder = (o) => ({
                ...o,
                ...apiRes.order,
                order_items: apiRes.order.order_items || apiRes.order.items || o.order_items,
                order_batches: apiRes.order.order_batches || apiRes.order.batches || o.order_batches,
              });
              setOrders(prev => prev.map(o => o.id === orderId ? mergeFreshOrder(o) : o));
              setSelectedOrder(prev => prev?.id === orderId ? mergeFreshOrder(prev) : prev);
            }
          } else if (shouldSkipDirectStatusFallback(res.status)) {
            skipDirectFallback = true;
            optimisticOrderUpdates.current.delete(orderId);
            console.log('[OrdersScreen] Authoritative 4xx status response; resyncing:', res.status, apiRes?.code || apiRes?.error);
            Alert.alert('Status Not Updated', apiRes?.message || apiRes?.error || `Server rejected status update (${res.status}). Refreshing...`);
            scheduleLoadOrders();
          }
        } catch (apiErr) {
          console.log('[OrdersScreen] Backend API update failed, falling back:', apiErr?.message);
        }

        // 3. Direct client update fallback ONLY if offline / network / 5xx (never on 4xx/409 conflict)
        if (!apiSuccess && !skipDirectFallback) {
          const updates = { status: newStatus, updated_at: now };
          if (newStatus === 'completed') updates.payment_status = 'paid';

          const { error } = await supabase
            .from('orders')
            .update(updates)
            .eq('id', orderId);

          if (error) throw error;

          if (['accepted', 'preparing', 'ready', 'served', 'completed'].includes(newStatus)) {
            const batchUpdates = { status: newStatus, updated_at: now };
            if (newStatus === 'accepted') batchUpdates.accepted_at = now;
            if (newStatus === 'preparing') batchUpdates.preparing_at = now;
            if (newStatus === 'ready') batchUpdates.ready_at = now;
            if (newStatus === 'served' || newStatus === 'completed') batchUpdates.served_at = now;

            await supabase
              .from('order_batches')
              .update(batchUpdates)
              .eq('order_id', orderId)
              .neq('status', 'cancelled');
          }
        }
      } catch (e) {
        console.log('[OrdersScreen] Background sync error:', e?.message);
        setIsOffline(true);
        const actionItem = {
          type: 'update_order_status',
          orderId,
          newStatus,
          timestamp: Date.now(),
        };
        savePendingQueue([...pendingQueue, actionItem]);
      } finally {
        inFlightOrderActionsRef.current.delete(orderId);
        setStatusActionOrderId(prev => (prev === orderId ? null : prev));
      }
    })();
  };

  const cancelOrder = async (orderId) => {
    if (!orderId) return;
    const trimmedReason = cancelReason.trim();
    if (!trimmedReason) {
      Alert.alert('Reason Required', 'Please enter a cancellation reason before cancelling.');
      return;
    }

    setActionLoading(true);
    try {
      const now = new Date().toISOString();
      const cancelUser = profile?.full_name || profile?.role || 'Staff';

      const { error } = await supabase
        .from('orders')
        .update({
          status: 'cancelled',
          cancellation_reason: trimmedReason,
          cancelled_by: cancelUser,
          cancelled_at: now,
        })
        .eq('id', orderId);

      if (error) throw error;

      await supabase
        .from('order_batches')
        .update({ status: 'cancelled', updated_at: now })
        .eq('order_id', orderId);

      setShowCancelModal(false);
      setCancelReason('');
      setSelectedOrder(null);
      await loadOrders();
    } catch (e) {
      Alert.alert('Error', e.message || 'Could not cancel order');
    } finally {
      setActionLoading(false);
    }
  };

  const handleMobileRefund = async () => {
    if (!selectedOrder || refundProcessing) return;
    const amt = parseFloat(refundAmountInput);
    const maxAmt = getAuthoritativeOrderTotal(selectedOrder);
    if (!Number.isFinite(amt) || amt <= 0 || amt > maxAmt) {
      Alert.alert('Invalid Amount', `Please enter a valid refund amount up to ${formatCurrency(maxAmt)}.`);
      return;
    }
    setRefundProcessing(true);
    try {
      const res = await fetchWithAuth('/api/staff/refund', {
        method: 'POST',
        body: JSON.stringify({
          orderId: selectedOrder.id,
          restaurantId: restaurantId || selectedOrder.restaurant_id,
          refundAmount: amt,
          refundMethod: refundMethodChoice,
          reason: refundReasonChoice,
          idempotencyKey: `ref_mob_${selectedOrder.id}_${Date.now()}`,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to process refund');
      }
      const gwRef = json?.data?.gateway_refund?.refundId || json?.data?.external_reference || '';
      const newPayStatus = json?.data?.new_payment_status || (amt < maxAmt ? 'partially_refunded' : 'refunded');
      const mMethod = String(json?.data?.refund_method || refundMethodChoice || 'UPI').toUpperCase();
      const refTag = `[REFUND RECORDED: ₹${amt} via ${mMethod} | Reason: ${String(refundReasonChoice || 'Refund Processed').trim()}${gwRef ? ` | Gateway Ref: ${gwRef}` : ''}]`;
      const appendRefNote = (cur) => (cur ? `${cur}\n${refTag}` : refTag);
      setOrders(prev => prev.map(o => o.id === selectedOrder.id ? { ...o, payment_status: newPayStatus, special_instructions: appendRefNote(o.special_instructions) } : o));
      setSelectedOrder(prev => prev?.id === selectedOrder.id ? { ...prev, payment_status: newPayStatus, special_instructions: appendRefNote(prev.special_instructions) } : prev);
      setShowRefundModal(false);
      Alert.alert(
        'Refund Processed',
        gwRef
          ? `Razorpay auto-refund (${gwRef}) of ${formatCurrency(amt)} initiated.`
          : `Refund of ${formatCurrency(amt)} recorded.`
      );
      scheduleLoadOrders();
    } catch (err) {
      Alert.alert('Refund Failed', err?.message || 'Could not issue refund');
    } finally {
      setRefundProcessing(false);
    }
  };

  const handleSyncRazorpayPayment = async (order) => {
    if (!order?.id || reconcilingRazorpayId) return;
    setReconcilingRazorpayId(order.id);
    try {
      const res = await fetchWithAuth('/api/staff/reconcile-razorpay', {
        method: 'POST',
        body: JSON.stringify({ orderId: order.id, restaurantId, forceCheck: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Could not check Razorpay status');
      }
      if ((json?.reconciled || json?.alreadyPaid) && json?.order) {
        setOrders(prev => prev.map(o => (o.id === order.id ? { ...o, ...json.order } : o)));
        setSelectedOrder(prev => (prev?.id === order.id ? { ...prev, ...json.order } : prev));
        Alert.alert('Payment Verified', `Razorpay payment verified${json?.paymentId ? ` (${json.paymentId})` : ''}.`);
        scheduleLoadOrders();
      } else {
        Alert.alert('Payment Pending', 'No captured Razorpay payment found yet for this order.');
      }
    } catch (err) {
      Alert.alert('Sync Failed', err?.message || 'Unable to verify Razorpay payment.');
    } finally {
      setReconcilingRazorpayId(null);
    }
  };

  const acceptCall = async (callId) => {
    const waiterName = profile?.full_name || 'Staff';
    setCalls(prev =>
      prev.map(c => (c.id === callId ? { ...c, status: 'accepted', accepted_by: waiterName } : c))
    );
    stopAlarm('waiter_call');
    Vibration.cancel();
    try {
      const res = await fetchWithAuth('/api/staff/customer-requests', {
        method: 'POST',
        body: JSON.stringify({
          restaurantId,
          requestId: callId,
          action: 'accept',
          waiterName,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json?.error || 'Failed to accept call');
      }
      await loadCalls();
    } catch (e) {
      Alert.alert('Error', e?.message || 'Failed to accept call');
      await loadCalls();
    }
  };

  const resolveCall = async (callId) => {
    setCalls(prev => prev.filter(c => c.id !== callId));
    stopAlarm('waiter_call');
    Vibration.cancel();
    try {
      const res = await fetchWithAuth('/api/staff/customer-requests', {
        method: 'POST',
        body: JSON.stringify({
          restaurantId,
          requestId: callId,
          action: 'complete',
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json?.error || 'Failed to mark done');
      }
      await loadCalls();
    } catch (e) {
      Alert.alert('Error', e?.message || 'Failed to mark call done');
      await loadCalls();
    }
  };

  const getItemName = (item) => {
    return item.menu_item_name || item.name || item.item_name || item.menu_items?.name || 'Item';
  };

  const getItemsSummaryText = (items) => {
    if (!items || !items.length) return 'No items';
    return items.map(i => `${getItemName(i)} x${i.quantity || 1}`).join(', ');
  };

  const getOrderTimeline = (order) => {
    if (!order) return [];
    const events = [];

    // 1. Created
    if (order.created_at) {
      events.push({
        title: 'Order Created',
        time: new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        date: new Date(order.created_at).toLocaleDateString([], { day: '2-digit', month: 'short' }),
        color: '#0284c7',
      });
    }

    // 2. Accepted
    if (['accepted', 'preparing', 'ready', 'served', 'completed'].includes(order.status) || order.accepted_at) {
      const t = order.accepted_at || order.created_at;
      events.push({
        title: 'Order Accepted',
        time: new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        date: new Date(t).toLocaleDateString([], { day: '2-digit', month: 'short' }),
        color: '#16a34a',
      });
    }

    // 3. Kitchen Started
    if (['preparing', 'ready', 'served', 'completed'].includes(order.status) || order.preparing_at) {
      const t = order.preparing_at || order.created_at;
      events.push({
        title: 'Kitchen Started Preparing',
        time: new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        date: new Date(t).toLocaleDateString([], { day: '2-digit', month: 'short' }),
        color: '#ea580c',
      });
    }

    // 4. Ready
    if (['ready', 'served', 'completed'].includes(order.status) || order.ready_at) {
      const t = order.ready_at || order.created_at;
      events.push({
        title: 'Order Ready for Pickup',
        time: new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        date: new Date(t).toLocaleDateString([], { day: '2-digit', month: 'short' }),
        color: '#d97706',
      });
    }

    // 5. Served
    if (['served', 'completed'].includes(order.status) || order.served_at) {
      const t = order.served_at || order.created_at;
      events.push({
        title: 'Order Served to Table',
        time: new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        date: new Date(t).toLocaleDateString([], { day: '2-digit', month: 'short' }),
        color: '#7c3aed',
      });
    }

    // 6. Paid
    if (order.payment_status === 'paid' || order.status === 'completed' || order.paid_at) {
      const t = order.paid_at || order.updated_at || order.created_at;
      const rawMethod = (order.payment_method || order.payment_mode || order.metadata?.payment_method || 'Cash');
      const formattedMethod = rawMethod.charAt(0).toUpperCase() + rawMethod.slice(1);
      const collector = order.marked_paid_by || order.completed_by || order.waiter_name || `${profile?.full_name || 'Staff'} (${profile?.role ? profile.role.charAt(0).toUpperCase() + profile.role.slice(1) : 'Owner'})`;
      events.push({
        title: 'Payment Completed',
        method: formattedMethod,
        collectedBy: collector,
        time: new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        date: new Date(t).toLocaleDateString([], { day: '2-digit', month: 'short' }),
        color: '#059669',
      });
    }

    // 7. Cancelled
    if (order.status === 'cancelled') {
      const t = order.cancelled_at || order.updated_at || order.created_at;
      events.push({
        title: 'Order Cancelled',
        reason: order.cancellation_reason || order.cancel_reason || 'Cancelled by staff',
        cancelledBy: order.cancelled_by || order.server_name || 'Staff',
        time: new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        date: new Date(t).toLocaleDateString([], { day: '2-digit', month: 'short' }),
        color: '#dc2626',
      });
    }

    return events;
  };

  // Filter orders
  const isWaiterUser = role === 'waiter' || (role === 'supervisor' && profile?.department === 'waiter');

  const filteredOrders = orders.filter(o => {
    const matchStatus = statusFilter === 'all' 
      ? true 
      : statusFilter === 'paid' 
      ? (o.payment_status === 'paid' || o.payment_status === 'partially_refunded') 
      : o.status === statusFilter;
    const itemsSummary = getItemsSummaryText(o.order_items).toLowerCase();
    const tableName = (o.table_name || `Table ${o.table_id || ''}`).toLowerCase();
    const q = search.toLowerCase().trim();
    const matchSearch = !q || tableName.includes(q) || itemsSummary.includes(q);
    const matchRole = role !== 'waiter' || ['ready', 'served'].includes(o.status);
    const matchAssignedTable = !isWaiterUser || assignedTableIds.length === 0 || !o.table_id || assignedTableIds.includes(o.table_id);
    return matchStatus && matchSearch && matchRole && matchAssignedTable;
  }).sort((a, b) => {
    const aActiveUrg = a.is_urgent && ['new', 'accepted', 'preparing', 'ready'].includes(a.status) ? 1 : 0;
    const bActiveUrg = b.is_urgent && ['new', 'accepted', 'preparing', 'ready'].includes(b.status) ? 1 : 0;
    if (aActiveUrg !== bActiveUrg) return bActiveUrg - aActiveUrg;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  const filteredCalls = calls.filter(c => {
    if (!isWaiterUser || assignedTableIds.length === 0) return true;
    return !c.table_id || assignedTableIds.includes(c.table_id);
  });

  const getActionButtons = (order) => {
    if (!order) return null;
    const s = order.status;
    const orderTypeLower = String(order.order_type || 'dine_in').toLowerCase().trim();
    const notesStr = `${String(order.takeaway_notes || '')} ${String(order.special_instructions || '')}`;
    const isDeliveryOrderItem =
      orderTypeLower === 'delivery' ||
      String(order.table_name || '').toLowerCase().includes('delivery') ||
      notesStr.includes('[DELIVERY]');
    const methodLower = String(order.payment_method || '').toLowerCase();
    const isSwiggyOrder = methodLower === 'swiggy' || notesStr.includes('[SWIGGY]');
    const isZomatoOrder = methodLower === 'zomato' || notesStr.includes('[ZOMATO]');
    const isAggOrder = isSwiggyOrder || isZomatoOrder;

    return (
      <View style={styles.actionRow}>
        {s === 'new' && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: COLORS.primary }]}
            disabled={actionLoading}
            onPress={() => {
              if (isDeliveryOrderItem) {
                const isFresh =
                  deliveryCheckOrderIdRef.current === order.id &&
                  Boolean(deliveryStatusState) &&
                  !deliveryQuoteLoading;
                setShowPreAcceptModal(true);
                if (!isFresh) {
                  loadDeliveryStatusForOrder(order);
                }
                return;
              }
              updateOrderStatus(order.id, 'accepted');
            }}
          >
            <Ionicons name="checkmark-circle-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            <Text style={styles.btnText}>Accept Order</Text>
          </TouchableOpacity>
        )}

        {['owner', 'manager', 'supervisor', 'super_admin'].includes(role) && ['new', 'accepted', 'preparing', 'ready'].includes(s) && !isAggOrder && (
          <>
            {!isDeliveryOrderItem && s === 'new' && !order.is_urgent && (
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: '#e11d48', marginTop: 8 }]}
                disabled={actionLoading}
                onPress={() => toggleOrderUrgent(order, true, true)}
              >
                <Ionicons name="flame" size={16} color="#fff" style={{ marginRight: 4 }} />
                <Text style={styles.btnText}>Accept + Urgent</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[
                styles.btn,
                order.is_urgent
                  ? { backgroundColor: '#e11d48', marginTop: 8 }
                  : { backgroundColor: '#fff1f2', borderWidth: 1, borderColor: '#fda4af', marginTop: 8 },
              ]}
              disabled={actionLoading}
              onPress={() => toggleOrderUrgent(order, !order.is_urgent)}
            >
              <Ionicons name="flame" size={16} color={order.is_urgent ? '#fff' : '#e11d48'} style={{ marginRight: 4 }} />
              <Text style={[styles.btnText, { color: order.is_urgent ? '#fff' : '#be123c' }]}>
                {order.is_urgent ? 'Urgent' : 'Mark Urgent'}
              </Text>
            </TouchableOpacity>
          </>
        )}

        {s === 'accepted' && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: '#3b82f6' }]}
            disabled={actionLoading}
            onPress={() => updateOrderStatus(order.id, 'preparing')}
          >
            <Ionicons name="restaurant-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            <Text style={styles.btnText}>Start Preparing</Text>
          </TouchableOpacity>
        )}

        {s === 'preparing' && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: '#8b5cf6', opacity: statusActionOrderId === order.id ? 0.65 : 1 }]}
            disabled={actionLoading || statusActionOrderId === order.id}
            onPress={() => updateOrderStatus(order.id, 'ready')}
          >
            {statusActionOrderId === order.id ? (
              <ActivityIndicator size="small" color="#fff" style={{ marginRight: 6 }} />
            ) : (
              <Ionicons name="alarm-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            )}
            <Text style={styles.btnText}>{statusActionOrderId === order.id ? 'Updating...' : 'Mark Ready'}</Text>
          </TouchableOpacity>
        )}

        {s === 'ready' && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: '#06b6d4', opacity: statusActionOrderId === order.id ? 0.65 : 1 }]}
            disabled={actionLoading || statusActionOrderId === order.id}
            onPress={() => updateOrderStatus(order.id, 'served')}
          >
            {statusActionOrderId === order.id ? (
              <ActivityIndicator size="small" color="#fff" style={{ marginRight: 6 }} />
            ) : (
              <Ionicons name="checkmark-done-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            )}
            <Text style={styles.btnText}>
              {isDeliveryOrderItem ? 'Hand Over to Rider' : willAutoCompleteOnServe(order) ? 'Serve & Auto-Complete' : 'Mark Served'}
            </Text>
          </TouchableOpacity>
        )}

        {s === 'served' && (order.payment_status === 'paid' || order.payment_status === 'partially_refunded') && isDeliveryOrderItem && ['owner', 'manager', 'cashier'].includes(role) && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: '#059669' }]}
            disabled={actionLoading}
            onPress={() => updateOrderStatus(order.id, 'completed')}
          >
            <Ionicons name="checkmark-done-circle-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            <Text style={styles.btnText}>Complete Order</Text>
          </TouchableOpacity>
        )}

        {['served', 'ready'].includes(s) && !isOrderPaymentSettled(order.payment_status) && ['owner', 'manager', 'cashier'].includes(role) && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: COLORS.primary }]}
            disabled={actionLoading}
            onPress={() => promptCollectPayment(order)}
          >
            <Ionicons name="cash-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            <Text style={styles.btnText}>Collect Payment</Text>
          </TouchableOpacity>
        )}

        {!isOrderPaymentSettled(order.payment_status) && s !== 'cancelled' && Number(getAuthoritativeOrderTotal(order)) >= 1 && ['owner', 'manager', 'cashier', 'waiter'].includes(role) && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: '#059669', marginTop: 8 }]}
            disabled={actionLoading || reconcilingRazorpayId === order.id}
            onPress={() => handleSyncRazorpayPayment(order)}
          >
            <Ionicons name="refresh-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            <Text style={styles.btnText}>
              {reconcilingRazorpayId === order.id ? 'Checking Razorpay...' : 'Sync Razorpay Status'}
            </Text>
          </TouchableOpacity>
        )}

        {['owner', 'manager'].includes(role) && !isAggOrder && (order.payment_status === 'paid' || order.payment_status === 'partially_refunded') && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: '#e11d48', marginTop: 8 }]}
            disabled={actionLoading || refundProcessing}
            onPress={() => {
              const total = getAuthoritativeOrderTotal(order);
              setRefundAmountInput(String(total));
              setRefundMethodChoice(isRazorpayPaidOrder(order) ? 'razorpay' : (order.payment_method === 'cash' ? 'cash' : 'upi'));
              setRefundReasonChoice('Customer Dispute / Food Rejected');
              setShowRefundModal(true);
            }}
          >
            <Ionicons name="return-down-back-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            <Text style={styles.btnText}>{isRazorpayPaidOrder(order) ? 'Issue Razorpay Refund' : 'Issue Refund'}</Text>
          </TouchableOpacity>
        )}

        {['owner', 'manager'].includes(role) && isAggOrder && s !== 'cancelled' && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: '#e11d48', marginTop: 8 }]}
            disabled={actionLoading}
            onPress={() => {
              setAggUndoReason('Wrong punch');
              setAggUndoTarget(order);
            }}
          >
            <Ionicons name="return-down-back-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            <Text style={styles.btnText}>Undo {isSwiggyOrder ? 'Swiggy' : 'Zomato'} Order</Text>
          </TouchableOpacity>
        )}

        {['new', 'accepted'].includes(s) && (
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: '#ef4444', marginTop: 8 }]}
            disabled={actionLoading}
            onPress={() => setShowCancelModal(true)}
          >
            <Ionicons name="close-circle-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
            <Text style={styles.btnText}>Cancel Order</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const renderOrderItem = ({ item }) => {
    const statusColor = getStatusColor(item.status);
    const items = item.order_items || [];
    const tableName = item.table_name || (item.order_type === 'takeaway' ? 'Takeaway' : `Table ${item.table_id || ''}`);
    const methodLower = String(item.payment_method || '').toLowerCase();
    const notesStr = String(item.takeaway_notes || '');
    const isSwiggy = methodLower === 'swiggy' || notesStr.includes('[SWIGGY]');
    const isZomato = methodLower === 'zomato' || notesStr.includes('[ZOMATO]');
    const isAggOrder = isSwiggy || isZomato;
    const isStockPending = isAggOrder && notesStr.includes('STOCK: PENDING');
    const punchedByMatch = isAggOrder ? notesStr.match(/PUNCHED_BY:\s*([^|]+)/i) : null;
    const isPaid = item.payment_status === 'paid' || item.payment_status === 'completed' || item.payment_status === 'partially_refunded' || item.status === 'completed';
    const isFullRefunded = item.payment_status === 'refunded';

    const isActiveUrgent = Boolean(item.is_urgent) && ['new', 'accepted', 'preparing', 'ready'].includes(item.status);

    return (
      <TouchableOpacity
        style={[
          styles.orderCard,
          isActiveUrgent && { borderColor: '#e11d48', borderLeftWidth: 5, backgroundColor: '#fff1f2' },
        ]}
        onPress={() => setSelectedOrder(item)}
        activeOpacity={0.7}
      >
        <View style={styles.cardHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Ionicons
              name={isAggOrder ? 'bicycle' : (item.order_type === 'takeaway' ? 'bag-handle-outline' : 'restaurant-outline')}
              size={18}
              color={isSwiggy ? '#FC8019' : isZomato ? '#E23744' : COLORS.textDark}
              style={{ marginRight: 6 }}
            />
            <View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.tableName}>{isSwiggy ? 'SWIGGY' : isZomato ? 'ZOMATO' : tableName}</Text>
                {isActiveUrgent && (
                  <View style={{ backgroundColor: '#e11d48', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                    <Text style={{ fontSize: 9, fontWeight: '800', color: '#ffffff' }}>URGENT</Text>
                  </View>
                )}
                {isStockPending && (
                  <View style={{ backgroundColor: '#fef3c7', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 }}>
                    <Text style={{ fontSize: 9, fontWeight: '800', color: '#92400e' }}>STOCK PENDING</Text>
                  </View>
                )}
              </View>
              <Text style={{ fontSize: 11, fontWeight: '700', color: '#64748b' }}>
                #{getFormattedOrderId(item, profile?.restaurant_name || '')}
                {(item.bill_number || item.kot_number) ? ` • ${item.bill_number || item.kot_number}` : ''}
                {punchedByMatch ? ` • By ${punchedByMatch[1].trim()}` : ''}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {isFullRefunded ? (
              <Text style={{ fontSize: 11, fontWeight: '700', color: '#e11d48' }}>Refunded</Text>
            ) : isPaid ? (
              <Text style={{ fontSize: 11, fontWeight: '700', color: '#15803d' }}>Paid</Text>
            ) : null}
            <Text style={{ fontSize: 11, fontWeight: '700', color: statusColor }}>
              {getStatusLabel(item.status)}
            </Text>
          </View>
        </View>

        <Text style={styles.itemsSummary} numberOfLines={2}>
          {getItemsSummaryText(items)}
        </Text>

        {(() => {
          const rawInst = item.special_instructions || (item.batches && item.batches[0]?.special_instructions) || '';
          const cleanInst = rawInst
            .replace(/^\[Batch #\d+\]:\s*/, '')
            .replace(/\[FREE REWARD:[^\]]*\]/gi, '')
            .replace(/\[GAME REWARD:[^\]]*\]/gi, '')
            .replace(/FREE GAME REWARD\s*\([^)]*\):[^|]*/gi, '')
            .replace(/FREE REWARD\s*\([^)]*\)/gi, '')
            .replace(/^[|\s]+|[|\s]+$/g, '')
            .split('\n')[0]
            .trim();
          if (cleanInst && !cleanInst.startsWith('[CANCELLED]')) {
            return (
              <Text style={{ fontSize: 11, fontWeight: '600', color: '#b45309', marginTop: 4 }} numberOfLines={1}>
                Note: {cleanInst}
              </Text>
            );
          }
          return null;
        })()}

        <View style={styles.cardFooter}>
          <Text style={styles.timeAgoText}>{timeAgo(item.created_at)}</Text>
          <View style={{ alignItems: 'flex-end' }}>
            {(() => {
              const disc = getOrderDiscountDetails(item);
              if (disc.discountAmount > 0) {
                return (
                  <Text style={{ fontSize: 10, fontWeight: '800', color: '#059669' }}>
                    {disc.offerCode ? `${disc.offerCode} ` : ''}-{formatCurrency(disc.discountAmount)}
                  </Text>
                );
              }
              return null;
            })()}
            <Text style={styles.priceText}>{formatCurrency(getAuthoritativeOrderTotal(item))}</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {/* Top Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Live Orders</Text>

        {/* Tab Switcher */}
        <GlidingTabPill
          activeKey={tab}
          onSelect={setTab}
          containerStyle={styles.tabContainer}
          tabStyle={styles.tabBtn}
          textStyle={styles.tabText}
          activeTextStyle={styles.tabTextActive}
          items={[
            { key: 'orders', label: `Orders (${filteredOrders.length})` },
            { key: 'calls', label: `Calls ${filteredCalls.length > 0 ? `(${filteredCalls.length})` : ''}` },
          ]}
          renderAccessory={(item) =>
            item.key === 'calls' && filteredCalls.length > 0 ? <View style={styles.callDot} /> : null
          }
        />
      </View>

      {/* My Assigned Tables Banner for Waiters */}
      {isWaiterUser && (
        <View style={styles.assignedTablesBar}>
          <View style={styles.assignedTablesLeft}>
            <Ionicons name="restaurant-outline" size={16} color="#047857" style={{ marginRight: 6 }} />
            <Text style={styles.assignedTablesLabel}>My Assigned Tables:</Text>
          </View>
          <Text style={styles.assignedTablesList} numberOfLines={1}>
            {assignedTableNames.length > 0 ? assignedTableNames.join(', ') : 'All Tables (Unrestricted)'}
          </Text>
        </View>
      )}
      {/* Offline Connectivity Banner */}
      {isOffline && (
        <View style={styles.offlineBanner}>
          <Ionicons name="wifi-outline" size={16} color="#ffffff" style={{ marginRight: 8 }} />
          <Text style={styles.offlineBannerText}>
            Offline mode — Changes will auto-sync on reconnect {pendingQueue.length > 0 ? `(${pendingQueue.length} pending)` : ''}
          </Text>
        </View>
      )}

      {tab === 'orders' ? (
        <View style={{ flex: 1 }}>
          {/* Search Box */}
          <View style={styles.searchBox}>
            <Ionicons name="search-outline" size={18} color="#94a3b8" style={{ marginRight: 8 }} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search table or item..."
              placeholderTextColor="#94a3b8"
              value={search}
              onChangeText={setSearch}
            />
            {search.length > 0 && (
              <TouchableOpacity onPress={() => setSearch('')}>
                <Ionicons name="close-circle" size={18} color="#94a3b8" />
              </TouchableOpacity>
            )}
          </View>

          {/* Date Selector Row */}
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 8,
                backgroundColor: selectedDate === getTodayDateString('Asia/Kolkata') ? COLORS.primary + '15' : '#f1f5f9',
                borderWidth: 1,
                borderColor: selectedDate === getTodayDateString('Asia/Kolkata') ? COLORS.primary : '#e2e8f0'
              }}
              onPress={() => {
                const today = getTodayDateString('Asia/Kolkata');
                setSelectedDate(today);
                loadOrders(today);
              }}
            >
              <Ionicons name="calendar-outline" size={14} color={selectedDate === getTodayDateString('Asia/Kolkata') ? COLORS.primary : '#64748b'} />
              <Text style={{ fontSize: 12, fontWeight: '700', color: selectedDate === getTodayDateString('Asia/Kolkata') ? COLORS.primary : '#334155' }}>
                Today
              </Text>
            </TouchableOpacity>

            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 }}>
              <Ionicons name="time-outline" size={14} color="#64748b" style={{ marginRight: 6 }} />
              <TextInput
                style={{ flex: 1, fontSize: 12, color: '#0f172a', padding: 0 }}
                placeholder="YYYY-MM-DD"
                placeholderTextColor="#94a3b8"
                value={selectedDate}
                onChangeText={(val) => {
                  setSelectedDate(val);
                  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
                    loadOrders(val);
                  }
                }}
              />
            </View>

            <TouchableOpacity
              style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#e2e8f0' }}
              onPress={() => {
                const today = getTodayDateString('Asia/Kolkata');
                setSelectedDate(today);
                loadOrders(today);
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: '#64748b' }}>Clear</Text>
            </TouchableOpacity>
          </View>

          {/* Horizontal Status Chips */}
          <View style={styles.chipContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipScroll}
              keyboardShouldPersistTaps="handled"
            >
              {ORDER_STATUSES.map(st => {
                const active = statusFilter === st;
                return (
                  <TouchableOpacity
                    key={st}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => setStatusFilter(st)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {st.charAt(0).toUpperCase() + st.slice(1)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Orders List */}
          {loading && !refreshing ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={COLORS.primary} />
            </View>
          ) : (
            <FlatList
              data={filteredOrders}
              keyExtractor={item => item.id}
              keyboardShouldPersistTaps="handled"
              renderItem={renderOrderItem}
              contentContainerStyle={styles.listContent}
              refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadOrders(); loadCalls(); }} />
              }
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <Ionicons name="receipt-outline" size={48} color="#cbd5e1" style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyText}>{t('ordersAppearHere')}</Text>
                </View>
              }
            />
          )}
        </View>
      ) : (
        /* Calls Tab */
        <FlatList
          data={calls}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadCalls(); }} />
          }
          renderItem={({ item }) => {
            const reqInfo = formatCustomerRequestDisplay(item);
            const isAccepted = item.status === 'accepted';
            return (
            <View style={styles.callCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 10 }}>
                <View style={[styles.callIconBg, reqInfo.isBill && { backgroundColor: '#fef3c7' }]}>
                  <Ionicons
                    name={reqInfo.isBill ? 'card-outline' : 'notifications-outline'}
                    size={22}
                    color={reqInfo.isBill ? '#b45309' : COLORS.primary}
                  />
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <Text style={styles.callTableName}>{reqInfo.cleanTableName}</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: isAccepted ? '#d97706' : '#7c3aed',
                        }}
                      />
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: isAccepted ? '#b45309' : '#6d28d9',
                        }}
                      >
                        {isAccepted ? 'Accepted · On Way' : 'Pending'}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.callTypeText, reqInfo.isBill && { color: '#b45309', fontWeight: '700' }]}>
                    {reqInfo.requestLabel}
                  </Text>
                  <Text style={styles.timeAgoText}>{timeAgo(item.created_at)}</Text>
                </View>
              </View>

              <TouchableOpacity
                style={[styles.resolveBtn, !isAccepted && { backgroundColor: '#4f46e5' }]}
                onPress={() => (isAccepted ? resolveCall(item.id) : acceptCall(item.id))}
              >
                <Ionicons name={isAccepted ? 'checkmark-done' : 'checkmark-outline'} size={18} color="#fff" style={{ marginRight: 4 }} />
                <Text style={styles.resolveBtnText}>{isAccepted ? 'Mark Done' : 'Accept'}</Text>
              </TouchableOpacity>
            </View>
            );
          }}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="checkmark-circle-outline" size={48} color="#cbd5e1" style={{ marginBottom: 12 }} />
              <Text style={styles.emptyText}>{t('allClear')}</Text>
            </View>
          }
        />
      )}

      {/* Order Detail Modal */}
      {selectedOrder && (
        <Modal
          visible={!!selectedOrder}
          animationType="slide"
          transparent
          onRequestClose={() => setSelectedOrder(null)}
        >
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.modalTitle}>
                    {selectedOrder.table_name || (selectedOrder.order_type === 'takeaway' ? 'Takeaway' : `Table ${selectedOrder.table_id || ''}`)}
                  </Text>
                  <Text style={styles.modalTime}>{timeAgo(selectedOrder.created_at)}</Text>
                  {Boolean(getMobileRapidoDetails(selectedOrder).custPhone) && (
                    <TouchableOpacity
                      onPress={() => callMobileNumber(getMobileRapidoDetails(selectedOrder).custPhone)}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', marginTop: 6, backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}
                    >
                      <Ionicons name="call" size={12} color="#1e293b" />
                      <Text style={{ fontSize: 11, fontWeight: '700', color: '#1e293b' }}>
                        Call {getMobileRapidoDetails(selectedOrder).custPhone}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {selectedOrder.status && String(selectedOrder.status).toLowerCase() !== 'new' && (
                  <CoinStatusBadge
                    stage={selectedOrder.status}
                    isDelivery={
                      String(selectedOrder.order_type || '').toLowerCase() === 'delivery' ||
                      String(selectedOrder.takeaway_notes || '').includes('[DELIVERY]') ||
                      String(selectedOrder.special_instructions || '').includes('[DELIVERY]')
                    }
                  />
                )}

                <TouchableOpacity onPress={() => setSelectedOrder(null)} style={{ marginLeft: 10, padding: 4 }}>
                  <Ionicons name="close" size={24} color="#64748b" />
                </TouchableOpacity>
              </View>

              <ScrollView style={{ maxHeight: 380, marginVertical: 10 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <Text style={styles.sectionLabel}>ORDER ITEMS</Text>
                {(selectedOrder.order_items || []).map((item, idx) => (
                  <View key={idx} style={styles.itemRow}>
                    <Text style={styles.itemName}>{getItemName(item)}</Text>
                    <Text style={styles.itemQty}>x{item.quantity || 1}</Text>
                    <Text style={styles.itemPrice}>{formatCurrency((item.price || 0) * (item.quantity || 1))}</Text>
                  </View>
                ))}

                {/* Customer Notes & Special Instructions Block */}
                {(() => {
                  const parts = [];
                  const addPart = (val) => {
                    if (!val || typeof val !== 'string') return;
                    const cleaned = val
                      .replace(/^\[Batch #\d+\]:\s*/gi, '')
                      .replace(/\[CANCELLED\].*/gi, '')
                      .replace(/\[REFUND RECORDED:[^\]]*\]/gi, '')
                      .replace(/PROMO OFFER:.*/gi, '')
                      .replace(/\[FREE REWARD:[^\]]*\]/gi, '')
                      .replace(/\[GAME REWARD:[^\]]*\]/gi, '')
                      .replace(/FREE GAME REWARD\s*\([^)]*\):[^|]*/gi, '')
                      .replace(/FREE REWARD\s*\([^)]*\)/gi, '')
                      .replace(/\[DELIVERY\]\s*/gi, '')
                      .replace(/\[BILL_REQUESTED\]/gi, '')
                      .replace(/CASH_COLLECTED_BY:\s*[^|\[]+/gi, '')
                      .replace(/CASH_HANDED_OVER[^|]*/gi, '')
                      .replace(/PAYMENT(?:_METHOD)?:\s*[^|]+/gi, '')
                      .replace(/(?:CUSTOMER|PHONE|ADDRESS|ARRIVAL|GPS|DELIVERY_FEE|COURIER_FEE|MAINTENANCE_FEE|WALLET_TOTAL|DISTANCE_KM|DISTANCE_SRC|DISPATCH_STATUS|RIDER|RIDER_PHONE|RIDER_ID|DEPARTED_AT):\s*[^|]+/gi, '')
                      .replace(/(?:NOTES?):\s*/gi, '')
                      .replace(/^[|\s]+|[|\s]+$/g, '')
                      .trim();
                    if (cleaned && !parts.includes(cleaned)) parts.push(cleaned);
                  };

                  if (selectedOrder?.special_instructions) addPart(selectedOrder.special_instructions);
                  if (selectedOrder?.takeaway_notes) addPart(selectedOrder.takeaway_notes);
                  if (selectedOrder?.notes) addPart(selectedOrder.notes);
                  if (selectedOrder?.batches && Array.isArray(selectedOrder.batches)) {
                    selectedOrder.batches.forEach(b => { if (b?.special_instructions) addPart(b.special_instructions); });
                  }
                  if (selectedOrder?.order_items && Array.isArray(selectedOrder.order_items)) {
                    selectedOrder.order_items.forEach(it => { if (it?.notes) addPart(it.notes); });
                  }

                  const notesText = parts.join(' · ');
                  if (!notesText) return null;

                  return (
                    <View style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0', borderWidth: 1, padding: 12, borderRadius: 12, marginTop: 10, marginBottom: 4 }}>
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4 }}>
                        Customer Notes & Instructions
                      </Text>
                      <Text style={{ fontSize: 13, fontWeight: '600', color: '#0f172a', lineHeight: 18 }}>
                        &ldquo;{notesText}&rdquo;
                      </Text>
                    </View>
                  );
                })()}

                {/* Customer Dish Reviews Block */}
                {(() => {
                  const orderReviews = dishReviews.filter(r => r.order_id === selectedOrder?.id);
                  const showEmpty = selectedOrder?.payment_status === 'paid' || selectedOrder?.status === 'completed';
                  if (orderReviews.length === 0 && !showEmpty) return null;

                  return (
                    <View style={{ backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderWidth: 1, padding: 12, borderRadius: 12, marginTop: 10, marginBottom: 4 }}>
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>
                        Customer Dish Reviews ({orderReviews.length})
                      </Text>
                      {orderReviews.length === 0 ? (
                        <Text style={{ fontSize: 12, color: '#64748b' }}>
                          {t('awaitingReview')}
                        </Text>
                      ) : (
                        orderReviews.map((rev) => (
                          <View
                            key={rev.id}
                            style={{
                              backgroundColor: '#f8fafc',
                              borderColor: '#e2e8f0',
                              borderWidth: 1,
                              borderRadius: 10,
                              padding: 10,
                              marginBottom: 6,
                            }}
                          >
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
                              <Text style={{ fontSize: 13, fontWeight: '700', color: '#0f172a', flex: 1 }}>
                                {rev.menu_item_name}
                              </Text>
                              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                <Ionicons name="star" size={12} color="#f59e0b" style={{ marginRight: 3 }} />
                                <Text style={{ fontSize: 12, fontWeight: '700', color: '#0f172a' }}>{rev.rating}/5</Text>
                              </View>
                            </View>
                            {!!rev.comment ? (
                              <Text style={{ fontSize: 12, color: '#334155' }}>
                                &ldquo;{rev.comment}&rdquo;
                              </Text>
                            ) : (
                              <Text style={{ fontSize: 11, color: '#94a3b8', fontStyle: 'italic' }}>
                                Star rating only
                              </Text>
                            )}
                            {!!rev.owner_reply && (
                              <Text style={{ fontSize: 11, color: '#475569', marginTop: 4 }}>
                                Owner Note: {rev.owner_reply}
                              </Text>
                            )}
                          </View>
                        ))
                      )}
                    </View>
                  );
                })()}

                {/* Audit Status Timeline */}
                <Text style={[styles.sectionLabel, { marginTop: 16 }]}>ORDER EVENT TIMELINE</Text>
                <View style={styles.timelineBox}>
                  {getOrderTimeline(selectedOrder).map((ev, i, arr) => (
                    <View key={i} style={styles.timelineRow}>
                      <View style={styles.timelineLeftCol}>
                        <View style={[styles.timelineNodeDot, { backgroundColor: ev.color }]} />
                        {i < arr.length - 1 && <View style={styles.timelineLine} />}
                      </View>
                      <View style={styles.timelineRightCol}>
                        <View style={styles.timelineHeaderRow}>
                          <Text style={[styles.timelineTitle, ev.color === '#dc2626' && { color: '#dc2626' }]}>
                            {ev.title}
                          </Text>
                          <Text style={styles.timelineTimeText}>{ev.date} at {ev.time}</Text>
                        </View>
                        {ev.method && (
                          <View style={{ marginTop: 3 }}>
                            <Text style={styles.timelineDetailText}>
                              <Text style={[styles.timelineDetailBold, { color: '#059669' }]}>{ev.method}</Text> collected by <Text style={styles.timelineDetailBold}>{ev.collectedBy}</Text>
                            </Text>
                          </View>
                        )}
                        {ev.reason && (
                          <View style={styles.timelineDetailRow}>
                            <Text style={styles.timelineDetailText}>Reason: <Text style={[styles.timelineDetailBold, { color: '#dc2626' }]}>"{ev.reason}"</Text></Text>
                            {ev.cancelledBy && <Text style={styles.timelineDetailText}>By: <Text style={styles.timelineDetailBold}>{ev.cancelledBy}</Text></Text>}
                          </View>
                        )}
                      </View>
                    </View>
                  ))}
                </View>
              </ScrollView>

              {(() => {
                const disc = getOrderDiscountDetails(selectedOrder);
                const subAmt = Number(selectedOrder.subtotal || 0);
                const taxAmt = Number(selectedOrder.gst ?? selectedOrder.tax_total ?? 0);
                const scAmt = Number(selectedOrder.service_charge || 0);
                if (disc.discountAmount > 0) {
                  return (
                    <View style={{ backgroundColor: '#f8fafc', borderRadius: 10, padding: 10, marginBottom: 8, borderWidth: 1, borderColor: '#e2e8f0' }}>
                      {subAmt > 0 && (
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                          <Text style={{ fontSize: 12, color: '#64748b', fontWeight: '600' }}>Subtotal</Text>
                          <Text style={{ fontSize: 12, color: '#0f172a', fontWeight: '700' }}>{formatCurrency(subAmt)}</Text>
                        </View>
                      )}
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: taxAmt + scAmt > 0 ? 4 : 0 }}>
                        <Text style={{ fontSize: 12, color: '#059669', fontWeight: '800' }}>
                          Promo Discount{disc.offerCode ? ` (${disc.offerCode})` : ''}
                        </Text>
                        <Text style={{ fontSize: 12, color: '#059669', fontWeight: '800' }}>-{formatCurrency(disc.discountAmount)}</Text>
                      </View>
                      {taxAmt + scAmt > 0 && (
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text style={{ fontSize: 12, color: '#64748b', fontWeight: '600' }}>Taxes & Charges</Text>
                          <Text style={{ fontSize: 12, color: '#0f172a', fontWeight: '700' }}>{formatCurrency(taxAmt + scAmt)}</Text>
                        </View>
                      )}
                    </View>
                  );
                }
                return null;
              })()}

              <View style={styles.modalTotalRow}>
                <Text style={styles.totalLabel}>Total Amount</Text>
                <Text style={styles.totalValue}>{formatCurrency(getAuthoritativeOrderTotal(selectedOrder))}</Text>
              </View>

              <View style={[styles.paymentBadgeRow, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Ionicons
                    name={selectedOrder.payment_status === 'paid' ? 'checkmark-circle' : selectedOrder.payment_status === 'refunded' ? 'return-down-back-outline' : 'time-outline'}
                    size={16}
                    color={selectedOrder.payment_status === 'paid' ? '#16a34a' : selectedOrder.payment_status === 'refunded' ? '#e11d48' : '#d97706'}
                    style={{ marginRight: 6 }}
                  />
                  <Text style={{
                    fontSize: 13,
                    fontWeight: '700',
                    color: selectedOrder.payment_status === 'paid' ? '#15803d' : selectedOrder.payment_status === 'refunded' ? '#be123c' : '#b45309'
                  }}>
                    {selectedOrder.payment_status === 'paid'
                      ? (isRazorpayPaidOrder(selectedOrder)
                          ? `Paid Online (${String(selectedOrder.payment_method || 'RAZORPAY').toUpperCase()})`
                          : 'Payment Verified')
                      : selectedOrder.payment_status === 'partially_refunded'
                      ? 'Partially Refunded'
                      : selectedOrder.payment_status === 'refunded'
                      ? 'Refunded'
                      : 'Payment Pending'}
                  </Text>
                </View>
                {selectedOrder.payment_reference && String(selectedOrder.payment_reference).startsWith('pay_') && (
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#047857' }}>
                    {selectedOrder.payment_reference}
                  </Text>
                )}
              </View>

              {(() => {
                const mobileRefund = parseMobileRefundDetails(selectedOrder);
                if (!mobileRefund.isRefunded) return null;
                const orderTot = getAuthoritativeOrderTotal(selectedOrder);
                const netPaid = Math.max(0, orderTot - (mobileRefund.refundAmount || 0));
                return (
                  <View style={{ backgroundColor: '#fff1f2', borderColor: '#fecdd3', borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 10 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: mobileRefund.entries.length > 0 ? 4 : 0 }}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#be123c' }}>
                        Refunded {mobileRefund.refundAmount > 0 ? formatCurrency(mobileRefund.refundAmount) : ''}
                      </Text>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#047857' }}>
                        Net Paid: {formatCurrency(netPaid)}
                      </Text>
                    </View>
                    {mobileRefund.entries.map((entry, eIdx) => (
                      <View key={eIdx} style={{ marginTop: 2 }}>
                        {entry.reason ? (
                          <Text style={{ fontSize: 11, fontWeight: '600', color: '#334155' }}>
                            Reason: {entry.reason}
                          </Text>
                        ) : null}
                        {entry.notes ? (
                          <Text style={{ fontSize: 11, color: '#475569' }}>
                            Note: "{entry.notes}"
                          </Text>
                        ) : null}
                        {entry.gatewayRef ? (
                          <Text style={{ fontSize: 10, color: '#64748b' }}>
                            Ref: {entry.gatewayRef}
                          </Text>
                        ) : null}
                      </View>
                    ))}
                  </View>
                );
              })()}

              {(() => {
                const orderTypeLower = String(selectedOrder?.order_type || '').toLowerCase().trim();
                const notesStr = `${String(selectedOrder?.takeaway_notes || '')} ${String(selectedOrder?.special_instructions || '')}`;
                const isDeliv =
                  orderTypeLower === 'delivery' ||
                  String(selectedOrder?.table_name || '').toLowerCase().includes('delivery') ||
                  notesStr.includes('[DELIVERY]');
                if (!isDeliv || selectedOrder?.status === 'cancelled') return null;

                const dInfo = deliveryStatusState?.dispatch;
                const thirdPartyAvail = deliveryStatusState?.thirdPartyAvailable !== false;
                const availableRidersList = Array.isArray(deliveryStatusState?.availableRiders)
                  ? deliveryStatusState.availableRiders
                  : [];

                return (
                  <View style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 10 }}>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: '#475569', textTransform: 'uppercase', marginBottom: 6 }}>
                      Delivery Dispatch &amp; Rider Link
                    </Text>

                    {dInfo ? (
                      <View style={{ gap: 4 }}>
                        <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>
                          {dInfo.provider === 'rapido'
                            ? 'Rapido Parcel (Self-Paid)'
                            : dInfo.courierPartnerName || (dInfo.provider === 'borzo' ? 'Borzo' : dInfo.provider === 'shiprocket_quick' ? 'Shiprocket' : 'In-House / Local')} · {String(dInfo.status || '').toUpperCase()}
                        </Text>
                        {dInfo.provider === 'rapido' && (
                          <Text style={{ fontSize: 11, color: '#059669', fontWeight: '700' }}>
                            Rapido Fare: ₹{Number(dInfo.courierFee || 0)} (Self-Paid · Wallet ₹0)
                          </Text>
                        )}
                        {!!dInfo.riderName && (
                          <Text style={{ fontSize: 12, color: '#334155', fontWeight: '600' }}>
                            Rider: {dInfo.riderName} {dInfo.riderPhone ? `(${dInfo.riderPhone})` : ''}
                          </Text>
                        )}
                        {/^https?:\/\//i.test(String(lastWaMagicUrl || dInfo.trackingUrl || '').trim()) && (
                          <TouchableOpacity
                            style={{ marginTop: 6, backgroundColor: dInfo.provider === 'rapido' ? '#FFCB1E' : '#059669', borderRadius: 8, paddingVertical: 8, alignItems: 'center' }}
                            onPress={() => Linking.openURL(String(lastWaMagicUrl || dInfo.trackingUrl).trim()).catch(() => {})}
                          >
                            <Text style={{ color: dInfo.provider === 'rapido' ? '#0f172a' : '#fff', fontSize: 12, fontWeight: '800' }}>
                              {lastWaMagicUrl ? 'Open WhatsApp Rider Chat' : dInfo.provider === 'rapido' ? 'Open Rapido Tracking' : 'Open Live Tracking / Rider Link'}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    ) : (
                      <View style={{ gap: 8 }}>
                        {!thirdPartyAvail ? (
                          <View style={{ backgroundColor: '#fffbeb', borderColor: '#fde68a', borderWidth: 1, borderRadius: 8, padding: 8 }}>
                            <Text style={{ fontSize: 11, fontWeight: '700', color: '#b45309' }}>
                              Only own riders available in your city.
                            </Text>
                          </View>
                        ) : (
                          (() => {
                            const candidates = Array.isArray(deliveryQuoteState?.candidates)
                              ? deliveryQuoteState.candidates
                              : [];
                            const availCandidates = candidates.filter((c) => c.available);
                            const activeCand =
                              availCandidates.find((c) => c.provider === selectedCourierProvider) ||
                              availCandidates.find((c) => c.isRecommended) ||
                              availCandidates[0] ||
                              null;
                            const hasUnavailableOnly = Boolean(
                              deliveryQuoteState &&
                                (deliveryQuoteState.outOfCoverage ||
                                  (candidates.length > 0 && availCandidates.length === 0))
                            );
                            const paidOk = isOrderPaymentSettled(selectedOrder.payment_status);
                            const chosenName = activeCand
                              ? activeCand.provider === 'shiprocket_quick'
                                ? activeCand.courierPartnerName || 'Shiprocket'
                                : 'Borzo'
                              : 'Courier';
                            return (
                              <View style={{ gap: 6 }}>
                                {deliveryQuoteLoading && !deliveryQuoteState ? (
                                  <Text style={{ fontSize: 11, color: '#64748b', fontWeight: '600' }}>
                                    Comparing Borzo &amp; Shiprocket rates...
                                  </Text>
                                ) : null}
                                {candidates.length > 0 ? (
                                  <View style={{ flexDirection: 'row', gap: 6 }}>
                                    {candidates.map((cand) => {
                                      const isSelected = activeCand?.provider === cand.provider;
                                      return (
                                        <TouchableOpacity
                                          key={cand.provider}
                                          disabled={!cand.available}
                                          onPress={() => {
                                            if (cand.available) setSelectedCourierProvider(cand.provider);
                                          }}
                                          style={{
                                            flex: 1,
                                            borderRadius: 8,
                                            borderWidth: 1,
                                            padding: 8,
                                            borderColor: !cand.available
                                              ? '#e2e8f0'
                                              : isSelected
                                              ? '#059669'
                                              : '#cbd5e1',
                                            backgroundColor: !cand.available
                                              ? '#f1f5f9'
                                              : isSelected
                                              ? '#ecfdf5'
                                              : '#ffffff',
                                            opacity: cand.available ? 1 : 0.75,
                                          }}
                                        >
                                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#0f172a' }} numberOfLines={1}>
                                              {cand.provider === 'shiprocket_quick' ? 'Shiprocket' : 'Borzo'}
                                            </Text>
                                            {cand.available && cand.isRecommended ? (
                                              <Text style={{ fontSize: 9, fontWeight: '800', color: '#059669' }}>LOWEST</Text>
                                            ) : !cand.available ? (
                                              <Text style={{ fontSize: 9, fontWeight: '700', color: '#64748b' }}>N/A</Text>
                                            ) : null}
                                          </View>
                                          {cand.available ? (
                                            <>
                                              <Text style={{ fontSize: 12, fontWeight: '900', color: '#059669', marginTop: 2 }}>
                                                ₹{cand.totalWalletCost}
                                              </Text>
                                              <Text style={{ fontSize: 9, color: '#64748b' }} numberOfLines={1}>
                                                ₹{cand.courierFee}+₹{cand.maintenanceFee} fee
                                                {cand.distanceKm > 0 ? ` · ${cand.distanceKm}km` : ''}
                                              </Text>
                                            </>
                                          ) : (
                                            <Text style={{ fontSize: 9, color: '#64748b', marginTop: 2 }} numberOfLines={2}>
                                              {cand.reason || 'Unavailable'}
                                            </Text>
                                          )}
                                        </TouchableOpacity>
                                      );
                                    })}
                                  </View>
                                ) : null}
                                <TouchableOpacity
                                  disabled={deliveryDispatchLoading || !paidOk || hasUnavailableOnly}
                                  style={{
                                    backgroundColor: paidOk && !hasUnavailableOnly ? '#0f172a' : '#94a3b8',
                                    borderRadius: 10,
                                    paddingVertical: 10,
                                    alignItems: 'center',
                                  }}
                                  onPress={() => handleMobileAutoCourier(selectedOrder)}
                                >
                                  <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>
                                    {deliveryDispatchLoading
                                      ? 'Finding Rider...'
                                      : !paidOk
                                      ? 'COD uses Own Rider below'
                                      : hasUnavailableOnly
                                      ? 'No Courier Available (Use Own Rider)'
                                      : activeCand
                                      ? `Send via ${chosenName} (Total ₹${activeCand.totalWalletCost})`
                                      : 'Send via Courier'}
                                  </Text>
                                </TouchableOpacity>
                              </View>
                            );
                          })()
                        )}

                        {availableRidersList.length > 0 && (
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 2 }}>
                            {availableRidersList.map((r) => (
                              <TouchableOpacity
                                key={r.riderId || r.riderName}
                                onPress={() => {
                                  if (r.isLocalRider) {
                                    setWaRiderName(r.riderName.replace(/\s*\(Local\s*\/\s*WhatsApp\)/i, '').trim());
                                    setWaRiderPhone(r.riderPhone || '');
                                    setShowWaRiderBox(true);
                                  } else {
                                    setWaRiderName(r.riderName || '');
                                    setWaRiderPhone(r.riderPhone || '');
                                  }
                                }}
                                style={{ backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginRight: 6 }}
                              >
                                <Text style={{ fontSize: 11, fontWeight: '700', color: '#0f172a' }}>{r.riderName}</Text>
                              </TouchableOpacity>
                            ))}
                          </ScrollView>
                        )}

                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <TouchableOpacity onPress={() => { setShowWaRiderBox((p) => !p); setShowRapidoBox(false); }}>
                            <Text style={{ fontSize: 12, fontWeight: '800', color: '#059669' }}>
                              {showWaRiderBox ? 'Hide WhatsApp Link' : '+ Send WhatsApp Link'}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => { setShowRapidoBox((p) => !p); setShowWaRiderBox(false); }}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                              backgroundColor: showRapidoBox ? '#FFCB1E' : '#ffffff',
                              borderWidth: 1,
                              borderColor: showRapidoBox ? '#f59e0b' : '#cbd5e1',
                              borderRadius: 8,
                              paddingHorizontal: 10,
                              paddingVertical: 5,
                            }}
                          >
                            <View style={{ width: 16, height: 16, borderRadius: 4, backgroundColor: '#FFCB1E', borderWidth: 1, borderColor: 'rgba(15,23,42,0.2)', alignItems: 'center', justifyContent: 'center' }}>
                              <Text style={{ fontSize: 10, fontWeight: '900', color: '#0f172a' }}>R</Text>
                            </View>
                            <Text style={{ fontSize: 12, fontWeight: '800', color: '#0f172a' }}>
                              {showRapidoBox ? 'Hide Rapido Parcel' : 'Rapido Parcel'}
                            </Text>
                          </TouchableOpacity>
                        </View>

                        {showRapidoBox && (
                          <View style={{ gap: 8, backgroundColor: '#ffffff', padding: 10, borderRadius: 10, borderWidth: 1, borderColor: '#cbd5e1' }}>
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <Text style={{ fontSize: 12, fontWeight: '800', color: '#0f172a', flex: 1 }}>
                                Rapido Parcel
                              </Text>
                              <TouchableOpacity
                                onPress={() => handleCopyAndOpenRapido(selectedOrder)}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FFCB1E', borderWidth: 1, borderColor: '#f59e0b', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 }}
                              >
                                <View style={{ width: 16, height: 16, borderRadius: 4, backgroundColor: '#0f172a', alignItems: 'center', justifyContent: 'center' }}>
                                  <Text style={{ fontSize: 10, fontWeight: '900', color: '#FFCB1E' }}>R</Text>
                                </View>
                                <Text style={{ color: '#0f172a', fontSize: 11, fontWeight: '900' }}>
                                  Rapido Parcel · Copy &amp; Open
                                </Text>
                              </TouchableOpacity>
                            </View>
                            <View style={{ backgroundColor: '#f8fafc', padding: 8, borderRadius: 6, borderWidth: 1, borderColor: '#e2e8f0', gap: 6 }}>
                              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                                <Text selectable style={{ flex: 1, fontSize: 11, color: '#334155' }}>
                                  Drop: {getMobileRapidoDetails(selectedOrder).addr}
                                </Text>
                                <TouchableOpacity
                                  onPress={() => copyMobileField(getMobileRapidoDetails(selectedOrder).addr, 'Address')}
                                  style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 }}
                                >
                                  <Text style={{ fontSize: 10, fontWeight: '700', color: '#0f172a' }}>Copy Address</Text>
                                </TouchableOpacity>
                              </View>
                              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 6 }}>
                                <Text selectable style={{ flex: 1, fontSize: 11, color: '#334155' }}>
                                  Name: {getMobileRapidoDetails(selectedOrder).custName}
                                </Text>
                                <TouchableOpacity
                                  onPress={() => copyMobileField(getMobileRapidoDetails(selectedOrder).custName, 'Name')}
                                  style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 }}
                                >
                                  <Text style={{ fontSize: 10, fontWeight: '700', color: '#0f172a' }}>Copy Name</Text>
                                </TouchableOpacity>
                              </View>
                              {Boolean(getMobileRapidoDetails(selectedOrder).custPhone) && (
                                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 6 }}>
                                  <Text selectable style={{ flex: 1, fontSize: 11, color: '#334155' }}>
                                    Mobile: {getMobileRapidoDetails(selectedOrder).custPhone}
                                  </Text>
                                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                    <TouchableOpacity
                                      onPress={() => callMobileNumber(getMobileRapidoDetails(selectedOrder).custPhone)}
                                      style={{ backgroundColor: '#1e293b', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 }}
                                    >
                                      <Text style={{ fontSize: 10, fontWeight: '700', color: '#ffffff' }}>Call</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                      onPress={() => copyMobileField(getMobileRapidoDetails(selectedOrder).custPhone, 'Phone')}
                                      style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 }}
                                    >
                                      <Text style={{ fontSize: 10, fontWeight: '700', color: '#0f172a' }}>Copy Phone</Text>
                                    </TouchableOpacity>
                                  </View>
                                </View>
                              )}
                            </View>
                            <TextInput
                              value={rapidoFareInput}
                              onChangeText={setRapidoFareInput}
                              keyboardType="numeric"
                              placeholder="Rapido Fare Paid (₹) *"
                              style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, padding: 8, fontSize: 12, color: '#0f172a' }}
                            />
                            <TextInput
                              value={rapidoRefInput}
                              onChangeText={setRapidoRefInput}
                              placeholder="Booking ID (Optional)"
                              style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, padding: 8, fontSize: 12, color: '#0f172a' }}
                            />
                            <TextInput
                              value={rapidoTrackInput}
                              onChangeText={setRapidoTrackInput}
                              placeholder="Rapido Track Link (Optional)"
                              autoCapitalize="none"
                              style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, padding: 8, fontSize: 12, color: '#0f172a' }}
                            />
                            <TouchableOpacity
                              disabled={rapidoSaving}
                              onPress={() => handleMobileSaveRapidoRecord(selectedOrder)}
                              style={{ backgroundColor: '#059669', borderRadius: 8, paddingVertical: 10, alignItems: 'center', opacity: rapidoSaving ? 0.6 : 1 }}
                            >
                              <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>
                                {rapidoSaving ? 'Saving...' : 'Save Rapido Record (Wallet ₹0)'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}

                        {showWaRiderBox && (
                          <View style={{ gap: 6, backgroundColor: '#ecfdf5', padding: 10, borderRadius: 10, borderWidth: 1, borderColor: '#a7f3d0' }}>
                            <TextInput
                              value={waRiderName}
                              onChangeText={setWaRiderName}
                              placeholder="Delivery Boy Name (e.g. Raju)"
                              style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, padding: 8, fontSize: 12, color: '#0f172a' }}
                            />
                            <TextInput
                              value={waRiderPhone}
                              onChangeText={(v) => setWaRiderPhone(String(v || '').replace(/\D/g, '').slice(0, 10))}
                              keyboardType="numeric"
                              maxLength={10}
                              placeholder="10-digit WhatsApp Number"
                              style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, padding: 8, fontSize: 12, color: '#0f172a' }}
                            />
                            <TouchableOpacity
                              disabled={deliveryDispatchLoading}
                              onPress={() => handleMobileSendWaRiderLink(selectedOrder)}
                              style={{ backgroundColor: '#059669', borderRadius: 8, paddingVertical: 10, alignItems: 'center' }}
                            >
                              <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>
                                {deliveryDispatchLoading ? 'Sending...' : 'Send on WhatsApp'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    )}
                  </View>
                );
              })()}

                        {(() => {
                          if (selectedOrder.status !== 'new') return null;
                          const oTypeL = String(selectedOrder.order_type || '').toLowerCase().trim();
                          const oNotes = `${String(selectedOrder.takeaway_notes || '')} ${String(selectedOrder.special_instructions || '')}`;
                          const isDelivOrder =
                            oTypeL === 'delivery' ||
                            String(selectedOrder.table_name || '').toLowerCase().includes('delivery') ||
                            oNotes.includes('[DELIVERY]');
                          if (!isDelivOrder) return null;
                          const ownList = Array.isArray(deliveryStatusState?.availableRiders)
                            ? deliveryStatusState.availableRiders
                            : [];
                          const candidates = Array.isArray(deliveryQuoteState?.candidates) ? deliveryQuoteState.candidates : [];
                          const availCouriers = candidates.filter((c) => c.available);
                          const has3p = availCouriers.length > 0;
                          const ownCount = ownList.length;
                          const noRidersAtAll =
                            deliveryStatusState &&
                            ownCount === 0 &&
                            !deliveryQuoteLoading &&
                            (deliveryStatusState.thirdPartyAvailable === false ||
                              Boolean(deliveryQuoteState && !has3p));
                          const summaryParts = [];
                          availCouriers.forEach((c) => {
                            summaryParts.push(`${c.provider === 'shiprocket_quick' ? 'Shiprocket' : 'Borzo'} ₹${c.totalWalletCost}`);
                          });
                          if (ownCount > 0) summaryParts.push(`Own Rider: ${ownCount}`);
                          return (
                            <View
                              style={{
                                backgroundColor: '#f8fafc',
                                borderColor: noRidersAtAll ? '#94a3b8' : '#e2e8f0',
                                borderWidth: 1,
                                borderRadius: 10,
                                padding: 10,
                                marginBottom: 10,
                                gap: 6,
                              }}
                            >
                              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155', flex: 1 }}>
                                  {deliveryQuoteLoading
                                    ? 'Checking rider availability...'
                                    : noRidersAtAll
                                    ? t('noRidersAvailable')
                                    : summaryParts.length > 0
                                    ? `Riders Ready · ${summaryParts.join(' · ')}`
                                    : 'Rider check ready'}
                                </Text>
                                <TouchableOpacity onPress={() => loadDeliveryStatusForOrder(selectedOrder)}>
                                  <Text style={{ fontSize: 11, fontWeight: '800', color: '#0f172a', textDecorationLine: 'underline' }}>
                                    Re-check
                                  </Text>
                                </TouchableOpacity>
                              </View>
                              {noRidersAtAll && (
                                <TouchableOpacity onPress={() => setShowCancelModal(true)}>
                                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', textDecorationLine: 'underline' }}>
                                    Cancel &amp; Refund Order
                                  </Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          );
                        })()}

                        {getActionButtons(selectedOrder)}
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}

      {/* Swiggy / Zomato Undo Reason Modal */}
      <Modal
        visible={Boolean(aggUndoTarget)}
        animationType="slide"
        transparent
        onRequestClose={() => { if (!actionLoading) setAggUndoTarget(null); }}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalHeaderTitle}>Cancel Swiggy / Zomato Order</Text>
              <TouchableOpacity onPress={() => { if (!actionLoading) setAggUndoTarget(null); }}>
                <Ionicons name="close" size={22} color="#64748b" />
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {['Wrong punch', 'Cancelled on app', 'Duplicate order', 'Customer cancelled'].map((preset) => (
                <TouchableOpacity
                  key={preset}
                  onPress={() => setAggUndoReason(preset)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: aggUndoReason === preset ? '#e11d48' : '#cbd5e1',
                    backgroundColor: aggUndoReason === preset ? '#e11d48' : '#f8fafc',
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: aggUndoReason === preset ? '#fff' : '#334155' }}>
                    {preset}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              value={aggUndoReason}
              onChangeText={setAggUndoReason}
              maxLength={160}
              placeholder="Enter cancel reason..."
              style={{ borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, padding: 10, fontSize: 13, color: '#0f172a', marginBottom: 14 }}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                disabled={actionLoading}
                onPress={() => setAggUndoTarget(null)}
                style={[styles.btn, { flex: 1, backgroundColor: '#e2e8f0' }]}
              >
                <Text style={[styles.btnText, { color: '#334155' }]}>Keep</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={actionLoading || !aggUndoReason.trim()}
                onPress={async () => {
                  if (!aggUndoTarget || !aggUndoReason.trim()) return;
                  setActionLoading(true);
                  try {
                    const res = await fetchWithAuth('/api/staff/aggregator-cancel', {
                      method: 'POST',
                      body: JSON.stringify({
                        orderId: aggUndoTarget.id,
                        restaurantId,
                        reason: aggUndoReason.trim(),
                      }),
                    });
                    const json = await res.json().catch(() => ({}));
                    if (!res.ok || !json.success) {
                      Alert.alert('Cancel Failed', json.error || 'Could not cancel order.');
                      return;
                    }
                    Alert.alert('Order Cancelled', json.stockRestored ? 'Stock restored.' : 'Order cancelled.');
                    setAggUndoTarget(null);
                    setSelectedOrder(null);
                    await loadOrders();
                  } catch (err) {
                    Alert.alert('Cancel Failed', err?.message || 'Network error while cancelling order.');
                  } finally {
                    setActionLoading(false);
                  }
                }}
                style={[styles.btn, { flex: 1, backgroundColor: '#e11d48', opacity: !aggUndoReason.trim() ? 0.5 : 1 }]}
              >
                <Text style={styles.btnText}>{actionLoading ? 'Saving...' : 'Confirm Cancel'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Interactive Payment Collection Modal */}
      <Modal
        visible={showPaymentModal}
        animationType="slide"
        transparent
        onRequestClose={() => setShowPaymentModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { maxHeight: '80%' }]}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Ionicons name="cash" size={20} color={COLORS.primary} style={{ marginRight: 8 }} />
                <Text style={styles.modalHeaderTitle}>Collect Payment</Text>
              </View>
              <TouchableOpacity onPress={() => setShowPaymentModal(false)}>
                <Ionicons name="close" size={22} color="#64748b" />
              </TouchableOpacity>
            </View>

            {paymentTargetOrder && (
              <>
              <ScrollView showsVerticalScrollIndicator={false}>
                {/* Order Header */}
                <View style={styles.payTargetCard}>
                  <View>
                    <Text style={styles.payTargetTable}>
                      {paymentTargetOrder.table_name || (paymentTargetOrder.order_type === 'takeaway' ? 'Takeaway' : `Table ${paymentTargetOrder.table_id || ''}`)}
                    </Text>
                    <Text style={styles.payTargetSub}>
                      {(paymentTargetOrder.order_items || []).length} items • Order #{getFormattedOrderId(paymentTargetOrder, profile?.restaurant_name || '')}
                    </Text>
                  </View>
                  <Text style={styles.payTargetAmount}>
                    {formatCurrency(getAuthoritativeOrderTotal(paymentTargetOrder))}
                  </Text>
                </View>

                {/* Step 1: Select Payment Method */}
                <Text style={styles.modalSectionHeading}>STEP 1: SELECT PAYMENT METHOD *</Text>
                <View style={styles.payMethodGrid}>
                  {[
                    { id: 'Cash', label: 'Cash', icon: 'cash-outline', iconColor: '#059669' },
                    { id: 'UPI', label: 'UPI / QR', icon: 'qr-code-outline', iconColor: '#2563eb' },
                    { id: 'Card', label: 'Card / POS', icon: 'card-outline', iconColor: '#7c3aed' },
                  ].map(m => {
                    const isSel = selectedPaymentMethod === m.id;
                    return (
                      <TouchableOpacity
                        key={m.id}
                        style={[
                          styles.payMethodCard,
                          isSel && styles.payMethodCardSelected
                        ]}
                        onPress={() => setSelectedPaymentMethod(m.id)}
                        activeOpacity={0.7}
                      >
                        <Ionicons name={m.icon} size={24} color={isSel ? COLORS.primary : m.iconColor} />
                        <Text style={[styles.payMethodTitle, isSel && styles.payMethodTitleSelected]}>
                          {m.label}
                        </Text>
                        {isSel && (
                          <View style={styles.payMethodCheckBadge}>
                            <Ionicons name="checkmark-circle" size={14} color={COLORS.primary} />
                          </View>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* Step 2: Collector Staff Information (Auto Detected) */}
                <Text style={[styles.modalSectionHeading, { marginTop: 14 }]}>STEP 2: COLLECTED BY (AUTO-DETECTED)</Text>
                <View style={styles.payCollectorBox}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Ionicons name="person-circle-outline" size={24} color={COLORS.primary} style={{ marginRight: 8 }} />
                    <View>
                      <Text style={styles.payCollectorName}>
                        {profile?.full_name || profile?.name || (role === 'owner' ? 'Owner' : 'Staff')}
                      </Text>
                      <Text style={styles.payCollectorRole}>
                        Role: {profile?.role ? (profile.role.charAt(0).toUpperCase() + profile.role.slice(1)) : 'Owner'}
                      </Text>
                    </View>
                  </View>
                </View>
              </ScrollView>
              <View style={{ borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 10 }}>
                {/* Confirm Button */}
                <TouchableOpacity
                  style={[
                    styles.payConfirmBtn,
                    { marginTop: 0 },
                    (!selectedPaymentMethod || paymentProcessing) && { opacity: 0.5, backgroundColor: '#94a3b8' }
                  ]}
                  disabled={!selectedPaymentMethod || paymentProcessing}
                  onPress={handleConfirmPayment}
                >
                  {paymentProcessing ? (
                    <ActivityIndicator color="#ffffff" size="small" />
                  ) : (
                    <Text style={styles.payConfirmBtnText}>
                      Confirm & Settle Payment ({formatCurrency(getAuthoritativeOrderTotal(paymentTargetOrder))})
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* Pre-Accept Rider Availability Check Modal (Monochrome) */}
      <Modal
        visible={showPreAcceptModal && Boolean(selectedOrder)}
        animationType="fade"
        transparent
        onRequestClose={() => setShowPreAcceptModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { padding: 18, backgroundColor: '#ffffff' }]}>
            <Text style={[styles.modalTitle, { color: '#0f172a', marginBottom: 4 }]}>Rider Availability Check</Text>
            <Text style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
              Check rider availability
            </Text>

            {(() => {
              const isFresh =
                selectedOrder &&
                deliveryCheckOrderIdRef.current === selectedOrder.id &&
                Boolean(deliveryStatusState) &&
                !deliveryQuoteLoading;
              const ownList = Array.isArray(deliveryStatusState?.availableRiders)
                ? deliveryStatusState.availableRiders
                : [];
              const ownCount = ownList.length;
              const cands = Array.isArray(deliveryQuoteState?.candidates) ? deliveryQuoteState.candidates : [];
              const avail3p = cands.filter((c) => c.available);
              const hasRapidoBackup = deliveryStatusState?.rapidoEnabled === true;
              const noRidersAtAll = Boolean(isFresh && ownCount === 0 && avail3p.length === 0 && !hasRapidoBackup);
              const courierRows =
                cands.length > 0
                  ? cands
                  : [
                      {
                        provider: 'borzo',
                        courierPartnerName: 'Borzo',
                        available: false,
                        totalWalletCost: 0,
                        reason: deliveryStatusState?.thirdPartyAvailable === false ? 'City locked' : 'Unavailable right now',
                      },
                      {
                        provider: 'shiprocket_quick',
                        courierPartnerName: 'Shiprocket Quick',
                        available: false,
                        totalWalletCost: 0,
                        reason: deliveryStatusState?.thirdPartyAvailable === false ? 'City locked' : 'Unavailable right now',
                      },
                    ];

              return (
                <>
                  {!isFresh ? (
                    <View style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0', borderWidth: 1, borderRadius: 10, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <ActivityIndicator size="small" color="#0f172a" />
                      <Text style={{ fontSize: 12, fontWeight: '600', color: '#334155', flex: 1 }}>
                        Own Riders, Borzo aur Shiprocket check ho raha hai...
                      </Text>
                    </View>
                  ) : (
                    <View style={{ gap: 10 }}>
                      <View style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0', borderWidth: 1, borderRadius: 10 }}>
                        <View style={{ padding: 10, borderBottomWidth: 1, borderBottomColor: '#e2e8f0', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <View style={{ flex: 1, paddingRight: 8 }}>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#0f172a' }}>Own Riders</Text>
                            {ownList.length > 0 && (
                              <Text style={{ fontSize: 11, color: '#64748b' }}>
                                {ownList.map((r) => r.riderName).join(', ')}
                              </Text>
                            )}
                          </View>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: '#0f172a' }}>
                            {ownCount > 0 ? `${ownCount} Active` : '0 Active'}
                          </Text>
                        </View>
                        {courierRows.map((c, idx) => (
                          <View
                            key={c.provider}
                            style={{
                              padding: 10,
                              borderBottomWidth: idx < courierRows.length - 1 ? 1 : 0,
                              borderBottomColor: '#e2e8f0',
                              flexDirection: 'row',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            }}
                          >
                            <View style={{ flex: 1, paddingRight: 8 }}>
                              <Text style={{ fontSize: 12, fontWeight: '700', color: '#0f172a' }}>
                                {c.provider === 'shiprocket_quick' ? 'Shiprocket Quick' : c.courierPartnerName || 'Borzo'}
                              </Text>
                              {!c.available && c.reason ? (
                                <Text style={{ fontSize: 11, color: '#64748b' }}>{c.reason}</Text>
                              ) : null}
                            </View>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: c.available ? '#0f172a' : '#64748b' }}>
                              {c.available ? `Available · ₹${c.totalWalletCost}` : 'Unavailable'}
                            </Text>
                          </View>
                        ))}
                        {hasRapidoBackup && (
                          <View style={{ padding: 10, borderTopWidth: 1, borderTopColor: '#e2e8f0', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#0f172a', flex: 1, paddingRight: 8 }}>Rapido Parcel</Text>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#059669' }}>Available</Text>
                          </View>
                        )}
                      </View>

                      {noRidersAtAll && (
                        <View style={{ backgroundColor: '#f1f5f9', borderColor: '#cbd5e1', borderWidth: 1, borderRadius: 10, padding: 10 }}>
                          <Text style={{ fontSize: 11, fontWeight: '600', color: '#334155' }}>
                            No riders available right now (Own, Borzo &amp; Shiprocket unavailable). Rider assign karne me dikkat ho sakti hai.
                          </Text>
                        </View>
                      )}
                    </View>
                  )}

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, gap: 8 }}>
                    <TouchableOpacity
                      disabled={!isFresh && deliveryQuoteLoading}
                      onPress={() => selectedOrder && loadDeliveryStatusForOrder(selectedOrder)}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#334155', textDecorationLine: 'underline' }}>
                        Re-check
                      </Text>
                    </TouchableOpacity>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity
                        style={[
                          styles.modalBtn,
                          noRidersAtAll
                            ? { backgroundColor: '#0f172a' }
                            : { backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#cbd5e1' },
                        ]}
                        onPress={() => {
                          setShowPreAcceptModal(false);
                          setShowCancelModal(true);
                        }}
                      >
                        <Text style={{ color: noRidersAtAll ? '#ffffff' : '#334155', fontWeight: '700', fontSize: 12 }}>
                          Cancel &amp; Refund
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={!isFresh || actionLoading}
                        style={[
                          styles.modalBtn,
                          noRidersAtAll
                            ? { backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#cbd5e1', opacity: (!isFresh || actionLoading) ? 0.5 : 1 }
                            : { backgroundColor: '#0f172a', opacity: (!isFresh || actionLoading) ? 0.5 : 1 },
                        ]}
                        onPress={() => {
                          if (!selectedOrder) return;
                          setShowPreAcceptModal(false);
                          updateOrderStatus(selectedOrder.id, 'accepted');
                        }}
                      >
                        <Text style={{ color: noRidersAtAll ? '#0f172a' : '#ffffff', fontWeight: '700', fontSize: 12 }}>
                          {noRidersAtAll ? 'Accept Anyway' : 'Confirm & Accept'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </>
              );
            })()}
          </View>
        </View>
      </Modal>

      {/* Cancel Order Reason Modal */}
      <Modal
        visible={showCancelModal}
        animationType="fade"
        transparent
        onRequestClose={() => setShowCancelModal(false)}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <View style={[styles.modalContent, { padding: 20 }]}>
            <Text style={styles.modalTitle}>Cancel Order</Text>
            <Text style={{ fontSize: 13, color: '#64748b', marginVertical: 8 }}>
              Please enter a reason for cancelling this order:
            </Text>

            <TextInput
              style={styles.reasonInput}
              placeholder="e.g. Out of stock, Customer cancelled..."
              placeholderTextColor="#94a3b8"
              value={cancelReason}
              onChangeText={setCancelReason}
            />

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 16 }}>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: '#f1f5f9' }]}
                onPress={() => setShowCancelModal(false)}
              >
                <Text style={{ color: '#64748b', fontWeight: '600' }}>Keep Order</Text>
              </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modalBtn,
                    {
                      backgroundColor: cancelReason.trim().length === 0 ? '#cbd5e1' : '#ef4444',
                      marginLeft: 10,
                      opacity: (actionLoading || cancelReason.trim().length === 0) ? 0.6 : 1
                    }
                  ]}
                  disabled={actionLoading || cancelReason.trim().length === 0}
                  onPress={() => cancelOrder(selectedOrder?.id)}
                >
                  <Text style={{ color: '#fff', fontWeight: '700' }}>Confirm Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

      {/* Issue Refund Modal (1-Click Razorpay / Cash / UPI Refund) */}
      <Modal
        visible={showRefundModal}
        animationType="fade"
        transparent
        onRequestClose={() => setShowRefundModal(false)}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <View style={[styles.modalContent, { padding: 20 }]}>
            <Text style={styles.modalTitle}>Issue Refund</Text>
            {selectedOrder && isRazorpayPaidOrder(selectedOrder) && refundMethodChoice !== 'cash' && (
              <View style={{ backgroundColor: '#ecfdf5', padding: 10, borderRadius: 10, marginTop: 8, borderWidth: 1, borderColor: '#a7f3d0' }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#047857' }}>
                  Auto Razorpay Refund ({selectedOrder.payment_reference || 'Online'})
                </Text>
              </View>
            )}
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginTop: 12 }}>Refund Amount</Text>
            <TextInput
              style={[styles.reasonInput, { marginTop: 6 }]}
              keyboardType="numeric"
              value={refundAmountInput}
              onChangeText={setRefundAmountInput}
              placeholder="Amount in INR"
            />
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginTop: 10 }}>Refund Method</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
              {['razorpay', 'original', 'upi', 'cash', 'card'].map(m => {
                const isRzpMethod = m === 'razorpay';
                const rzpDisabled = isRzpMethod && !(selectedOrder && isRazorpayPaidOrder(selectedOrder));
                return (
                  <TouchableOpacity
                    key={m}
                    disabled={rzpDisabled}
                    onPress={() => !rzpDisabled && setRefundMethodChoice(m)}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      borderRadius: 8,
                      borderWidth: 1,
                      opacity: rzpDisabled ? 0.45 : 1,
                      borderColor: refundMethodChoice === m ? '#e11d48' : '#cbd5e1',
                      backgroundColor: refundMethodChoice === m ? '#e11d48' : '#fff',
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: refundMethodChoice === m ? '#fff' : '#334155' }}>
                      {isRzpMethod ? 'RAZORPAY' : m.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginTop: 10 }}>Reason</Text>
            <TextInput
              style={[styles.reasonInput, { marginTop: 6 }]}
              value={refundReasonChoice}
              onChangeText={setRefundReasonChoice}
              placeholder="Refund reason"
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 16 }}>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: '#f1f5f9' }]}
                onPress={() => setShowRefundModal(false)}
              >
                <Text style={{ color: '#64748b', fontWeight: '600' }}>Close</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: '#e11d48', marginLeft: 10, opacity: refundProcessing ? 0.6 : 1 }]}
                disabled={refundProcessing}
                onPress={handleMobileRefund}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>
                  {refundProcessing ? 'Refunding...' : 'Confirm Refund'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  title: { fontSize: 24, fontWeight: '700', color: '#0f172a', marginBottom: 12 },
  offlineBanner: {
    backgroundColor: '#3b82f6',
    paddingVertical: 8,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justify: 'center',
  },
  offlineBannerText: { color: '#ffffff', fontWeight: '600', fontSize: 12 },
  tabContainer: { flexDirection: 'row', backgroundColor: '#f1f5f9', borderRadius: 10, padding: 4 },
  tabBtn: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 8 },
  tabBtnActive: { backgroundColor: '#ffffff', elevation: 2, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 4 },
  tabText: { fontSize: 13, fontWeight: '600', color: '#64748b' },
  tabTextActive: { color: COLORS.primary, fontWeight: '700' },
  callDot: { position: 'absolute', top: 6, right: 12, width: 8, height: 8, borderRadius: 4, backgroundColor: '#ef4444' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
    paddingHorizontal: 12,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  searchInput: { flex: 1, fontSize: 14, color: '#0f172a' },
  chipContainer: { height: 44, marginBottom: 8 },
  chipScroll: { paddingHorizontal: 16, alignItems: 'center' },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#ffffff',
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    elevation: 1,
  },
  chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  chipTextActive: { color: '#ffffff', fontWeight: '700' },
  listContent: { padding: 16, paddingBottom: 100 },
  orderCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    elevation: 1,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  tableName: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  statusBadgeText: { fontSize: 11, fontWeight: '700' },
  itemsSummary: { fontSize: 13, color: '#475569', marginBottom: 12, lineHeight: 18 },
  cardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  timeAgoText: { fontSize: 12, color: '#94a3b8' },
  priceText: { fontSize: 16, fontWeight: '700', color: COLORS.primary, fontVariant: ['tabular-nums'] },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyContainer: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60 },
  emptyText: { fontSize: 15, color: '#94a3b8', fontWeight: '600' },
  callCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    elevation: 1,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  callIconBg: { width: 42, height: 42, borderRadius: 21, backgroundColor: COLORS.primaryLight, alignItems: 'center', justifyContent: 'center' },
  callTableName: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  callTypeText: { fontSize: 13, color: '#475569', marginVertical: 2 },
  resolveBtn: { backgroundColor: COLORS.primary, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, flexDirection: 'row', alignItems: 'center' },
  resolveBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.5)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: '#ffffff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  coinOuter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coinInner: {
    width: 66,
    height: 66,
    borderRadius: 33,
    backgroundColor: '#ffffff',
    borderWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  coinLabel: { fontSize: 9.5, fontWeight: '800', textAlign: 'center', letterSpacing: -0.2 },
  coinSub: { fontSize: 8.5, fontWeight: '700', textAlign: 'center', letterSpacing: -0.1 },
  modalTitle: { fontSize: 20, fontWeight: '700', color: '#0f172a' },
  modalTime: { fontSize: 12, color: '#94a3b8', marginTop: 2 },
  sectionLabel: { fontSize: 11, fontWeight: '700', color: '#94a3b8', letterSpacing: 0.8, marginBottom: 8 },
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  itemName: { flex: 1, fontSize: 14, fontWeight: '600', color: '#1e293b' },
  itemQty: { fontSize: 14, fontWeight: '600', color: '#64748b', marginHorizontal: 12 },
  itemPrice: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  modalTotalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 14, marginBottom: 12 },
  totalLabel: { fontSize: 15, fontWeight: '600', color: '#64748b' },
  totalValue: { fontSize: 22, fontWeight: '700', color: COLORS.primary },
  paymentBadgeRow: { marginBottom: 16 },
  payBadge: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, selfAlign: 'flex-start' },
  payBadgeText: { fontSize: 12, fontWeight: '700' },
  actionRow: { marginTop: 8 },
  btn: { paddingVertical: 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  paidBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#dcfce7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  paidBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#15803d',
    letterSpacing: 0.3,
  },
  assignedTablesBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ecfdf5',
    borderBottomWidth: 1,
    borderBottomColor: '#a7f3d0',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  assignedTablesLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  assignedTablesLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#047857',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  assignedTablesList: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065f46',
    flexShrink: 1,
    marginLeft: 8,
  },
  reasonInput: { backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, padding: 12, fontSize: 14, color: '#0f172a' },
  modalBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  timelineBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    marginTop: 6,
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    minHeight: 40,
  },
  timelineLeftCol: {
    alignItems: 'center',
    width: 18,
    marginRight: 10,
    paddingTop: 4,
  },
  timelineNodeDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: COLORS.primary,
  },
  timelineLine: {
    width: 2,
    flex: 1,
    minHeight: 24,
    backgroundColor: '#cbd5e1',
    marginVertical: 3,
  },
  timelineRightCol: {
    flex: 1,
    paddingBottom: 10,
  },
  timelineHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  timelineTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0f172a',
  },
  timelineTimeText: {
    fontSize: 11,
    color: '#64748b',
    fontWeight: '600',
  },
  timelineDetailRow: {
    marginTop: 4,
    backgroundColor: '#ffffff',
    padding: 8,
    borderRadius: 8,
  },
  timelineDetailText: {
    fontSize: 11.5,
    color: '#475569',
    marginTop: 1,
  },
  timelineDetailBold: {
    fontWeight: '700',
    color: '#0f172a',
  },
  modalSheet: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    maxHeight: '80%',
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    paddingBottom: 10,
  },
  modalHeaderTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0f172a',
  },
  modalSectionHeading: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748b',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  payTargetCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#f1f5f9',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  payTargetTable: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0f172a',
  },
  payTargetSub: {
    fontSize: 11.5,
    color: '#64748b',
    marginTop: 2,
  },
  payTargetAmount: {
    fontSize: 22,
    fontWeight: '800',
    color: COLORS.primary,
    fontVariant: ['tabular-nums'],
  },
  payMethodGrid: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  payMethodCard: {
    flex: 1,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    position: 'relative',
  },
  payMethodCardSelected: {
    borderColor: COLORS.primary,
    backgroundColor: '#f0fdf4',
  },
  payMethodTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#475569',
    marginTop: 6,
  },
  payMethodTitleSelected: {
    color: COLORS.primary,
    fontWeight: '800',
  },
  payMethodCheckBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
  },
  payCollectorBox: {
    backgroundColor: '#f1f5f9',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  payCollectorName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0f172a',
  },
  payCollectorRole: {
    fontSize: 11.5,
    color: '#64748b',
    marginTop: 1,
  },
  payConfirmBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 10,
  },
  payConfirmBtnText: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 14,
  },
});
