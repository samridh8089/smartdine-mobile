import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  FlatList,
  ActivityIndicator,
  Alert,
  StyleSheet,
} from 'react-native';
import { fetchWithAuth } from '../lib/apiClient';
import { convertErpQtySafe, normalizeErpUnit } from '../lib/inventoryErpHelpers';

function getMobileUnitChoices(baseUnit) {
  const u = normalizeErpUnit(baseUnit);
  if (u === 'gram' || u === 'kg' || u === 'mg') return ['kg', 'gram'];
  if (u === 'litre' || u === 'ml') return ['litre', 'ml'];
  if (u === 'piece' || u === 'dozen') return ['piece', 'dozen'];
  return [u];
}

const REASON_OPTIONS = [
  { id: 'unexplained', label: 'Theft / Unknown' },
  { id: 'over_portioning', label: 'Over-Portion' },
  { id: 'spoilage', label: 'Spoilage' },
  { id: 'count_correction', label: 'Count Fix' },
];

export default function StockTakeLeakageView({ restaurantId, onCommitted }) {
  // Hooks strictly at top level
  const [loading, setLoading] = useState(true);
  const [committing, setCommitting] = useState(false);
  const [periodStart, setPeriodStart] = useState('');
  const [rows, setRows] = useState([]);
  const [countedMap, setCountedMap] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [errorMsg, setErrorMsg] = useState(null);

  const loadWorksheet = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchWithAuth(
        `/api/staff/inventory/stock-take?restaurantId=${encodeURIComponent(restaurantId)}`
      );
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json?.error || 'Could not load stock count');
        return;
      }
      setPeriodStart(json.periodStart || '');
      setRows(json.rows || []);
      const init = {};
      for (const r of json.rows || []) {
        init[r.inventoryItemId] = {
          qtyStr: String(r.physicalCountedQty ?? r.currentStock ?? 0),
          inputUnit: normalizeErpUnit(r.unit),
          reason: r.reason || 'unexplained',
        };
      }
      setCountedMap(init);
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to load stock count');
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    loadWorksheet();
  }, [loadWorksheet]);

  const liveRows = useMemo(() => {
    return rows.map((r) => {
      const edit = countedMap[r.inventoryItemId];
      const inputUnit = edit?.inputUnit || normalizeErpUnit(r.unit);
      const rawNum = Math.max(0, Number(edit?.qtyStr ?? r.physicalCountedQty ?? 0));
      const physicalCountedQty = edit ? convertErpQtySafe(rawNum, inputUnit, r.unit).quantity : r.physicalCountedQty;
      const varianceQty = Number((physicalCountedQty - r.expectedClosingQty).toFixed(4));
      const varianceValueInr = Number((varianceQty * r.unitCost).toFixed(2));
      return {
        ...r,
        physicalCountedQty,
        varianceQty,
        varianceValueInr,
        reason: edit?.reason || r.reason || 'unexplained',
      };
    });
  }, [rows, countedMap]);

  const totalLeakage = useMemo(
    () =>
      liveRows.reduce((s, r) => s + (r.varianceValueInr < 0 ? Math.abs(r.varianceValueInr) : 0), 0),
    [liveRows]
  );

  const visibleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return q
      ? liveRows.filter((r) => r.itemName.toLowerCase().includes(q))
      : liveRows;
  }, [liveRows, searchQuery]);

  const handleCommit = async () => {
    if (liveRows.length === 0) return;
    setCommitting(true);
    setErrorMsg(null);
    try {
      const res = await fetchWithAuth('/api/staff/inventory/stock-take', {
        method: 'POST',
        body: JSON.stringify({
          restaurantId,
          periodStart,
          periodEnd: new Date().toISOString(),
          idempotencyKey: `MOB_ST_${Date.now()}`,
          lines: liveRows.map((r) => ({
            inventoryItemId: r.inventoryItemId,
            physicalCountedQty: r.physicalCountedQty,
            reason: r.reason,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || 'Could not save stock count.');
        return;
      }
      Alert.alert(
        'Stock Count Saved',
        `Counted ${json.itemsAudited} items · Short: ₹${Number(json.summary?.totalLeakageCost || 0).toFixed(0)}`
      );
      await loadWorksheet();
      onCommitted?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Could not save count');
    } finally {
      setCommitting(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color="#059669" />
        <Text style={styles.sub}>Calculating expected stock...</Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.kpiCard}>
        <View>
          <Text style={styles.kpiLbl}>STOCK SHORTAGE</Text>
          <Text style={styles.kpiVal}>₹{totalLeakage.toFixed(0)}</Text>
        </View>
        <TouchableOpacity
          style={styles.commitBtn}
          onPress={handleCommit}
          disabled={committing || liveRows.length === 0}
        >
          <Text style={styles.commitTxt}>{committing ? 'Saving...' : 'Save Count'}</Text>
        </TouchableOpacity>
      </View>

      {!!errorMsg && (
        <View style={styles.errBox}>
          <Text style={styles.errTxt}>{errorMsg}</Text>
        </View>
      )}

      <TextInput
        style={styles.search}
        placeholder="Search ingredients..."
        value={searchQuery}
        onChangeText={setSearchQuery}
      />

      <FlatList
        data={visibleRows}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => item.inventoryItemId}
        contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 30, gap: 8 }}
        renderItem={({ item }) => {
          const edit = countedMap[item.inventoryItemId] || {
            qtyStr: '0',
            inputUnit: normalizeErpUnit(item.unit),
            reason: 'unexplained',
          };
          const unitOpts = getMobileUnitChoices(item.unit);
          return (
            <View style={styles.rowCard}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.itemName}>{item.itemName}</Text>
                <Text
                  style={[
                    styles.varTxt,
                    { color: item.varianceQty < -0.0001 ? '#dc2626' : '#059669' },
                  ]}
                >
                  {item.varianceQty > 0 ? '+' : ''}
                  {item.varianceQty} {item.unit} ({item.varianceValueInr < 0 ? `-₹${Math.abs(item.varianceValueInr).toFixed(0)}` : `+₹${item.varianceValueInr.toFixed(0)}`})
                </Text>
              </View>
              <Text style={styles.sub}>
                Expected: {item.expectedClosingQty} {item.unit} (Open {item.openingQty} + Bought {item.purchasedQty} - Used {item.theoreticalConsumedQty})
              </Text>
              <View style={styles.inputRow}>
                <TextInput
                  style={styles.countInput}
                  keyboardType="numeric"
                  value={edit.qtyStr}
                  onChangeText={(v) =>
                    setCountedMap((prev) => ({
                      ...prev,
                      [item.inventoryItemId]: { ...edit, qtyStr: v },
                    }))
                  }
                />
                {unitOpts.length > 1 && (
                  <View style={{ flexDirection: 'row', gap: 3 }}>
                    {unitOpts.map((u) => (
                      <TouchableOpacity
                        key={u}
                        style={[styles.reasonPill, edit.inputUnit === u && styles.reasonActive]}
                        onPress={() => {
                          const conv = convertErpQtySafe(Number(edit.qtyStr || 0), edit.inputUnit, u);
                          setCountedMap((prev) => ({
                            ...prev,
                            [item.inventoryItemId]: { ...edit, inputUnit: u, qtyStr: String(conv.quantity) },
                          }));
                        }}
                      >
                        <Text style={[styles.reasonTxt, edit.inputUnit === u && styles.reasonTxtActive]}>
                          {u}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                  {REASON_OPTIONS.map((opt) => (
                    <TouchableOpacity
                      key={opt.id}
                      style={[styles.reasonPill, edit.reason === opt.id && styles.reasonActive]}
                      onPress={() =>
                        setCountedMap((prev) => ({
                          ...prev,
                          [item.inventoryItemId]: { ...edit, reason: opt.id },
                        }))
                      }
                    >
                      <Text style={[styles.reasonTxt, edit.reason === opt.id && styles.reasonTxtActive]}>
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 8 },
  kpiCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginHorizontal: 14,
    marginTop: 10,
    marginBottom: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  kpiLbl: { fontSize: 10, fontWeight: '800', color: '#dc2626' },
  kpiVal: { fontSize: 18, fontWeight: '900', color: '#991b1b' },
  commitBtn: { backgroundColor: '#0f172a', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
  commitTxt: { color: '#ffffff', fontWeight: '800', fontSize: 12 },
  errBox: { marginHorizontal: 14, marginBottom: 8, backgroundColor: '#fef2f2', padding: 10, borderRadius: 10 },
  errTxt: { color: '#b91c1c', fontSize: 12, fontWeight: '700' },
  search: {
    marginHorizontal: 14,
    marginBottom: 8,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 12,
    fontWeight: '600',
  },
  rowCard: { backgroundColor: '#ffffff', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0', padding: 10, gap: 6 },
  itemName: { fontSize: 13, fontWeight: '800', color: '#0f172a' },
  varTxt: { fontSize: 11, fontWeight: '800' },
  sub: { fontSize: 11, color: '#64748b' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  countInput: {
    width: 78,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontWeight: '800',
    fontSize: 13,
    textAlign: 'right',
  },
  reasonPill: { paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6, backgroundColor: '#f1f5f9' },
  reasonActive: { backgroundColor: '#0f172a' },
  reasonTxt: { fontSize: 10, fontWeight: '700', color: '#475569' },
  reasonTxtActive: { color: '#ffffff' },
});
