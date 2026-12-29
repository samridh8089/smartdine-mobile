import { getFormattedOrderId, getAuthoritativeOrderTotal, mergeOptimisticOrders, getOrderDiscountDetails, shouldSkipDirectStatusFallback } from '../lib/orderUtils';
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useUiLanguage } from '../lib/uiCopy';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  ActivityIndicator, RefreshControl, Platform, Alert,
  Modal, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { fetchWithAuth } from '../lib/apiClient';
import { mobileCache } from '../lib/mobileCache';
import { CONFIG } from '../shared/config';
import { COLORS, FONTS, RADIUS, SHADOWS, formatCurrency, timeAgo, getStatusColor, getStatusLabel } from '../lib/theme';
import { printMobileReceiptBill } from '../lib/thermalPrinter';

export default function CashierScreen({ route }) {
  const { t } = useUiLanguage();
  const profile = route?.params?.profile ?? {};
  const restaurantId = profile?.restaurant_id;

  const cachedCashier = restaurantId ? mobileCache.get(`cashier_${restaurantId}`) : null;
  const [tab, setTab] = useState('all'); // 'all' | 'unpaid' | 'marked' | 'paid'
  const [orders, setOrders] = useState(() => cachedCashier || []);
  const [loading, setLoading] = useState(() => !cachedCashier);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState({});

  // Bill & Settle / Split Bill Modal
  const [selectedOrderForBill, setSelectedOrderForBill] = useState(null);
  const [splitGuests, setSplitGuests] = useState(2);
  const [isSplitting, setIsSplitting] = useState(false);
  const [paymentMode, setPaymentMode] = useState('cash'); // 'cash' | 'upi' | 'card'
  const [settling, setSettling] = useState(false);
  const isSettlingRef = useRef(false);
  const optimisticOrdersRef = useRef(new Map());
  const isReloadingRef = useRef(false);
  const pendingReloadRef = useRef(false);
  const reloadTimerRef = useRef(null);
  const loadSeqRef = useRef(0);
  const ordersRef = useRef(orders);
  ordersRef.current = orders;

  const loadOrders = useCallback(async () => {
    if (!restaurantId) { setLoading(false); return; }
    if (isReloadingRef.current) {
      pendingReloadRef.current = true;
      return;
    }
    isReloadingRef.current = true;
    const reqSeq = ++loadSeqRef.current;
    try {
      const { data } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .eq('restaurant_id', restaurantId)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(100);

      if (reqSeq !== loadSeqRef.current) return;

      const merged = mergeOptimisticOrders(data || [], optimisticOrdersRef.current, 15000, ordersRef.current);
      ordersRef.current = merged;
      mobileCache.set(`cashier_${restaurantId}`, merged);
      setOrders(merged);
    } catch (e) {
      console.log('Cashier load error:', e?.message);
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

  useEffect(() => {
    loadOrders();

    if (!restaurantId) return;
    const sub = supabase.channel('cashier-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantId}` }, scheduleLoadOrders)
      .subscribe();

    const timer = setInterval(loadOrders, 30000);
    return () => {
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      clearInterval(timer);
      supabase.removeChannel(sub);
    };
  }, [restaurantId, loadOrders, scheduleLoadOrders]);

  const billDetails = useMemo(() => {
    if (!selectedOrderForBill) return null;
    const total = getAuthoritativeOrderTotal(selectedOrderForBill);
    const { discountAmount, offerCode } = getOrderDiscountDetails(selectedOrderForBill);
    const subtotal = Number(selectedOrderForBill.subtotal) || (total > 0 ? total / 1.05 : 0);
    const totalTax = (selectedOrderForBill.tax_total != null || selectedOrderForBill.gst != null || selectedOrderForBill.tax != null)
      ? Number(selectedOrderForBill.tax_total ?? selectedOrderForBill.gst ?? selectedOrderForBill.tax ?? 0)
      : Math.max(0, total - Math.max(0, subtotal - discountAmount));
    const cgst = Number((totalTax / 2).toFixed(2));
    const sgst = Number((totalTax / 2).toFixed(2));
    const roundOff = Number((Math.round(total) - total).toFixed(2));
    const grandTotal = Math.round(total);

    const splitPortions = [];
    const basePortion = Math.floor(grandTotal / splitGuests);
    const remainder = Math.round(grandTotal - basePortion * splitGuests);
    for (let i = 0; i < splitGuests; i++) {
      splitPortions.push({
        guest: i + 1,
        amount: i < remainder ? basePortion + 1 : basePortion,
      });
    }

    const taxableBase = Math.max(0, subtotal - discountAmount);
    const halfTaxPct = (taxableBase > 0 && totalTax > 0)
      ? Number((((totalTax / taxableBase) * 100) / 2).toFixed(2))
      : 0;

    return {
      subtotal: Math.round(subtotal),
      discountAmount,
      offerCode,
      cgst,
      sgst,
      halfTaxPct,
      totalTax: Math.round(totalTax),
      roundOff,
      grandTotal,
      splitPortions,
    };
  }, [selectedOrderForBill, splitGuests]);

  async function verifyPayment(orderId) {
    optimisticOrdersRef.current.set(orderId, { payment_status: 'paid', timestamp: Date.now() });
    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, payment_status: 'paid' } : o));
    setActionLoading(p => ({ ...p, [orderId]: true }));
    try {
      const { error } = await supabase
        .from('orders')
        .update({ payment_status: 'paid' })
        .eq('id', orderId);
      if (error) throw error;
      scheduleLoadOrders();
    } catch (e) {
      optimisticOrdersRef.current.delete(orderId);
      Alert.alert('Error', e.message || 'Payment verification failed');
      loadOrders();
    } finally {
      setActionLoading(p => ({ ...p, [orderId]: false }));
    }
  }

  async function completeOrder(orderId) {
    optimisticOrdersRef.current.set(orderId, { status: 'completed', payment_status: 'paid', timestamp: Date.now() });
    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: 'completed', payment_status: 'paid' } : o));
    setActionLoading(p => ({ ...p, [orderId]: true }));
    try {
      let settledViaApi = false;
      let skipDirectFallback = false;
      try {
        const res = await fetchWithAuth('/api/staff/update-order-status', {
          method: 'POST',
          body: JSON.stringify({ orderId, newStatus: 'completed', paymentStatus: 'paid', staffName: 'Cashier' })
        });
        if (res.ok) {
          settledViaApi = true;
          optimisticOrdersRef.current.delete(orderId);
        } else if (shouldSkipDirectStatusFallback(res.status)) {
          skipDirectFallback = true;
          optimisticOrdersRef.current.delete(orderId);
        }
      } catch (_) {}

      if (!settledViaApi && !skipDirectFallback) {
        const { error } = await supabase
          .from('orders')
          .update({ status: 'completed', payment_status: 'paid' })
          .eq('id', orderId);
        if (error) throw error;

        await supabase
          .from('order_batches')
          .update({ status: 'completed' })
          .eq('order_id', orderId);
      }

      scheduleLoadOrders();
    } catch (e) {
      optimisticOrdersRef.current.delete(orderId);
      Alert.alert('Error', e.message || 'Could not complete order');
      loadOrders();
    } finally {
      setActionLoading(p => ({ ...p, [orderId]: false }));
    }
  }

  async function handleSettleOrder(orderId, mode = 'cash') {
    if (isSettlingRef.current) return;
    isSettlingRef.current = true;
    setSettling(true);
    optimisticOrdersRef.current.set(orderId, {
      status: 'completed',
      payment_status: 'paid',
      payment_method: mode,
      timestamp: Date.now(),
    });
    setOrders(prev => prev.map(o => o.id === orderId ? {
      ...o,
      status: 'completed',
      payment_status: 'paid',
      payment_method: mode,
    } : o));
    try {
      const now = new Date().toISOString();
      let apiDone = false;
      let skipDirectFallback = false;
      try {
        const res = await fetchWithAuth('/api/staff/update-order-status', {
          method: 'POST',
          body: JSON.stringify({
            orderId,
            newStatus: 'completed',
            paymentStatus: 'paid',
            paymentMethod: mode,
            staffName: 'Cashier'
          })
        });
        if (res.ok) {
          apiDone = true;
          optimisticOrdersRef.current.delete(orderId);
        } else if (shouldSkipDirectStatusFallback(res.status)) {
          skipDirectFallback = true;
          optimisticOrdersRef.current.delete(orderId);
        }
      } catch (_) {}

      if (!apiDone && !skipDirectFallback) {
        const { error } = await supabase
          .from('orders')
          .update({
            status: 'completed',
            payment_status: 'paid',
            payment_method: mode,
            updated_at: now,
          })
          .eq('id', orderId);
        if (error) throw error;

        await supabase
          .from('order_batches')
          .update({ status: 'completed' })
          .eq('order_id', orderId)
          .neq('status', 'cancelled');
      }

      Alert.alert('Payment Settled', `Order #${orderId.slice(0, 6)} settled successfully via ${mode.toUpperCase()}. Receipt ready.`);
      setSelectedOrderForBill(null);
      setIsSplitting(false);
      scheduleLoadOrders();
    } catch (e) {
      optimisticOrdersRef.current.delete(orderId);
      Alert.alert('Settlement Failed', e?.message || 'Could not complete settlement.');
      loadOrders();
    } finally {
      isSettlingRef.current = false;
      setSettling(false);
    }
  }

  const getItemName = (item) => item.menu_item_name || item.name || item.item_name || item.menu_items?.name || 'Item';
  const getItemsSummaryText = (items) => {
    if (!items || !items.length) return 'No items';
    return items.map(i => `${getItemName(i)} x${i.quantity || 1}`).join(', ');
  };

  const markedCount = orders.filter(o => o.payment_status === 'customer_marked_paid').length;
  const unpaidCount = orders.filter(o => o.payment_status === 'pending').length;

  const filteredOrders = orders.filter(o => {
    const pay = String(o.payment_status || '').toLowerCase().trim();
    if (tab === 'unpaid') return o.payment_status === 'pending';
    if (tab === 'marked') return o.payment_status === 'customer_marked_paid';
    if (tab === 'paid') return ['paid', 'completed', 'partially_refunded', 'refunded'].includes(pay);
    return true;
  });

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Cashier Panel</Text>
                  </View>

        {markedCount > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Ionicons name="alert-circle" size={14} color="#dc2626" />
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#dc2626' }}>{markedCount} to verify</Text>
          </View>
        )}
      </View>

      {/* Filter Tabs */}
      <View style={styles.tabsContainer}>
        <TouchableOpacity style={[styles.tabBtn, tab === 'all' && styles.tabBtnActive]} onPress={() => setTab('all')}>
          <Text style={[styles.tabText, tab === 'all' && styles.tabTextActive]}>All ({orders.length})</Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.tabBtn, tab === 'unpaid' && styles.tabBtnActive]} onPress={() => setTab('unpaid')}>
          <Text style={[styles.tabText, tab === 'unpaid' && styles.tabTextActive]}>Unpaid ({unpaidCount})</Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.tabBtn, tab === 'marked' && styles.tabBtnActive]} onPress={() => setTab('marked')}>
          <Text style={[styles.tabText, tab === 'marked' && styles.tabTextActive]}>To Verify ({markedCount})</Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.tabBtn, tab === 'paid' && styles.tabBtnActive]} onPress={() => setTab('paid')}>
          <Text style={[styles.tabText, tab === 'paid' && styles.tabTextActive]}>Paid</Text>
        </TouchableOpacity>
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
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadOrders(); }} />
          }
          renderItem={({ item }) => {
            const isBusy = actionLoading[item.id];
            const statusColor = getStatusColor(item.status);
            const tableName = item.table_name || (item.order_type === 'takeaway' ? 'Takeaway' : `Table ${item.table_id || ''}`);
            const items = item.order_items || [];

            return (
              <TouchableOpacity
                style={styles.orderCard}
                activeOpacity={0.85}
                onPress={() => setSelectedOrderForBill(item)}
              >
                <View style={styles.cardHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Ionicons
                      name={item.order_type === 'takeaway' ? 'bag-handle-outline' : 'restaurant-outline'}
                      size={18}
                      color={COLORS.textDark}
                      style={{ marginRight: 6 }}
                    />
                    <View>
                      <Text style={styles.tableName}>{tableName}</Text>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: '#64748b' }}>
                        #{getFormattedOrderId(item, profile?.restaurant_name || '')}
                        {(item.bill_number || item.kot_number) ? ` • ${item.bill_number || item.kot_number}` : ''}
                      </Text>
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: statusColor }} />
                    <Text style={{ fontSize: 11, fontWeight: '700', color: statusColor }}>{getStatusLabel(item.status)}</Text>
                  </View>
                </View>

                <Text style={styles.itemsSummary} numberOfLines={2}>{getItemsSummaryText(items)}</Text>

                <View style={styles.cardFooter}>
                  <View>
                    <Text style={styles.timeAgo}>{timeAgo(item.created_at)}</Text>
                    <Text style={styles.totalText}>{formatCurrency(getAuthoritativeOrderTotal(item))}</Text>
                  </View>

                  {/* Payment Status & Actions */}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {(['partially_refunded', 'refunded'].includes(String(item.payment_status || '').toLowerCase().trim())) ? (
                      <View style={{ backgroundColor: '#fff1f2', paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: '#fecdd3' }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#be123c' }}>
                          {item.payment_status === 'partially_refunded' ? 'Partially Refunded' : 'Refunded'}
                        </Text>
                      </View>
                    ) : (['paid', 'completed'].includes(String(item.payment_status || '').toLowerCase().trim()) && (item.marked_paid_by === 'Razorpay' || String(item.payment_reference || '').startsWith('pay_') || ['upi', 'card', 'wallet', 'netbanking', 'razorpay', 'razorpay_upi', 'emi', 'paylater'].includes(String(item.payment_method || '').toLowerCase().trim()))) ? (
                      <View style={{ backgroundColor: '#ecfdf5', paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: '#a7f3d0' }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#047857' }}>
                          Paid ({String(item.payment_method || 'ONLINE').toUpperCase()})
                        </Text>
                      </View>
                    ) : (
                      <TouchableOpacity
                        style={[styles.actionBtn, { backgroundColor: '#0284c7' }]}
                        onPress={() => setSelectedOrderForBill(item)}
                      >
                        <Ionicons name="receipt-outline" size={15} color="#fff" style={{ marginRight: 4 }} />
                        <Text style={styles.actionBtnText}>Bill & Settle</Text>
                      </TouchableOpacity>
                    )}

                    {item.payment_status === 'customer_marked_paid' && (
                      <TouchableOpacity
                        style={[styles.actionBtn, { backgroundColor: '#f59e0b' }]}
                        disabled={isBusy}
                        onPress={() => verifyPayment(item.id)}
                      >
                        <Ionicons name="checkmark-circle-outline" size={16} color="#fff" style={{ marginRight: 4 }} />
                        <Text style={styles.actionBtnText}>Verify</Text>
                      </TouchableOpacity>
                    )}

                    {['ready', 'served'].includes(item.status) && ['paid', 'completed', 'partially_refunded', 'refunded'].includes(String(item.payment_status || '').toLowerCase().trim()) && (
                      <TouchableOpacity
                        style={[styles.actionBtn, { backgroundColor: COLORS.primary }]}
                        disabled={isBusy}
                        onPress={() => completeOrder(item.id)}
                      >
                        <Ionicons name="cash-outline" size={16} color="#fff" style={{ marginRight: 4 }} />
                        <Text style={styles.actionBtnText}>Complete</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              </TouchableOpacity>
            );
          }}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="card-outline" size={48} color="#cbd5e1" style={{ marginBottom: 12 }} />
              <Text style={styles.emptyText}>{t('allSettled')}</Text>
            </View>
          }
        />
      )}

      {/* Bill, Split Payment & GST Receipt Modal */}
      <Modal
        visible={Boolean(selectedOrderForBill)}
        transparent
        animationType="slide"
        onRequestClose={() => { setSelectedOrderForBill(null); setIsSplitting(false); }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.billModalContent}>
            <View style={styles.billModalHeader}>
              <View>
                <Text style={styles.billModalTitle}>
                  {isSplitting ? 'Split Bill Calculator' : 'Bill & Itemized Receipt'}
                </Text>
                <Text style={styles.billModalSub}>
                  {selectedOrderForBill?.table_name || 'Takeaway'} • #{getFormattedOrderId(selectedOrderForBill, profile?.restaurant_name || '')}
                  {selectedOrderForBill?.bill_number ? ` • ${selectedOrderForBill.bill_number}` : (selectedOrderForBill?.kot_number ? ` • ${selectedOrderForBill.kot_number}` : '')}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.closeBtn}
                onPress={() => { setSelectedOrderForBill(null); setIsSplitting(false); }}
              >
                <Ionicons name="close" size={20} color="#64748b" />
              </TouchableOpacity>
            </View>

            {/* Modal Mode Selector */}
            <View style={styles.modalModeRow}>
              <TouchableOpacity
                style={[styles.modalModeTab, !isSplitting && styles.modalModeTabActive]}
                onPress={() => setIsSplitting(false)}
              >
                <Ionicons name="receipt-outline" size={16} color={!isSplitting ? '#fff' : '#64748b'} style={{ marginRight: 6 }} />
                <Text style={[styles.modalModeText, !isSplitting && styles.modalModeTextActive]}>Receipt & GST</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalModeTab, isSplitting && styles.modalModeTabActive]}
                onPress={() => setIsSplitting(true)}
              >
                <Ionicons name="people-outline" size={16} color={isSplitting ? '#fff' : '#64748b'} style={{ marginRight: 6 }} />
                <Text style={[styles.modalModeText, isSplitting && styles.modalModeTextActive]}>Split Bill ({splitGuests})</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
              {!isSplitting ? (
                /* Itemized Receipt & GST breakdown */
                <View>
                  <Text style={styles.receiptSectionHeader}>ORDER ITEMS</Text>
                  {(selectedOrderForBill?.order_items || []).map((it, idx) => (
                    <View key={idx} style={styles.receiptItemRow}>
                      <Text style={styles.receiptItemQty}>{it.quantity}x</Text>
                      <Text style={styles.receiptItemName} numberOfLines={1}>{getItemName(it)}</Text>
                      <Text style={styles.receiptItemPrice}>{formatCurrency((it.price || 0) * (it.quantity || 1))}</Text>
                    </View>
                  ))}

                  <View style={styles.divider} />

                  <View style={styles.summaryLine}>
                    <Text style={styles.summaryLabel}>Subtotal</Text>
                    <Text style={styles.summaryVal}>{formatCurrency(billDetails?.subtotal || 0)}</Text>
                  </View>
                  {billDetails?.discountAmount > 0 && (
                    <View style={styles.summaryLine}>
                      <Text style={[styles.summaryLabel, { color: '#059669', fontWeight: '700' }]}>
                        Promo Discount{billDetails.offerCode ? ` (${billDetails.offerCode})` : ''}
                      </Text>
                      <Text style={[styles.summaryVal, { color: '#059669', fontWeight: '700' }]}>
                        -{formatCurrency(billDetails.discountAmount)}
                      </Text>
                    </View>
                  )}
                  {(billDetails?.totalTax > 0) && (
                    <>
                      <View style={styles.summaryLine}>
                        <Text style={styles.summaryLabel}>CGST ({billDetails?.halfTaxPct || 0}%)</Text>
                        <Text style={styles.summaryVal}>{formatCurrency(billDetails?.cgst || 0)}</Text>
                      </View>
                      <View style={styles.summaryLine}>
                        <Text style={styles.summaryLabel}>SGST ({billDetails?.halfTaxPct || 0}%)</Text>
                        <Text style={styles.summaryVal}>{formatCurrency(billDetails?.sgst || 0)}</Text>
                      </View>
                    </>
                  )}
                  {billDetails?.roundOff !== 0 && (
                    <View style={styles.summaryLine}>
                      <Text style={styles.summaryLabel}>Round Off</Text>
                      <Text style={styles.summaryVal}>{billDetails?.roundOff > 0 ? `+${billDetails?.roundOff}` : billDetails?.roundOff}</Text>
                    </View>
                  )}
                  <View style={[styles.summaryLine, { marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: '#e2e8f0' }]}>
                    <Text style={styles.grandTotalLabel}>Grand Total</Text>
                    <Text style={styles.grandTotalVal}>{formatCurrency(billDetails?.grandTotal || 0)}</Text>
                  </View>
                </View>
              ) : (
                /* Split Bill Calculator */
                <View>
                  <Text style={styles.receiptSectionHeader}>SPLIT AMONG GUESTS</Text>
                  <View style={styles.guestSelectorRow}>
                    {[2, 3, 4, 5, 6].map(num => (
                      <TouchableOpacity
                        key={num}
                        style={[styles.guestPill, splitGuests === num && styles.guestPillActive]}
                        onPress={() => setSplitGuests(num)}
                      >
                        <Text style={[styles.guestPillText, splitGuests === num && styles.guestPillTextActive]}>
                          {num} Guests
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <View style={styles.splitCardsContainer}>
                    {billDetails?.splitPortions.map(portion => (
                      <View key={portion.guest} style={styles.splitPortionCard}>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <View style={styles.guestAvatar}>
                            <Text style={styles.guestAvatarText}>{portion.guest}</Text>
                          </View>
                          <Text style={styles.guestTitle}>Guest {portion.guest}</Text>
                        </View>
                        <Text style={styles.guestAmount}>{formatCurrency(portion.amount)}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {/* Payment Mode Selector */}
              <Text style={[styles.receiptSectionHeader, { marginTop: 16 }]}>PAYMENT METHOD</Text>
              <View style={styles.paymentMethodsRow}>
                {['cash', 'upi', 'card'].map(mode => (
                  <TouchableOpacity
                    key={mode}
                    style={[styles.payMethodPill, paymentMode === mode && styles.payMethodPillActive]}
                    onPress={() => setPaymentMode(mode)}
                  >
                    <Ionicons
                      name={mode === 'cash' ? 'cash-outline' : mode === 'upi' ? 'qr-code-outline' : 'card-outline'}
                      size={16}
                      color={paymentMode === mode ? '#fff' : '#64748b'}
                      style={{ marginRight: 6 }}
                    />
                    <Text style={[styles.payMethodText, paymentMode === mode && styles.payMethodTextActive]}>
                      {mode.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            {/* Settle Action Button */}
            <View style={[styles.modalFooter, { flexDirection: 'row', gap: 10 }]}>
              <TouchableOpacity
                style={[styles.settleBtn, { backgroundColor: '#f1f5f9', flex: 0.45, paddingHorizontal: 10 }]}
                onPress={() => {
                  if (!selectedOrderForBill) return;
                  printMobileReceiptBill({
                    restaurantName: profile?.restaurants?.name || 'CleverOps POS',
                    gstNumber: profile?.restaurants?.gst_number,
                    billNumber: selectedOrderForBill.bill_number,
                    formattedOrderId: getFormattedOrderId(selectedOrderForBill, profile?.restaurants?.name || '', orders),
                    tableLabel: selectedOrderForBill.order_type === 'takeaway' ? 'TAKEAWAY' : (selectedOrderForBill.table_name || 'DINE-IN'),
                    timestamp: new Date(selectedOrderForBill.created_at || Date.now()).toLocaleString(),
                    items: (selectedOrderForBill.order_items || []).map((it) => ({
                      name: getItemName(it),
                      quantity: it.quantity || 1,
                      price: it.price || 0,
                    })),
                    subtotal: billDetails?.subtotal || 0,
                    discountAmount: billDetails?.discountAmount || 0,
                    gstAmount: billDetails?.totalTax || 0,
                    grandTotal: billDetails?.grandTotal || 0,
                    paymentSummary: String(paymentMode || 'cash').toUpperCase(),
                  });
                }}
              >
                <Ionicons name="print-outline" size={18} color="#0f172a" style={{ marginRight: 4 }} />
                <Text style={[styles.settleBtnText, { color: '#0f172a', fontSize: 13 }]}>Print</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.settleBtn, { flex: 1 }]}
                disabled={settling}
                onPress={() => handleSettleOrder(selectedOrderForBill?.id, paymentMode)}
              >
                {settling ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <Ionicons name="checkmark-done-circle-outline" size={20} color="#fff" style={{ marginRight: 8 }} />
                    <Text style={styles.settleBtnText}>
                      Settle & Complete ({formatCurrency(billDetails?.grandTotal || 0)})
                    </Text>
                  </>
                )}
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
  alertBadge: { backgroundColor: '#f59e0b', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, flexDirection: 'row', alignItems: 'center' },
  alertBadgeText: { color: '#ffffff', fontWeight: '700', fontSize: 12 },
  tabsContainer: { flexDirection: 'row', backgroundColor: '#ffffff', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  tabBtn: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 8, backgroundColor: '#f1f5f9', marginHorizontal: 3 },
  tabBtnActive: { backgroundColor: COLORS.primary },
  tabText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  tabTextActive: { color: '#ffffff', fontWeight: '700' },
  listContent: { padding: 16 },
  orderCard: { backgroundColor: '#ffffff', borderRadius: 14, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: '#e2e8f0', elevation: 1 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  tableName: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  statusBadgeText: { fontSize: 11, fontWeight: '700' },
  itemsSummary: { fontSize: 13, color: '#475569', marginBottom: 12 },
  cardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  timeAgo: { fontSize: 11, color: '#94a3b8' },
  totalText: { fontSize: 18, fontWeight: '700', color: COLORS.primary, fontVariant: ['tabular-nums'] },
  actionBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9, flexDirection: 'row', alignItems: 'center' },
  actionBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 12 },
  paidBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#f0fdf4', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  paidBadgeText: { color: '#15803d', fontWeight: '700', fontSize: 12 },
  unpaidBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fef3c7', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  unpaidBadgeText: { color: '#b45309', fontWeight: '700', fontSize: 12 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyContainer: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60 },
  emptyText: { fontSize: 14, color: '#94a3b8', fontWeight: '600' },

  /* Modal Styles */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  billModalContent: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '85%',
  },
  billModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  billModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0f172a',
  },
  billModalSub: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
  },
  modalModeRow: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    borderRadius: 10,
    padding: 3,
    marginBottom: 14,
  },
  modalModeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
  },
  modalModeTabActive: {
    backgroundColor: COLORS.primary,
  },
  modalModeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748b',
  },
  modalModeTextActive: {
    color: '#ffffff',
    fontWeight: '700',
  },
  receiptSectionHeader: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748b',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  receiptItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
  },
  receiptItemQty: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.primary,
    width: 32,
  },
  receiptItemName: {
    flex: 1,
    fontSize: 13,
    color: '#0f172a',
  },
  receiptItemPrice: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0f172a',
  },
  divider: {
    height: 1,
    backgroundColor: '#e2e8f0',
    marginVertical: 10,
  },
  summaryLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  summaryLabel: {
    fontSize: 13,
    color: '#64748b',
  },
  summaryVal: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0f172a',
  },
  grandTotalLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  grandTotalVal: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.primary,
  },
  guestSelectorRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  guestPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  guestPillActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  guestPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  guestPillTextActive: {
    color: '#ffffff',
    fontWeight: '700',
  },
  splitCardsContainer: {
    gap: 8,
  },
  splitPortionCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  guestAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: COLORS.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  guestAvatarText: {
    fontSize: 11,
    fontWeight: '800',
    color: COLORS.primary,
  },
  guestTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0f172a',
  },
  guestAmount: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.primary,
  },
  paymentMethodsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  payMethodPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  payMethodPillActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  payMethodText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  payMethodTextActive: {
    color: '#ffffff',
  },
  modalFooter: {
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  settleBtn: {
    backgroundColor: '#059669',
    paddingVertical: 14,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settleBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});

