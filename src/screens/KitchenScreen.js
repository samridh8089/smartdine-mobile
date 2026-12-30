import { getFormattedOrderId, MOBILE_STATUS_RANK, shouldSkipDirectStatusFallback } from '../lib/orderUtils';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useUiLanguage } from '../lib/uiCopy';
import {
  AppState, View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, RefreshControl, Platform,
  Alert, Modal, TextInput, Animated, Vibration, FlatList,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Updates from 'expo-updates';
import { supabase } from '../lib/supabase';
import { fetchWithAuth } from '../lib/apiClient';
import { CONFIG } from '../shared/config';
import { startAlarm, stopAlarm, stopAllAlarms, playAlertLoop, muteAllAlarms, isAlarmMuted, setAlarmMuted } from '../lib/alarmManager';
import { unregisterPushToken, sendLocalNotification } from '../lib/notifications';
import {
  COLORS, FONTS, RADIUS, SHADOWS, timeAgo, formatCurrency,
} from '../lib/theme';
import { mobileCache } from '../lib/mobileCache';
import { getMobilePrinterConfig, printMobileKotTicket } from '../lib/thermalPrinter';

const CANCEL_REASONS = [
  'Item Out of Stock',
  'Kitchen Busy / Overflow',
  'Wrong Order Placed',
  'Customer Request',
  'Other',
];

const PENDING_QUEUE_STORAGE_KEY = '@smartdine_kitchen_pending_actions';
const KDS_NEW_VISIBLE_LIMIT = 5;

function sortMobileKdsBatches(a, b) {
  const aUrg = a?.orders?.is_urgent ? 1 : 0;
  const bUrg = b?.orders?.is_urgent ? 1 : 0;
  if (aUrg !== bUrg) return bUrg - aUrg;
  if (aUrg && bUrg) {
    const aUrgTime = new Date(a.orders?.urgent_at || a.created_at).getTime();
    const bUrgTime = new Date(b.orders?.urgent_at || b.created_at).getTime();
    if (aUrgTime !== bUrgTime) return aUrgTime - bUrgTime;
  }
  return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
}

export default function KitchenScreen({ route }) {
  const { t } = useUiLanguage();
  const navigation = useNavigation();
  const profile = route?.params?.profile ?? {};
  const [restaurantId, setRestaurantId] = useState(
    profile?.restaurant_id || profile?.restaurants?.id || null
  );
  const cachedKitchen = restaurantId ? mobileCache.get(`kitchen_${restaurantId}`) : null;
  const [activeTab, setActiveTab] = useState('new'); // 'new' | 'preparing' | 'ready'
  const [showAllNewQueue, setShowAllNewQueue] = useState(false);
  const [newOrders, setNewOrders] = useState(() => cachedKitchen?.newOrders || []);
  const [preparingOrders, setPreparingOrders] = useState(() => cachedKitchen?.preparingOrders || []);
  const [readyOrders, setReadyOrders] = useState(() => cachedKitchen?.readyOrders || []);
  const [loading, setLoading] = useState(() => !cachedKitchen);
  const [refreshing, setRefreshing] = useState(false);
  const [bellOn, setBellOn] = useState(true);
  const [actionLoading, setActionLoading] = useState({});
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [hasNewOrder, setHasNewOrder] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [pendingQueue, setPendingQueue] = useState([]);
  const [lastActionLog, setLastActionLog] = useState('');
  const [dishReviews, setDishReviews] = useState([]);

  // ─── 2. useRef Declarations ───────────────────────────────────────────
  const knownNewIds = useRef(new Set());
  const isInitialLoadDone = useRef(false);
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const optimisticBatches = useRef(new Map()); // Map<batchId, { status: string, staffName?: string, timestamp: number }>
  const bellOnRef = useRef(bellOn);
  const isReloadingRef = useRef(false);
  const pendingReloadRef = useRef(false);
  const reloadTimerRef = useRef(null);
  const activeBatchOrderIdsRef = useRef(new Set());
  const inFlightBatchIdsRef = useRef(new Set());
  const batchQueueRef = useRef(new Map());
  const loadSeqRef = useRef(0);
  const urgentColsSupportedRef = useRef(true);

  const dishRatingMap = useMemo(() => {
    const map = new Map();
    const add = (key, rating) => {
      if (!key) return;
      const cur = map.get(key) || { sum: 0, count: 0, lowCount: 0 };
      cur.sum += rating;
      cur.count += 1;
      if (rating <= 2) cur.lowCount += 1;
      map.set(key, cur);
    };
    for (const r of dishReviews) {
      if (!r || r.is_hidden) continue;
      const rating = Number(r.rating) || 0;
      if (rating < 1 || rating > 5) continue;
      if (r.menu_item_id) add(`id:${r.menu_item_id}`, rating);
      if (r.menu_item_name) add(`name:${String(r.menu_item_name).trim().toLowerCase()}`, rating);
    }
    return map;
  }, [dishReviews]);

  const getDishRatingInfo = useCallback((it) => {
    const byId = it?.menu_item_id ? dishRatingMap.get(`id:${it.menu_item_id}`) : null;
    const rawName = it?.menu_item_name || it?.name || it?.item_name || '';
    const byName = rawName ? dishRatingMap.get(`name:${String(rawName).trim().toLowerCase()}`) : null;
    const bucket = byId || byName;
    if (!bucket || bucket.count === 0) return null;
    const avg = Math.round((bucket.sum / bucket.count) * 10) / 10;
    return { avg, count: bucket.count, isLow: avg < 3.5 || bucket.lowCount > 0 };
  }, [dishRatingMap]);

  // ─── 3. useCallback Declarations ──────────────────────────────────────
  useEffect(() => {
    bellOnRef.current = bellOn;
  }, [bellOn]);
  const savePendingQueue = useCallback(async (queue) => {
    setPendingQueue(queue);
    try {
      await AsyncStorage.setItem(PENDING_QUEUE_STORAGE_KEY, JSON.stringify(queue));
    } catch (e) {
      console.log('[KDS] Save pending queue error:', e?.message);
    }
  }, []);

  const loadOrders = useCallback(async () => {
    if (!restaurantId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (isReloadingRef.current) {
      pendingReloadRef.current = true;
      return;
    }
    isReloadingRef.current = true;
    const reqSeq = ++loadSeqRef.current;
    try {
      // order_batches does NOT have restaurant_id — filter via orders join & include order_items
      const baseSelect = 'id, order_id, batch_number, status, special_instructions, created_at, accepted_at, preparing_at, ready_at, served_at, accepted_by, preparing_by, ready_by, served_by, order_items(id, menu_item_name, price, quantity, notes), orders!inner(id, table_name, order_type, payment_status, restaurant_id, status, special_instructions)';
      const urgentSelect = 'id, order_id, batch_number, status, special_instructions, created_at, accepted_at, preparing_at, ready_at, served_at, accepted_by, preparing_by, ready_by, served_by, order_items(id, menu_item_name, price, quantity, notes), orders!inner(id, table_name, order_type, payment_status, restaurant_id, status, special_instructions, is_urgent, urgent_at, urgent_by)';

      let { data, error } = await supabase
        .from('order_batches')
        .select(urgentColsSupportedRef.current ? urgentSelect : baseSelect)
        .eq('orders.restaurant_id', restaurantId)
        .not('status', 'in', '(served,completed,cancelled)')
        .order('created_at', { ascending: true })
        .limit(200);

      if (error && urgentColsSupportedRef.current && (error.code === '42703' || /is_urgent|urgent_at|urgent_by/i.test(String(error.message || '')))) {
        urgentColsSupportedRef.current = false;
        ({ data, error } = await supabase
          .from('order_batches')
          .select(baseSelect)
          .eq('orders.restaurant_id', restaurantId)
          .not('status', 'in', '(served,completed,cancelled)')
          .order('created_at', { ascending: true })
          .limit(200));
      }

      if (reqSeq !== loadSeqRef.current) {
        return;
      }

      if (error) {
        console.log('KDS fetch error:', error.message);
        setIsOffline(true);
        return;
      }

      setIsOffline(false);

      // Filter out batches whose parent order is already completed/cancelled, OR batch itself is tagged [CANCELLED]
      const rawBatches = data || [];
      const now = Date.now();
      const STATUS_RANK = { new: 0, pending: 0, accepted: 1, preparing: 2, ready: 3, served: 4, completed: 5, cancelled: 99 };

      const nextActiveOrderIds = new Set();
      rawBatches.forEach(b => { if (b.order_id) nextActiveOrderIds.add(b.order_id); });
      activeBatchOrderIdsRef.current = nextActiveOrderIds;

      const batches = rawBatches
        .filter(b =>
          b.orders &&
          !['completed', 'cancelled'].includes(b.orders.status) &&
          !b.special_instructions?.includes('[CANCELLED]') &&
          !b.special_instructions?.includes('[SWIGGY]') &&
          !b.special_instructions?.includes('[ZOMATO]') &&
          !['swiggy', 'zomato'].includes(String(b.orders.table_name || '').toLowerCase()) &&
          b.status !== 'cancelled'
        )
        .map(b => {
          const opt = optimisticBatches.current.get(b.id);
          if (opt) {
            if (now - opt.timestamp > 15000) {
              optimisticBatches.current.delete(b.id);
            } else {
              if (opt.status === 'cancelled') {
                return null;
              }
              if ((STATUS_RANK[b.status] || 0) >= (STATUS_RANK[opt.status] || 0)) {
                optimisticBatches.current.delete(b.id);
              } else {
                return {
                  ...b,
                  status: opt.status,
                  accepted_by: opt.staffName || b.accepted_by,
                  preparing_by: opt.status === 'preparing' ? (opt.staffName || b.preparing_by) : b.preparing_by,
                  ready_by: opt.status === 'ready' ? (opt.staffName || b.ready_by) : b.ready_by,
                };
              }
            }
          }
          return b;
        })
        .filter(Boolean)
        .filter(b => !['served', 'completed', 'cancelled'].includes(b.status));

      const newB = batches.filter(b => b.status === 'new' || b.status === 'pending').sort(sortMobileKdsBatches);
      const prepB = batches.filter(b => ['accepted', 'preparing'].includes(b.status)).sort(sortMobileKdsBatches);
      const readyB = batches.filter(b => b.status === 'ready').sort(sortMobileKdsBatches);

      setNewOrders(newB);
      setPreparingOrders(prepB);
      setReadyOrders(readyB);
      mobileCache.set(`kitchen_${restaurantId}`, {
        newOrders: newB,
        preparingOrders: prepB,
        readyOrders: readyB
      });
      fetchWithAuth(`/api/staff/reviews?restaurantId=${encodeURIComponent(restaurantId)}`)
        .then(r => (r.ok ? r.json().catch(() => null) : null))
        .then(json => {
          if (Array.isArray(json?.reviews)) setDishReviews(json.reviews);
        })
        .catch(() => {});

      // Check for new orders to trigger bell (read via ref to keep subscription stable)
      let hasNew = false;
      newB.forEach(b => {
        if (!knownNewIds.current.has(b.id)) {
          knownNewIds.current.add(b.id);
          if (isInitialLoadDone.current) {
            hasNew = true;
          }
        }
      });
      isInitialLoadDone.current = true;
      if (hasNew && bellOnRef.current) {
        setHasNewOrder(true);
        startAlarm('new_order', 'New Kitchen Order', 'A new order needs kitchen attention');
        Vibration.vibrate([0, 1000, 500, 1000]);
      }
      if (newB.length === 0) {
        setHasNewOrder(false);
        stopAlarm('new_order');
      }
    } catch (e) {
      console.log('KDS load error:', e?.message);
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
  }, [restaurantId]);

  const scheduleLoadOrders = useCallback(() => {
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    reloadTimerRef.current = setTimeout(() => {
      loadOrders();
    }, 250);
  }, [loadOrders]);

  // Flush pending offline queue when online
  const flushPendingQueue = useCallback(async () => {
    if (pendingQueue.length === 0) return;
    console.log(`[KDS] Retrying ${pendingQueue.length} queued offline actions...`);
    for (const item of pendingQueue) {
      try {
        if (item.type === 'status_update') {
          const safeStatus = item.newStatus === 'cancelled' ? 'completed' : item.newStatus;
          const updates = { status: safeStatus };
          if (safeStatus === 'accepted') updates.accepted_by = item.staffName;
          if (safeStatus === 'preparing') updates.preparing_by = item.staffName;
          if (safeStatus === 'ready') updates.ready_by = item.staffName;

          await supabase.from('order_batches').update(updates).eq('id', item.targetId);
          if (item.orderId && safeStatus !== 'completed') {
            await supabase.from('orders').update({ status: safeStatus }).eq('id', item.orderId);
          }
        } else if (item.type === 'cancel_batch') {
          const cancelTag = `[CANCELLED] ${item.reason || 'Declined'}`;
          await supabase.from('order_batches').update({ special_instructions: cancelTag, status: 'completed' }).eq('id', item.targetId);
          await supabase.from('order_items').update({ notes: cancelTag }).eq('batch_id', item.targetId);
        }
      } catch (err) {
        console.log('[KDS] Cleared unresolvable pending action:', err?.message);
      }
    }
    await savePendingQueue([]);
    await loadOrders();
  }, [pendingQueue, loadOrders, savePendingQueue]);

  // ─── 4. useEffect Declarations ────────────────────────────────────────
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
            if (p?.restaurant_id) {
              setRestaurantId(p.restaurant_id);
            }
          }
        } catch (e) {
          console.log('KDS restaurant_id fetch error:', e?.message);
        }
      }
    }
    fetchMissingRestaurantId();
  }, [restaurantId]);

  // Pulse animation for new order alert banner
  useEffect(() => {
    if (hasNewOrder) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.03, duration: 600, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
        ])
      ).start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [hasNewOrder]);

  // Load offline queue on init & purge stale broken items
  useEffect(() => {
    isAlarmMuted().then(muted => setBellOn(!muted));
    async function loadPendingQueue() {
      try {
        const stored = await AsyncStorage.getItem(PENDING_QUEUE_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const sanitized = parsed.filter(item => item.newStatus !== 'cancelled');
            setPendingQueue(sanitized);
            await AsyncStorage.setItem(PENDING_QUEUE_STORAGE_KEY, JSON.stringify(sanitized));
          }
        }
      } catch (e) {
        console.log('[KDS] Pending queue load error:', e?.message);
      }
    }
    loadPendingQueue();
  }, []);

  useEffect(() => {
    if (!isOffline && pendingQueue.length > 0) {
      flushPendingQueue();
    }
  }, [isOffline, pendingQueue, flushPendingQueue]);

  useEffect(() => {
    loadOrders();

    if (!restaurantId) return;

    // Subscribe cleanly with debounced single-flight reloads & restaurant-scoped batch filtering
    const channel = supabase
      .channel(`kds-realtime-${restaurantId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_batches' }, (payload) => {
        const b = payload?.new || payload?.old;
        if (payload?.eventType === 'INSERT' || (b?.order_id && activeBatchOrderIdsRef.current.has(b.order_id))) {
          scheduleLoadOrders();
        }
      })
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'orders',
        filter: `restaurant_id=eq.${restaurantId}`,
      }, scheduleLoadOrders)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setIsOffline(false);
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setIsOffline(true);
        }
      });

    const timer = setInterval(loadOrders, 30000);
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        loadOrders();
      }
    });

    return () => {
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      appStateSub?.remove?.();
      clearInterval(timer);
      supabase.removeChannel(channel);
      stopAllAlarms();
    };
  }, [loadOrders, scheduleLoadOrders, restaurantId]);

  const updateBatchStatus = async (batch, newStatus) => {
    const targetId = batch.id;
    const actionKey = `${targetId}:${newStatus}`;
    if (!targetId || inFlightBatchIdsRef.current.has(actionKey)) return;
    if (newStatus !== 'cancelled') {
      const curRank = MOBILE_STATUS_RANK[batch.status] ?? -1;
      const nextRank = MOBILE_STATUS_RANK[newStatus] ?? -1;
      if (curRank >= 0 && nextRank >= 0 && nextRank <= curRank) {
        return;
      }
    }

    inFlightBatchIdsRef.current.add(actionKey);
    setActionLoading(prev => ({ ...prev, [actionKey]: true }));
    stopAlarm('new_order');
    Vibration.cancel();

    const staffName = profile?.full_name || 'Kitchen';
    const nowIso = new Date().toISOString();

    // 1. Record optimistic update with timestamp to prevent stale polling rollback
    optimisticBatches.current.set(targetId, {
      status: newStatus,
      staffName,
      timestamp: Date.now()
    });

    // 2. Instant 0ms Optimistic UI updates + auto-switch tab so chef keeps seeing the active order
    if (newStatus === 'accepted' || newStatus === 'preparing') {
      const updated = {
        ...batch,
        status: newStatus,
        accepted_by: staffName,
        accepted_at: nowIso,
        preparing_by: newStatus === 'preparing' ? staffName : batch.preparing_by,
        preparing_at: newStatus === 'preparing' ? nowIso : batch.preparing_at
      };
      setNewOrders(prev => prev.filter(b => b.id !== targetId));
      setPreparingOrders(prev => [updated, ...prev.filter(b => b.id !== targetId)]);
      if (newStatus === 'accepted') setActiveTab('preparing');
    } else if (newStatus === 'ready') {
      const updated = {
        ...batch,
        status: 'ready',
        ready_by: staffName,
        ready_at: nowIso
      };
      setPreparingOrders(prev => prev.filter(b => b.id !== targetId));
      setReadyOrders(prev => [updated, ...prev.filter(b => b.id !== targetId)]);
      setActiveTab('ready');
    } else if (newStatus === 'served' || newStatus === 'completed') {
      setReadyOrders(prev => prev.filter(b => b.id !== targetId));
      setPreparingOrders(prev => prev.filter(b => b.id !== targetId));
    }

    setLastActionLog(`[${newStatus.toUpperCase()}] Batch #${targetId.slice(0, 6)}`);

    // 3. Serialize per-batch transitions cleanly so Accept -> Start Cooking -> Ready execute in order with 0ms UI wait
    const prevChain = batchQueueRef.current.get(targetId) || Promise.resolve();
    const runTask = async () => {
      const updates = { status: newStatus, updated_at: nowIso };
      if (newStatus === 'accepted') { updates.accepted_by = staffName; updates.accepted_at = nowIso; }
      if (newStatus === 'preparing') { updates.preparing_by = staffName; updates.preparing_at = nowIso; }
      if (newStatus === 'ready') { updates.ready_by = staffName; updates.ready_at = nowIso; }
      if (newStatus === 'served') { updates.served_by = staffName; updates.served_at = nowIso; }

      let apiSuccess = false;
      let skipDirectFallback = false;
      try {
        try {
          const res = await fetchWithAuth('/api/staff/update-order-status', {
            method: 'POST',
            body: JSON.stringify({
              batchId: targetId,
              orderId: batch.order_id,
              newStatus,
              staffName
            })
          });
          const apiRes = await res.json().catch(() => null);

          if (res.ok && apiRes && (apiRes.success || apiRes.order || apiRes.batch)) {
            apiSuccess = true;
            if (optimisticBatches.current.get(targetId)?.status === newStatus) {
              optimisticBatches.current.delete(targetId);
            }
            if (newStatus === 'accepted') {
              getMobilePrinterConfig()
                .then((pCfg) => {
                  if (pCfg.autoPrintKot) {
                    const ord = batch.orders || {};
                    return printMobileKotTicket({
                      restaurantName: profile?.restaurants?.name || 'Kitchen',
                      formattedOrderId: getFormattedOrderId({ ...ord, id: batch.order_id, created_at: batch.created_at }, profile?.restaurants?.name || '', []),
                      kotNumber: ord.kot_number,
                      batchNumber: batch.batch_number || 1,
                      orderTypeLabel: ord.order_type === 'takeaway' ? 'TAKEAWAY' : (ord.order_type === 'delivery' ? 'DELIVERY' : 'DINE-IN'),
                      tableLabel: ord.table_name || batch.table_name || 'Table',
                      timestamp: new Date(batch.created_at || Date.now()).toLocaleTimeString(),
                      items: (batch.order_items || []).map((it) => ({
                        name: it.menu_item_name || it.name || 'Item',
                        quantity: it.quantity || 1,
                        notes: it.notes,
                      })),
                      cookingNotes: batch.special_instructions || ord.special_instructions || '',
                    }, { silentOnly: true });
                  }
                })
                .catch(() => {});
            }
          } else if (shouldSkipDirectStatusFallback(res.status)) {
            skipDirectFallback = true;
            if (optimisticBatches.current.get(targetId)?.status === newStatus) {
              optimisticBatches.current.delete(targetId);
            }
            console.log('[KitchenScreen] Authoritative 4xx status response; resyncing:', res.status, apiRes?.code || apiRes?.error);
            Alert.alert('Status Not Updated', apiRes?.message || apiRes?.error || `Server rejected status update (${res.status}). Refreshing...`);
            scheduleLoadOrders();
          }
        } catch (apiErr) {
          console.log('[KitchenScreen] Backend API update failed, falling back:', apiErr?.message);
        }

        // 4. Fallback to direct client updates ONLY if offline / network / 5xx (never on 4xx/409 conflict)
        if (!apiSuccess && !skipDirectFallback) {
          try {
            let { error: batchErr } = await supabase.from('order_batches').update(updates).eq('id', targetId);
            if (batchErr) throw batchErr;
            if (batch.order_id) {
              await supabase.from('orders').update({ status: newStatus }).eq('id', batch.order_id);
            }
          } catch (dbErr) {
            console.log('[KitchenScreen] Direct update error (queueing offline):', dbErr?.message);
            setIsOffline(true);
            const actionItem = {
              type: 'status_update',
              targetId,
              orderId: batch.order_id,
              newStatus,
              staffName,
              timestamp: Date.now(),
            };
            savePendingQueue([...pendingQueue, actionItem]);
          }
        }
      } finally {
        inFlightBatchIdsRef.current.delete(actionKey);
        setActionLoading(prev => {
          const next = { ...prev };
          delete next[actionKey];
          return next;
        });
      }
    };
    const nextChain = prevChain.then(runTask, runTask);
    batchQueueRef.current.set(targetId, nextChain);
  };

  const cancelBatch = async (targetOverride, reasonOverride) => {
    const target = (targetOverride && typeof targetOverride === 'object' && targetOverride.id) ? targetOverride : cancelTarget;
    if (!target || !target.id) return;
    const targetId = target.id;
    const orderId = target.order_id || target.orders?.id;
    const finalReason = (typeof reasonOverride === 'string' && reasonOverride) ? reasonOverride : cancelReason || 'Declined by kitchen';

    stopAlarm('new_order');
    Vibration.cancel();
    setLastActionLog(`[CANCELLED] Batch #${targetId.slice(0, 6)}`);

    // 1. Record optimistic cancellation
    optimisticBatches.current.set(targetId, {
      status: 'cancelled',
      timestamp: Date.now()
    });

    // 2. Instant 0ms Optimistic remove from local lists
    setNewOrders(prev => prev.filter(b => b.id !== targetId));
    setPreparingOrders(prev => prev.filter(b => b.id !== targetId));
    setReadyOrders(prev => prev.filter(b => b.id !== targetId));
    setShowCancelModal(false);
    setCancelTarget(null);

    // 3. Fire-and-forget background worker to sync database and parent order
    (async () => {
      try {
        const cancelTag = `[CANCELLED] ${finalReason}`;
        const { error: cancelErr } = await supabase.from('order_batches').update({
          special_instructions: cancelTag,
          status: 'completed'
        }).eq('id', targetId);

        if (cancelErr) throw cancelErr;

        await supabase.from('order_items').update({
          notes: cancelTag
        }).eq('batch_id', targetId);

        if (orderId) {
          const { data: allBatches } = await supabase
            .from('order_batches')
            .select('id, status, special_instructions')
            .eq('order_id', orderId);

          const { data: parentOrd } = await supabase
            .from('orders')
            .select('payment_status, total, subtotal, gst, status, discount_amount, table_id')
            .eq('id', orderId)
            .single();

          const activeRemaining = (allBatches || []).filter(b =>
            b.id !== targetId &&
            !b.special_instructions?.includes('[CANCELLED]')
          );

          if (activeRemaining.length === 0 && !['served', 'completed'].includes(parentOrd?.status)) {
            await supabase.from('orders').update({
              status: 'cancelled',
              cancellation_reason: finalReason,
              cancelled_at: new Date().toISOString(),
              cancelled_by: profile?.full_name || 'Kitchen',
            }).eq('id', orderId);

            fetchWithAuth('/api/staff/update-order-status', {
              method: 'POST',
              body: JSON.stringify({
                orderId,
                newStatus: 'cancelled',
                staffName: profile?.full_name || 'Kitchen',
                cancellationReason: finalReason
              })
            }).catch(() => {});
          } else {
            const terminalStates = ['served', 'completed'];
            let parentStatus = terminalStates.includes(parentOrd?.status) ? parentOrd.status : 'new';
            if (!terminalStates.includes(parentOrd?.status)) {
              if (activeRemaining.some(b => b.status === 'served')) parentStatus = 'served';
              else if (activeRemaining.some(b => b.status === 'ready')) parentStatus = 'ready';
              else if (activeRemaining.some(b => b.status === 'preparing')) parentStatus = 'preparing';
              else if (activeRemaining.some(b => b.status === 'accepted')) parentStatus = 'accepted';
            }

            const activeBatchIds = new Set(activeRemaining.map(b => b.id));
            const { data: allItems } = await supabase
              .from('order_items')
              .select('price, quantity, batch_id, notes')
              .eq('order_id', orderId);

            const validItems = (allItems || []).filter(i =>
              activeBatchIds.has(i.batch_id) && !i.notes?.includes('[CANCELLED]')
            );

            const newSubtotal = validItems.reduce((sum, i) => sum + (Number(i.price) * Number(i.quantity)), 0);
            const storedGstRate = (parentOrd?.gst > 0 && parentOrd?.subtotal > 0)
              ? parentOrd.gst / parentOrd.subtotal
              : 0;
            const newGst = parseFloat((newSubtotal * storedGstRate).toFixed(2));
            const newTotal = parseFloat((newSubtotal + newGst).toFixed(2));

            const cancelledBatch = (allBatches || []).find(b => b.id === targetId);
            const cancelledBatchPromoMatch = cancelledBatch?.special_instructions?.match(/-\s*₹\s*(\d+(?:\.\d+)?)/);
            const cancelledBatchPromoAmt = cancelledBatchPromoMatch ? parseFloat(cancelledBatchPromoMatch[1]) : 0;
            const currentDiscountAmount = Number(parentOrd?.discount_amount || 0);
            const newDiscountAmount = Math.max(0, parseFloat((currentDiscountAmount - cancelledBatchPromoAmt).toFixed(2)));

            const isPaid = ['paid', 'completed', 'partially_refunded', 'refunded'].includes(String(parentOrd?.payment_status || '').toLowerCase().trim());

            await supabase.from('orders').update({
              status: parentStatus,
              subtotal: isPaid ? parentOrd.subtotal : newSubtotal,
              gst: isPaid ? (parentOrd.gst || 0) : newGst,
              total: isPaid ? parentOrd.total : newTotal,
              discount_amount: isPaid ? currentDiscountAmount : newDiscountAmount,
              cancelled_by: null,
              cancellation_reason: null,
              cancelled_at: null
            }).eq('id', orderId);
          }
        }
      } catch (e) {
        console.log('Cancel batch error (queueing for retry):', e?.message);
        setIsOffline(true);
        const actionItem = {
          type: 'cancel_batch',
          targetId,
          orderId,
          reason: finalReason,
          timestamp: Date.now(),
        };
        savePendingQueue([...pendingQueue, actionItem]);
      }
    })();
  };

  const urgentNewOrders = newOrders.filter(b => Boolean(b?.orders?.is_urgent));
  const normalNewOrders = newOrders.filter(b => !b?.orders?.is_urgent);
  const visibleNewOrders = showAllNewQueue
    ? newOrders
    : [...urgentNewOrders, ...normalNewOrders.slice(0, KDS_NEW_VISIBLE_LIMIT)];
  const queuedNewCount = Math.max(0, newOrders.length - visibleNewOrders.length);

  const activeBatches =
    activeTab === 'new' ? visibleNewOrders :
    activeTab === 'preparing' ? preparingOrders : readyOrders;

  const totalActive = newOrders.length + preparingOrders.length + readyOrders.length;

  const renderBatchCard = useCallback(({ item: batch }) => {
    const nextActionStatus =
      batch.status === 'new' || batch.status === 'pending'
        ? 'accepted'
        : batch.status === 'accepted'
        ? 'preparing'
        : batch.status === 'preparing'
        ? 'ready'
        : 'served';
    const isBusy = Boolean(actionLoading[`${batch.id}:${nextActionStatus}`]);
    const order = batch.orders || {};
    const tableName = order.table_name || (order.order_type === 'takeaway' ? 'Takeaway' : `Table ${batch.table_id || ''}`);
    const items = Array.isArray(batch.order_items) && batch.order_items.length > 0
      ? batch.order_items
      : (Array.isArray(batch.items) ? batch.items : []);

    return (
      <View style={[styles.batchCard, order.is_urgent && styles.urgentBatchCard]}>
        {order.is_urgent ? (
          <View style={styles.urgentBadge}>
            <Ionicons name="flame" size={12} color="#ffffff" style={{ marginRight: 4 }} />
            <Text style={styles.urgentBadgeText}>
              URGENT PRIORITY{order.urgent_by ? ` · by ${order.urgent_by}` : ''}
            </Text>
          </View>
        ) : null}
        {/* Card Header */}
        <View style={styles.cardHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Ionicons
              name={order.order_type === 'takeaway' ? 'bag-handle-outline' : 'restaurant-outline'}
              size={18}
              color={COLORS.textDark}
              style={{ marginRight: 6 }}
            />
            <View><Text style={styles.cardTableName}>{tableName}</Text><Text style={{ fontSize: 11, fontWeight: '700', color: '#64748b' }}>#{getFormattedOrderId(order, profile?.restaurant_name || '')}</Text></View>
          </View>

          <View style={styles.cardHeaderRight}>
            <Ionicons name="time-outline" size={14} color="#94a3b8" style={{ marginRight: 4 }} />
            <Text style={styles.timeAgo}>{timeAgo(batch.created_at)}</Text>
          </View>
        </View>

        {/* Item List */}
        <View style={styles.itemsContainer}>
          {items.map((it, idx) => (
            <View key={idx} style={styles.itemRow}>
              <View style={[styles.vegDot, { backgroundColor: it.is_veg === false ? '#ef4444' : '#22c55e' }]} />
              <Text style={styles.itemQty}>{it.quantity || 1}x</Text>
              <Text style={styles.itemName}>{it.menu_item_name || it.name || it.item_name || 'Item'}</Text>
              {(() => {
                const rInfo = getDishRatingInfo(it);
                if (!rInfo) return null;
                return (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      backgroundColor: rInfo.isLow ? '#ffe4e6' : '#fef3c7',
                      paddingHorizontal: 6,
                      paddingVertical: 2,
                      borderRadius: 999,
                      marginLeft: 6,
                    }}
                  >
                    <Ionicons name="star" size={10} color={rInfo.isLow ? '#be123c' : '#b45309'} style={{ marginRight: 2 }} />
                    <Text style={{ fontSize: 10, fontWeight: '800', color: rInfo.isLow ? '#be123c' : '#92400e' }}>
                      {rInfo.avg.toFixed(1)} ({rInfo.count})
                    </Text>
                  </View>
                );
              })()}
              {it.notes ? (
                <Text style={[
                  styles.itemNotes,
                  String(it.notes).includes('FREE REWARD')
                    ? { color: '#15803d', fontStyle: 'normal', fontWeight: '700' }
                    : null
                ]}>
                  ({it.notes})
                </Text>
              ) : null}
            </View>
          ))}
        </View>

        {/* Special Instructions Block */}
        {(() => {
          const parts = [];
          const addPart = (val) => {
            if (!val || typeof val !== 'string') return;
            const cleaned = val
              .replace(/^\[Batch #\d+\]:\s*/gi, '')
              .replace(/\[CANCELLED\].*/gi, '')
              .replace(/PROMO OFFER:.*/gi, '')
              .replace(/\[FREE REWARD:[^\]]*\]/gi, '')
              .replace(/\[GAME REWARD:[^\]]*\]/gi, '')
              .replace(/FREE GAME REWARD\s*\([^)]*\):[^|]*/gi, '')
              .replace(/FREE REWARD\s*\([^)]*\)/gi, '')
              .replace(/^[|\s]+|[|\s]+$/g, '')
              .trim();
            if (cleaned && !parts.includes(cleaned)) parts.push(cleaned);
          };

          if (batch?.special_instructions) addPart(batch.special_instructions);
          if (batch?.orders?.special_instructions) addPart(batch.orders.special_instructions);
          if (items && Array.isArray(items)) {
            items.forEach(it => { if (it?.notes) addPart(it.notes); });
          }

          const notesText = parts.join(' | ');
          if (!notesText) return null;

          return (
            <View style={{ borderLeftWidth: 2, borderLeftColor: '#f59e0b', paddingLeft: 10, marginTop: 8, marginBottom: 8 }}>
              <Text style={{ fontSize: 11, fontWeight: '700', color: '#b45309', marginBottom: 2 }}>
                Cooking Note
              </Text>
              <Text style={{ fontSize: 13, fontWeight: '700', color: '#78350f' }}>
                {notesText}
              </Text>
            </View>
          );
        })()}

        {/* Staff & Lifecycle Status */}
        {(batch.accepted_by || batch.preparing_by || batch.ready_by || batch.served_by || batch.special_instructions?.includes('[CANCELLED]')) ? (
          <View style={{ marginTop: 4, paddingTop: 4, borderTopWidth: 1, borderTopColor: '#f1f5f9' }}>
            {batch.accepted_by ? <Text style={{ fontSize: 11, color: '#059669', fontWeight: '600' }}>Accepted by {batch.accepted_by}</Text> : null}
            {batch.preparing_by ? <Text style={{ fontSize: 11, color: '#d97706', fontWeight: '600' }}>Cooking by {batch.preparing_by}</Text> : null}
            {batch.ready_by ? <Text style={{ fontSize: 11, color: '#2563eb', fontWeight: '600' }}>Ready by {batch.ready_by}</Text> : null}
            {batch.served_by ? <Text style={{ fontSize: 11, color: '#475569', fontWeight: '600' }}>Served by {batch.served_by}</Text> : null}
            {batch.special_instructions?.includes('[CANCELLED]') ? <Text style={{ fontSize: 11, color: '#ef4444', fontWeight: '600' }}>Cancelled</Text> : null}
          </View>
        ) : null}

        {/* Action Buttons */}
        <View style={styles.actionRow}>
          {(batch.status === 'new' || batch.status === 'pending') && (
            <>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: '#ef4444', flex: 1, marginRight: 8 }]}
                disabled={isBusy}
                onPress={() => { setCancelTarget(batch); setShowCancelModal(true); }}
              >
                <Text style={styles.btnText}>Decline</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.btn, { backgroundColor: '#059669', flex: 2 }]}
                disabled={isBusy}
                onPress={() => updateBatchStatus(batch, 'accepted')}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <Ionicons name="checkmark-circle-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
                    <Text style={styles.btnText}>Accept Order</Text>
                  </>
                )}
              </TouchableOpacity>
            </>
          )}

          {batch.status === 'accepted' && (
            <>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: '#f1f5f9', flex: 0.45, marginRight: 8 }]}
                onPress={() => {
                  const ord = batch.orders || {};
                  printMobileKotTicket({
                    restaurantName: profile?.restaurants?.name || 'Kitchen',
                    formattedOrderId: getFormattedOrderId({ ...ord, id: batch.order_id, created_at: batch.created_at }, profile?.restaurants?.name || '', []),
                    kotNumber: ord.kot_number,
                    batchNumber: batch.batch_number || 1,
                    orderTypeLabel: ord.order_type === 'takeaway' ? 'TAKEAWAY' : (ord.order_type === 'delivery' ? 'DELIVERY' : 'DINE-IN'),
                    tableLabel: ord.table_name || batch.table_name || 'Table',
                    timestamp: new Date(batch.created_at || Date.now()).toLocaleTimeString(),
                    items: (batch.order_items || []).map((it) => ({
                      name: it.menu_item_name || it.name || 'Item',
                      quantity: it.quantity || 1,
                      notes: it.notes,
                    })),
                    cookingNotes: batch.special_instructions || ord.special_instructions || '',
                  });
                }}
              >
                <Ionicons name="print-outline" size={16} color="#0f172a" style={{ marginRight: 4 }} />
                <Text style={[styles.btnText, { color: '#0f172a' }]}>KOT</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: COLORS.primary, flex: 1 }]}
                disabled={isBusy}
                onPress={() => updateBatchStatus(batch, 'preparing')}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <Ionicons name="restaurant-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
                    <Text style={styles.btnText}>Start Cooking</Text>
                  </>
                )}
              </TouchableOpacity>
            </>
          )}

          {batch.status === 'preparing' && (
            <TouchableOpacity
              style={[styles.btn, { backgroundColor: '#22c55e', flex: 1 }]}
              disabled={isBusy}
              onPress={() => updateBatchStatus(batch, 'ready')}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="checkmark-done-circle-outline" size={18} color="#fff" style={{ marginRight: 6 }} />
                  <Text style={styles.btnText}>Mark Ready</Text>
                </>
              )}
            </TouchableOpacity>
          )}

          {batch.status === 'ready' && (
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={[styles.waitingNotice, { flex: 1 }]}>
                <Ionicons name="checkmark-circle" size={16} color="#22c55e" style={{ marginRight: 4 }} />
                <Text style={styles.waitingText} numberOfLines={1}>Ready for Pickup</Text>
              </View>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: '#059669', paddingHorizontal: 12, minWidth: 110 }]}
                disabled={isBusy}
                onPress={() => updateBatchStatus(batch, 'served')}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <Ionicons name="hand-right-outline" size={16} color="#fff" style={{ marginRight: 4 }} />
                    <Text style={styles.btnText}>Hand Over</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    );
  }, [actionLoading, activeTab, updateBatchStatus, getDishRatingInfo]);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Kitchen Display</Text>
          <Text style={styles.subtitle}>{totalActive} active {totalActive === 1 ? 'order' : 'orders'}</Text>
        </View>

        <TouchableOpacity
          style={[styles.bellBtn, bellOn ? styles.bellBtnOn : styles.bellBtnOff, { marginRight: 8 }]}
          onPress={async () => {
            const nextVal = !bellOn;
            setBellOn(nextVal);
            await setAlarmMuted(!nextVal);
            if (!nextVal) {
              stopAllAlarms();
              stopAlarm('new_order');
            }
          }}
        >
          <Ionicons
            name={bellOn ? 'notifications' : 'notifications-off-outline'}
            size={20}
            color={bellOn ? '#ffffff' : '#64748b'}
          />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.bellBtn, { backgroundColor: '#fee2e2' }]}
          onPress={async () => {
            stopAllAlarms();
            if (profile?.id) await unregisterPushToken(profile.id);
            await AsyncStorage.removeItem('@smartdine_auth_profile').catch(() => {});
                await supabase.auth.signOut().catch(() => {});
            navigation.replace('Login');
          }}
        >
          <Ionicons name="log-out-outline" size={20} color="#ef4444" />
        </TouchableOpacity>
      </View>

      {/* Offline Connectivity Banner */}
      {isOffline && (
        <View style={styles.offlineBanner}>
          <Ionicons name="wifi-outline" size={16} color="#ffffff" style={{ marginRight: 8 }} />
          <Text style={styles.offlineBannerText}>
            Offline mode — Changes will auto-sync on reconnect {pendingQueue.length > 0 ? `(${pendingQueue.length} pending)` : ''}
          </Text>
        </View>
      )}

      {/* New Order Alert Banner */}
      {hasNewOrder && (
        <Animated.View style={[styles.alertBanner, { transform: [{ scale: pulseAnim }] }]}>
          <Ionicons name="alert-circle" size={20} color="#ffffff" style={{ marginRight: 8 }} />
          <Text style={styles.alertBannerText}>NEW ORDER RECEIVED - Action Required!</Text>
        </Animated.View>
      )}

      {/* Top Segmented Tab Slider */}
      <View style={styles.tabSliderContainer}>
        <TouchableOpacity
          style={[styles.tabSliderBtn, activeTab === 'new' && styles.tabBtnNewActive]}
          onPress={() => setActiveTab('new')}
        >
          <Text style={[styles.tabSliderText, activeTab === 'new' && styles.tabTextActive]}>
            New ({newOrders.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabSliderBtn, activeTab === 'preparing' && styles.tabBtnPrepActive]}
          onPress={() => setActiveTab('preparing')}
        >
          <Text style={[styles.tabSliderText, activeTab === 'preparing' && styles.tabTextActive]}>
            Preparing ({preparingOrders.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabSliderBtn, activeTab === 'ready' && styles.tabBtnReadyActive]}
          onPress={() => setActiveTab('ready')}
        >
          <Text style={[styles.tabSliderText, activeTab === 'ready' && styles.tabTextActive]}>
            Ready ({readyOrders.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Main Order List */}
      {loading && !refreshing ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : !restaurantId ? (
        <View style={styles.center}>
          <Ionicons name="flame-outline" size={54} color="#cbd5e1" style={{ marginBottom: 16 }} />
          <Text style={[styles.emptyTitle, { textAlign: 'center', paddingHorizontal: 32 }]}>
            Restaurant Not Linked
          </Text>
          <Text style={[styles.emptySubtitle, { textAlign: 'center', paddingHorizontal: 32, marginTop: 8 }]}>
            Your kitchen account is not linked to a restaurant.{`\n`}Contact your restaurant owner to link your account.
          </Text>
        </View>
      ) : (
        <FlatList
          data={activeBatches}
          keyExtractor={item => item.id}
          renderItem={renderBatchCard}
          contentContainerStyle={styles.listContent}
          initialNumToRender={8}
          maxToRenderPerBatch={10}
          windowSize={5}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadOrders(); }} />
          }
          ListFooterComponent={
            activeTab === 'new' && (queuedNewCount > 0 || (showAllNewQueue && normalNewOrders.length > KDS_NEW_VISIBLE_LIMIT)) ? (
              <TouchableOpacity
                style={styles.queueBannerBtn}
                onPress={() => setShowAllNewQueue(prev => !prev)}
                activeOpacity={0.8}
              >
                <Text style={styles.queueBannerText}>
                  {showAllNewQueue
                    ? `Showing all ${newOrders.length} incoming orders`
                    : `+${queuedNewCount} more waiting in queue`}
                </Text>
                <Text style={styles.queueBannerAction}>
                  {showAllNewQueue ? `Show Top ${KDS_NEW_VISIBLE_LIMIT}` : 'View Queue'}
                </Text>
              </TouchableOpacity>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="flame-outline" size={54} color="#cbd5e1" style={{ marginBottom: 12 }} />
              <Text style={styles.emptyTitle}>
                {activeTab === 'new' ? t('allCaughtUp') : activeTab === 'preparing' ? t('kitchenClear') : t('allPickedUp')}
              </Text>
            </View>
          }
        />
      )}

      {/* Cancel/Decline Modal */}
      <Modal
        visible={showCancelModal}
        animationType="fade"
        transparent
        onRequestClose={() => setShowCancelModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Decline Order Batch</Text>
            <Text style={{ fontSize: 13, color: '#64748b', marginBottom: 12 }}>Select a reason for declining:</Text>

            {CANCEL_REASONS.map(r => (
              <TouchableOpacity
                key={r}
                style={[styles.reasonOption, cancelReason === r && styles.reasonOptionSelected]}
                onPress={() => {
                  setCancelReason(r);
                  cancelBatch(cancelTarget, r);
                }}
              >
                <Ionicons
                  name={cancelReason === r ? 'radio-button-on' : 'radio-button-off'}
                  size={18}
                  color={cancelReason === r ? COLORS.primary : '#94a3b8'}
                  style={{ marginRight: 10 }}
                />
                <Text style={[styles.reasonText, cancelReason === r && { color: COLORS.primary, fontWeight: '700' }]}>{r}</Text>
              </TouchableOpacity>
            ))}

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 16 }}>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: '#f1f5f9' }]}
                onPress={() => setShowCancelModal(false)}
              >
                <Text style={{ color: '#64748b', fontWeight: '600' }}>Back</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  {
                    backgroundColor: !cancelReason ? '#cbd5e1' : '#ef4444',
                    marginLeft: 10,
                    opacity: !cancelReason ? 0.6 : 1
                  }
                ]}
                disabled={!cancelReason}
                onPress={() => cancelBatch(cancelTarget, cancelReason)}
              >
                <Text style={{ color: '#ffffff', fontWeight: '700' }}>Confirm Decline</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  title: { fontSize: 24, fontWeight: '700', color: '#0f172a' },
  subtitle: { fontSize: 12, color: '#64748b', marginTop: 2 },
  bellBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  bellBtnOn: { backgroundColor: COLORS.primary },
  bellBtnOff: { backgroundColor: '#f1f5f9' },
  offlineBanner: {
    backgroundColor: '#3b82f6',
    paddingVertical: 8,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justify: 'center',
  },
  offlineBannerText: { color: '#ffffff', fontWeight: '600', fontSize: 12 },
  alertBanner: {
    backgroundColor: '#ef4444',
    paddingVertical: 10,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justify: 'center',
  },
  alertBannerText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  tabSliderContainer: {
    flexDirection: 'row',
    backgroundColor: '#ffffff',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  tabSliderBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
    marginHorizontal: 4,
  },
  tabBtnNewActive: { backgroundColor: '#ef4444' },
  tabBtnPrepActive: { backgroundColor: '#3b82f6' },
  tabBtnReadyActive: { backgroundColor: '#22c55e' },
  tabSliderText: { fontSize: 13, fontWeight: '600', color: '#64748b' },
  tabTextActive: { color: '#ffffff', fontWeight: '700' },
  listContent: { padding: 16 },
  batchCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    elevation: 1,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  urgentBatchCard: {
    borderColor: '#e11d48',
    borderLeftWidth: 5,
    backgroundColor: '#fff1f2',
  },
  urgentBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#e11d48',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    marginBottom: 8,
  },
  urgentBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  queueBannerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#818cf8',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 18,
  },
  queueBannerText: { fontSize: 12, fontWeight: '700', color: '#334155', flex: 1 },
  queueBannerAction: { fontSize: 12, fontWeight: '800', color: '#4f46e5', marginLeft: 8 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  cardTableName: { fontSize: 18, fontWeight: '700', color: '#0f172a' },
  cardHeaderRight: { flexDirection: 'row', alignItems: 'center' },
  timeAgo: { fontSize: 12, color: '#94a3b8' },
  itemsContainer: { marginBottom: 14 },
  itemRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  vegDot: { width: 8, height: 8, borderRadius: 4, marginRight: 8 },
  itemQty: { fontSize: 15, fontWeight: '700', color: '#0f172a', width: 28 },
  itemName: { fontSize: 15, fontWeight: '600', color: '#1e293b', flex: 1 },
  itemNotes: { fontSize: 12, color: '#f59e0b', fontStyle: 'italic', marginLeft: 6 },
  staffTag: { fontSize: 11, color: '#64748b', fontStyle: 'italic', marginBottom: 12 },
  actionRow: { flexDirection: 'row', alignItems: 'center' },
  btn: { paddingVertical: 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
  waitingNotice: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 8, backgroundColor: '#f0fdf4', borderRadius: 12 },
  waitingText: { color: '#15803d', fontWeight: '700', fontSize: 13 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyContainer: { alignItems: 'center', justifyContent: 'center', paddingVertical: 80 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: '#0f172a', marginBottom: 4 },
  emptySubtitle: { fontSize: 13, color: '#94a3b8' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.5)', justifyContent: 'center', padding: 20 },
  modalContent: { backgroundColor: '#ffffff', borderRadius: 16, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#0f172a', marginBottom: 4 },
  reasonOption: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  reasonText: { fontSize: 14, color: '#334155' },
  modalBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
});
