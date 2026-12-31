import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useUiLanguage } from '../lib/uiCopy';
import {
  Animated, View, Text, StyleSheet, FlatList, TouchableOpacity,
  ActivityIndicator, RefreshControl, Platform, Vibration, Alert,
  Modal, TextInput, KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { fetchWithAuth } from '../lib/apiClient';
import { startAlarm, stopAlarm, stopAllAlarms } from '../lib/alarmManager';
import { sendLocalNotification, unregisterPushToken } from '../lib/notifications';
import { COLORS, FONTS, RADIUS, SHADOWS, timeAgo } from '../lib/theme';
import { mobileCache } from '../lib/mobileCache';
import { formatCustomerRequestDisplay } from '../lib/orderUtils';

import { getAssignedTableIdsForWaiter, fetchTableAssignments } from '../lib/tableAssignments';
import { usePendingOrdersCount } from '../lib/usePendingOrdersCount';

const PENDING_CALLS_STORAGE_KEY = '@smartdine_waiter_pending_calls';
const WAITER_DONE_NOTE_PRESETS = ['Served water', 'Delivered cutlery', 'Bill brought', 'Cleared table', 'Guest assisted'];

export default function WaiterCallsScreen({ route }) {
  const { t } = useUiLanguage();
  const navigation = useNavigation();
  const profile = route?.params?.profile ?? {};
  const [restaurantId, setRestaurantId] = useState(
    profile?.restaurant_id || profile?.restaurants?.id || null
  );

  const [assignedTableIds, setAssignedTableIds] = useState([]);
  const [assignedTableNames, setAssignedTableNames] = useState([]);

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
          console.log('[WaiterCalls] fetch restaurant_id error:', e?.message);
        }
      }
    }
    fetchMissingRestaurantId();
  }, [restaurantId]);

  const cachedCalls = restaurantId ? mobileCache.get(`waiter_calls_${restaurantId}`) : null;
  const [tabFilter, setTabFilter] = useState('pending'); // 'pending' | 'accepted' | 'completed' | 'all'
  const [calls, setCalls] = useState(() => cachedCalls || []);
  const [loading, setLoading] = useState(() => !cachedCalls);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState({});
  const [isOffline, setIsOffline] = useState(false);
  const [pendingQueue, setPendingQueue] = useState([]);
  const [resolveTargetCall, setResolveTargetCall] = useState(null);
  const [resolveNote, setResolveNote] = useState('');
  const [resolveSubmitting, setResolveSubmitting] = useState(false);

  const knownCallIds = useRef(new Set());
  const isInitialLoadDone = useRef(false);
  const blinkAnim = useRef(new Animated.Value(1)).current;
  const { readyCount } = usePendingOrdersCount(restaurantId);
  const pendingCallsLocalCount = calls.filter(c => c.status === 'pending').length;

  const savePendingQueue = useCallback(async (queue) => {
    setPendingQueue(queue);
    try {
      await AsyncStorage.setItem(PENDING_CALLS_STORAGE_KEY, JSON.stringify(queue));
    } catch (e) {
      console.log('[WaiterCalls] Save pending queue error:', e?.message);
    }
  }, []);

  // Load table assignments for this waiter
  const loadAssignedTables = useCallback(async () => {
    if (!restaurantId || !profile?.id) return;
    try {
      const assignments = await fetchTableAssignments(restaurantId);
      const myAssigns = (assignments || []).filter(a => a.waiter_id === profile.id && a.active !== false);
      const ids = myAssigns.map(a => a.table_id);
      const names = myAssigns.map(a => a.table_name || 'Table');
      setAssignedTableIds(ids);
      setAssignedTableNames(names);
    } catch (e) {
      console.log('[WaiterCalls] loadAssignedTables error:', e?.message);
    }
  }, [restaurantId, profile?.id]);

  useEffect(() => {
    loadAssignedTables();
  }, [loadAssignedTables]);

  useEffect(() => {
    if (readyCount <= 0 && pendingCallsLocalCount <= 0) {
      blinkAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(blinkAnim, { toValue: 0.3, duration: 500, useNativeDriver: true }),
        Animated.timing(blinkAnim, { toValue: 1, duration: 500, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [readyCount, pendingCallsLocalCount, blinkAnim]);

  const loadCalls = useCallback(async () => {
    if (!restaurantId) { setLoading(false); setRefreshing(false); return; }
    try {
      let allCalls = null;
      try {
        const res = await fetchWithAuth(
          `/api/staff/customer-requests?restaurantId=${encodeURIComponent(restaurantId)}&includeCompleted=1`
        );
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
          .order('created_at', { ascending: false })
          .limit(100);

        if (error) {
          console.log('[WaiterCalls] fetch error:', error.message);
          setIsOffline(true);
          return;
        }
        allCalls = data || [];
      }

      setIsOffline(false);

      // Filter by table assignments if assigned
      if (profile?.role === 'waiter' && assignedTableIds.length > 0) {
        allCalls = allCalls.filter(c => !c.table_id || assignedTableIds.includes(c.table_id));
      }

      mobileCache.set(`waiter_calls_${restaurantId}`, allCalls);
      setCalls(allCalls);

      // Trigger alarm for pending calls scoped to this waiter
      const pendingCalls = allCalls.filter(c => c.status === 'pending');
      let hasNew = false;
      pendingCalls.forEach(c => {
        if (!knownCallIds.current.has(c.id)) {
          knownCallIds.current.add(c.id);
          if (isInitialLoadDone.current) {
            hasNew = true;
          }
        }
      });
      isInitialLoadDone.current = true;
      if (hasNew) {
        const latest = formatCustomerRequestDisplay(pendingCalls[0]);
        startAlarm(
          'waiter_call',
          latest.isBill ? 'Bill Request' : 'Customer Call',
          `${latest.cleanTableName}: ${latest.requestLabel}`
        );
        Vibration.vibrate([0, 400, 200, 400]);
      }
      if (pendingCalls.length === 0) {
        stopAlarm('waiter_call');
        Vibration.cancel();
      }
    } catch (e) {
      console.log('[WaiterCalls] load error:', e?.message);
      setIsOffline(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [restaurantId, assignedTableIds, profile?.role]);

  // Flush pending queue when online
  const flushPendingQueue = useCallback(async () => {
    if (pendingQueue.length === 0) return;
    console.log(`[WaiterCalls] Retrying ${pendingQueue.length} queued offline actions...`);
    const remaining = [];
    for (const item of pendingQueue) {
      try {
        const res = await fetchWithAuth('/api/staff/customer-requests', {
          method: 'POST',
          body: JSON.stringify({
            restaurantId,
            requestId: item.callId,
            action: item.status === 'accepted' ? 'accept' : 'complete',
            waiterName: profile?.full_name || 'Waiter',
            ...(item.resolutionNote ? { resolutionNote: item.resolutionNote } : {}),
          }),
        });
        if (!res.ok) throw new Error('Retry failed');
      } catch (err) {
        console.log('[WaiterCalls] Failed retrying pending action:', err?.message);
        remaining.push(item);
      }
    }
    await savePendingQueue(remaining);
    await loadCalls();
  }, [pendingQueue, loadCalls, restaurantId, profile?.full_name]);

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(PENDING_CALLS_STORAGE_KEY)
      .then((stored) => {
        if (!mounted || !stored) return;
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) setPendingQueue(parsed);
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!isOffline && pendingQueue.length > 0) {
      flushPendingQueue();
    }
  }, [isOffline, pendingQueue, flushPendingQueue]);

  useEffect(() => {
    loadCalls();

    if (!restaurantId) return;
    const sub = supabase.channel(`waiter-calls-realtime-${restaurantId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public',
        table: 'customer_requests',
        filter: `restaurant_id=eq.${restaurantId}`,
      }, loadCalls)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public',
        table: 'restaurants',
        filter: `id=eq.${restaurantId}`,
      }, loadCalls)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setIsOffline(false);
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setIsOffline(true);
        }
      });

    const poll = setInterval(loadCalls, 30000);
    return () => {
      stopAllAlarms();
      Vibration.cancel();
      supabase.removeChannel(sub);
      clearInterval(poll);
    };
  }, [restaurantId, loadCalls]);

  async function updateCallStatus(callId, targetStatus, resolutionNote = '') {
    // Instantly stop alarm & vibration
    stopAlarm('waiter_call');
    Vibration.cancel();

    const waiterName = profile?.full_name || 'Waiter';
    const cleanNote = typeof resolutionNote === 'string' ? resolutionNote.trim().slice(0, 200) : '';
    // Optimistic UI update immediately
    setCalls(prev =>
      prev.map(c =>
        c.id === callId
          ? {
              ...c,
              status: targetStatus,
              ...(targetStatus === 'accepted' ? { accepted_by: waiterName } : {}),
              ...(targetStatus === 'completed' && cleanNote ? { resolution_note: cleanNote, resolved_by: waiterName } : {}),
            }
          : c
      )
    );
    if (targetStatus === 'accepted') setTabFilter('accepted');
    if (targetStatus === 'completed') setTabFilter('completed');
    setActionLoading(p => ({ ...p, [callId]: true }));
    try {
      const res = await fetchWithAuth('/api/staff/customer-requests', {
        method: 'POST',
        body: JSON.stringify({
          restaurantId,
          requestId: callId,
          action: targetStatus === 'accepted' ? 'accept' : 'complete',
          waiterName,
          ...(targetStatus === 'completed' && cleanNote ? { resolutionNote: cleanNote } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to update customer call');
      }
      setIsOffline(false);
      await loadCalls();
    } catch (e) {
      console.log('[WaiterCalls] Update call status error (queueing for retry):', e?.message);
      setIsOffline(true);
      const actionItem = {
        type: 'update_call',
        callId,
        status: targetStatus,
        ...(cleanNote ? { resolutionNote: cleanNote } : {}),
        timestamp: Date.now(),
      };
      await savePendingQueue([...pendingQueue, actionItem]);
    } finally {
      setActionLoading(p => ({ ...p, [callId]: false }));
    }
  }

  const openResolveModal = (callItem) => {
    setResolveNote('');
    setResolveTargetCall(callItem);
  };
  const confirmResolveCall = async () => {
    if (!resolveTargetCall || resolveSubmitting) return;
    setResolveSubmitting(true);
    try {
      await updateCallStatus(resolveTargetCall.id, 'completed', resolveNote);
      setResolveTargetCall(null);
      setResolveNote('');
    } finally {
      setResolveSubmitting(false);
    }
  };
  const acceptCall = (callId) => updateCallStatus(callId, 'accepted');

  const pendingCount = calls.filter(c => c.status === 'pending').length;
  const acceptedCount = calls.filter(c => c.status === 'accepted').length;

  const filteredCalls = calls.filter(c => {
    if (tabFilter === 'pending') return c.status === 'pending';
    if (tabFilter === 'accepted') return c.status === 'accepted';
    if (tabFilter === 'completed') return c.status === 'completed';
    return true;
  });

  const renderCallCard = useCallback(({ item }) => {
    const isBusy = actionLoading[item.id];
    const reqInfo = formatCustomerRequestDisplay(item);
    const isBill = reqInfo.isBill;

    return (
      <View style={styles.callCard}>
        <View style={styles.cardMain}>
          <View style={[styles.iconBg, { backgroundColor: isBill ? '#fef3c7' : COLORS.primaryLight }]}>
            <Ionicons
              name={isBill ? 'card-outline' : 'notifications-outline'}
              size={22}
              color={isBill ? '#b45309' : COLORS.primary}
            />
          </View>

          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.tableName}>
              {reqInfo.cleanTableName}
            </Text>

            <Text style={[styles.requestTypeText, isBill && { color: '#b45309', fontWeight: '700' }]}>
              {reqInfo.requestLabel}
            </Text>

            <Text style={styles.timeAgo}>{timeAgo(item.created_at)}</Text>
            {item.resolution_note ? (
              <Text style={styles.resolutionNoteText}>Note: {item.resolution_note}</Text>
            ) : null}
          </View>
        </View>

        {/* Actions */}
        <View style={styles.actionRow}>
          {item.status === 'pending' && (
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: '#4f46e5', flex: 1 }]}
              disabled={isBusy}
              onPress={() => acceptCall(item.id)}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="checkmark-outline" size={17} color="#fff" style={{ marginRight: 5 }} />
                  <Text style={styles.actionBtnText}>Accept</Text>
                </>
              )}
            </TouchableOpacity>
          )}

          {item.status === 'accepted' && (
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: COLORS.primary, flex: 1 }]}
              disabled={isBusy}
              onPress={() => openResolveModal(item)}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="checkmark-done" size={16} color="#fff" style={{ marginRight: 5 }} />
                  <Text style={styles.actionBtnText}>Mark Done</Text>
                </>
              )}
            </TouchableOpacity>
          )}

          {item.status === 'completed' && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Ionicons name="checkmark-circle" size={16} color="#16a34a" />
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#15803d' }}>Resolved</Text>
            </View>
          )}
        </View>
      </View>
    );
  }, [actionLoading]);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Guest Calls</Text>
          <Text style={styles.subtitle}>{pendingCount} pending customer requests</Text>
        </View>

        {pendingCount > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginRight: 8 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#dc2626' }} />
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#dc2626' }}>{pendingCount} new</Text>
          </View>
        )}

        <TouchableOpacity
          style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#fee2e2', alignItems: 'center', justifyContent: 'center' }}
          onPress={async () => {
            stopAllAlarms();
            if (profile?.id) await unregisterPushToken(profile.id);
            await AsyncStorage.removeItem('@smartdine_auth_profile').catch(() => {});
                await supabase.auth.signOut().catch(() => {});
            navigation.replace('Login');
          }}
        >
          <Ionicons name="log-out-outline" size={18} color="#ef4444" />
        </TouchableOpacity>
      </View>

      {/* Live Alert Reason Strip: Clearly separates Guest Call vs Food Ready */}
      {(pendingCount > 0 || readyCount > 0) && (
        <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#f8fafc', borderBottomWidth: 1, borderBottomColor: '#e2e8f0' }}>
          {pendingCount > 0 && (
            <TouchableOpacity
              onPress={() => setTabFilter('pending')}
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff1f2', borderWidth: 1, borderColor: '#fda4af', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 }}
            >
              <Animated.View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: '#e11d48', opacity: blinkAnim }} />
              <Text style={{ fontSize: 11, fontWeight: '800', color: '#9f1239' }} numberOfLines={1}>
                GUEST CALL ({pendingCount})
              </Text>
            </TouchableOpacity>
          )}
          {readyCount > 0 && (
            <TouchableOpacity
              onPress={() => navigation.navigate('Delivery')}
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#6ee7b7', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 }}
            >
              <Animated.View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: '#059669', opacity: blinkAnim }} />
              <Text style={{ fontSize: 11, fontWeight: '800', color: '#065f46' }} numberOfLines={1}>
                FOOD READY ({readyCount})
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* My Assigned Tables Banner */}
      <View style={styles.assignedTablesBar}>
        <View style={styles.assignedTablesLeft}>
          <Ionicons name="restaurant-outline" size={16} color="#047857" style={{ marginRight: 6 }} />
          <Text style={styles.assignedTablesLabel}>My Assigned Tables:</Text>
        </View>
        <Text style={styles.assignedTablesList} numberOfLines={1}>
          {assignedTableNames.length > 0 ? assignedTableNames.join(', ') : 'All Tables (Unrestricted)'}
        </Text>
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

      {/* Tabs */}
      <View style={styles.tabsContainer}>
        <TouchableOpacity
          style={[styles.tabBtn, tabFilter === 'pending' && styles.tabBtnActive]}
          onPress={() => setTabFilter('pending')}
        >
          <Text style={[styles.tabText, tabFilter === 'pending' && styles.tabTextActive]}>
            Pending ({pendingCount})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, tabFilter === 'accepted' && styles.tabBtnActive]}
          onPress={() => setTabFilter('accepted')}
        >
          <Text style={[styles.tabText, tabFilter === 'accepted' && styles.tabTextActive]}>
            Accepted ({acceptedCount})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, tabFilter === 'completed' && styles.tabBtnActive]}
          onPress={() => setTabFilter('completed')}
        >
          <Text style={[styles.tabText, tabFilter === 'completed' && styles.tabTextActive]}>
            Done
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, tabFilter === 'all' && styles.tabBtnActive]}
          onPress={() => setTabFilter('all')}
        >
          <Text style={[styles.tabText, tabFilter === 'all' && styles.tabTextActive]}>
            All
          </Text>
        </TouchableOpacity>
      </View>

      {/* Calls List */}
      {loading && !refreshing ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : (
        <FlatList
          data={filteredCalls}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listContent}
          initialNumToRender={8}
          maxToRenderPerBatch={10}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadCalls(); }} />
          }
          renderItem={renderCallCard}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="checkmark-circle-outline" size={48} color="#cbd5e1" style={{ marginBottom: 12 }} />
              <Text style={styles.emptyText}>{t('allClear')}</Text>
            </View>
          }
        />
      )}

      {/* Optional Waiter Note Modal before Mark Done */}
      <Modal
        visible={Boolean(resolveTargetCall)}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!resolveSubmitting) setResolveTargetCall(null); }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Mark Call Done</Text>
            <Text style={styles.modalSub}>
              Optional note for {resolveTargetCall ? formatCustomerRequestDisplay(resolveTargetCall).cleanTableName : 'this table'}:
            </Text>

            <View style={styles.presetWrap}>
              {WAITER_DONE_NOTE_PRESETS.map((preset) => (
                <TouchableOpacity
                  key={preset}
                  style={[styles.presetChip, resolveNote === preset && styles.presetChipActive]}
                  onPress={() => setResolveNote(preset)}
                >
                  <Text style={[styles.presetChipText, resolveNote === preset && styles.presetChipTextActive]}>
                    {preset}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={styles.noteInput}
              multiline
              maxLength={200}
              value={resolveNote}
              onChangeText={setResolveNote}
              placeholder="Write optional note (e.g. Sent extra napkins)..."
              placeholderTextColor="#94a3b8"
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                disabled={resolveSubmitting}
                onPress={() => setResolveTargetCall(null)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalDoneBtn, resolveSubmitting && { opacity: 0.6 }]}
                disabled={resolveSubmitting}
                onPress={confirmResolveCall}
              >
                {resolveSubmitting ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.modalDoneText}>Confirm Done</Text>
                )}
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
  alertBadge: { backgroundColor: '#ea580c', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  alertBadgeText: { color: '#ffffff', fontWeight: '700', fontSize: 12 },
  offlineBanner: {
    backgroundColor: '#3b82f6',
    paddingVertical: 8,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineBannerText: { color: '#ffffff', fontWeight: '600', fontSize: 12 },
  tabsContainer: {
    flexDirection: 'row',
    backgroundColor: '#ffffff',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
    marginHorizontal: 3,
  },
  tabBtnActive: { backgroundColor: COLORS.primary },
  tabText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  tabTextActive: { color: '#ffffff', fontWeight: '700' },
  listContent: { padding: 16 },
  callCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 6,
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  cardMain: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  iconBg: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  tableName: { fontSize: 17, fontWeight: '700', color: '#0f172a' },
  requestTypeText: { fontSize: 13, color: '#475569', marginVertical: 2 },
  timeAgo: { fontSize: 12, color: '#94a3b8' },
  resolutionNoteText: { fontSize: 12, color: '#334155', fontWeight: '600', marginTop: 4 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: 20 },
  modalCard: { backgroundColor: '#ffffff', borderRadius: 16, padding: 18 },
  modalTitle: { fontSize: 17, fontWeight: '700', color: '#0f172a' },
  modalSub: { fontSize: 12, color: '#64748b', marginTop: 4, marginBottom: 12 },
  presetWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  presetChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#e2e8f0' },
  presetChipActive: { backgroundColor: '#0f172a', borderColor: '#0f172a' },
  presetChipText: { fontSize: 11, fontWeight: '600', color: '#334155' },
  presetChipTextActive: { color: '#ffffff' },
  noteInput: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, padding: 10, minHeight: 64, fontSize: 13, color: '#0f172a', textAlignVertical: 'top', marginBottom: 14 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  modalCancelBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, backgroundColor: '#f1f5f9' },
  modalCancelText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  modalDoneBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: COLORS.primary, minWidth: 110, alignItems: 'center' },
  modalDoneText: { fontSize: 13, fontWeight: '700', color: '#ffffff' },
  actionRow: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
  actionBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  resolvedBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#f0fdf4', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  resolvedBadgeText: { color: '#15803d', fontWeight: '700', fontSize: 12 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyContainer: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60 },
  emptyText: { fontSize: 14, color: '#94a3b8', fontWeight: '600' },
});
