import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Alert,
  Linking,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fetchWithAuth } from '../lib/apiClient';
import {
  buildPurchaseOrderWhatsAppText,
  getIstDateYmdOffset,
  normalizeErpUnit,
} from '../lib/inventoryErpHelpers';
import { sharePurchaseOrderPdf } from '../lib/purchaseOrderExporter';

export default function PurchaseErpModal({
  visible,
  onClose,
  restaurantId,
  restaurantName,
  inventoryItems = [],
  onOpenOcrModal,
  onStockChanged,
}) {
  // Hooks strictly at top level
  const [subTab, setSubTab] = useState('orders'); // 'orders' | 'vendors' | 'batches'
  const [loading, setLoading] = useState(true);
  const [vendors, setVendors] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [batches, setBatches] = useState([]);
  const [errorMsg, setErrorMsg] = useState(null);

  // Multi-item PO builder
  const [showNewPo, setShowNewPo] = useState(false);
  const [vendorNameInput, setVendorNameInput] = useState('');
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [poLines, setPoLines] = useState([]);
  const [savingPo, setSavingPo] = useState(false);

  // Partial / Full GRN drawer state
  const [receivingPo, setReceivingPo] = useState(null);
  const [grnLines, setGrnLines] = useState([]);
  const [savingGrn, setSavingGrn] = useState(false);

  // Quick Vendor form
  const [showNewVendor, setShowNewVendor] = useState(false);
  const [vName, setVName] = useState('');
  const [vWhatsapp, setVWhatsapp] = useState('');
  const [vGstin, setVGstin] = useState('');
  const [savingVendor, setSavingVendor] = useState(false);

  const loadAll = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [vRes, poRes, bRes] = await Promise.all([
        fetchWithAuth(`/api/staff/inventory/vendors?restaurantId=${encodeURIComponent(restaurantId)}`),
        fetchWithAuth(`/api/staff/inventory/purchase-orders?restaurantId=${encodeURIComponent(restaurantId)}`),
        fetchWithAuth(`/api/staff/inventory/batches?restaurantId=${encodeURIComponent(restaurantId)}`),
      ]);
      const [vJson, poJson, bJson] = await Promise.all([vRes.json(), poRes.json(), bRes.json()]);
      if (vRes.ok) setVendors(vJson.vendors || []);
      if (poRes.ok) setPurchaseOrders(poJson.purchaseOrders || []);
      if (bRes.ok) setBatches(bJson.batches || []);
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to load purchases data');
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    if (visible) loadAll();
  }, [visible, loadAll]);

  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);

  const openNewPoBuilder = () => {
    const first = inventoryItems[0];
    setPoLines(
      first
        ? [
            {
              inventoryItemId: first.id,
              itemName: first.name,
              orderedQty: '5',
              unit: normalizeErpUnit(first.unit),
              estimatedUnitCost: String(first.cost_per_unit || 0),
            },
          ]
        : []
    );
    setShowNewPo(true);
  };

  const autoFillLowStock = () => {
    const low = inventoryItems.filter(
      (it) => Number(it.current_stock || 0) <= Number(it.minimum_stock || 0)
    );
    if (low.length === 0) {
      setErrorMsg('No items below minimum stock right now.');
      return;
    }
    setPoLines(
      low.slice(0, 30).map((it) => {
        const minS = Number(it.minimum_stock || 1);
        const curS = Number(it.current_stock || 0);
        return {
          inventoryItemId: it.id,
          itemName: it.name,
          orderedQty: String(Math.max(1, Number((minS * 2 - curS).toFixed(2)))),
          unit: normalizeErpUnit(it.unit),
          estimatedUnitCost: String(it.cost_per_unit || 0),
        };
      })
    );
  };

  const handleCreatePo = async (sendWa) => {
    const validLines = poLines
      .map((l) => ({
        inventoryItemId: l.inventoryItemId,
        orderedQty: Number(l.orderedQty || 0),
        unit: l.unit,
        estimatedUnitCost: Number(l.estimatedUnitCost || 0),
      }))
      .filter((l) => l.inventoryItemId && l.orderedQty > 0);
    if (validLines.length === 0) {
      setErrorMsg('Add at least one item with positive quantity.');
      return;
    }
    const vendor = selectedVendorId ? vendorMap.get(selectedVendorId) : null;
    const vLabel = vendor?.name || vendorNameInput.trim();
    if (!vLabel) {
      setErrorMsg('Enter or select a vendor.');
      return;
    }
    setSavingPo(true);
    setErrorMsg(null);
    try {
      const res = await fetchWithAuth('/api/staff/inventory/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          restaurantId,
          vendorId: vendor?.id || null,
          vendorName: vLabel,
          status: sendWa ? 'sent' : 'draft',
          lines: validLines,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || 'Could not create purchase order');
        return;
      }
      if (sendWa && json.purchaseOrder) {
        const txt = buildPurchaseOrderWhatsAppText({ restaurantName, po: json.purchaseOrder });
        const phone = String(vendor?.whatsapp_number || vendor?.phone || '').replace(/\D/g, '');
        const intl = phone.length === 10 ? `91${phone}` : phone;
        const url =
          intl.length >= 10
            ? `https://api.whatsapp.com/send?phone=${intl}&text=${encodeURIComponent(txt)}`
            : `https://api.whatsapp.com/send?text=${encodeURIComponent(txt)}`;
        Linking.openURL(url).catch(() => {});
      }
      setShowNewPo(false);
      await loadAll();
    } catch (err) {
      setErrorMsg(err?.message || 'Could not save purchase order');
    } finally {
      setSavingPo(false);
    }
  };

  const openGrn = (po) => {
    setReceivingPo(po);
    setGrnLines(
      (po.items || []).map((it) => {
        const rem = Math.max(0, Number(it.ordered_qty || 0) - Number(it.received_qty || 0));
        return {
          poItemId: it.id,
          inventoryItemId: it.inventory_item_id,
          itemName: it.item_name,
          unit: normalizeErpUnit(it.unit),
          receiveQtyStr: String(rem > 0 ? rem : 0),
          unitCostStr: String(it.received_unit_cost ?? it.estimated_unit_cost ?? 0),
          gstPercentStr: String(it.gst_percent || 0),
          batchCode: '',
          expiryDate: '',
        };
      })
    );
  };

  const commitGrn = async () => {
    if (!receivingPo) return;
    const valid = grnLines
      .map((l) => ({
        ...l,
        receivedQty: Number(l.receiveQtyStr || 0),
        unitCost: Number(l.unitCostStr || 0),
        gstPercent: Number(l.gstPercentStr || 0),
      }))
      .filter((l) => l.receivedQty > 0);
    if (valid.length === 0) {
      setErrorMsg('Enter received quantity > 0');
      return;
    }
    setSavingGrn(true);
    setErrorMsg(null);
    try {
      const res = await fetchWithAuth('/api/staff/inventory/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          action: 'receive',
          restaurantId,
          poId: receivingPo.id,
          vendorName: receivingPo.vendor_name,
          lines: valid,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || 'Could not receive stock');
        return;
      }
      setReceivingPo(null);
      await loadAll();
      onStockChanged?.();
      Alert.alert('Stock Received', `Stock added for ${receivingPo.po_number}.`);
    } catch (err) {
      setErrorMsg(err?.message || 'Could not add received stock');
    } finally {
      setSavingGrn(false);
    }
  };

  const handleSaveVendor = async () => {
    if (vName.trim().length < 2) {
      setErrorMsg('Supplier name is required');
      return;
    }
    setSavingVendor(true);
    setErrorMsg(null);
    try {
      const res = await fetchWithAuth('/api/staff/inventory/vendors', {
        method: 'POST',
        body: JSON.stringify({
          action: 'upsert',
          restaurantId,
          name: vName.trim(),
          whatsappNumber: vWhatsapp.trim(),
          gstin: vGstin.trim().toUpperCase(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.vendor) {
        setErrorMsg(json?.error || 'Failed to save supplier');
        return;
      }
      setShowNewVendor(false);
      setVName('');
      setVWhatsapp('');
      setVGstin('');
      await loadAll();
    } catch (err) {
      setErrorMsg(err?.message || 'Could not save supplier');
    } finally {
      setSavingVendor(false);
    }
  };

  const handleCancelPo = async (poId) => {
    setErrorMsg(null);
    try {
      const res = await fetchWithAuth('/api/staff/inventory/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({ action: 'cancel', restaurantId, poId }),
      });
      if (!res.ok) {
        const j = await res.json();
        setErrorMsg(j?.error || 'Could not cancel order');
        return;
      }
      await loadAll();
    } catch (err) {
      setErrorMsg(err?.message || 'Cancel failed');
    }
  };

  const toggleVendorStatus = async (v) => {
    setErrorMsg(null);
    try {
      const res = await fetchWithAuth('/api/staff/inventory/vendors', {
        method: 'POST',
        body: JSON.stringify({
          action: v.is_active ? 'archive' : 'activate',
          id: v.id,
          restaurantId,
        }),
      });
      if (res.ok) await loadAll();
    } catch {}
  };

  const disposeBatch = async (batchId) => {
    setErrorMsg(null);
    try {
      const res = await fetchWithAuth('/api/staff/inventory/batches', {
        method: 'POST',
        body: JSON.stringify({ restaurantId, batchId, reason: 'Expired' }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || 'Could not remove expired batch');
        return;
      }
      await loadAll();
      onStockChanged?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Could not remove expired batch');
    }
  };

  return (
    <Modal visible={Boolean(visible)} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.overlay}
      >
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Purchases, Suppliers &amp; Expiry</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color="#475569" />
            </TouchableOpacity>
          </View>

          <View style={styles.tabsRow}>
            {[
              { id: 'orders', label: `Orders (${purchaseOrders.length})` },
              { id: 'vendors', label: `Suppliers (${vendors.length})` },
              { id: 'batches', label: `Expiry (${batches.length})` },
            ].map((t) => (
              <TouchableOpacity
                key={t.id}
                style={[styles.tabPill, subTab === t.id && styles.tabPillActive]}
                onPress={() => setSubTab(t.id)}
              >
                <Text style={[styles.tabText, subTab === t.id && styles.tabTextActive]}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <ScrollView style={styles.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {!!errorMsg && (
              <View style={styles.errBox}>
                <Text style={styles.errTxt}>{errorMsg}</Text>
              </View>
            )}

            {loading ? (
              <ActivityIndicator style={{ marginTop: 24 }} color="#059669" />
            ) : subTab === 'orders' ? (
              <View style={{ gap: 10, paddingBottom: 24 }}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    style={styles.ocrBtn}
                    onPress={() => {
                      onClose?.();
                      onOpenOcrModal?.();
                    }}
                  >
                    <Ionicons name="camera" size={16} color="#ffffff" />
                    <Text style={styles.btnWhiteTxt}>Scan Bill Photo (AI)</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.newBtn}
                    onPress={() => (showNewPo ? setShowNewPo(false) : openNewPoBuilder())}
                  >
                    <Ionicons name="add" size={16} color="#ffffff" />
                    <Text style={styles.btnWhiteTxt}>New Order</Text>
                  </TouchableOpacity>
                </View>

                {showNewPo && (
                  <View style={styles.formCard}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={styles.formTitle}>New Purchase Order</Text>
                      <TouchableOpacity onPress={autoFillLowStock}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#d97706' }}>
                          + Auto-Fill Low Stock
                        </Text>
                      </TouchableOpacity>
                    </View>
                    {vendors.filter((v) => v.is_active !== false).length > 0 && (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 4 }}>
                        {vendors
                          .filter((v) => v.is_active !== false)
                          .map((v) => (
                            <TouchableOpacity
                              key={v.id}
                              style={[styles.chip, selectedVendorId === v.id && styles.chipActive]}
                              onPress={() => setSelectedVendorId(selectedVendorId === v.id ? '' : v.id)}
                            >
                              <Text style={styles.chipTxt}>{v.name}</Text>
                            </TouchableOpacity>
                          ))}
                      </ScrollView>
                    )}
                    {!selectedVendorId && (
                      <TextInput
                        style={styles.input}
                        placeholder="Supplier Name *"
                        value={vendorNameInput}
                        onChangeText={setVendorNameInput}
                      />
                    )}
                    {poLines.map((ln, idx) => (
                      <View key={`${ln.inventoryItemId}_${idx}`} style={{ gap: 4, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 6 }}>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                          {inventoryItems.slice(0, 40).map((it) => (
                            <TouchableOpacity
                              key={it.id}
                              style={[styles.chip, ln.inventoryItemId === it.id && styles.chipActive]}
                              onPress={() =>
                                setPoLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? {
                                          ...r,
                                          inventoryItemId: it.id,
                                          itemName: it.name,
                                          unit: normalizeErpUnit(it.unit),
                                          estimatedUnitCost: String(it.cost_per_unit || 0),
                                        }
                                      : r
                                  )
                                )
                              }
                            >
                              <Text style={styles.chipTxt}>{it.name} ({it.unit})</Text>
                            </TouchableOpacity>
                          ))}
                        </ScrollView>
                        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            keyboardType="numeric"
                            placeholder="Qty"
                            value={ln.orderedQty}
                            onChangeText={(v) =>
                              setPoLines((prev) => prev.map((r, i) => (i === idx ? { ...r, orderedQty: v } : r)))
                            }
                          />
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            keyboardType="numeric"
                            placeholder="Rate ₹"
                            value={ln.estimatedUnitCost}
                            onChangeText={(v) =>
                              setPoLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, estimatedUnitCost: v } : r))
                              )
                            }
                          />
                          <TouchableOpacity onPress={() => setPoLines((prev) => prev.filter((_, i) => i !== idx))}>
                            <Ionicons name="trash-outline" size={18} color="#dc2626" />
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))}
                    <TouchableOpacity
                      onPress={() => {
                        const first = inventoryItems[0];
                        if (!first) return;
                        setPoLines((prev) => [
                          ...prev,
                          {
                            inventoryItemId: first.id,
                            itemName: first.name,
                            orderedQty: '1',
                            unit: normalizeErpUnit(first.unit),
                            estimatedUnitCost: String(first.cost_per_unit || 0),
                          },
                        ]);
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#4f46e5' }}>+ Add Item</Text>
                    </TouchableOpacity>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity
                        style={[styles.saveBtn, { backgroundColor: '#475569' }]}
                        disabled={savingPo}
                        onPress={() => handleCreatePo(false)}
                      >
                        <Text style={styles.btnWhiteTxt}>Save Draft</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.saveBtn, { backgroundColor: '#059669' }]}
                        disabled={savingPo}
                        onPress={() => handleCreatePo(true)}
                      >
                        <Text style={styles.btnWhiteTxt}>Save &amp; WhatsApp</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                {receivingPo && (
                  <View style={styles.grnCard}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={styles.formTitle}>Receive Stock · {receivingPo.po_number}</Text>
                      <TouchableOpacity onPress={() => setReceivingPo(null)}>
                        <Ionicons name="close" size={18} color="#475569" />
                      </TouchableOpacity>
                    </View>
                    {grnLines.map((gl, idx) => (
                      <View key={gl.poItemId || idx} style={{ gap: 6, borderTopWidth: 1, borderTopColor: '#fde68a', paddingTop: 6 }}>
                        <Text style={{ fontWeight: '800', fontSize: 12 }}>{gl.itemName} ({gl.unit})</Text>
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            keyboardType="numeric"
                            placeholder="Qty"
                            value={gl.receiveQtyStr}
                            onChangeText={(v) =>
                              setGrnLines((prev) => prev.map((r, i) => (i === idx ? { ...r, receiveQtyStr: v } : r)))
                            }
                          />
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            keyboardType="numeric"
                            placeholder="Rate ₹"
                            value={gl.unitCostStr}
                            onChangeText={(v) =>
                              setGrnLines((prev) => prev.map((r, i) => (i === idx ? { ...r, unitCostStr: v } : r)))
                            }
                          />
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            keyboardType="numeric"
                            placeholder="GST %"
                            value={gl.gstPercentStr}
                            onChangeText={(v) =>
                              setGrnLines((prev) => prev.map((r, i) => (i === idx ? { ...r, gstPercentStr: v } : r)))
                            }
                          />
                        </View>
                        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            placeholder="Exp YYYY-MM-DD"
                            value={gl.expiryDate}
                            onChangeText={(v) =>
                              setGrnLines((prev) => prev.map((r, i) => (i === idx ? { ...r, expiryDate: v } : r)))
                            }
                          />
                          {[3, 7, 30].map((d) => (
                            <TouchableOpacity
                              key={d}
                              style={styles.pdfBtn}
                              onPress={() =>
                                setGrnLines((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, expiryDate: getIstDateYmdOffset(d) } : r))
                                )
                              }
                            >
                              <Text style={styles.pdfBtnTxt}>+{d}d</Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      </View>
                    ))}
                    <TouchableOpacity style={styles.saveBtn} onPress={commitGrn} disabled={savingGrn}>
                      <Text style={styles.btnWhiteTxt}>{savingGrn ? 'Adding Stock...' : 'Confirm & Add to Stock'}</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {purchaseOrders.map((po) => {
                  const vendor = po.vendor_id ? vendorMap.get(po.vendor_id) : null;
                  const canReceive = po.status !== 'received' && po.status !== 'cancelled';
                  return (
                    <View key={po.id} style={styles.itemCard}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={styles.poNum}>{po.po_number} · {po.vendor_name}</Text>
                        <Text style={styles.poStatus}>{String(po.status || '').toUpperCase()}</Text>
                      </View>
                      <Text style={styles.sub}>
                        {(po.items || []).length} items · Est. ₹{Number(po.total_estimated || 0).toFixed(0)}
                      </Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                        <TouchableOpacity
                          style={styles.waBtn}
                          onPress={() => {
                            const txt = buildPurchaseOrderWhatsAppText({ restaurantName, po });
                            Linking.openURL(`https://api.whatsapp.com/send?text=${encodeURIComponent(txt)}`).catch(() => {});
                          }}
                        >
                          <Text style={styles.waBtnTxt}>WhatsApp</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.pdfBtn}
                          onPress={() => sharePurchaseOrderPdf({ restaurantName, po, vendor }).catch((e) => setErrorMsg(e.message))}
                        >
                          <Text style={styles.pdfBtnTxt}>Share PDF</Text>
                        </TouchableOpacity>
                        {(po.status === 'draft' || po.status === 'sent') && (
                          <TouchableOpacity
                            style={[styles.pdfBtn, { backgroundColor: '#fee2e2' }]}
                            onPress={() => handleCancelPo(po.id)}
                          >
                            <Text style={[styles.pdfBtnTxt, { color: '#b91c1c' }]}>Cancel</Text>
                          </TouchableOpacity>
                        )}
                        {canReceive && (
                          <TouchableOpacity style={styles.rcvBtn} onPress={() => openGrn(po)}>
                            <Text style={styles.btnWhiteTxt}>Receive Stock</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  );
                })}
              </View>
            ) : subTab === 'vendors' ? (
              <View style={{ gap: 10, paddingBottom: 24 }}>
                <TouchableOpacity style={styles.newBtn} onPress={() => setShowNewVendor(!showNewVendor)}>
                  <Ionicons name="add" size={16} color="#ffffff" />
                  <Text style={styles.btnWhiteTxt}>Add New Supplier</Text>
                </TouchableOpacity>
                {showNewVendor && (
                  <View style={styles.formCard}>
                    <TextInput style={styles.input} placeholder="Supplier Name *" value={vName} onChangeText={setVName} />
                    <TextInput style={styles.input} placeholder="WhatsApp Number" keyboardType="phone-pad" value={vWhatsapp} onChangeText={setVWhatsapp} />
                    <TextInput style={styles.input} placeholder="GSTIN (Optional)" value={vGstin} onChangeText={setVGstin} />
                    <TouchableOpacity style={styles.saveBtn} onPress={handleSaveVendor} disabled={savingVendor}>
                      <Text style={styles.btnWhiteTxt}>{savingVendor ? 'Saving...' : 'Save Supplier'}</Text>
                    </TouchableOpacity>
                  </View>
                )}
                {vendors.map((v) => (
                  <View key={v.id} style={[styles.itemCard, { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.poNum}>{v.name}</Text>
                      <Text style={styles.sub}>{v.whatsapp_number || v.phone || 'No WhatsApp'} {v.gstin ? `· ${v.gstin}` : ''}</Text>
                    </View>
                    <TouchableOpacity
                      style={[styles.pdfBtn, { backgroundColor: v.is_active ? '#fee2e2' : '#ecfdf5' }]}
                      onPress={() => toggleVendorStatus(v)}
                    >
                      <Text style={[styles.pdfBtnTxt, { color: v.is_active ? '#b91c1c' : '#047857' }]}>
                        {v.is_active ? 'Archive' : 'Restore'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            ) : (
              <View style={{ gap: 10, paddingBottom: 24 }}>
                {batches.length === 0 ? (
                  <Text style={styles.sub}>Add expiry dates when receiving stock or scanning a bill</Text>
                ) : (
                  batches.map((b) => (
                    <View key={b.id} style={styles.itemCard}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={styles.poNum}>{b.itemName} · {b.batch_code}</Text>
                        <Text style={[styles.poStatus, { color: b.expiryState === 'expired' ? '#dc2626' : '#059669' }]}>
                          {String(b.expiryState || '').replace('_', ' ').toUpperCase()}
                        </Text>
                      </View>
                      <Text style={styles.sub}>
                        Remaining: {b.derivedRemainingQty} {b.unit} (₹{Number(b.estimatedRemainingValueInr || 0).toFixed(0)})
                        {b.expiry_date ? ` · Exp ${b.expiry_date}` : ''}
                      </Text>
                      {b.derivedRemainingQty > 0 && (b.expiryState === 'expired' || b.expiryState === 'expiring_3d') && (
                        <TouchableOpacity style={styles.disposeBtn} onPress={() => disposeBatch(b.id)}>
                          <Text style={styles.btnWhiteTxt}>Remove Expired</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ))
                )}
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.6)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#ffffff', borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '92%' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  title: { fontSize: 16, fontWeight: '800', color: '#0f172a' },
  sub: { fontSize: 11, color: '#64748b', marginTop: 2 },
  closeBtn: { padding: 6, backgroundColor: '#f1f5f9', borderRadius: 10 },
  tabsRow: { flexDirection: 'row', padding: 12, gap: 8, backgroundColor: '#f8fafc' },
  tabPill: { flex: 1, paddingVertical: 8, borderRadius: 10, backgroundColor: '#e2e8f0', alignItems: 'center' },
  tabPillActive: { backgroundColor: '#0f172a' },
  tabText: { fontSize: 11, fontWeight: '700', color: '#475569' },
  tabTextActive: { color: '#ffffff' },
  body: { padding: 14 },
  errBox: { backgroundColor: '#fef2f2', borderRadius: 10, padding: 10, marginBottom: 10 },
  errTxt: { color: '#b91c1c', fontSize: 12, fontWeight: '700' },
  ocrBtn: { flex: 1, flexDirection: 'row', gap: 6, backgroundColor: '#059669', paddingVertical: 11, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  newBtn: { flex: 1, flexDirection: 'row', gap: 6, backgroundColor: '#0f172a', paddingVertical: 11, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  btnWhiteTxt: { color: '#ffffff', fontWeight: '800', fontSize: 12 },
  formCard: { backgroundColor: '#f8fafc', borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', padding: 12, gap: 8 },
  grnCard: { backgroundColor: '#fffbeb', borderRadius: 14, borderWidth: 1, borderColor: '#fcd34d', padding: 12, gap: 8 },
  formTitle: { fontSize: 13, fontWeight: '800', color: '#0f172a' },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#cbd5e1', marginRight: 6 },
  chipActive: { backgroundColor: '#ecfdf5', borderColor: '#059669' },
  chipTxt: { fontSize: 11, fontWeight: '700', color: '#0f172a' },
  input: { backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, fontWeight: '700' },
  saveBtn: { flex: 1, backgroundColor: '#059669', paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  itemCard: { backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 12, gap: 4 },
  poNum: { fontSize: 13, fontWeight: '800', color: '#0f172a' },
  poStatus: { fontSize: 11, fontWeight: '800', color: '#4f46e5' },
  waBtn: { backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#6ee7b7', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  waBtnTxt: { color: '#047857', fontSize: 11, fontWeight: '800' },
  pdfBtn: { backgroundColor: '#f1f5f9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  pdfBtnTxt: { color: '#0f172a', fontSize: 11, fontWeight: '800' },
  rcvBtn: { backgroundColor: '#0f172a', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  disposeBtn: { marginTop: 6, backgroundColor: '#dc2626', paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
});
