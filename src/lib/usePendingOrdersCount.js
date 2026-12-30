import { useState, useEffect, useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import { supabase } from './supabase';

const ACTIVE_STATUSES = ['new', 'accepted', 'preparing', 'ready'];
let _pendingChannelSeq = 0;

function isAggregatorLike(row) {
  const blob = `${row?.takeaway_notes || ''} ${row?.special_instructions || ''}`.toUpperCase();
  return blob.includes('[SWIGGY]') || blob.includes('[ZOMATO]') || blob.includes('[AGGREGATOR:');
}

/**
 * Live pending order count shared across all mobile tab navigators.
 * Excludes Swiggy/Zomato silent sales entries and updates via Supabase realtime + foreground refresh.
 */
export function usePendingOrdersCount(restaurantId) {
  const [counts, setCounts] = useState({
    newCount: 0,
    readyCount: 0,
    activeCount: 0,
    pendingCallsCount: 0,
  });
  const timerRef = useRef(null);

  const fetchCounts = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const [ordersRes, callsRes] = await Promise.all([
        supabase
          .from('orders')
          .select('id, status, takeaway_notes, special_instructions')
          .eq('restaurant_id', restaurantId)
          .in('status', ACTIVE_STATUSES)
          .gte('created_at', sinceIso)
          .limit(200),
        supabase
          .from('customer_requests')
          .select('id')
          .eq('restaurant_id', restaurantId)
          .eq('status', 'pending')
          .limit(50),
      ]);
      if (ordersRes.error || !Array.isArray(ordersRes.data)) return;
      const liveRows = ordersRes.data.filter((r) => !isAggregatorLike(r));
      const newCount = liveRows.filter((r) => r.status === 'new').length;
      const readyCount = liveRows.filter((r) => r.status === 'ready').length;
      const pendingCallsCount = !callsRes.error && Array.isArray(callsRes.data) ? callsRes.data.length : 0;
      setCounts({ newCount, readyCount, activeCount: liveRows.length, pendingCallsCount });
    } catch {}
  }, [restaurantId]);

  const scheduleFetch = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      void fetchCounts();
    }, 350);
  }, [fetchCounts]);

  useEffect(() => {
    if (!restaurantId) return;
    void fetchCounts();

    let channel = null;
    try {
      const channelName = `mobile_pending_count_${restaurantId}_${++_pendingChannelSeq}`;
      channel = supabase
        .channel(channelName)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantId}` },
          scheduleFetch
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'customer_requests', filter: `restaurant_id=eq.${restaurantId}` },
          scheduleFetch
        )
        .on('broadcast', { event: 'new-order' }, scheduleFetch)
        .on('broadcast', { event: 'order-status-updated' }, scheduleFetch)
        .subscribe();
    } catch {}

    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void fetchCounts();
    });

    const interval = setInterval(() => {
      void fetchCounts();
    }, 25000);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      clearInterval(interval);
      appSub?.remove?.();
      if (channel) {
        try { supabase.removeChannel(channel); } catch {}
      }
    };
  }, [restaurantId, fetchCounts, scheduleFetch]);

  return counts;
}
