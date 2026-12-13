import React, { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  Modal,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Alert,
  Share
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import {
  buildRecipeBatchShoppingList,
  chooseDefaultRateUnit,
  computePlannerLineTotal,
  computeTallySummary,
  createBazaarListDraft,
  deleteBazaarList,
  executeBulkRecipePurchase,
  fetchBazaarLists,
  formatCurrency,
  formatShoppingListText,
  formatStock,
  getPlannerCompatibleUnits,
  getRecipeDisplayLabel,
  normalizePlannerRowRates,
  resolveApproxMarketRate,
  saveBazaarList,
  updatePlannerRowAmount,
  updatePlannerRowUnit
} from '../lib/recipeStockPlanner';
import { shareBazaarListImage, shareBazaarListPdf } from '../lib/bazaarListExporter';

export default function RecipeBulkPurchaseModal({
  visible,
  onClose,
  restaurantId,
  restaurantName,
  actorRole,
  actorName,
  recipes,
  menuItems,
  inventoryItems,
  onSuccess
}) {
  // 1. useState
  const [viewMode, setViewMode] = useState('lists'); // 'lists' | 'create_select' | 'create_review' | 'tally'
  const [savedLists, setSavedLists] = useState([]);
  const [loadingLists, setLoadingLists] = useState(false);
  const [savingList, setSavingList] = useState(false);
  const [activeTallyList, setActiveTallyList] = useState(null);
  const [listTitle, setListTitle] = useState('');
  const [recipeSearch, setRecipeSearch] = useState('');
  const [portionMap, setPortionMap] = useState({});
  const [qtyMode, setQtyMode] = useState('exact');
  const [plannedRows, setPlannedRows] = useState([]);
  const [qtyInputs, setQtyInputs] = useState({});
  const [rateInputs, setRateInputs] = useState({});
  const [amountInputs, setAmountInputs] = useState({});
  const [supplierName, setSupplierName] = useState('Local Market / Bazaar');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [showExtraPicker, setShowExtraPicker] = useState(false);
  const [exportingType, setExportingType] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  // 2. useRef
  const submittingRef = useRef(false);
  const batchIdempotencyRef = useRef(null);
  const initialModePickedRef = useRef(false);

  // 3. useMemo
  const activeInventoryItems = useMemo(
    () => (inventoryItems || []).filter(item => item?.is_active !== false),
    [inventoryItems]
  );

  const pendingLists = useMemo(
    () => savedLists.filter(l => l.status !== 'completed'),
    [savedLists]
  );

  const completedLists = useMemo(
    () => savedLists.filter(l => l.status === 'completed'),
    [savedLists]
  );

  const configuredRecipes = useMemo(() => {
    return (recipes || [])
      .filter(r => Array.isArray(r.inventory_recipe_ingredients) && r.inventory_recipe_ingredients.length > 0)
      .map(r => ({
        ...r,
        displayLabel: getRecipeDisplayLabel(r, menuItems || [])
      }))
      .sort((a, b) => a.displayLabel.localeCompare(b.displayLabel));
  }, [recipes, menuItems]);

  const filteredRecipes = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase();
    if (!q) return configuredRecipes;
    return configuredRecipes.filter(r => r.displayLabel.toLowerCase().includes(q));
  }, [configuredRecipes, recipeSearch]);

  const selectedBatches = useMemo(() => {
    return Object.entries(portionMap)
      .filter(([, portions]) => Number(portions) > 0)
      .map(([recipeId, portions]) => ({ recipeId, portions: Number(portions) }));
  }, [portionMap]);

  const selectedBatchLabels = useMemo(() => {
    return selectedBatches.map(b => {
      const rec = configuredRecipes.find(r => r.id === b.recipeId);
      return `${rec?.displayLabel || 'Recipe'} x${b.portions}`;
    });
  }, [selectedBatches, configuredRecipes]);

  const previewRowsCount = useMemo(() => {
    if (selectedBatches.length === 0) return 0;
    const itemIds = new Set();
    for (const b of selectedBatches) {
      const rec = configuredRecipes.find(r => r.id === b.recipeId);
      (rec?.inventory_recipe_ingredients || []).forEach(ing => {
        if (ing?.inventory_item_id) itemIds.add(ing.inventory_item_id);
      });
    }
    return itemIds.size;
  }, [selectedBatches, configuredRecipes]);

  const checkedRows = useMemo(
    () => plannedRows.filter(r => r.included && Number(r.buyQty) > 0),
    [plannedRows]
  );

  const zeroRateCheckedCount = useMemo(
    () => checkedRows.filter(r => Number(r.approxRate || 0) <= 0).length,
    [checkedRows]
  );

  const estimatedBillTotal = useMemo(
    () => checkedRows.reduce((sum, r) => sum + Number(r.lineTotal || 0), 0),
    [checkedRows]
  );

  const tallySummary = useMemo(() => computeTallySummary(plannedRows), [plannedRows]);

  const availableExtraItems = useMemo(() => {
    const existingIds = new Set(plannedRows.map(r => r.inventoryItemId));
    return activeInventoryItems.filter(i => !existingIds.has(i.id));
  }, [activeInventoryItems, plannedRows]);

  // 4. useCallback
  const syncInputMapsFromRows = useCallback(rows => {
    const nextQtyMap = {};
    const nextRateMap = {};
    const nextAmountMap = {};
    (rows || []).forEach(r => {
      nextQtyMap[r.inventoryItemId] = String(r.buyQty);
      nextRateMap[r.inventoryItemId] = String(r.approxRate);
      nextAmountMap[r.inventoryItemId] = String(r.lineTotal);
    });
    setQtyInputs(nextQtyMap);
    setRateInputs(nextRateMap);
    setAmountInputs(nextAmountMap);
  }, []);

  const handlePortionChange = useCallback((recipeId, val) => {
    const parsed = parseInt(val, 10);
    setPortionMap(prev => ({
      ...prev,
      [recipeId]: Number.isFinite(parsed) && parsed > 0 ? parsed : 0
    }));
  }, []);

  const handleApplyPresetAll = useCallback(
    portions => {
      setPortionMap(prev => {
        const next = { ...prev };
        filteredRecipes.forEach(r => {
          next[r.id] = portions;
        });
        return next;
      });
    },
    [filteredRecipes]
  );

  const handleBuildShoppingList = useCallback(() => {
    if (selectedBatches.length === 0) {
      Alert.alert('Select Recipes', 'Enter portions (e.g. 50 or 100) for at least one recipe.');
      return;
    }
    setStatusMessage('');
    const rows = buildRecipeBatchShoppingList({
      batches: selectedBatches,
      recipes: configuredRecipes,
      menuItems: menuItems || [],
      inventoryItems: inventoryItems || activeInventoryItems,
      qtyMode
    });
    setPlannedRows(rows);
    syncInputMapsFromRows(rows);
    setListTitle(selectedBatchLabels.join(', '));
    setSupplierName('Local Market / Bazaar');
    setInvoiceNumber('');
    setNotes('');
    setViewMode('create_review');
  }, [
    selectedBatches,
    configuredRecipes,
    menuItems,
    inventoryItems,
    activeInventoryItems,
    qtyMode,
    selectedBatchLabels,
    syncInputMapsFromRows
  ]);

  const handleApplyQtyMode = useCallback(
    nextMode => {
      setQtyMode(nextMode);
      const nextQtyMap = {};
      const nextAmountMap = {};
      const updated = plannedRows.map(row => {
        const nextBuyQty = nextMode === 'shortfall' ? row.shortfallInBuyUnit : row.requiredInBuyUnit;
        const nextTotal = computePlannerLineTotal(nextBuyQty, row.buyUnit, row.approxRate, row.rateUnit);
        nextQtyMap[row.inventoryItemId] = String(nextBuyQty);
        nextAmountMap[row.inventoryItemId] = String(nextTotal);
        return {
          ...row,
          buyQty: nextBuyQty,
          lineTotal: nextTotal,
          included: nextBuyQty > 0
        };
      });
      setPlannedRows(updated);
      setQtyInputs(nextQtyMap);
      setAmountInputs(nextAmountMap);
    },
    [plannedRows]
  );

  const handleRowChange = useCallback(
    (inventoryItemId, patch) => {
      const target = plannedRows.find(r => r.inventoryItemId === inventoryItemId);
      if (!target) return;
      const updated = { ...target, ...patch };
      updated.lineTotal = computePlannerLineTotal(
        Number(updated.buyQty || 0),
        updated.buyUnit,
        Number(updated.approxRate || 0),
        updated.rateUnit || updated.buyUnit
      );
      setPlannedRows(prev => prev.map(row => (row.inventoryItemId === inventoryItemId ? updated : row)));
      if ('buyQty' in patch || 'approxRate' in patch) {
        setAmountInputs(prev => ({ ...prev, [inventoryItemId]: String(updated.lineTotal) }));
      }
    },
    [plannedRows]
  );

  const handleRowAmountChange = useCallback(
    (inventoryItemId, rawAmount) => {
      setAmountInputs(prev => ({ ...prev, [inventoryItemId]: rawAmount }));
      const target = plannedRows.find(r => r.inventoryItemId === inventoryItemId);
      if (!target) return;
      const parsed = parseFloat(rawAmount);
      const safeNum = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
      const updated = updatePlannerRowAmount(target, safeNum);
      setPlannedRows(prev => prev.map(row => (row.inventoryItemId === inventoryItemId ? updated : row)));
      setRateInputs(prev => ({ ...prev, [inventoryItemId]: String(updated.approxRate) }));
    },
    [plannedRows]
  );

  const handleCycleRowUnit = useCallback(
    row => {
      const units = getPlannerCompatibleUnits(row.itemUnit);
      if (units.length <= 1) return;
      const idx = units.findIndex(u => u.value === row.buyUnit);
      const nextUnit = units[(idx + 1) % units.length].value;
      const target = plannedRows.find(r => r.inventoryItemId === row.inventoryItemId) || row;
      const updated = updatePlannerRowUnit(target, nextUnit);
      setPlannedRows(prev => prev.map(r => (r.inventoryItemId === row.inventoryItemId ? updated : r)));
      setQtyInputs(q => ({ ...q, [row.inventoryItemId]: String(updated.buyQty) }));
      setRateInputs(rt => ({ ...rt, [row.inventoryItemId]: String(updated.approxRate) }));
      setAmountInputs(a => ({ ...a, [row.inventoryItemId]: String(updated.lineTotal) }));
    },
    [plannedRows]
  );

  const handleAddExtraItem = useCallback(item => {
    if (!item) return;
    const rateUnit = chooseDefaultRateUnit(item.unit);
    const rateInfo = resolveApproxMarketRate(item.name, Number(item.cost_per_unit || 0), item.unit, rateUnit);
    const initialTotal = computePlannerLineTotal(1, item.unit, rateInfo.rate, rateUnit);
    const newRow = {
      inventoryItemId: item.id,
      itemName: item.name,
      category: item.category || 'General',
      itemUnit: item.unit,
      currentStockInItemUnit: Math.max(0, Number(item.current_stock || 0)),
      currentStockInBuyUnit: Math.max(0, Number(item.current_stock || 0)),
      requiredInItemUnit: 0,
      requiredInBuyUnit: 0,
      shortfallInBuyUnit: 0,
      buyQty: 1,
      buyUnit: item.unit,
      approxRate: rateInfo.rate,
      rateUnit,
      rateSource: rateInfo.source,
      lineTotal: initialTotal,
      included: true,
      hasUnitMismatch: false,
      recipeBreakdown: [],
      plannedQty: 0,
      plannedUnit: item.unit,
      plannedRate: 0,
      plannedTotal: 0
    };
    setPlannedRows(prev => [...prev, newRow]);
    setQtyInputs(q => ({ ...q, [item.id]: '1' }));
    setRateInputs(r => ({ ...r, [item.id]: String(rateInfo.rate) }));
    setAmountInputs(a => ({ ...a, [item.id]: String(initialTotal) }));
    setShowExtraPicker(false);
  }, []);

  const handleExportDocument = useCallback(
    async (kind, exportData) => {
      if (exportingType) return;
      setExportingType(kind);
      try {
        if (kind === 'pdf') {
          await shareBazaarListPdf(exportData);
        } else {
          await shareBazaarListImage(exportData);
        }
      } catch (err) {
        Alert.alert('Export Error', err?.message || `Failed to export ${kind.toUpperCase()}.`);
      } finally {
        setExportingType(null);
      }
    },
    [exportingType]
  );

  const handleShareList = useCallback(async (rowsToShare, labels) => {
    const text = formatShoppingListText(rowsToShare, labels);
    try {
      await Share.share({ message: text });
    } catch (err) {
      Alert.alert('Share Error', err?.message || 'Unable to share shopping list.');
    }
  }, []);

  const handleSaveNewBazaarList = useCallback(async () => {
    if (savingList) return;
    if (checkedRows.length === 0) {
      Alert.alert('Nothing Selected', 'Select at least one item with quantity greater than 0.');
      return;
    }
    setSavingList(true);
    try {
      const draft = createBazaarListDraft({
        title: listTitle,
        qtyMode,
        selectedBatchLabels,
        supplierName,
        invoiceNumber,
        notes,
        createdBy: actorName || (actorRole === 'owner' ? 'Owner' : 'Chef'),
        rows: plannedRows
      });
      const res = await saveBazaarList(restaurantId, draft, supabase);
      if (!res.success) throw new Error(res.error || 'Could not save Bazaar List.');

      setSavedLists(res.lists);
      setStatusMessage('Bazaar List saved! Stock is NOT updated yet. When goods arrive, tap "Tally & Submit".');
      setViewMode('lists');
      if (onSuccess) await onSuccess();
    } catch (err) {
      Alert.alert('Save Error', err?.message || 'Failed to save Bazaar List.');
    } finally {
      setSavingList(false);
    }
  }, [savingList, checkedRows.length, listTitle, qtyMode, selectedBatchLabels, supplierName, invoiceNumber, notes, actorName, actorRole, plannedRows, restaurantId, onSuccess]);

  const handleOpenTally = useCallback(
    list => {
      setStatusMessage('');
      const normalizedRows = (list.rows || []).map(normalizePlannerRowRates);
      setActiveTallyList({ ...list, rows: normalizedRows });
      setListTitle(list.title);
      setSupplierName(list.supplierName || 'Local Market / Bazaar');
      setInvoiceNumber(list.invoiceNumber || '');
      setNotes(list.notes || '');
      setQtyMode(list.qtyMode || 'exact');
      setPlannedRows(normalizedRows);
      syncInputMapsFromRows(normalizedRows);
      batchIdempotencyRef.current = `tally_${list.id}_${Date.now()}`;
      setViewMode('tally');
    },
    [syncInputMapsFromRows]
  );

  const handleSaveTallyProgress = useCallback(async () => {
    if (!activeTallyList || savingList) return;
    setSavingList(true);
    try {
      const updated = {
        ...activeTallyList,
        title: listTitle.trim() || activeTallyList.title,
        supplierName,
        invoiceNumber,
        notes,
        rows: plannedRows,
        updatedAt: new Date().toISOString()
      };
      const res = await saveBazaarList(restaurantId, updated, supabase);
      if (!res.success) throw new Error(res.error || 'Failed to save tally progress.');
      setSavedLists(res.lists);
      setActiveTallyList(updated);
      setStatusMessage('Tally edits saved as pending. Stock not submitted yet.');
      if (onSuccess) await onSuccess();
    } catch (err) {
      Alert.alert('Save Error', err?.message || 'Failed to save progress.');
    } finally {
      setSavingList(false);
    }
  }, [activeTallyList, savingList, listTitle, supplierName, invoiceNumber, notes, plannedRows, restaurantId, onSuccess]);

  const handleDeleteList = useCallback(
    listId => {
      Alert.alert('Delete Bazaar List?', 'Remove this pending bazaar list?', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await deleteBazaarList(restaurantId, listId, supabase);
            if (res.success) {
              setSavedLists(res.lists);
              if (onSuccess) await onSuccess();
            }
          }
        }
      ]);
    },
    [restaurantId, onSuccess]
  );

  const handleSubmitTalliedStock = useCallback(
    async allowZeroRates => {
      if (submittingRef.current || isSubmitting || !activeTallyList) return;
      if (checkedRows.length === 0) {
        Alert.alert('Nothing Received', 'Select at least one received item with Qty > 0.');
        return;
      }

      if (!allowZeroRates && zeroRateCheckedCount > 0) {
        Alert.alert(
          'Missing Bazaar Rates',
          `${zeroRateCheckedCount} received item(s) still have Rs. 0 rate. Fill actual rates or proceed anyway.`,
          [
            { text: 'Fill Rates', style: 'cancel' },
            { text: 'Proceed Anyway', onPress: () => handleSubmitTalliedStock(true) }
          ]
        );
        return;
      }

      submittingRef.current = true;
      setIsSubmitting(true);
      try {
        const key = batchIdempotencyRef.current || `tally_${activeTallyList.id}_${Date.now()}`;
        const res = await executeBulkRecipePurchase(
          {
            restaurantId,
            rows: plannedRows,
            supplierName,
            invoiceNumber,
            notes,
            actorRole,
            batchIdempotencyKey: key,
            plannedRecipesSummary: activeTallyList.selectedBatchLabels?.join(', ') || activeTallyList.title
          },
          supabase
        );

        if (!res.success && !res.skipped) {
          throw new Error(res.error || 'Bulk purchase failed.');
        }

        const completedRecord = {
          ...activeTallyList,
          title: listTitle.trim() || activeTallyList.title,
          status: 'completed',
          supplierName,
          invoiceNumber,
          notes,
          rows: plannedRows,
          actualTotal: res.totalAmount ?? tallySummary.actualTotal,
          purchaseId: res.purchaseId,
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        const saveRes = await saveBazaarList(restaurantId, completedRecord, supabase);
        if (saveRes.success) setSavedLists(saveRes.lists);

        batchIdempotencyRef.current = null;
        setActiveTallyList(null);
        setViewMode('lists');
        Alert.alert(
          'Inventory Updated',
          `${res.updatedItemsCount || checkedRows.length} items stocked in. Final Bill: Rs.${formatCurrency(res.totalAmount ?? tallySummary.actualTotal)}`
        );
        if (onSuccess) await onSuccess();
      } catch (err) {
        Alert.alert('Stock-In Error', err?.message || 'Failed to submit tallied stock.');
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [
      isSubmitting,
      activeTallyList,
      checkedRows.length,
      zeroRateCheckedCount,
      restaurantId,
      plannedRows,
      supplierName,
      invoiceNumber,
      notes,
      actorRole,
      listTitle,
      tallySummary.actualTotal,
      onSuccess
    ]
  );

  // 5. useEffect
  useEffect(() => {
    if (!visible) {
      initialModePickedRef.current = false;
      setActiveTallyList(null);
      setRecipeSearch('');
      setPortionMap({});
      setQtyMode('exact');
      setPlannedRows([]);
      setQtyInputs({});
      setRateInputs({});
      setAmountInputs({});
      setExportingType(null);
      setInvoiceNumber('');
      setNotes('');
      setShowExtraPicker(false);
      setStatusMessage('');
      batchIdempotencyRef.current = null;
      return;
    }

    if (!restaurantId) return;
    let cancelled = false;
    setLoadingLists(true);
    fetchBazaarLists(restaurantId, supabase)
      .then(lists => {
        if (cancelled) return;
        setSavedLists(lists);
        if (!initialModePickedRef.current) {
          initialModePickedRef.current = true;
          const hasPending = lists.some(l => l.status !== 'completed');
          setViewMode(hasPending ? 'lists' : 'create_select');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLists(false);
      });

    return () => {
      cancelled = true;
    };
  }, [visible, restaurantId]);

  if (!visible) return null;

  const activeDishLabels =
    viewMode === 'tally' ? activeTallyList?.selectedBatchLabels || [] : selectedBatchLabels;

  const currentExportPayload = {
    restaurantName,
    title: listTitle || activeTallyList?.title || selectedBatchLabels.join(', ') || 'Bazaar Purchase List',
    status: viewMode === 'tally' ? activeTallyList?.status || 'pending' : 'draft',
    qtyMode,
    supplierName,
    invoiceNumber,
    notes,
    createdAt: activeTallyList?.createdAt,
    selectedBatchLabels: activeDishLabels,
    rows: plannedRows,
    estimatedTotal: viewMode === 'tally' ? tallySummary.estimatedTotal : estimatedBillTotal,
    actualTotal: viewMode === 'tally' ? tallySummary.actualTotal : estimatedBillTotal
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => !isSubmitting && !savingList && onClose()}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.title}>
                {viewMode === 'lists'
                  ? 'Bazaar Lists & Tally Stock-In'
                  : viewMode === 'create_select'
                  ? 'Create Bazaar List (1/2)'
                  : viewMode === 'create_review'
                  ? 'Save Bazaar List (2/2)'
                  : `Tally: ${activeTallyList?.title || 'Bazaar List'}`}
              </Text>
              <Text style={styles.subtitle}>
                {viewMode === 'lists'
                  ? 'Create list first -> Tally received qty & rate -> Submit stock'
                  : viewMode === 'create_select'
                  ? 'Pick recipes and portions (e.g. 50 or 100)'
                  : viewMode === 'create_review'
                  ? 'Stock is NOT added yet. Review approx budget and save list.'
                  : 'Verify Ordered vs Received Qty & Actual Rate before submitting'}
              </Text>
            </View>
            <TouchableOpacity onPress={() => !isSubmitting && !savingList && onClose()} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color="#475569" />
            </TouchableOpacity>
          </View>

          {viewMode !== 'tally' && (
            <View style={styles.navPillsRow}>
              <TouchableOpacity
                style={[styles.navPill, viewMode === 'lists' && styles.navPillActive]}
                onPress={() => setViewMode('lists')}
              >
                <Text style={[styles.navPillText, viewMode === 'lists' && styles.navPillTextActive]}>
                  Pending Tally ({pendingLists.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.navPill,
                  (viewMode === 'create_select' || viewMode === 'create_review') && styles.navPillActive
                ]}
                onPress={() =>
                  setViewMode(plannedRows.length > 0 && viewMode === 'create_review' ? 'create_review' : 'create_select')
                }
              >
                <Text
                  style={[
                    styles.navPillText,
                    (viewMode === 'create_select' || viewMode === 'create_review') && styles.navPillTextActive
                  ]}
                >
                  + Create Bazaar List
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {!!statusMessage && (
            <View style={styles.successBanner}>
              <Text style={styles.successBannerText}>{statusMessage}</Text>
            </View>
          )}

          {viewMode === 'lists' && (
            <>
              <ScrollView style={styles.bodyScroll} showsVerticalScrollIndicator={false}>
                {loadingLists ? (
                  <View style={styles.emptyBox}>
                    <ActivityIndicator color="#059669" />
                    <Text style={styles.emptySub}>Loading saved bazaar lists...</Text>
                  </View>
                ) : pendingLists.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyTitle}>No Pending Bazaar Lists</Text>
                    <Text style={styles.emptySub}>
                      Tap "+ Create Bazaar List" to generate a list for 50 or 100 portions first, then tally it here when goods arrive.
                    </Text>
                  </View>
                ) : (
                  pendingLists.map(list => {
                    const count = (list.rows || []).filter(r => r.included && Number(r.buyQty) > 0).length;
                    return (
                      <View key={list.id} style={styles.pendingListCard}>
                        <View style={styles.pendingTopRow}>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: '#b45309' }}>Pending Tally</Text>
                          <Text style={styles.pendingEstText}>Est: Rs.{formatCurrency(list.estimatedTotal)}</Text>
                        </View>
                        <Text style={styles.pendingTitle}>{list.title}</Text>
                        {Array.isArray(list.selectedBatchLabels) && list.selectedBatchLabels.length > 0 && (
                          <Text style={{ fontSize: 11, fontWeight: '600', color: '#475569', marginTop: 3 }}>
                            {list.selectedBatchLabels.join(' · ')}
                          </Text>
                        )}
                        <Text style={styles.pendingMeta}>
                          {count} items | {list.supplierName} | By {list.createdBy}
                        </Text>
                        <View style={styles.pendingActionsRow}>
                          <TouchableOpacity
                            style={styles.smallOutlineBtn}
                            onPress={() => handleShareList(list.rows || [], list.selectedBatchLabels || [])}
                          >
                            <Ionicons name="share-social-outline" size={14} color="#0f172a" />
                            <Text style={styles.smallOutlineText}>Share</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.smallOutlineBtn}
                            disabled={exportingType !== null}
                            onPress={() =>
                              handleExportDocument('pdf', {
                                restaurantName,
                                title: list.title,
                                status: list.status,
                                qtyMode: list.qtyMode,
                                supplierName: list.supplierName,
                                createdAt: list.createdAt,
                                selectedBatchLabels: list.selectedBatchLabels || [],
                                rows: (list.rows || []).map(normalizePlannerRowRates),
                                estimatedTotal: list.estimatedTotal,
                                actualTotal: list.actualTotal
                              })
                            }
                          >
                            <Ionicons name="document-text-outline" size={14} color="#0f172a" />
                            <Text style={styles.smallOutlineText}>PDF</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.smallOutlineBtn}
                            disabled={exportingType !== null}
                            onPress={() =>
                              handleExportDocument('png', {
                                restaurantName,
                                title: list.title,
                                status: list.status,
                                qtyMode: list.qtyMode,
                                supplierName: list.supplierName,
                                createdAt: list.createdAt,
                                selectedBatchLabels: list.selectedBatchLabels || [],
                                rows: (list.rows || []).map(normalizePlannerRowRates),
                                estimatedTotal: list.estimatedTotal,
                                actualTotal: list.actualTotal
                              })
                            }
                          >
                            <Ionicons name="image-outline" size={14} color="#0f172a" />
                            <Text style={styles.smallOutlineText}>Img</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.smallDeleteBtn}
                            onPress={() => handleDeleteList(list.id)}
                          >
                            <Ionicons name="trash-outline" size={14} color="#dc2626" />
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.tallyActionBtn}
                            onPress={() => handleOpenTally(list)}
                          >
                            <Text style={styles.tallyActionText}>Tally</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })
                )}

                {completedLists.length > 0 && (
                  <View style={{ marginTop: 12, paddingBottom: 12 }}>
                    <Text style={styles.sectionHeaderLabel}>RECENTLY STOCKED IN ({completedLists.length})</Text>
                    {completedLists.slice(0, 8).map(list => (
                      <View key={list.id} style={styles.completedCard}>
                        <Text style={styles.completedTitle}>{list.title}</Text>
                        <Text style={styles.completedMeta}>
                          Est: Rs.{formatCurrency(list.estimatedTotal)} | Actual: Rs.{formatCurrency(list.actualTotal ?? list.estimatedTotal)}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </ScrollView>

              <View style={styles.footer}>
                <Text style={styles.footerSummary}>{pendingLists.length} pending lists</Text>
                <TouchableOpacity style={styles.primaryBtn} onPress={() => setViewMode('create_select')}>
                  <Text style={styles.primaryBtnText}>+ Create Bazaar List</Text>
                </TouchableOpacity>
              </View>
            </>
          )}

          {viewMode === 'create_select' && (
            <>
              <View style={styles.searchBar}>
                <Ionicons name="search-outline" size={16} color="#94a3b8" />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search created recipes..."
                  placeholderTextColor="#94a3b8"
                  value={recipeSearch}
                  onChangeText={setRecipeSearch}
                />
              </View>

              <View style={styles.presetBar}>
                <TouchableOpacity style={styles.presetChip} onPress={() => handleApplyPresetAll(50)}>
                  <Text style={styles.presetChipText}>All = 50</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.presetChip} onPress={() => handleApplyPresetAll(100)}>
                  <Text style={styles.presetChipText}>All = 100</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.presetChipMuted} onPress={() => setPortionMap({})}>
                  <Text style={styles.presetChipMutedText}>Clear All</Text>
                </TouchableOpacity>
              </View>

              <ScrollView style={styles.bodyScroll} showsVerticalScrollIndicator={false}>
                {filteredRecipes.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyTitle}>No configured recipes found</Text>
                    <Text style={styles.emptySub}>Create recipes with ingredients first.</Text>
                  </View>
                ) : (
                  filteredRecipes.map(recipe => {
                    const portions = portionMap[recipe.id] || 0;
                    const ingCount = recipe.inventory_recipe_ingredients?.length || 0;
                    return (
                      <View
                        key={recipe.id}
                        style={[styles.recipeCard, portions > 0 && styles.recipeCardActive]}
                      >
                        <View style={styles.recipeCardTop}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.recipeTitle}>{recipe.displayLabel}</Text>
                            <Text style={styles.recipeMeta}>{ingCount} raw items / portion</Text>
                          </View>
                          <TextInput
                            style={styles.portionInput}
                            keyboardType="numeric"
                            placeholder="0"
                            value={portions > 0 ? String(portions) : ''}
                            onChangeText={val => handlePortionChange(recipe.id, val)}
                          />
                        </View>
                        <View style={styles.quickPortionRow}>
                          {[25, 50, 100].map(preset => (
                            <TouchableOpacity
                              key={preset}
                              onPress={() => handlePortionChange(recipe.id, String(preset))}
                              style={[styles.quickChip, portions === preset && styles.quickChipActive]}
                            >
                              <Text style={[styles.quickChipText, portions === preset && styles.quickChipTextActive]}>
                                {preset} Portions
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      </View>
                    );
                  })
                )}
              </ScrollView>

              <View style={styles.footer}>
                <Text style={styles.footerSummary}>
                  {selectedBatches.length} recipes | {previewRowsCount} raw items
                </Text>
                <TouchableOpacity
                  style={[styles.primaryBtn, selectedBatches.length === 0 && styles.disabledBtn]}
                  disabled={selectedBatches.length === 0}
                  onPress={handleBuildShoppingList}
                >
                  <Text style={styles.primaryBtnText}>Generate List</Text>
                </TouchableOpacity>
              </View>
            </>
          )}

          {(viewMode === 'create_review' || viewMode === 'tally') && (
            <>
              {viewMode === 'tally' ? (
                <View style={styles.tallySummaryBar}>
                  <View style={styles.tallyCol}>
                    <Text style={styles.tallyColLabel}>LIST EST.</Text>
                    <Text style={styles.tallyColVal}>Rs.{formatCurrency(tallySummary.estimatedTotal)}</Text>
                  </View>
                  <View style={styles.tallyCol}>
                    <Text style={styles.tallyColLabel}>ACTUAL BILL</Text>
                    <Text style={[styles.tallyColVal, { color: '#34d399' }]}>Rs.{formatCurrency(tallySummary.actualTotal)}</Text>
                  </View>
                  <View style={styles.tallyCol}>
                    <Text style={styles.tallyColLabel}>DIFF</Text>
                    <Text style={styles.tallyColVal}>
                      {tallySummary.variance > 0
                        ? `+Rs.${formatCurrency(tallySummary.variance)}`
                        : tallySummary.variance < 0
                        ? `-Rs.${formatCurrency(Math.abs(tallySummary.variance))}`
                        : 'Rs.0'}
                    </Text>
                  </View>
                </View>
              ) : (
                <View style={styles.modeRow}>
                  <TouchableOpacity
                    style={[styles.modeBtn, qtyMode === 'exact' && styles.modeBtnActive]}
                    onPress={() => handleApplyQtyMode('exact')}
                  >
                    <Text style={[styles.modeBtnText, qtyMode === 'exact' && styles.modeBtnTextActive]}>
                      Exact Recipe Qty
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modeBtn, qtyMode === 'shortfall' && styles.modeBtnActive]}
                    onPress={() => handleApplyQtyMode('shortfall')}
                  >
                    <Text style={[styles.modeBtnText, qtyMode === 'shortfall' && styles.modeBtnTextActive]}>
                      Shortfall Only
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.shareBtn}
                    disabled={exportingType !== null}
                    onPress={() => handleExportDocument('pdf', currentExportPayload)}
                  >
                    <Ionicons name="document-text-outline" size={14} color="#0f172a" />
                    <Text style={styles.shareBtnText}>PDF</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.shareBtn}
                    disabled={exportingType !== null}
                    onPress={() => handleExportDocument('png', currentExportPayload)}
                  >
                    <Ionicons name="image-outline" size={14} color="#0f172a" />
                    <Text style={styles.shareBtnText}>Img</Text>
                  </TouchableOpacity>
                </View>
              )}

              {activeDishLabels.length > 0 && (
                <View style={styles.dishesBanner}>
                  <View style={styles.dishesBannerTop}>
                    <Text style={styles.dishesBannerLabel}>
                      ALL INCLUDED DISHES ({activeDishLabels.length})
                    </Text>
                    {viewMode === 'tally' && (
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TouchableOpacity
                          style={styles.miniExportBtn}
                          disabled={exportingType !== null}
                          onPress={() => handleExportDocument('pdf', currentExportPayload)}
                        >
                          <Text style={styles.miniExportText}>PDF</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.miniExportBtn}
                          disabled={exportingType !== null}
                          onPress={() => handleExportDocument('png', currentExportPayload)}
                        >
                          <Text style={styles.miniExportText}>Img</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                  <Text style={styles.selectedDishSummary} numberOfLines={2}>
                    Dishes: {activeDishLabels.join(' · ')}
                  </Text>
                </View>
              )}

              {zeroRateCheckedCount > 0 && (
                <View style={styles.warnBanner}>
                  <Text style={styles.warnBannerText}>
                    {zeroRateCheckedCount} item(s) need Bazaar Rate for exact bill estimate.
                  </Text>
                </View>
              )}

              <ScrollView style={styles.bodyScroll} showsVerticalScrollIndicator={false}>
                <TextInput
                  style={[styles.metaInput, { marginBottom: 6 }]}
                  placeholder="List Name"
                  value={listTitle}
                  onChangeText={setListTitle}
                />
                <View style={styles.metaRow}>
                  <TextInput
                    style={[styles.metaInput, { flex: 1 }]}
                    placeholder="Supplier / Market"
                    value={supplierName}
                    onChangeText={setSupplierName}
                  />
                  <TextInput
                    style={[styles.metaInput, { flex: 1 }]}
                    placeholder={viewMode === 'tally' ? 'Actual Bill #' : 'Notes (Optional)'}
                    value={viewMode === 'tally' ? invoiceNumber : notes}
                    onChangeText={val => (viewMode === 'tally' ? setInvoiceNumber(val) : setNotes(val))}
                  />
                </View>

                {plannedRows.map(row => {
                  const isZeroRate = row.included && Number(row.buyQty) > 0 && Number(row.approxRate || 0) <= 0;
                  const plannedQty = row.plannedQty ?? row.buyQty;
                  const plannedUnit = row.plannedUnit ?? row.buyUnit;
                  const plannedRate = row.plannedRate ?? row.approxRate;
                  const qtyDiff = parseFloat((Number(row.buyQty || 0) - Number(plannedQty || 0)).toFixed(3));
                  const rateDiff = parseFloat((Number(row.approxRate || 0) - Number(plannedRate || 0)).toFixed(2));

                  return (
                    <View
                      key={row.inventoryItemId}
                      style={[styles.itemCard, !row.included && { opacity: 0.5 }]}
                    >
                      <View style={styles.itemCardHeader}>
                        <TouchableOpacity
                          style={styles.checkToggle}
                          onPress={() => handleRowChange(row.inventoryItemId, { included: !row.included })}
                        >
                          <Ionicons
                            name={row.included ? 'checkbox' : 'square-outline'}
                            size={20}
                            color={row.included ? '#059669' : '#94a3b8'}
                          />
                          <Text style={styles.itemName}>{row.itemName}</Text>
                        </TouchableOpacity>
                        <Text style={styles.lineTotalText}>Rs.{formatCurrency(row.lineTotal)}</Text>
                      </View>

                      {row.recipeBreakdown.length > 0 && (
                        <Text style={styles.breakdownText}>
                          {row.recipeBreakdown
                            .map(b => `${b.dishLabel} (${formatStock(b.qtyInBuyUnit)} ${row.buyUnit})`)
                            .join(', ')}
                        </Text>
                      )}

                      {viewMode === 'create_review' ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9' }}>
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 10, fontWeight: '600', color: '#64748b' }}>Required</Text>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#0f172a', marginTop: 1 }}>
                              {formatStock(row.requiredInBuyUnit)} {row.buyUnit}
                            </Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 10, fontWeight: '600', color: '#64748b' }}>In Stock</Text>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#0f172a', marginTop: 1 }}>
                              {formatStock(row.currentStockInBuyUnit)} {row.buyUnit}
                            </Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 10, fontWeight: '600', color: row.shortfallInBuyUnit > 0 ? '#b45309' : '#64748b' }}>Shortfall</Text>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: row.shortfallInBuyUnit > 0 ? '#b45309' : '#0f172a', marginTop: 1 }}>
                              {formatStock(row.shortfallInBuyUnit)} {row.buyUnit}
                            </Text>
                          </View>
                        </View>
                      ) : (
                        <View style={styles.tallyOrderedRow}>
                          <Text style={styles.tallyOrderedText}>
                            List Ordered: {plannedQty > 0 ? `${formatStock(plannedQty)} ${plannedUnit} @ Rs.${formatCurrency(plannedRate)}/${row.rateUnit}` : 'Extra Item'}
                          </Text>
                          {plannedQty > 0 && (
                            <Text style={styles.tallyDiffText}>
                              {qtyDiff === 0 ? 'Qty Matched' : qtyDiff > 0 ? `+${formatStock(qtyDiff)} extra` : `${formatStock(qtyDiff)} short`}
                              {' | '}
                              {rateDiff === 0 ? 'Rate Same' : rateDiff > 0 ? `+Rs.${formatCurrency(rateDiff)}` : `-Rs.${formatCurrency(Math.abs(rateDiff))}`}
                            </Text>
                          )}
                        </View>
                      )}

                      <View style={styles.inputsRow}>
                        <View style={styles.inputGroup}>
                          <Text style={styles.fieldLabel}>{viewMode === 'tally' ? 'Received Qty' : 'List Qty'}</Text>
                          <View style={styles.qtyUnitWrap}>
                            <TextInput
                              style={styles.numInput}
                              keyboardType="numeric"
                              value={qtyInputs[row.inventoryItemId] ?? String(row.buyQty)}
                              onChangeText={raw => {
                                setQtyInputs(prev => ({ ...prev, [row.inventoryItemId]: raw }));
                                const num = parseFloat(raw);
                                handleRowChange(row.inventoryItemId, {
                                  buyQty: Number.isFinite(num) && num >= 0 ? num : 0,
                                  included: Number.isFinite(num) && num > 0
                                });
                              }}
                            />
                            <TouchableOpacity style={styles.unitBtn} onPress={() => handleCycleRowUnit(row)}>
                              <Text style={styles.unitBtnText}>{row.buyUnit}</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      </View>

                      <View style={styles.inputsRow}>
                        <View style={styles.inputGroup}>
                          <Text style={styles.fieldLabel}>
                            Rate / {row.rateUnit}
                          </Text>
                          <TextInput
                            style={[styles.numInput, isZeroRate && styles.numInputWarn]}
                            keyboardType="numeric"
                            placeholder="0"
                            value={rateInputs[row.inventoryItemId] ?? String(row.approxRate)}
                            onChangeText={raw => {
                              setRateInputs(prev => ({ ...prev, [row.inventoryItemId]: raw }));
                              const num = parseFloat(raw);
                              handleRowChange(row.inventoryItemId, {
                                approxRate: Number.isFinite(num) && num >= 0 ? num : 0
                              });
                            }}
                          />
                        </View>

                        <View style={styles.inputGroup}>
                          <Text style={styles.fieldLabel}>Amount (Rs.)</Text>
                          <TextInput
                            style={[styles.numInput, styles.amountInputHighlight]}
                            keyboardType="numeric"
                            placeholder="0"
                            value={amountInputs[row.inventoryItemId] ?? String(row.lineTotal)}
                            onChangeText={raw => handleRowAmountChange(row.inventoryItemId, raw)}
                          />
                        </View>
                      </View>
                    </View>
                  );
                })}

                {availableExtraItems.length > 0 && (
                  <View style={{ marginTop: 6, marginBottom: 14 }}>
                    <TouchableOpacity style={styles.addExtraBtn} onPress={() => setShowExtraPicker(p => !p)}>
                      <Ionicons name="add-circle-outline" size={16} color="#0f172a" />
                      <Text style={styles.addExtraBtnText}>Add Extra Market Item</Text>
                    </TouchableOpacity>
                    {showExtraPicker && (
                      <ScrollView style={[styles.extraPickerBox, { maxHeight: 160 }]} nestedScrollEnabled>
                        {availableExtraItems.map(it => (
                          <TouchableOpacity key={it.id} style={styles.extraOption} onPress={() => handleAddExtraItem(it)}>
                            <Text style={styles.extraOptionText}>
                              {it.name} ({formatStock(it.current_stock)} {it.unit})
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    )}
                  </View>
                )}
              </ScrollView>

              {viewMode === 'create_review' ? (
                <View style={styles.footer}>
                  <TouchableOpacity style={styles.backChipBtn} disabled={savingList} onPress={() => setViewMode('create_select')}>
                    <Ionicons name="arrow-back" size={14} color="#334155" />
                    <Text style={styles.backChipText}>Portions</Text>
                  </TouchableOpacity>
                  <View style={{ flex: 1, marginHorizontal: 8 }}>
                    <Text style={styles.footerSummary}>{checkedRows.length} items</Text>
                    <Text style={styles.footerTotal}>Est: Rs.{formatCurrency(estimatedBillTotal)}</Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.submitBtn, (savingList || checkedRows.length === 0) && styles.disabledBtn]}
                    disabled={savingList || checkedRows.length === 0}
                    onPress={handleSaveNewBazaarList}
                  >
                    {savingList ? (
                      <ActivityIndicator color="#ffffff" size="small" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Save Bazaar List</Text>
                    )}
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.footer}>
                  <TouchableOpacity style={styles.backChipBtn} disabled={isSubmitting || savingList} onPress={handleSaveTallyProgress}>
                    <Ionicons name="save-outline" size={14} color="#334155" />
                    <Text style={styles.backChipText}>Save</Text>
                  </TouchableOpacity>
                  <View style={{ flex: 1, marginHorizontal: 8 }}>
                    <Text style={styles.footerSummary}>{checkedRows.length} items</Text>
                    <Text style={styles.footerTotal}>Bill: Rs.{formatCurrency(tallySummary.actualTotal)}</Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.submitBtn, (isSubmitting || checkedRows.length === 0) && styles.disabledBtn]}
                    disabled={isSubmitting || checkedRows.length === 0}
                    onPress={() => handleSubmitTalliedStock(false)}
                  >
                    {isSubmitting ? (
                      <ActivityIndicator color="#ffffff" size="small" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Submit to Stock</Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '93%',
    minHeight: '75%',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 16
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0'
  },
  title: { fontSize: 15, fontWeight: '800', color: '#0f172a' },
  subtitle: { fontSize: 11, color: '#64748b', marginTop: 2 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center'
  },
  navPillsRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  navPill: { flex: 1, paddingVertical: 8, borderRadius: 10, backgroundColor: '#f1f5f9', alignItems: 'center' },
  navPillActive: { backgroundColor: '#0f172a' },
  navPillText: { fontSize: 11, fontWeight: '700', color: '#475569' },
  navPillTextActive: { color: '#ffffff' },
  successBanner: {
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#6ee7b7',
    borderRadius: 8,
    padding: 8,
    marginTop: 8
  },
  successBannerText: { fontSize: 11, fontWeight: '700', color: '#065f46' },
  pendingListCard: {
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10
  },
  pendingTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  pendingBadge: {
    fontSize: 9,
    fontWeight: '800',
    color: '#92400e',
    backgroundColor: '#fef3c7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6
  },
  pendingEstText: { fontSize: 12, fontWeight: '800', color: '#0f172a' },
  pendingTitle: { fontSize: 13, fontWeight: '800', color: '#0f172a' },
  pendingMeta: { fontSize: 11, color: '#64748b', marginTop: 2 },
  pendingActionsRow: { flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'center' },
  smallOutlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#ffffff'
  },
  smallOutlineText: { fontSize: 11, fontWeight: '700', color: '#0f172a' },
  smallDeleteBtn: {
    padding: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fecaca',
    backgroundColor: '#fef2f2'
  },
  tallyActionBtn: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center'
  },
  tallyActionText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  sectionHeaderLabel: { fontSize: 10, fontWeight: '800', color: '#94a3b8', marginBottom: 6 },
  completedCard: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    padding: 10,
    marginBottom: 6
  },
  completedTitle: { fontSize: 12, fontWeight: '700', color: '#0f172a' },
  completedMeta: { fontSize: 11, color: '#64748b', marginTop: 2 },
  tallySummaryBar: {
    flexDirection: 'row',
    backgroundColor: '#0f172a',
    borderRadius: 10,
    padding: 10,
    marginTop: 8,
    marginBottom: 6
  },
  tallyCol: { flex: 1 },
  tallyColLabel: { fontSize: 9, fontWeight: '700', color: '#94a3b8' },
  tallyColVal: { fontSize: 12, fontWeight: '800', color: '#ffffff', marginTop: 1 },
  tallyOrderedRow: {
    marginTop: 6,
    padding: 6,
    borderRadius: 8,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0'
  },
  tallyOrderedText: { fontSize: 11, fontWeight: '700', color: '#334155' },
  tallyDiffText: { fontSize: 10, fontWeight: '700', color: '#0369a1', marginTop: 2 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 10,
    marginTop: 10,
    height: 38
  },
  searchInput: { flex: 1, marginLeft: 6, fontSize: 12, color: '#0f172a', fontWeight: '600' },
  presetBar: { flexDirection: 'row', gap: 8, marginTop: 8, marginBottom: 8 },
  presetChip: { backgroundColor: '#0f172a', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  presetChipText: { color: '#ffffff', fontSize: 11, fontWeight: '700' },
  presetChipMuted: { backgroundColor: '#f1f5f9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  presetChipMutedText: { color: '#64748b', fontSize: 11, fontWeight: '700' },
  bodyScroll: { flex: 1, marginTop: 6 },
  emptyBox: { paddingVertical: 32, alignItems: 'center', paddingHorizontal: 16 },
  emptyTitle: { fontSize: 13, fontWeight: '700', color: '#334155' },
  emptySub: { fontSize: 11, color: '#94a3b8', marginTop: 4, textAlign: 'center' },
  recipeCard: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    padding: 10,
    marginBottom: 8
  },
  recipeCardActive: { borderColor: '#059669', backgroundColor: '#f0fdf4' },
  recipeCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  recipeTitle: { fontSize: 13, fontWeight: '800', color: '#0f172a' },
  recipeMeta: { fontSize: 11, color: '#64748b', marginTop: 2 },
  portionInput: {
    width: 64,
    height: 34,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    backgroundColor: '#ffffff',
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '800',
    color: '#0f172a'
  },
  quickPortionRow: { flexDirection: 'row', gap: 6, marginTop: 8 },
  quickChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0'
  },
  quickChipActive: { backgroundColor: '#0f172a', borderColor: '#0f172a' },
  quickChipText: { fontSize: 10, fontWeight: '700', color: '#475569' },
  quickChipTextActive: { color: '#ffffff' },
  modeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, marginBottom: 6 },
  modeBtn: { flex: 1, paddingVertical: 7, borderRadius: 8, backgroundColor: '#f1f5f9', alignItems: 'center' },
  modeBtnActive: { backgroundColor: '#0f172a' },
  modeBtnText: { fontSize: 11, fontWeight: '700', color: '#475569' },
  modeBtnTextActive: { color: '#ffffff' },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#e2e8f0'
  },
  shareBtnText: { fontSize: 11, fontWeight: '700', color: '#0f172a' },
  warnBanner: {
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fcd34d',
    borderRadius: 8,
    padding: 8,
    marginBottom: 6
  },
  warnBannerText: { fontSize: 11, fontWeight: '700', color: '#92400e' },
  metaRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  metaInput: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a'
  },
  itemCard: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    padding: 10,
    marginBottom: 8
  },
  itemCardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  checkToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  itemName: { fontSize: 13, fontWeight: '800', color: '#0f172a', flexShrink: 1 },
  lineTotalText: { fontSize: 13, fontWeight: '800', color: '#059669' },
  breakdownText: { fontSize: 10, color: '#64748b', marginTop: 3 },
  metricsRow: { flexDirection: 'row', gap: 6, marginTop: 8 },
  metricChip: {
    flex: 1,
    backgroundColor: '#f8fafc',
    borderRadius: 6,
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0'
  },
  metricChipAmber: { backgroundColor: '#fffbeb', borderColor: '#fde68a' },
  metricLabel: { fontSize: 9, fontWeight: '700', color: '#64748b', textTransform: 'uppercase' },
  metricValue: { fontSize: 11, fontWeight: '800', color: '#0f172a', marginTop: 1 },
  inputsRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  inputGroup: { flex: 1 },
  fieldLabel: { fontSize: 10, fontWeight: '700', color: '#475569', marginBottom: 3 },
  qtyUnitWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  numInput: {
    flex: 1,
    height: 34,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 8,
    fontSize: 12,
    fontWeight: '800',
    color: '#0f172a',
    backgroundColor: '#ffffff'
  },
  numInputWarn: { borderColor: '#f59e0b', backgroundColor: '#fffbeb' },
  amountInputHighlight: { borderColor: '#059669', backgroundColor: '#ecfdf5', color: '#065f46' },
  selectedDishSummary: { fontSize: 11, fontWeight: '600', color: '#475569', marginTop: 4, lineHeight: 16 },
  dishChipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  dishChipText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#334155',
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6
  },
  dishesBanner: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    padding: 8,
    marginBottom: 6
  },
  dishesBannerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  dishesBannerLabel: { fontSize: 9, fontWeight: '800', color: '#64748b' },
  miniExportBtn: {
    backgroundColor: '#e2e8f0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6
  },
  miniExportText: { fontSize: 10, fontWeight: '800', color: '#0f172a' },
  unitBtn: {
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#e2e8f0',
    justifyContent: 'center',
    alignItems: 'center'
  },
  unitBtnText: { fontSize: 11, fontWeight: '800', color: '#0f172a' },
  addExtraBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc'
  },
  addExtraBtnText: { fontSize: 12, fontWeight: '700', color: '#0f172a' },
  extraPickerBox: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    backgroundColor: '#ffffff',
    padding: 6
  },
  extraOption: { paddingVertical: 8, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  extraOptionText: { fontSize: 12, fontWeight: '600', color: '#0f172a' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0'
  },
  footerSummary: { fontSize: 11, fontWeight: '700', color: '#64748b' },
  footerTotal: { fontSize: 13, fontWeight: '800', color: '#059669' },
  primaryBtn: { backgroundColor: '#0f172a', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
  submitBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    minWidth: 110,
    alignItems: 'center'
  },
  primaryBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  disabledBtn: { opacity: 0.5 },
  backChipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#f1f5f9'
  },
  backChipText: { fontSize: 11, fontWeight: '700', color: '#334155' }
});
