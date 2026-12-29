import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput,
  ActivityIndicator, ScrollView, Modal, Platform,
  Alert, KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { fetchWithAuth } from '../lib/apiClient';
import { COLORS, FONTS, RADIUS, SHADOWS, formatCurrency } from '../lib/theme';
import { CONFIG } from '../shared/config';

export default function WaiterPunchScreen({ route }) {
  const profile = route?.params?.profile ?? {};
  const restaurantId = profile?.restaurant_id;

  const [orderType, setOrderType] = useState('dine_in');
  const [tables, setTables] = useState([]);
  const [categories, setCategories] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [selectedTable, setSelectedTable] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [cart, setCart] = useState([]);
  const [search, setSearch] = useState('');
  const [notes, setNotes] = useState('');
  const [markPaid, setMarkPaid] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showCart, setShowCart] = useState(false);

  const [selectedVariantItem, setSelectedVariantItem] = useState(null);
  const [variantModalVisible, setVariantModalVisible] = useState(false);
  const [allMenuItemsRaw, setAllMenuItemsRaw] = useState([]);
  const [aggConfig, setAggConfig] = useState({ enabled: true });
  const [aggPrices, setAggPrices] = useState({});
  const [externalOrderId, setExternalOrderId] = useState('');
  const isAggregatorMode = orderType === 'swiggy' || orderType === 'zomato';

  const isSubmittingRef = useRef(false);

  const loadData = useCallback(async () => {
    if (!restaurantId) { setLoading(false); return; }
    try {
      const [{ data: t }, { data: c }, { data: m }] = await Promise.all([
        supabase.from('tables').select('*').eq('restaurant_id', restaurantId).order('name'),
        supabase.from('categories').select('*').eq('restaurant_id', restaurantId),
        supabase.from('menu_items').select('*, menu_item_variants(*)').eq('restaurant_id', restaurantId).order('name'),
      ]);
      const tableList = t || [];
      const fullItems = m || [];
      setTables(tableList);
      setCategories(c || []);
      setAllMenuItemsRaw(fullItems);
      setMenuItems(fullItems.filter(it => it.is_available !== false));
      if (tableList.length > 0) setSelectedTable(tableList[0]);
      // Load Swiggy/Zomato config & rates silently
      try {
        const base = CONFIG.API_BASE_URL || 'https://www.cleverops.in';
        const cfgRes = await fetchWithAuth(`${base}/api/staff/aggregator-reconcile?restaurantId=${encodeURIComponent(restaurantId)}&mode=config`);
        if (cfgRes.ok) {
          const cfgJson = await cfgRes.json();
          if (cfgJson?.config) setAggConfig(cfgJson.config);
          if (cfgJson?.prices) setAggPrices(cfgJson.prices);
        }
      } catch (_) {}
    } catch (e) {
      console.log('WaiterPunch load error:', e?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [restaurantId]);

  useEffect(() => { loadData(); }, [restaurantId]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  function handleItemClick(item) {
    const vars = item.menu_item_variants || item.variants || [];
    if (vars.length > 0) {
      setSelectedVariantItem(item);
      setVariantModalVisible(true);
    } else {
      addToCart(item, null);
    }
  }

  function addToCart(item, variant = null) {
    const variantId = variant ? variant.id : null;
    const variantName = variant ? variant.name : null;
    const itemPrice = variant ? Number(variant.price) : Number(item.price);
    const cartKey = variantId ? `${item.id}_${variantId}` : `${item.id}`;

    setCart(prev => {
      const existing = prev.find(c => c.cartKey === cartKey);
      if (existing) {
        return prev.map(c => c.cartKey === cartKey ? { ...c, quantity: c.quantity + 1 } : c);
      }
      return [...prev, {
        ...item,
        cartKey,
        variantId,
        variantName,
        price: itemPrice,
        quantity: 1,
        notes: ''
      }];
    });

    if (variantModalVisible) {
      setVariantModalVisible(false);
      setSelectedVariantItem(null);
    }
  }

  function removeFromCart(cartKey) {
    setCart(prev => {
      const existing = prev.find(c => c.cartKey === cartKey);
      if (existing?.quantity === 1) return prev.filter(c => c.cartKey !== cartKey);
      return prev.map(c => c.cartKey === cartKey ? { ...c, quantity: c.quantity - 1 } : c);
    });
  }

  function getQuantity(itemId) {
    return cart.filter(c => c.id === itemId).reduce((sum, c) => sum + c.quantity, 0);
  }

  function resolvePlatformPrice(item, variant = null) {
    const basePrice = variant ? Number(variant.price) : Number(item.price || 0);
    if (!isAggregatorMode) return basePrice;
    if (variant?.id && aggPrices[`${item.id}::${variant.id}`]?.[orderType] != null) {
      return Number(aggPrices[`${item.id}::${variant.id}`][orderType]);
    }
    if (aggPrices[item.id]?.[orderType] != null) {
      return Number(aggPrices[item.id][orderType]);
    }
    return basePrice;
  }

  const cartTotal = cart.reduce((s, i) => s + resolvePlatformPrice(i, i.variantId ? { id: i.variantId, price: i.price } : null) * i.quantity, 0);
  const cartCount = cart.reduce((s, i) => s + i.quantity, 0);

  const sourceMenuItems = isAggregatorMode && allMenuItemsRaw.length > 0 ? allMenuItemsRaw : menuItems;
  const filteredItems = sourceMenuItems.filter(item => {
    const matchCat = selectedCategory === 'all' || item.category_id === selectedCategory;
    const matchSearch = !search || item.name.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });

  async function submitOrder() {
    if (isSubmittingRef.current || submitting) return;
    if (cart.length === 0) { Alert.alert('Empty Cart', 'Please add at least one item'); return; }

    // Swiggy / Zomato silent dish-punch branch (auto stock minus, no KDS, no bell)
    if (orderType === 'swiggy' || orderType === 'zomato') {
      isSubmittingRef.current = true;
      setSubmitting(true);
      try {
        const apiEndpoint = `${CONFIG.API_BASE_URL || 'https://www.cleverops.in'}/api/staff/aggregator-punch`;
        const response = await fetchWithAuth(apiEndpoint, {
          method: 'POST',
          body: JSON.stringify({
            restaurantId,
            platform: orderType,
            externalOrderId: externalOrderId.trim() || undefined,
            staffName: profile?.full_name || 'Staff',
            idempotencyKey: `agg_${orderType}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            items: cart.map(item => ({
              menuItemId: item.id,
              variantId: item.variantId || null,
              variantName: item.variantName || null,
              quantity: item.quantity,
              notes: item.notes || '',
            })),
          }),
        });
        const resJson = await response.json().catch(() => ({}));
        if (!response.ok || !resJson.success) {
          throw new Error(resJson.error || `Could not save ${orderType} order.`);
        }
        const label = orderType === 'swiggy' ? 'Swiggy' : 'Zomato';
        Alert.alert(
          `${label} Order Saved`,
          resJson.stockStatus === 'PENDING'
            ? 'Order saved. Marked Stock Pending (will auto-deduct on restock).'
            : 'Order saved.'
        );
        setCart([]);
        setExternalOrderId('');
        setNotes('');
        setShowCart(false);
      } catch (e) {
        Alert.alert('Save Failed', e?.message || 'Could not save order.');
      } finally {
        isSubmittingRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    if (orderType === 'dine_in' && (!selectedTable || !selectedTable.id)) {
      Alert.alert('Select Table', 'Please select a table');
      return;
    }
    if (orderType === 'dine_in' && selectedTable.restaurant_id && selectedTable.restaurant_id !== restaurantId) {
      Alert.alert('Invalid Table', 'Selected table does not belong to this restaurant.');
      return;
    }
    isSubmittingRef.current = true;
    setSubmitting(true);

    const tableNameStr = orderType === 'dine_in'
      ? (selectedTable?.name || `Table ${selectedTable?.table_number || selectedTable?.id}`)
      : 'Takeaway';

    try {
      console.log('[FORENSIC_INVENTORY_TRACE] MOBILE_WAITER_PUNCH_START - Restaurant:', restaurantId);
      const apiEndpoint = `${CONFIG.API_BASE_URL || 'https://www.cleverops.in'}/api/staff/punch-order`;

      const payload = {
        restaurantId,
        tableId: orderType === 'dine_in' ? selectedTable?.id : null,
        items: cart.map(item => ({
          menuItemId: item.id,
          variantId: item.variantId || null,
          variantName: item.variantName || null,
          quantity: item.quantity,
          notes: item.notes || '',
          price: item.price
        })),
        specialInstructions: notes || '',
        orderType,
        paymentStatus: markPaid ? 'paid' : 'pending',
        staffName: profile?.full_name || 'Waiter/Owner',
        idempotencyKey: `punch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      };

      const response = await fetchWithAuth(apiEndpoint, {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      const resJson = await response.json();

      if (!response.ok || !resJson.success || !resJson.order) {
        if (response.status === 409 && resJson.code === 'INSUFFICIENT_STOCK') {
          loadData().catch(() => {});
          const maxMap = resJson.maxOrderableByItem || {};
          const detailLines = cart
            .filter(c => maxMap[c.id])
            .map(c => {
              const cap = maxMap[c.id].maxServings ?? 0;
              return `• ${c.name}: ${cap <= 0 ? 'Sold out' : `${cap} left`}`;
            });
          const msg = detailLines.length > 0
            ? `${resJson.error || 'Some items just sold out.'}\n\n${detailLines.join('\n')}`
            : (resJson.error || 'Some items in this order just sold out.');
          const stockErr = new Error(msg);
          stockErr.isStockShortage = true;
          throw stockErr;
        }
        throw new Error(resJson.error || 'Server rejected order creation');
      }

      const order = resJson.order;
      console.log('[FORENSIC_INVENTORY_TRACE] MOBILE_WAITER_PUNCH_SUCCESS - OrderID:', order.id);

      Alert.alert(
        'Order Placed',
        `Order #${order.id.slice(0, 6)} for ${tableNameStr} (Total: ₹${order.total || cartTotal}) submitted successfully`
      );
      setCart([]);
      setNotes('');
      setMarkPaid(false);
      setShowCart(false);
    } catch (e) {
      console.log('[FORENSIC_INVENTORY_TRACE] MOBILE_WAITER_PUNCH_ERROR:', e?.message);
      Alert.alert(e?.isStockShortage ? 'Insufficient Stock' : 'Order Placement Failed', e?.message || 'Could not save order.');
    } finally {
      isSubmittingRef.current = false;
      setSubmitting(false);
    }
  }

  const renderMenuItem = ({ item }) => {
    const qty = getQuantity(item.id);
    const variants = item.menu_item_variants || item.variants || [];
    const hasVariants = variants.length > 0;

    return (
      <TouchableOpacity
        style={styles.menuCard}
        onPress={() => handleItemClick(item)}
        activeOpacity={0.7}
      >
        <View style={styles.menuCardHeader}>
          <View style={[styles.vegIndicator, { borderColor: item.is_veg === false ? '#ef4444' : '#22c55e' }]}>
            <View style={[styles.vegIndicatorInner, { backgroundColor: item.is_veg === false ? '#ef4444' : '#22c55e' }]} />
          </View>
          <Text style={styles.menuPrice}>
            {hasVariants ? `₹${Math.min(...variants.map(v => resolvePlatformPrice(item, v)))}+` : formatCurrency(resolvePlatformPrice(item))}
          </Text>
          {isAggregatorMode && item.is_available === false && (
            <View style={{ backgroundColor: '#ffe4e6', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, marginLeft: 4 }}>
              <Text style={{ fontSize: 8, fontWeight: '800', color: '#be123c' }}>0 · Off Z/S</Text>
            </View>
          )}
        </View>

        <Text style={styles.menuTitle} numberOfLines={2}>{item.name}</Text>
        {hasVariants && (
          <Text style={{ fontSize: 10, color: '#2563eb', fontWeight: '700', marginTop: 2 }}>
            {variants.length} Portions Available
          </Text>
        )}

        <View style={styles.menuCardFooter}>
          <View
            style={[styles.addBtn, hasVariants && { backgroundColor: '#eff6ff', borderColor: '#2563eb' }]}
          >
            <Ionicons name="add" size={16} color={hasVariants ? '#2563eb' : COLORS.primary} style={{ marginRight: 4 }} />
            <Text style={[styles.addBtnText, hasVariants && { color: '#2563eb' }]}>
              {hasVariants ? 'Select' : (qty > 0 ? `Add (${qty})` : 'Add')}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Punch Order</Text>

        {/* View Cart Button */}
        <TouchableOpacity
          style={styles.cartHeaderBtn}
          onPress={() => setShowCart(true)}
          activeOpacity={0.7}
        >
          <Ionicons name="cart-outline" size={24} color="#0f172a" />
          {cartCount > 0 && (
            <View style={styles.cartBadge}>
              <Text style={styles.cartBadgeText}>{cartCount}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      {/* Modern Segmented Control (Dine-In / Takeaway) */}
      <View style={styles.typeSelectorWrapper}>
        <View style={styles.segmentedControl}>
          <TouchableOpacity
            style={[styles.segmentPill, orderType === 'dine_in' && styles.segmentPillActive]}
            onPress={() => setOrderType('dine_in')}
            activeOpacity={0.8}
          >
            <Text style={[styles.segmentPillText, orderType === 'dine_in' && styles.segmentPillTextActive]}>
              Dine In
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.segmentPill, orderType === 'takeaway' && styles.segmentPillActive]}
            onPress={() => setOrderType('takeaway')}
            activeOpacity={0.8}
          >
            <Text style={[styles.segmentPillText, orderType === 'takeaway' && styles.segmentPillTextActive]}>
              Takeaway
            </Text>
          </TouchableOpacity>

          {aggConfig?.enabled !== false && (
            <>
              <TouchableOpacity
                style={[styles.segmentPill, orderType === 'swiggy' && { backgroundColor: '#FC8019' }]}
                onPress={() => setOrderType('swiggy')}
                activeOpacity={0.8}
              >
                <Text style={[styles.segmentPillText, { color: orderType === 'swiggy' ? '#fff' : '#FC8019' }]}>
                  Swiggy
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.segmentPill, orderType === 'zomato' && { backgroundColor: '#E23744' }]}
                onPress={() => setOrderType('zomato')}
                activeOpacity={0.8}
              >
                <Text style={[styles.segmentPillText, { color: orderType === 'zomato' ? '#fff' : '#E23744' }]}>
                  Zomato
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {/* Table Selector Pills (Dine-In only) */}
      {orderType === 'dine_in' && (
        <View style={styles.tableSection}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tableScrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {tables.map((t, idx) => {
              const selected = selectedTable?.id === t.id;
              const tableNameDisplay = t.name || t.table_number || `Table ${idx + 1}`;
              return (
                <TouchableOpacity
                  key={t.id || idx}
                  style={[styles.tablePill, selected && styles.tablePillSelected]}
                  onPress={() => setSelectedTable(t)}
                >
                  <Text style={[styles.tablePillText, selected && styles.tablePillTextSelected]}>
                    {tableNameDisplay}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      )}

      {/* Search Input */}
      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color="#94a3b8" style={{ marginRight: 8 }} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search menu items..."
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

      {/* Category Horizontal Chips */}
      <View style={styles.categorySection}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <TouchableOpacity
            style={[styles.catChip, selectedCategory === 'all' && styles.catChipActive]}
            onPress={() => setSelectedCategory('all')}
          >
            <Text style={[styles.catChipText, selectedCategory === 'all' && styles.catChipTextActive]}>
              All Items
            </Text>
          </TouchableOpacity>

          {categories.map(c => {
            const active = selectedCategory === c.id;
            return (
              <TouchableOpacity
                key={c.id}
                style={[styles.catChip, active && styles.catChipActive]}
                onPress={() => setSelectedCategory(c.id)}
              >
                <Text style={[styles.catChipText, active && styles.catChipTextActive]}>
                  {c.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Menu Grid */}
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : (
        <FlatList
          data={filteredItems}
          keyExtractor={item => item.id}
          numColumns={2}
          renderItem={renderMenuItem}
          contentContainerStyle={styles.menuGridContent}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="fast-food-outline" size={48} color="#cbd5e1" style={{ marginBottom: 12 }} />
              <Text style={styles.emptyText}>Nothing found</Text>
            </View>
          }
        />
      )}

      {/* Sticky Bottom POS Cart Bar */}
      {cartCount > 0 && (
        <View style={styles.bottomCartBar}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={styles.cartBarBadge}>
              <Text style={styles.cartBarBadgeText}>{cartCount}</Text>
            </View>
            <View style={{ marginLeft: 10 }}>
              <Text style={styles.cartBarItemsCount}>{cartCount} {cartCount === 1 ? 'item' : 'items'} in cart</Text>
              <Text style={styles.cartBarTotal}>{formatCurrency(cartTotal)}</Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.cartBarBtn}
            onPress={() => setShowCart(true)}
            activeOpacity={0.8}
          >
            <Text style={styles.cartBarBtnText}>Review Cart</Text>
            <Ionicons name="arrow-forward" size={16} color="#ffffff" style={{ marginLeft: 6 }} />
          </TouchableOpacity>
        </View>
      )}

      {/* Variant Selection Modal */}
      <Modal
        visible={variantModalVisible}
        animationType="fade"
        transparent
        onRequestClose={() => {
          setVariantModalVisible(false);
          setSelectedVariantItem(null);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { padding: 20 }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>{selectedVariantItem?.name}</Text>
                <Text style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Select portion / variant</Text>
              </View>
              <TouchableOpacity onPress={() => {
                setVariantModalVisible(false);
                setSelectedVariantItem(null);
              }}>
                <Ionicons name="close" size={24} color="#64748b" />
              </TouchableOpacity>
            </View>

            <View style={{ marginVertical: 14 }}>
              {(selectedVariantItem?.menu_item_variants || selectedVariantItem?.variants || []).map((v, i) => (
                <TouchableOpacity
                  key={v.id || i}
                  style={{
                    backgroundColor: '#f8fafc',
                    padding: 14,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: '#e2e8f0',
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 10
                  }}
                  activeOpacity={0.7}
                  onPress={() => addToCart(selectedVariantItem, v)}
                >
                  <View>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: '#0f172a' }}>{v.name || v.variant_name || 'Portion Variant'}</Text>
                    {v.description ? <Text style={{ fontSize: 11, color: '#64748b' }}>{v.description}</Text> : null}
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text style={{ fontSize: 15, fontWeight: '800', color: '#059669', marginRight: 10 }}>₹{v.price}</Text>
                    <Ionicons name="add-circle" size={24} color="#2563eb" />
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </View>
      </Modal>

      {/* Cart Modal */}
      <Modal
        visible={showCart}
        animationType="slide"
        transparent
        onRequestClose={() => setShowCart(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={styles.modalContent}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Order Summary</Text>
              <TouchableOpacity onPress={() => setShowCart(false)}>
                <Ionicons name="close" size={24} color="#64748b" />
              </TouchableOpacity>
            </View>

            {/* Target Info */}
            <View style={styles.targetInfoBanner}>
              <Ionicons
                name={isAggregatorMode ? 'bicycle' : (orderType === 'dine_in' ? 'restaurant-outline' : 'bag-handle-outline')}
                size={18}
                color={orderType === 'swiggy' ? '#FC8019' : orderType === 'zomato' ? '#E23744' : COLORS.primary}
                style={{ marginRight: 8 }}
              />
              <Text style={styles.targetInfoText}>
                {orderType === 'swiggy'
                  ? 'Swiggy Order (Silent)'
                  : orderType === 'zomato'
                  ? 'Zomato Order (Silent)'
                  : orderType === 'dine_in'
                  ? (selectedTable?.name || `Table ${selectedTable?.table_number || selectedTable?.id || '1'}`)
                  : 'Takeaway Order'}
              </Text>
            </View>

            {/* Cart Items List */}
            <ScrollView style={{ maxHeight: 250, marginVertical: 12 }} keyboardShouldPersistTaps="handled">
              {cart.map(item => (
                <View key={item.cartKey || item.id} style={styles.cartItemRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cartItemTitle}>
                      {item.name} {item.variantName ? `(${item.variantName})` : ''}
                    </Text>
                    <Text style={styles.cartItemSubtotal}>{formatCurrency(resolvePlatformPrice(item, item.variantId ? { id: item.variantId, price: item.price } : null) * item.quantity)}</Text>
                  </View>

                  <View style={styles.qtyStepper}>
                    <TouchableOpacity style={styles.stepperBtn} onPress={() => removeFromCart(item.cartKey || item.id)}>
                      <Ionicons name="remove" size={16} color="#0f172a" />
                    </TouchableOpacity>
                    <Text style={styles.stepperQty}>{item.quantity}</Text>
                    <TouchableOpacity style={styles.stepperBtn} onPress={() => addToCart(item, item.variantId ? { id: item.variantId, name: item.variantName, price: item.price } : null)}>
                      <Ionicons name="add" size={16} color="#0f172a" />
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </ScrollView>

            {isAggregatorMode ? (
              <TextInput
                style={styles.notesInput}
                placeholder={`${orderType === 'swiggy' ? 'Swiggy' : 'Zomato'} Order ID (Optional)`}
                placeholderTextColor="#94a3b8"
                value={externalOrderId}
                onChangeText={setExternalOrderId}
              />
            ) : (
              <>
                {/* Special Notes Input */}
                <TextInput
                  style={styles.notesInput}
                  placeholder="Special instructions (e.g. less spicy)..."
                  placeholderTextColor="#94a3b8"
                  value={notes}
                  onChangeText={setNotes}
                />

                {/* Mark as Paid Checkbox */}
                <TouchableOpacity
                  style={styles.paidCheckboxRow}
                  onPress={() => setMarkPaid(!markPaid)}
                >
                  <Ionicons
                    name={markPaid ? 'checkbox' : 'square-outline'}
                    size={22}
                    color={markPaid ? COLORS.primary : '#94a3b8'}
                    style={{ marginRight: 10 }}
                  />
                  <Text style={styles.paidCheckboxText}>Mark as Paid (Cash)</Text>
                </TouchableOpacity>
              </>
            )}

            {/* Total Row & Submit Button */}
            <View style={styles.cartModalFooter}>
              <View>
                <Text style={{ fontSize: 12, color: '#64748b' }}>Total</Text>
                <Text style={styles.modalTotalText}>{formatCurrency(cartTotal)}</Text>
              </View>

              <TouchableOpacity
                style={[
                  styles.submitBtn,
                  orderType === 'swiggy' && { backgroundColor: '#FC8019' },
                  orderType === 'zomato' && { backgroundColor: '#E23744' },
                ]}
                disabled={submitting}
                onPress={submitOrder}
              >
                {submitting ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
                    <ActivityIndicator color="#fff" size="small" />
                    <Text style={[styles.submitBtnText, { marginLeft: 8 }]}>Saving...</Text>
                  </View>
                ) : (
                  <>
                    <Ionicons name="checkmark-circle-outline" size={20} color="#fff" style={{ marginRight: 6 }} />
                    <Text style={styles.submitBtnText}>
                      {orderType === 'swiggy' ? 'Save Swiggy' : orderType === 'zomato' ? 'Save Zomato' : 'Place Order'}
                    </Text>
                  </>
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
  cartHeaderBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cartBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    backgroundColor: '#ef4444',
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#ffffff',
  },
  cartBadgeText: { color: '#ffffff', fontSize: 10, fontWeight: '800' },
  typeSelectorWrapper: {
    backgroundColor: '#ffffff',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  segmentedControl: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    borderRadius: 12,
    padding: 3,
  },
  segmentPill: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
  },
  segmentPillActive: {
    backgroundColor: '#ffffff',
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  segmentPillText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#64748b',
  },
  segmentPillTextActive: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0f172a',
  },
  tableSection: {
    backgroundColor: '#ffffff',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  tableScrollContent: { paddingHorizontal: 16, alignItems: 'center' },
  tablePill: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.90)',
    marginRight: 8,
    borderWidth: 1,
    borderColor: 'rgba(226, 232, 240, 0.9)',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 2,
  },
  tablePillSelected: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  tablePillText: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  tablePillTextSelected: { color: '#ffffff' },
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
  categorySection: { height: 40, marginBottom: 8 },
  catChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#ffffff',
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  catChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  catChipText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  catChipTextActive: { color: '#ffffff', fontWeight: '700' },
  menuGridContent: { paddingHorizontal: 12, paddingBottom: 90 },
  menuCard: {
    flex: 1,
    margin: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderRadius: 16,
    padding: 13,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    borderWidth: 1,
    borderColor: 'rgba(226, 232, 240, 0.95)',
  },
  menuCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  vegIndicator: { width: 14, height: 14, borderRadius: 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  vegIndicatorInner: { width: 6, height: 6, borderRadius: 3 },
  menuPrice: { fontSize: 15, fontWeight: '700', color: COLORS.primary },
  menuTitle: { fontSize: 14, fontWeight: '600', color: '#0f172a', height: 38, marginBottom: 8 },
  menuCardFooter: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
  addBtn: {
    backgroundColor: COLORS.primaryLight,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  addBtnText: { color: COLORS.primary, fontWeight: '700', fontSize: 13 },
  qtyStepper: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#f1f5f9', borderRadius: 8, paddingHorizontal: 4 },
  stepperBtn: { padding: 6 },
  stepperQty: { fontSize: 14, fontWeight: '700', color: '#0f172a', paddingHorizontal: 8 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyContainer: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60 },
  emptyText: { fontSize: 14, color: '#94a3b8', fontWeight: '600' },
  bottomCartBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#0f172a',
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    elevation: 10,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
  },
  cartBarBadge: {
    backgroundColor: COLORS.primary,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartBarBadgeText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '800',
  },
  cartBarItemsCount: { color: '#94a3b8', fontSize: 11, fontWeight: '600' },
  cartBarTotal: { color: '#ffffff', fontSize: 17, fontWeight: '800' },
  cartBarBtn: { backgroundColor: COLORS.primary, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, flexDirection: 'row', alignItems: 'center' },
  cartBarBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.5)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: '#ffffff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { fontSize: 20, fontWeight: '700', color: '#0f172a' },
  targetInfoBanner: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.primaryLight, padding: 10, borderRadius: 8 },
  targetInfoText: { fontSize: 14, fontWeight: '700', color: COLORS.primary },
  cartItemRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  cartItemTitle: { fontSize: 14, fontWeight: '600', color: '#1e293b' },
  cartItemSubtotal: { fontSize: 13, fontWeight: '700', color: COLORS.primary, marginTop: 2 },
  notesInput: { backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, padding: 10, fontSize: 13, color: '#0f172a', marginVertical: 8 },
  paidCheckboxRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 8 },
  paidCheckboxText: { fontSize: 14, fontWeight: '600', color: '#334155' },
  cartModalFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 12, borderTopWidth: 1, borderTopColor: '#f1f5f9', marginTop: 8 },
  modalTotalText: { fontSize: 20, fontWeight: '700', color: COLORS.primary },
  submitBtn: { backgroundColor: COLORS.primary, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center' },
  submitBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 15 },
});
