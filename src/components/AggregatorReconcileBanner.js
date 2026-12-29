import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, TouchableOpacity, Modal, TextInput, StyleSheet, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform, ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fetchWithAuth } from '../lib/apiClient';
import { CONFIG } from '../shared/config';

export default function AggregatorReconcileBanner({ restaurantId, role }) {
  const [openDaily, setOpenDaily] = useState([]);
  const [pendingStockCount, setPendingStockCount] = useState(0);
  const [config, setConfig] = useState(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [appTotal, setAppTotal] = useState('');
  const [appOrders, setAppOrders] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const normalizedRole = String(role || '').toLowerCase();
  const isOwner = normalizedRole === 'owner' || normalizedRole === 'super_admin';
  const canView = isOwner || normalizedRole === 'manager';

  const loadPending = useCallback(async (autoOpen = false) => {
    if (!restaurantId || !canView) return;
    try {
      const base = CONFIG.API_BASE_URL || 'https://www.cleverops.in';
      const res = await fetchWithAuth(
        `${base}/api/staff/aggregator-reconcile?restaurantId=${encodeURIComponent(restaurantId)}`
      );
      if (!res.ok) return;
      const json = await res.json();
      if (!json?.success) return;
      setConfig(json.config || null);
      const list = Array.isArray(json.openDaily) ? json.openDaily : [];
      setOpenDaily(list);
      setPendingStockCount(Number(json.pendingStockCount || 0));
      if (autoOpen && json.config?.reconcile_popup_enabled !== false && list.length > 0 && !minimized) {
        setModalVisible(true);
      }
      if (list.length === 0) setModalVisible(false);
    } catch (_) {}
  }, [restaurantId, canView, minimized]);

  useEffect(() => {
    loadPending(true);
  }, [loadPending]);

  if (!canView) return null;
  const showDaily = openDaily.length > 0 && config?.reconcile_popup_enabled !== false;
  if (!showDaily && pendingStockCount === 0) return null;

  const activeItem = openDaily[0] || null;
  const liveDiff = activeItem && appTotal.trim() !== '' && Number.isFinite(Number(appTotal))
    ? Math.round((Number(activeItem.recorded_gross_total || 0) - Number(appTotal)) * 100) / 100
    : null;

  const handleCloseDay = async () => {
    if (!activeItem) return;
    setSaving(true);
    try {
      const base = CONFIG.API_BASE_URL || 'https://www.cleverops.in';
      const res = await fetchWithAuth(`${base}/api/staff/aggregator-reconcile`, {
        method: 'PATCH',
        body: JSON.stringify({
          restaurantId,
          action: 'close_daily',
          platform: activeItem.platform,
          periodDate: activeItem.period_start,
          appReportedTotal: appTotal.trim() === '' ? null : Number(appTotal),
          appReportedOrders: appOrders.trim() === '' ? null : Number(appOrders),
          notes: notes.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save match.');
      }
      setAppTotal('');
      setAppOrders('');
      setNotes('');
      await loadPending(false);
    } catch (e) {
      Alert.alert('Error', e?.message || 'Could not close check.');
    } finally {
      setSaving(false);
    }
  };

  const handleDisablePopup = () => {
    if (!isOwner || !config) return;
    Alert.alert(
      'Turn Off Reminders?',
      'Daily Swiggy / Zomato popup reminder will be turned OFF. You can enable it again from Web Settings.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Turn Off',
          style: 'destructive',
          onPress: async () => {
            try {
              const base = CONFIG.API_BASE_URL || 'https://www.cleverops.in';
              await fetchWithAuth(`${base}/api/staff/aggregator-reconcile`, {
                method: 'PATCH',
                body: JSON.stringify({
                  restaurantId,
                  action: 'update_config',
                  config: { ...config, reconcile_popup_enabled: false },
                }),
              });
              setConfig({ ...config, reconcile_popup_enabled: false });
              setModalVisible(false);
            } catch (_) {}
          },
        },
      ]
    );
  };

  return (
    <>
      <View style={styles.banner}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="alert-circle" size={18} color="#ea580c" />
          <Text style={styles.bannerText} numberOfLines={2}>
            {showDaily
              ? `${openDaily.length} Swiggy/Zomato day(s) pending sale match`
              : `${pendingStockCount} Swiggy/Zomato order(s) waiting for restock`}
          </Text>
        </View>
        {showDaily && (
          <TouchableOpacity
            style={styles.bannerBtn}
            onPress={() => {
              setMinimized(false);
              setModalVisible(true);
            }}
          >
            <Text style={styles.bannerBtnText}>Match</Text>
          </TouchableOpacity>
        )}
      </View>

      <Modal
        visible={modalVisible && Boolean(activeItem)}
        animationType="fade"
        transparent
        onRequestClose={() => {
          setMinimized(true);
          setModalVisible(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.overlay}
        >
          <View style={styles.card}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.cardHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View
                  style={[
                    styles.iconBox,
                    { backgroundColor: activeItem?.platform === 'swiggy' ? '#FC8019' : '#E23744' },
                  ]}
                >
                  <Ionicons name="bicycle" size={18} color="#fff" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>
                    {activeItem?.platform === 'swiggy' ? 'Swiggy' : 'Zomato'} Sale Check
                  </Text>
                  <Text style={styles.cardSub}>{activeItem?.period_start}</Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => {
                  setMinimized(true);
                  setModalVisible(false);
                }}
              >
                <Ionicons name="close" size={22} color="#64748b" />
              </TouchableOpacity>
            </View>

            <View style={styles.kpiRow}>
              <View style={styles.kpiBox}>
                <Text style={styles.kpiLabel}>CleverOps</Text>
                <Text style={styles.kpiVal}>₹{Math.round(Number(activeItem?.recorded_gross_total || 0))}</Text>
                <Text style={styles.kpiSub}>{activeItem?.order_count || 0} orders</Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={styles.kpiLabel}>Est. Net</Text>
                <Text style={[styles.kpiVal, { color: '#059669' }]}>
                  ₹{Math.round(Number(activeItem?.expected_net_total || 0))}
                </Text>
                <Text style={styles.kpiSub}>{activeItem?.estimated_deduction_pct || 0}% cut</Text>
              </View>
            </View>

            <View style={styles.inputRow}>
              <TextInput
                style={styles.input}
                placeholder="App Sale ₹"
                placeholderTextColor="#94a3b8"
                keyboardType="numeric"
                value={appTotal}
                onChangeText={setAppTotal}
              />
              <TextInput
                style={styles.input}
                placeholder="App Orders"
                placeholderTextColor="#94a3b8"
                keyboardType="number-pad"
                value={appOrders}
                onChangeText={setAppOrders}
              />
            </View>

            {liveDiff !== null && (
              <View
                style={[
                  styles.diffBox,
                  { backgroundColor: Math.abs(liveDiff) <= 2 ? '#dcfce7' : '#ffe4e6' },
                ]}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '800',
                    color: Math.abs(liveDiff) <= 2 ? '#166534' : '#be123c',
                  }}
                >
                  {Math.abs(liveDiff) <= 2 ? 'Perfect Match' : `Difference: ${liveDiff >= 0 ? '+' : ''}₹${liveDiff}`}
                </Text>
              </View>
            )}

            <TextInput
              style={[styles.input, { flex: 0, width: '100%' }]}
              placeholder="Optional note..."
              placeholderTextColor="#94a3b8"
              value={notes}
              onChangeText={setNotes}
            />

            <View style={styles.btnRow}>
              <TouchableOpacity
                style={styles.laterBtn}
                onPress={() => {
                  setMinimized(true);
                  setModalVisible(false);
                }}
              >
                <Text style={styles.laterText}>Later</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.closeBtn}
                disabled={saving}
                onPress={handleCloseDay}
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.closeBtnText}>Mark Closed</Text>
                )}
              </TouchableOpacity>
            </View>

            {isOwner && (
              <TouchableOpacity style={styles.disableLink} onPress={handleDisablePopup}>
                <Text style={styles.disableLinkText}>Turn off daily popup reminder</Text>
              </TouchableOpacity>
            )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  banner: {
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#fff7ed',
    borderWidth: 1,
    borderColor: '#fdba74',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  bannerText: { flex: 1, fontSize: 12, fontWeight: '800', color: '#9a3412' },
  bannerBtn: { backgroundColor: '#0f172a', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  bannerBtnText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.6)', justifyContent: 'center', padding: 16 },
  card: { backgroundColor: '#fff', borderRadius: 18, padding: 16, gap: 12 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconBox: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontSize: 15, fontWeight: '900', color: '#0f172a' },
  cardSub: { fontSize: 11, color: '#64748b', fontWeight: '600' },
  kpiRow: { flexDirection: 'row', gap: 10 },
  kpiBox: { flex: 1, backgroundColor: '#f8fafc', borderRadius: 12, padding: 10 },
  kpiLabel: { fontSize: 10, fontWeight: '700', color: '#64748b', textTransform: 'uppercase' },
  kpiVal: { fontSize: 18, fontWeight: '900', color: '#0f172a', marginTop: 2 },
  kpiSub: { fontSize: 10, color: '#64748b', marginTop: 2 },
  inputRow: { flexDirection: 'row', gap: 8 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0f172a',
    fontWeight: '700',
  },
  diffBox: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, alignItems: 'center' },
  btnRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  laterBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, backgroundColor: '#f1f5f9' },
  laterText: { fontSize: 13, fontWeight: '700', color: '#475569' },
  closeBtn: { flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: '#059669', alignItems: 'center' },
  closeBtnText: { fontSize: 13, fontWeight: '900', color: '#fff' },
  disableLink: { alignItems: 'center', paddingTop: 4 },
  disableLinkText: { fontSize: 11, fontWeight: '700', color: '#94a3b8' },
});
