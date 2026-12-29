import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Alert,
  Image,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { fetchWithAuth } from '../lib/apiClient';
import {
  convertErpQtySafe,
  getIstDateYmdOffset,
  normalizeErpUnit,
  recalculateScannedBillDraft,
} from '../lib/inventoryErpHelpers';

const EXPIRY_DAYS = [3, 7, 15, 30];
const UNIT_CHOICES = ['kg', 'gram', 'litre', 'ml', 'piece', 'packet', 'box', 'bottle', 'bag', 'can', 'dozen'];
const WRAPPER_UNITS = new Set(['piece', 'packet', 'box', 'bottle', 'bag', 'can', 'jar', 'pouch', 'tray', 'crate', 'unit', 'dozen']);

export default function SupplierBillOcrModal({
  visible,
  onClose,
  restaurantId,
  inventoryItems = [],
  onSuccess,
}) {
  // Hooks strictly at top level
  const [step, setStep] = useState('upload'); // 'upload' | 'review'
  const [pages, setPages] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [scanSeconds, setScanSeconds] = useState(0);
  const [committing, setCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [duplicateInfo, setDuplicateInfo] = useState(null);
  const [allowDuplicateInvoice, setAllowDuplicateInvoice] = useState(false);
  const [walletConsent, setWalletConsent] = useState(null);

  const [supplierName, setSupplierName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [freightCharge, setFreightCharge] = useState('0');
  const [discountTotal, setDiscountTotal] = useState('0');
  const [gstExcludedFromCost, setGstExcludedFromCost] = useState(true);
  const [saveVendorIfNew, setSaveVendorIfNew] = useState(true);
  const [lines, setLines] = useState([]);
  const [summary, setSummary] = useState({
    taxableSubtotal: 0,
    totalGstAmount: 0,
    freightCharge: 0,
    discountTotal: 0,
    invoiceGrandTotal: 0,
    stockCostTotal: 0,
  });

  const [pickerLineIdx, setPickerLineIdx] = useState(null);
  const [pickerSearch, setPickerSearch] = useState('');

  const reqIdRef = useRef('');
  const commitLockRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    setStep('upload');
    setPages([]);
    setErrorMsg(null);
    setDuplicateInfo(null);
    setAllowDuplicateInvoice(false);
    setWalletConsent(null);
    setLines([]);
    setPickerLineIdx(null);
    reqIdRef.current = `mob_bill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  }, [visible]);

  useEffect(() => {
    if (!scanning) {
      setScanSeconds(0);
      return;
    }
    const timer = setInterval(() => setScanSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [scanning]);

  const applyRecalculation = (nextLines, opts) => {
    const f = opts?.freight !== undefined ? opts.freight : Number(freightCharge || 0);
    const d = opts?.discount !== undefined ? opts.discount : Number(discountTotal || 0);
    const g = opts?.gstExcl !== undefined ? opts.gstExcl : gstExcludedFromCost;
    const res = recalculateScannedBillDraft({
      lines: nextLines,
      freightCharge: f,
      discountTotal: d,
      gstExcludedFromCost: g,
      inventoryItems,
    });
    setLines(res.lines);
    setSummary(res.summary);
  };

  const pickPhoto = async (useCamera) => {
    if (pages.length >= 4) {
      Alert.alert('Limit Reached', 'Maximum 4 bill pages per scan.');
      return;
    }
    setErrorMsg(null);
    setWalletConsent(null);
    try {
      const perm = useCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (perm.status !== 'granted') {
        Alert.alert('Permission needed', 'Allow Camera/Photos permission to scan supplier bills.');
        return;
      }

      const opts = {
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        base64: true,
        quality: 0.72,
      };
      const res = useCamera
        ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync(opts);

      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      const detectedMime = asset.mimeType || 'image/jpeg';
      setPages((prev) =>
        [
          ...prev,
          {
            id: `mpg_${Date.now()}`,
            uri: asset.uri,
            mimeType: detectedMime,
            base64: `data:${detectedMime};base64,${asset.base64}`,
          },
        ].slice(0, 4)
      );
    } catch (err) {
      setErrorMsg(err?.message || 'Could not capture bill photo');
    }
  };

  const scanBill = async (walletBillingConfirmed = false) => {
    if (pages.length === 0 || !restaurantId) return;
    setScanning(true);
    setErrorMsg(null);
    setDuplicateInfo(null);
    setWalletConsent(null);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const abortTimer = controller ? setTimeout(() => controller.abort(), 48_000) : null;
    try {
      const res = await fetchWithAuth('/api/staff/inventory/scan-bill', {
        method: 'POST',
        ...(controller ? { signal: controller.signal } : {}),
        body: JSON.stringify({
          action: 'extract',
          restaurantId,
          images: pages.map((p) => ({ base64: p.base64, mimeType: p.mimeType })),
          gstExcludedFromCost,
          requestId: reqIdRef.current,
          walletBillingConfirmed,
        }),
      });
      const json = await res.json();

      if (res.status === 402 && json?.code === 'WALLET_CONSENT_REQUIRED') {
        setWalletConsent({
          feeAmount: Number(json.feeAmount || 0),
          walletBalance: Number(json.walletBalance || 0),
        });
        return;
      }

      if (!res.ok || !json?.success || !json?.draft) {
        setErrorMsg(json?.error || 'Could not read items from bill photo.');
        return;
      }

      const d = json.draft;
      setSupplierName(d.supplierName || 'Supplier');
      setInvoiceNumber(d.invoiceNumber || '');
      setFreightCharge(String(d.freightCharge ?? 0));
      setDiscountTotal(String(d.discountTotal ?? 0));
      setGstExcludedFromCost(d.gstExcludedFromCost !== false);
      setLines(Array.isArray(d.lines) ? d.lines : []);
      if (d.summary) setSummary(d.summary);
      if (json.duplicatePurchase) setDuplicateInfo(json.duplicatePurchase);
      setStep('review');
    } catch (err) {
      setErrorMsg(
        err?.name === 'AbortError'
          ? 'Scan took too long. Please tap Scan again.'
          : err?.message || 'Network error while scanning bill'
      );
    } finally {
      if (abortTimer) clearTimeout(abortTimer);
      setScanning(false);
    }
  };

  const updateLine = (idx, patch) => {
    const next = lines.map((row, i) => (i === idx ? { ...row, ...patch } : row));
    applyRecalculation(next);
  };

  const applyCatalogSelection = (idx, itemId) => {
    const row = lines[idx];
    const picked = inventoryItems.find((it) => it.id === itemId);
    if (!row || !picked) {
      updateLine(idx, {
        matchedInventoryItemId: itemId,
        createNewIfUnmatched: false,
        convertCatalogUnitTo: null,
        convertCatalogMultiplier: 1,
      });
      return;
    }
    const targetUnit = normalizeErpUnit(picked.unit);
    if (convertErpQtySafe(1, row.buyUnit, targetUnit).compatible) {
      updateLine(idx, {
        matchedInventoryItemId: itemId,
        createNewIfUnmatched: false,
        convertCatalogUnitTo: null,
        convertCatalogMultiplier: 1,
      });
      return;
    }
    const m = String(row.rawName || '').match(
      /(\d+(?:\.\d+)?)\s*(?:-\s*)?(kg|kgs|kilograms?|gm|gms|grams?|g|ml|l|ltr|ltrs|litres?|liters?)\b/i
    );
    if (m && convertErpQtySafe(1, normalizeErpUnit(m[2]), targetUnit).compatible) {
      updateLine(idx, {
        matchedInventoryItemId: itemId,
        createNewIfUnmatched: false,
        buyUnit: normalizeErpUnit(m[2]),
        packSize: Number(m[1]) || 1,
        convertCatalogUnitTo: null,
        convertCatalogMultiplier: 1,
      });
      return;
    }
    updateLine(idx, {
      matchedInventoryItemId: itemId,
      createNewIfUnmatched: false,
      buyUnit: targetUnit,
      packSize: 1,
      convertCatalogUnitTo: null,
      convertCatalogMultiplier: 1,
    });
  };

  const handleContentUnitChange = (idx, rawNextUnit) => {
    const row = lines[idx];
    if (!row) return;
    const nextUnit = normalizeErpUnit(rawNextUnit);
    if (!row.matchedInventoryItemId || !row.matchedItemUnit) {
      updateLine(idx, { buyUnit: nextUnit, newItemUnit: nextUnit });
      return;
    }
    const stockUnit = normalizeErpUnit(row.matchedItemUnit);
    if (convertErpQtySafe(1, nextUnit, stockUnit).compatible) {
      updateLine(idx, { buyUnit: nextUnit, convertCatalogUnitTo: null, convertCatalogMultiplier: 1 });
      return;
    }
    if (WRAPPER_UNITS.has(stockUnit)) {
      const detPack = Number(row.detectedPackSize || 0);
      const detUnit = row.detectedPackUnit ? normalizeErpUnit(row.detectedPackUnit) : '';
      let nextPack = Number(row.packSize || 1);
      let mult = nextPack;
      if (detPack > 0 && detUnit) {
        const conv = convertErpQtySafe(detPack, detUnit, nextUnit);
        if (conv.compatible && conv.quantity > 0) {
          nextPack = conv.quantity;
          mult = conv.quantity;
        }
      }
      updateLine(idx, {
        buyUnit: nextUnit,
        packSize: nextPack,
        convertCatalogUnitTo: nextUnit,
        convertCatalogMultiplier: mult,
      });
      return;
    }
    updateLine(idx, { buyUnit: nextUnit, convertCatalogUnitTo: null, convertCatalogMultiplier: 1 });
  };

  const commitScannedBill = async () => {
    if (commitLockRef.current) return;
    const selected = lines.filter((l) => l.included !== false && Number(l.buyQty || 0) > 0);
    if (selected.length === 0) {
      setErrorMsg('Keep at least one valid line item selected.');
      return;
    }
    commitLockRef.current = true;
    setCommitting(true);
    setErrorMsg(null);
    try {
      const res = await fetchWithAuth('/api/staff/inventory/scan-bill', {
        method: 'POST',
        body: JSON.stringify({
          action: 'commit',
          restaurantId,
          saveVendorIfNew,
          allowDuplicateInvoice,
          idempotencyKey: `${reqIdRef.current}_commit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          draft: {
            supplierName,
            invoiceNumber,
            freightCharge: Number(freightCharge || 0),
            discountTotal: Number(discountTotal || 0),
            gstExcludedFromCost,
            lines: selected,
          },
        }),
      });
      const json = await res.json();
      if (res.status === 409 && json?.code === 'DUPLICATE_INVOICE') {
        setDuplicateInfo(json.existingPurchase || { invoice_number: invoiceNumber, supplier_name: supplierName });
        setErrorMsg(json.error || 'Duplicate invoice warning. Tick Allow Duplicate below to force save.');
        return;
      }
      if (res.status === 409 && json?.code === 'DUPLICATE_INVOICE_COMMIT') {
        setErrorMsg(json.error || 'This bill was already added. Refresh stock to check.');
        return;
      }
      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || 'Could not add items from bill.');
        return;
      }
      Alert.alert(
        'Stock Updated',
        `Stocked in ${json.updatedItemsCount || selected.length} items from ${supplierName}.`
      );
      onSuccess?.();
      onClose?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Could not save bill');
    } finally {
      commitLockRef.current = false;
      setCommitting(false);
    }
  };

  const filteredCatalog = pickerLineIdx !== null
    ? inventoryItems.filter((it) =>
        (it.name || '').toLowerCase().includes(pickerSearch.trim().toLowerCase())
      )
    : [];

  return (
    <Modal visible={Boolean(visible)} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.overlay}
      >
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Scan Supplier Bill</Text>
              <Text style={styles.sub}>Up to 4 pages · Reads packs, Hindi/English &amp; GST</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color="#475569" />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {!!errorMsg && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            )}

            {duplicateInfo && step === 'review' && (
              <View style={styles.consentBanner}>
                <Text style={styles.consentTitle}>
                  Possible Duplicate: Invoice #{duplicateInfo.invoice_number} from {duplicateInfo.supplier_name}
                </Text>
                <TouchableOpacity
                  style={[styles.pill, allowDuplicateInvoice && styles.pillActive, { marginTop: 6, alignSelf: 'flex-start' }]}
                  onPress={() => setAllowDuplicateInvoice(!allowDuplicateInvoice)}
                >
                  <Text style={[styles.pillText, allowDuplicateInvoice && styles.pillTextActive]}>
                    {allowDuplicateInvoice ? '✓ Allow Duplicate Save' : 'Allow Duplicate Save'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {walletConsent && (
              <View style={styles.consentBanner}>
                <Text style={styles.consentTitle}>
                  Monthly AI credits used. Scan via Wallet for ₹{walletConsent.feeAmount.toFixed(2)}?
                </Text>
                <Text style={styles.consentSub}>
                  Wallet Balance: ₹{walletConsent.walletBalance.toFixed(2)}
                </Text>
                <TouchableOpacity
                  style={styles.consentBtn}
                  onPress={() => scanBill(true)}
                  disabled={scanning}
                >
                  <Text style={styles.consentBtnText}>Confirm ₹{walletConsent.feeAmount.toFixed(2)} &amp; Scan</Text>
                </TouchableOpacity>
              </View>
            )}

            {pickerLineIdx !== null ? (
              <View style={{ gap: 8, paddingBottom: 24 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.title}>Match Bill Item to Stock</Text>
                  <TouchableOpacity onPress={() => setPickerLineIdx(null)}>
                    <Text style={{ color: '#0284c7', fontWeight: '800', fontSize: 12 }}>Back</Text>
                  </TouchableOpacity>
                </View>
                <TextInput
                  style={styles.input}
                  placeholder="Search catalog..."
                  value={pickerSearch}
                  onChangeText={setPickerSearch}
                />
                <TouchableOpacity
                  style={styles.lineCard}
                  onPress={() => {
                    updateLine(pickerLineIdx, {
                      matchedInventoryItemId: null,
                      createNewIfUnmatched: true,
                    });
                    setPickerLineIdx(null);
                  }}
                >
                  <Text style={{ fontWeight: '800', color: '#059669' }}>+ Create New Item</Text>
                </TouchableOpacity>
                {filteredCatalog.slice(0, 40).map((it) => (
                  <TouchableOpacity
                    key={it.id}
                    style={styles.lineCard}
                    onPress={() => {
                      applyCatalogSelection(pickerLineIdx, it.id);
                      setPickerLineIdx(null);
                    }}
                  >
                    <Text style={styles.lineRawName}>{it.name} ({it.unit})</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : step === 'upload' ? (
              <View style={{ gap: 12 }}>
                <View style={styles.photoBtnRow}>
                  <TouchableOpacity style={styles.cameraBtn} onPress={() => pickPhoto(true)}>
                    <Ionicons name="camera" size={20} color="#ffffff" />
                    <Text style={styles.cameraBtnText}>Take Photo ({pages.length}/4)</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.galleryBtn} onPress={() => pickPhoto(false)}>
                    <Ionicons name="images-outline" size={20} color="#0f172a" />
                    <Text style={styles.galleryBtnText}>Gallery</Text>
                  </TouchableOpacity>
                </View>

                {pages.length > 0 && (
                  <View style={styles.previewCard}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ gap: 8 }}>
                      {pages.map((p, idx) => (
                        <View key={p.id} style={{ position: 'relative', marginRight: 8 }}>
                          <Image source={{ uri: p.uri }} style={{ width: 150, height: 190, borderRadius: 10 }} resizeMode="cover" />
                          <TouchableOpacity
                            style={{ position: 'absolute', top: 4, right: 4, backgroundColor: '#dc2626', borderRadius: 10, padding: 4 }}
                            onPress={() => setPages((prev) => prev.filter((x) => x.id !== p.id))}
                          >
                            <Ionicons name="close" size={14} color="#ffffff" />
                          </TouchableOpacity>
                          <Text style={{ fontSize: 10, fontWeight: '700', textAlign: 'center', marginTop: 2 }}>
                            Page {idx + 1}
                          </Text>
                        </View>
                      ))}
                    </ScrollView>
                    <TouchableOpacity
                      style={styles.scanCta}
                      onPress={() => scanBill(false)}
                      disabled={scanning}
                    >
                      {scanning ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <ActivityIndicator color="#ffffff" />
                          <Text style={styles.scanCtaText}>Scanning ({scanSeconds}s)...</Text>
                        </View>
                      ) : (
                        <>
                          <Ionicons name="sparkles" size={16} color="#ffffff" />
                          <Text style={styles.scanCtaText}>Scan {pages.length} Page(s)</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ) : (
              <View style={{ gap: 10, paddingBottom: 20 }}>
                <Text style={styles.label}>Supplier Name</Text>
                <TextInput style={styles.input} value={supplierName} onChangeText={setSupplierName} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 2 }}>
                    <Text style={styles.label}>Invoice #</Text>
                    <TextInput style={styles.input} value={invoiceNumber} onChangeText={setInvoiceNumber} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>Transport ₹</Text>
                    <TextInput
                      style={styles.input}
                      keyboardType="numeric"
                      value={freightCharge}
                      onChangeText={(v) => {
                        setFreightCharge(v);
                        applyRecalculation(lines, { freight: Number(v || 0) });
                      }}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>Discount ₹</Text>
                    <TextInput
                      style={styles.input}
                      keyboardType="numeric"
                      value={discountTotal}
                      onChangeText={(v) => {
                        setDiscountTotal(v);
                        applyRecalculation(lines, { discount: Number(v || 0) });
                      }}
                    />
                  </View>
                </View>

                <View style={styles.toggleRow}>
                  <TouchableOpacity
                    style={[styles.pill, gstExcludedFromCost && styles.pillActive]}
                    onPress={() => {
                      const nextVal = !gstExcludedFromCost;
                      setGstExcludedFromCost(nextVal);
                      applyRecalculation(lines, { gstExcl: nextVal });
                    }}
                  >
                    <Text style={[styles.pillText, gstExcludedFromCost && styles.pillTextActive]}>
                      {gstExcludedFromCost ? '✓ Exclude GST' : 'Include GST in Cost'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.pill, saveVendorIfNew && styles.pillActive]}
                    onPress={() => setSaveVendorIfNew(!saveVendorIfNew)}
                  >
                    <Text style={[styles.pillText, saveVendorIfNew && styles.pillTextActive]}>
                      {saveVendorIfNew ? '✓ Save Supplier' : 'Do Not Save Supplier'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {lines.map((line, idx) => (
                  <View key={line.tempId || idx} style={styles.lineCard}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={styles.lineRawName} numberOfLines={1}>
                        {line.rawName}
                      </Text>
                      <TouchableOpacity onPress={() => updateLine(idx, { included: line.included === false })}>
                        <Ionicons
                          name={line.included !== false ? 'checkbox' : 'square-outline'}
                          size={20}
                          color={line.included !== false ? '#059669' : '#94a3b8'}
                        />
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 }}
                      onPress={() => {
                        setPickerSearch('');
                        setPickerLineIdx(idx);
                      }}
                    >
                      <Text style={styles.matchText}>
                        {line.matchedItemName
                          ? `Matched: ${line.matchedItemName} (${line.qtyInItemUnit} ${line.convertCatalogUnitTo || line.matchedItemUnit})`
                          : `+ Create: ${line.newItemName || line.rawName} (${line.newItemUnit})`}
                      </Text>
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#4f46e5' }}>Change</Text>
                    </TouchableOpacity>

                    {line.matchedInventoryItemId &&
                      line.matchedItemUnit &&
                      WRAPPER_UNITS.has(normalizeErpUnit(line.matchedItemUnit)) &&
                      line.detectedPackUnit &&
                      !WRAPPER_UNITS.has(normalizeErpUnit(line.detectedPackUnit)) &&
                      !line.convertCatalogUnitTo && (
                        <TouchableOpacity
                          style={{ backgroundColor: '#ecfdf5', paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8, alignSelf: 'flex-start' }}
                          onPress={() => handleContentUnitChange(idx, line.detectedPackUnit)}
                        >
                          <Text style={{ fontSize: 10, fontWeight: '800', color: '#047857' }}>
                            Use pack size: Switch {line.matchedItemUnit} → {line.detectedPackSize} {line.detectedPackUnit}
                          </Text>
                        </TouchableOpacity>
                      )}

                    {line.convertCatalogUnitTo && (
                      <TouchableOpacity
                        style={{ backgroundColor: '#eef2ff', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, alignSelf: 'flex-start' }}
                        onPress={() =>
                          updateLine(idx, {
                            convertCatalogUnitTo: null,
                            convertCatalogMultiplier: 1,
                            buyUnit: line.matchedItemUnit || 'piece',
                            packSize: 1,
                          })
                        }
                      >
                        <Text style={{ fontSize: 10, fontWeight: '800', color: '#3730a3' }}>
                          Upgrading {line.matchedItemUnit} → {line.convertCatalogUnitTo} (×{line.convertCatalogMultiplier}) · Undo
                        </Text>
                      </TouchableOpacity>
                    )}

                    {!line.matchedInventoryItemId && Array.isArray(line.suggestedMatches) && line.suggestedMatches.length > 0 && (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {line.suggestedMatches.map((sug) => (
                          <TouchableOpacity
                            key={sug.id}
                            style={{ backgroundColor: '#fef3c7', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 }}
                            onPress={() => applyCatalogSelection(idx, sug.id)}
                          >
                            <Text style={{ fontSize: 10, fontWeight: '800', color: '#92400e' }}>
                              Match {sug.name} ({sug.unit})?
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}

                    <View style={styles.lineGrid}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.miniLbl}>Qty</Text>
                        <TextInput
                          style={styles.miniInput}
                          keyboardType="numeric"
                          value={String(line.buyQty)}
                          onChangeText={(v) => updateLine(idx, { buyQty: Number(v || 0) })}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.miniLbl}>Pack Sz</Text>
                        <TextInput
                          style={styles.miniInput}
                          keyboardType="numeric"
                          value={String(line.packSize ?? 1)}
                          onChangeText={(v) => {
                            const np = Math.max(0.0001, Number(v || 1));
                            updateLine(idx, {
                              packSize: np,
                              ...(line.convertCatalogUnitTo ? { convertCatalogMultiplier: np } : {}),
                            });
                          }}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.miniLbl}>Rate ₹</Text>
                        <TextInput
                          style={styles.miniInput}
                          keyboardType="numeric"
                          value={String(line.unitRate)}
                          onChangeText={(v) => updateLine(idx, { unitRate: Number(v || 0) })}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.miniLbl}>GST %</Text>
                        <TextInput
                          style={styles.miniInput}
                          keyboardType="numeric"
                          value={String(line.gstPercent || 0)}
                          onChangeText={(v) => updateLine(idx, { gstPercent: Number(v || 0) })}
                        />
                      </View>
                    </View>

                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 2 }}>
                      {UNIT_CHOICES.map((u) => {
                        const active = normalizeErpUnit(line.buyUnit) === normalizeErpUnit(u);
                        return (
                          <TouchableOpacity
                            key={u}
                            style={[styles.pill, active && styles.pillActive, { marginRight: 4, paddingVertical: 4 }]}
                            onPress={() => handleContentUnitChange(idx, u)}
                          >
                            <Text style={[styles.pillText, active && styles.pillTextActive, { fontSize: 10 }]}>{u}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TextInput
                        style={[styles.miniInput, { flex: 1 }]}
                        placeholder="Expiry YYYY-MM-DD"
                        value={line.expiryDate || ''}
                        onChangeText={(v) => updateLine(idx, { expiryDate: v })}
                      />
                      {EXPIRY_DAYS.map((d) => (
                        <TouchableOpacity
                          key={d}
                          style={{ backgroundColor: '#f1f5f9', paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6 }}
                          onPress={() => updateLine(idx, { expiryDate: getIstDateYmdOffset(d) })}
                        >
                          <Text style={{ fontSize: 10, fontWeight: '800', color: '#334155' }}>+{d}d</Text>
                        </TouchableOpacity>
                      ))}
                    </View>

                    <Text style={styles.landedText}>
                      Stock Cost: ₹{Number(line.landedTotal || 0).toFixed(2)}
                      {Number(line.packSize || 1) !== 1
                        ? ` (${Number((line.buyQty * (line.packSize || 1)).toFixed(2))} ${line.buyUnit})`
                        : ''}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </ScrollView>

          {step === 'review' && pickerLineIdx === null && (
            <View style={styles.footer}>
              <View>
                <Text style={styles.totalTxt}>Stock: ₹{Number(summary.stockCostTotal || 0).toFixed(2)}</Text>
                <Text style={{ fontSize: 10, color: '#64748b' }}>
                  Base ₹{summary.taxableSubtotal.toFixed(0)} + GST ₹{summary.totalGstAmount.toFixed(0)} = ₹{summary.invoiceGrandTotal.toFixed(0)}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.commitBtn}
                onPress={commitScannedBill}
                disabled={committing}
              >
                {committing ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.commitBtnText}>Confirm &amp; Add to Stock</Text>
                )}
              </TouchableOpacity>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '92%',
    paddingBottom: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  title: { fontSize: 16, fontWeight: '800', color: '#0f172a' },
  sub: { fontSize: 11, color: '#64748b', marginTop: 2 },
  closeBtn: { padding: 6, backgroundColor: '#f1f5f9', borderRadius: 10 },
  body: { padding: 16 },
  errorBanner: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: 10, padding: 10, marginBottom: 10 },
  errorText: { fontSize: 12, fontWeight: '700', color: '#b91c1c' },
  consentBanner: { backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a', borderRadius: 12, padding: 12, marginBottom: 12 },
  consentTitle: { fontSize: 12, fontWeight: '800', color: '#78350f' },
  consentSub: { fontSize: 11, color: '#92400e', marginTop: 2 },
  consentBtn: { marginTop: 8, backgroundColor: '#d97706', paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  consentBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  photoBtnRow: { flexDirection: 'row', gap: 10 },
  cameraBtn: {
    flex: 2,
    backgroundColor: '#059669',
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cameraBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 13 },
  galleryBtn: {
    flex: 1,
    backgroundColor: '#f1f5f9',
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 14,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  galleryBtnText: { color: '#0f172a', fontWeight: '700', fontSize: 13 },
  previewCard: { borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', padding: 10, gap: 10 },
  scanCta: {
    backgroundColor: '#0f172a',
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scanCtaText: { color: '#ffffff', fontWeight: '800', fontSize: 13 },
  label: { fontSize: 11, fontWeight: '700', color: '#475569' },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    fontWeight: '700',
    color: '#0f172a',
  },
  toggleRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  pill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#f1f5f9' },
  pillActive: { backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#6ee7b7' },
  pillText: { fontSize: 11, fontWeight: '700', color: '#475569' },
  pillTextActive: { color: '#047857' },
  lineCard: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 10, gap: 6 },
  lineRawName: { fontSize: 13, fontWeight: '800', color: '#0f172a', flex: 1 },
  matchText: { fontSize: 11, fontWeight: '700', color: '#0284c7' },
  lineGrid: { flexDirection: 'row', gap: 6 },
  miniLbl: { fontSize: 10, fontWeight: '700', color: '#64748b', marginBottom: 2 },
  miniInput: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12,
    fontWeight: '700',
    backgroundColor: '#f8fafc',
  },
  landedText: { fontSize: 12, fontWeight: '800', color: '#059669', textAlign: 'right' },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
  },
  totalTxt: { fontSize: 15, fontWeight: '900', color: '#0f172a' },
  commitBtn: { backgroundColor: '#059669', paddingHorizontal: 18, paddingVertical: 11, borderRadius: 12 },
  commitBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 13 },
});
