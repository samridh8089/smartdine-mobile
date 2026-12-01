import React, { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Platform,
  Linking,
  Alert,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { CONFIG } from '../shared/config';
import {
  getAuthoritativeOrderTotal,
  getOrderDeliveryFee,
  getOrderDispatchStatus,
  withUpdatedDispatchStatusNote,
  calculateRiderFloatingSummary,
} from '../lib/orderUtils';

const RIDER_PROGRESS_STAGES = [
  { key: 'picked_up', label: 'Pick Up', activeColor: '#d97706' },
  { key: 'in_transit', label: 'On The Way', activeColor: '#2563eb' },
  { key: 'arrived', label: 'At Location', activeColor: '#7c3aed' },
  { key: 'delivered', label: 'Delivered', activeColor: '#059669' },
];

const DISPATCH_STAGE_META = {
  assigned: { rank: 0, badge: 'Ready for Pickup', bg: '#d1fae5', border: '#a7f3d0', text: '#065f46' },
  picked_up: { rank: 1, badge: 'Food Picked Up', bg: '#dbeafe', border: '#bfdbfe', text: '#1d4ed8' },
  in_transit: { rank: 2, badge: 'Out for Delivery', bg: '#fef3c7', border: '#fde68a', text: '#92400e' },
  arrived: { rank: 3, badge: 'At Customer Location', bg: '#dcfce7', border: '#86efac', text: '#15803d' },
  delivered: { rank: 4, badge: 'Delivered', bg: '#d1fae5', border: '#a7f3d0', text: '#065f46' },
};

function formatRiderAmount(amount) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
}

function getFormattedRiderOrderId(order) {
  try {
    const existingCode = order.display_order_id || order.order_number;
    const match = existingCode && String(existingCode).match(/^(?:[A-Z0-9]{3,4}-)?([#0-9]{2,3}[DTRP]\d{4,})$/);
    if (match) return `#${match[1].replace(/^#/, '')}`;

    const orderDate = new Date(order.created_at || Date.now());
    const validDate = isNaN(orderDate.getTime()) ? new Date() : orderDate;
    const yy = String(validDate.getFullYear()).slice(-2);
    const typeChar = 'T';

    let sequence = 1;
    if (order.daily_sequence || order.order_sequence || order.order_number) {
      sequence = Number(order.daily_sequence || order.order_sequence || order.order_number);
    } else if (order.id) {
      const numOnly = String(order.id).replace(/\D/g, '');
      if (numOnly.length >= 4) {
        sequence = parseInt(numOnly.slice(-4), 10) || 1;
      } else {
        let hash = 0;
        const idStr = String(order.id);
        for (let i = 0; i < idStr.length; i++) {
          hash = ((hash << 5) - hash) + idStr.charCodeAt(i);
          hash |= 0;
        }
        sequence = (Math.abs(hash) % 9000) + 1000;
      }
    }
    const seqStr = String(sequence).padStart(4, '0');
    return `#${yy}${typeChar}${seqStr}`;
  } catch {
    return '#26T0001';
  }
}

export default function RiderScreen({ navigation, route }) {
  const profile = route?.params?.profile ?? {};
  const restaurantId = profile?.restaurant_id || '655080e7-2b99-4dd2-b0ed-0329beaad81d';

  // 1. useState
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState('active'); // 'active' | 'completed'
  const [actionLoading, setActionLoading] = useState({});
  const [toastMsg, setToastMsg] = useState(null);
  const [restaurantSettings, setRestaurantSettings] = useState(null);

  // 2. useRef
  const isMountedRef = useRef(true);
  const toastTimerRef = useRef(null);

  // 3. useMemo
  const activeOrders = useMemo(() => {
    return orders.filter(o => o.orderStatus !== 'completed' && o.orderStatus !== 'cancelled' && o.dispatchStatus !== 'delivered');
  }, [orders]);

  const completedOrders = useMemo(() => {
    return orders.filter(o => o.orderStatus === 'completed' || o.dispatchStatus === 'delivered');
  }, [orders]);

  const floatingSummary = useMemo(() => {
    return calculateRiderFloatingSummary({ orders, restaurantSettings, profile });
  }, [orders, restaurantSettings, profile]);

  // 4. useCallback
  const showToast = useCallback((message) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMsg(message);
    toastTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setToastMsg(null);
    }, 3500);
  }, []);

  const loadOrders = useCallback(async (isPullToRefresh = false) => {
    if (isPullToRefresh) setRefreshing(true);
    try {
      // 1. Fetch recent delivery orders + restaurant advance ledger settings
      const [ordersRes, restRes] = await Promise.all([
        supabase
          .from('orders')
          .select('id, order_type, table_name, status, payment_status, payment_method, subtotal, gst, tax_total, service_charge, discount_total, total, grand_total, takeaway_notes, special_instructions, created_at, updated_at, order_items(id, menu_item_name, price, quantity)')
          .eq('restaurant_id', restaurantId)
          .or('order_type.eq.delivery,takeaway_notes.ilike.%[DELIVERY]%')
          .order('created_at', { ascending: false })
          .limit(60),
        supabase
          .from('restaurants')
          .select('name, settings')
          .eq('id', restaurantId)
          .maybeSingle(),
      ]);

      const { data: rawOrders, error } = ordersRes;
      if (isMountedRef.current && restRes?.data) {
        setRestaurantSettings(restRes.data.settings || null);
      }

      if (error) {
        console.log('[RiderScreen] Fetch error:', error.message);
        return;
      }

      // 2. Parse delivery notes & structure
      const formatted = (rawOrders || []).map(order => {
        const notes = order.takeaway_notes || '';
        const customerMatch = notes.match(/CUSTOMER:\s*([^|]+)/i);
        const phoneMatch = notes.match(/PHONE:\s*([^|]+)/i);
        const addressMatch = notes.match(/ADDRESS:\s*([^|]+)/i);
        const gpsMatch = notes.match(/GPS:\s*(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)/);

        const customerLat = gpsMatch ? parseFloat(gpsMatch[1]) : 24.5933;
        const customerLng = gpsMatch ? parseFloat(gpsMatch[2]) : 73.7050;

        const cleanAddress = addressMatch
          ? addressMatch[1].trim()
          : notes.replace(/\[DELIVERY\]\s*/i, '').replace(/\|.*/, '').trim() || 'Customer Address';

        const customerName = customerMatch ? customerMatch[1].trim() : 'Customer';
        const customerPhone = phoneMatch ? phoneMatch[1].trim() : '';
        const formattedOrderId = getFormattedRiderOrderId(order);
        const deliveryFee = getOrderDeliveryFee(order);
        const totalAmount = getAuthoritativeOrderTotal(order);
        const dispatchStatus = getOrderDispatchStatus(order);
        const isExplicitOnline = /PAYMENT:\s*(ONLINE|UPI|PREPAID|RAZORPAY)/i.test(notes) ||
          ['upi', 'online', 'razorpay', 'card'].includes(String(order.payment_method || '').toLowerCase()) ||
          order.payment_status === 'customer_marked_paid';
        const isCod = !isExplicitOnline && (
          /PAYMENT:\s*COD/i.test(notes) ||
          /PAYMENT_METHOD:\s*Cash/i.test(notes) ||
          /CASH_COLLECTED_BY:/i.test(notes) ||
          order.payment_method === 'cash' ||
          order.payment_status !== 'paid'
        );

        return {
          id: order.id,
          orderNumber: formattedOrderId,
          createdAt: order.created_at,
          updatedAt: order.updated_at,
          orderStatus: order.status,
          dispatchStatus,
          paymentStatus: order.payment_status,
          paymentMethod: order.payment_method || null,
          isCod,
          isCashHandedOver: notes.includes('CASH_HANDED_OVER'),
          deliveryFee,
          totalAmount,
          rawTakeawayNotes: notes,
          customerName,
          customerPhone,
          deliveryAddress: cleanAddress,
          customerLat,
          customerLng,
          items: (order.order_items || []).map(it => ({
            name: it.menu_item_name,
            quantity: it.quantity,
            price: it.price,
          })),
        };
      });

      if (isMountedRef.current) {
        setOrders(formatted);
      }
    } catch (e) {
      console.log('[RiderScreen] load error:', e?.message);
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [restaurantId]);

  const handleUpdateStatus = useCallback(async (orderId, targetStatus) => {
    setActionLoading(prev => ({ ...prev, [orderId]: true }));
    const targetOrder = orders.find(o => o.id === orderId);
    const now = new Date().toISOString();
    const riderName = profile?.full_name || 'In-House Rider';
    const existingNotes = targetOrder?.rawTakeawayNotes || '';

    const syncServerDeliveryStatus = (statusVal) => {
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
        fetch(`${CONFIG.API_BASE_URL}/api/delivery/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId, status: statusVal, riderName }),
          ...(controller ? { signal: controller.signal } : {}),
        })
          .catch(() => {})
          .finally(() => { if (timer) clearTimeout(timer); });
      } catch {}
    };

    try {
      let nextNotes = withUpdatedDispatchStatusNote(existingNotes, targetStatus);
      let orderUpdatePayload = {
        takeaway_notes: nextNotes,
        updated_at: now,
      };
      let nextOrderStatus = targetOrder?.orderStatus;
      let nextPaymentStatus = targetOrder?.paymentStatus;

      if (targetStatus === 'in_transit') {
        nextOrderStatus = 'served';
        orderUpdatePayload.status = 'served';
      } else if (targetStatus === 'arrived') {
        if (!nextNotes.includes('TRANSIT:') && targetOrder?.updatedAt) {
          const departMs = new Date(targetOrder.updatedAt).getTime();
          if (Number.isFinite(departMs)) {
            const mins = Math.max(1, Math.round((Date.now() - departMs) / 60000));
            nextNotes = `${nextNotes} | TRANSIT: ${mins} mins`;
            orderUpdatePayload.takeaway_notes = nextNotes;
          }
        }
      } else if (targetStatus === 'delivered') {
        const isCod = Boolean(targetOrder?.isCod);
        if (isCod) {
          nextNotes = (!nextNotes.includes('CASH_COLLECTED_BY:'))
            ? `${nextNotes} | PAYMENT_METHOD: Cash | CASH_COLLECTED_BY: ${riderName}`
            : nextNotes;
          nextPaymentStatus = 'paid';
          orderUpdatePayload.payment_status = 'paid';
          orderUpdatePayload.payment_method = 'cash';
          orderUpdatePayload.paid_at = now;
        } else {
          nextPaymentStatus = targetOrder?.paymentStatus === 'customer_marked_paid' ? 'customer_marked_paid' : 'paid';
          orderUpdatePayload.payment_status = nextPaymentStatus;
          orderUpdatePayload.payment_method = targetOrder?.paymentMethod || 'upi';
          if (nextPaymentStatus === 'paid') orderUpdatePayload.paid_at = now;
        }
        nextOrderStatus = 'completed';
        orderUpdatePayload = {
          ...orderUpdatePayload,
          status: 'completed',
          takeaway_notes: nextNotes,
          completed_at: now,
        };
      }

      // Optimistic local state update for responsive UI
      setOrders(prev => prev.map(o => o.id === orderId ? {
        ...o,
        dispatchStatus: targetStatus,
        orderStatus: nextOrderStatus ?? o.orderStatus,
        paymentStatus: nextPaymentStatus ?? o.paymentStatus,
        rawTakeawayNotes: nextNotes,
        updatedAt: now,
      } : o));

      const { error: updateErr } = await supabase
        .from('orders')
        .update(orderUpdatePayload)
        .eq('id', orderId);

      if (updateErr) {
        throw updateErr;
      }

      if (targetStatus === 'in_transit' || targetStatus === 'delivered') {
        try {
          const batchPayload = targetStatus === 'in_transit'
            ? { status: 'served', served_at: now, served_by: riderName, updated_at: now }
            : { status: 'completed', completed_at: now, updated_at: now };
          await supabase.from('order_batches').update(batchPayload).eq('order_id', orderId);
        } catch {}
      }

      // Trigger server broadcast, KDS/Customer tracking sync, and WhatsApp notification
      syncServerDeliveryStatus(targetStatus);

      if (targetStatus === 'picked_up') {
        showToast('Food picked up from kitchen. Tap Start Delivery when you depart.');
      } else if (targetStatus === 'in_transit') {
        showToast('Out for delivery! Customer can now track your ride.');
      } else if (targetStatus === 'arrived') {
        showToast('Marked arrived at customer location!');
      } else if (targetStatus === 'delivered') {
        Alert.alert('Delivered', 'Order marked as successfully delivered to customer!');
      }

      loadOrders();
    } catch (err) {
      loadOrders();
      Alert.alert('Update Failed', err?.message || 'Could not update status');
    } finally {
      if (isMountedRef.current) {
        setActionLoading(prev => ({ ...prev, [orderId]: false }));
      }
    }
  }, [orders, profile?.full_name, loadOrders, showToast]);

  const handleSignOut = useCallback(async () => {
    try {
      await AsyncStorage.removeItem('@smartdine_auth_profile');
      await AsyncStorage.removeItem('@cleverops_rider_profile');
      await supabase.auth.signOut();
      try {
        navigation.replace('RiderLogin');
      } catch {
        navigation.replace('Login', { skipSplash: true });
      }
    } catch {
      try {
        navigation.replace('RiderLogin');
      } catch {
        navigation.replace('Login', { skipSplash: true });
      }
    }
  }, [navigation]);

  // 5. useEffect
  useEffect(() => {
    isMountedRef.current = true;
    loadOrders();

    // Real-time subscription to order status and advance ledger changes
    const channel = supabase
      .channel(`rider-delivery-${restaurantId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantId}` },
        () => {
          loadOrders();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'restaurants', filter: `id=eq.${restaurantId}` },
        () => {
          loadOrders();
        }
      )
      .subscribe();

    // Lightweight background sync fallback when mobile radio switches networks
    const pollInterval = setInterval(() => {
      loadOrders(false);
    }, 15000);

    return () => {
      isMountedRef.current = false;
      clearInterval(pollInterval);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      supabase.removeChannel(channel);
    };
  }, [loadOrders, restaurantId]);

  const renderOrderItem = ({ item }) => {
    const dispatchStatus = item.dispatchStatus || getOrderDispatchStatus({
      status: item.orderStatus,
      takeaway_notes: item.rawTakeawayNotes,
    });
    const stageMeta = DISPATCH_STAGE_META[dispatchStatus] || DISPATCH_STAGE_META.assigned;
    const isActionLoading = Boolean(actionLoading[item.id]);
    const deliverLabel = item.paymentStatus === 'paid' || !item.isCod
      ? 'Confirm Delivered to Customer'
      : `Collect ₹${formatRiderAmount(item.totalAmount)} Cash & Deliver`;

    const primaryStageButton =
      dispatchStatus === 'assigned'
        ? {
            nextStatus: 'picked_up',
            label: 'Pick Up Food from Kitchen',
            bgStyle: styles.pickupBtn,
            icon: <MaterialCommunityIcons name="package-variant-closed" size={18} color="#ffffff" style={{ marginRight: 6 }} />,
          }
        : dispatchStatus === 'picked_up'
        ? {
            nextStatus: 'in_transit',
            label: 'Start Delivery',
            bgStyle: styles.transitBtn,
            icon: <Ionicons name="navigate" size={18} color="#ffffff" style={{ marginRight: 6 }} />,
          }
        : dispatchStatus === 'in_transit'
        ? {
            nextStatus: 'arrived',
            label: 'Reached Customer Location',
            bgStyle: styles.arrivedBtn,
            icon: <Ionicons name="location" size={18} color="#ffffff" style={{ marginRight: 6 }} />,
          }
        : null;

    return (
      <View style={styles.card}>
        {/* Header */}
        <View style={styles.cardHeader}>
          <View style={styles.badgeRow}>
            <Text style={styles.orderNumber}>#{item.orderNumber}</Text>
            <View style={[styles.statusPill, { backgroundColor: stageMeta.bg, borderColor: stageMeta.border, borderWidth: 1 }]}>
              <Text style={[styles.statusPillText, { color: stageMeta.text }]}>
                {stageMeta.badge}
              </Text>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.orderAmount}>₹{formatRiderAmount(item.totalAmount)}</Text>
            <Text
              style={[
                styles.paymentStatusText,
                item.isCashHandedOver && { color: '#059669' },
                !item.isCashHandedOver && (item.orderStatus === 'completed' || item.dispatchStatus === 'delivered') && item.isCod && { color: '#d97706' },
              ]}
            >
              {item.isCashHandedOver
                ? 'Settled with Cashier'
                : (item.orderStatus === 'completed' || item.dispatchStatus === 'delivered') && item.isCod
                ? 'Cash with You'
                : item.paymentStatus === 'paid'
                ? (item.isCod ? 'Cash Collected' : 'Prepaid Online')
                : item.isCod
                ? 'Collect Cash'
                : 'UPI Verify'}
            </Text>
          </View>
        </View>

        {/* 4-Stage Visual Progress Strip (Active Deliveries) */}
        {tab === 'active' && (
          <View style={styles.progressBarRow}>
            {RIDER_PROGRESS_STAGES.map((stage, idx) => {
              const isCompleted = stageMeta.rank > idx;
              const isCurrent = stageMeta.rank === idx;
              const barColor = isCompleted ? '#059669' : isCurrent ? stage.activeColor : '#e2e8f0';
              const textColor = isCompleted ? '#047857' : isCurrent ? stage.activeColor : '#94a3b8';
              return (
                <View key={stage.key} style={styles.progressStageCol}>
                  <View style={[styles.progressStageTrack, { backgroundColor: barColor }]} />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.progressStageLabel,
                      { color: textColor, fontWeight: isCompleted || isCurrent ? '700' : '500' },
                    ]}
                  >
                    {stage.label}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        {/* Customer & Call */}
        <View style={styles.sectionBox}>
          <View style={{ flex: 1 }}>
            <Text style={styles.microLabel}>Customer</Text>
            <Text style={styles.customerName}>{item.customerName}</Text>
            {item.customerPhone ? <Text style={styles.customerPhone}>{item.customerPhone}</Text> : null}
          </View>
          {item.customerPhone ? (
            <TouchableOpacity
              style={styles.callButton}
              onPress={() => Linking.openURL(`tel:${item.customerPhone}`)}
            >
              <Ionicons name="call" size={14} color="#fff" style={{ marginRight: 4 }} />
              <Text style={styles.callButtonText}>Call</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Address & Navigation */}
        <View style={styles.addressBox}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 10 }}>
            <Ionicons name="location-sharp" size={16} color="#059669" style={{ marginRight: 6, marginTop: 2 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.microLabel}>Delivery Address</Text>
              <Text style={styles.addressText}>{item.deliveryAddress}</Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.navButton}
            onPress={() => {
              // Use geo: URI so Android opens Google Maps app natively, not browser
              const lat = item.customerLat;
              const lng = item.customerLng;
              const label = encodeURIComponent(item.deliveryAddress || 'Customer Location');
              const geoUrl = `geo:${lat},${lng}?q=${lat},${lng}(${label})`;
              const mapsUrl = `https://maps.google.com/?q=${lat},${lng}`;
              Linking.canOpenURL(geoUrl)
                .then(supported => Linking.openURL(supported ? geoUrl : mapsUrl))
                .catch(() => Linking.openURL(mapsUrl));
            }}
          >
            <Ionicons name="navigate" size={16} color="#4338ca" style={{ marginRight: 6 }} />
            <Text style={styles.navButtonText}>Navigate to Customer</Text>
          </TouchableOpacity>
        </View>

        {/* Items Summary */}
        <View style={styles.itemsBox}>
          <Text style={styles.microLabel}>Order Items</Text>
          {item.items.map((it, idx) => (
            <View key={idx} style={styles.itemRow}>
              <Text style={styles.itemText}>
                <Text style={styles.itemQty}>{it.quantity}x </Text>
                {it.name}
              </Text>
              <Text style={styles.itemPrice}>₹{it.price * it.quantity}</Text>
            </View>
          ))}
          {(() => {
            const itemsSum = item.items.reduce((s, it) => s + (Number(it.price || 0) * Number(it.quantity || 1)), 0);
            const fee = Number(item.deliveryFee || 0);
            const taxAndCharges = parseFloat((Number(item.totalAmount || 0) - itemsSum - fee).toFixed(2));
            return (
              <>
                {taxAndCharges > 0.05 && (
                  <View style={styles.itemRow}>
                    <Text style={styles.itemPrice}>Taxes & Charges</Text>
                    <Text style={styles.itemPrice}>₹{formatRiderAmount(taxAndCharges)}</Text>
                  </View>
                )}
                {fee > 0 && (
                  <View style={styles.itemRow}>
                    <Text style={[styles.itemPrice, { color: '#b45309', fontWeight: '700' }]}>Delivery Fee</Text>
                    <Text style={[styles.itemPrice, { color: '#b45309', fontWeight: '700' }]}>₹{formatRiderAmount(fee)}</Text>
                  </View>
                )}
              </>
            );
          })()}
        </View>

        {/* Action Buttons */}
        {tab === 'active' && (
          <View style={styles.actionsStack}>
            {primaryStageButton && (
              <TouchableOpacity
                style={[styles.actionBtn, primaryStageButton.bgStyle]}
                disabled={isActionLoading}
                onPress={() => handleUpdateStatus(item.id, primaryStageButton.nextStatus)}
              >
                {isActionLoading ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <>
                    {primaryStageButton.icon}
                    <Text style={styles.actionBtnText}>{primaryStageButton.label}</Text>
                  </>
                )}
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[
                styles.actionBtn,
                primaryStageButton ? styles.quickDeliveredBtn : styles.deliveredBtn,
              ]}
              disabled={isActionLoading}
              onPress={() => handleUpdateStatus(item.id, 'delivered')}
            >
              {isActionLoading && !primaryStageButton ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <>
                  <Ionicons
                    name="checkmark-circle"
                    size={18}
                    color={primaryStageButton ? '#047857' : '#ffffff'}
                    style={{ marginRight: 6 }}
                  />
                  <Text style={primaryStageButton ? styles.quickDeliveredBtnText : styles.actionBtnText}>
                    {deliverLabel}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />

      {/* Header (Clean Light Theme) */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.avatarBox}>
            <MaterialCommunityIcons name="motorbike" size={24} color="#059669" />
          </View>
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={styles.headerTitle}>{profile?.full_name || 'In-House Rider'}</Text>
              <View style={styles.dutyPill}>
                <View style={styles.dutyDot} />
                <Text style={styles.dutyText}>On Duty</Text>
              </View>
            </View>
            <Text style={styles.headerSubtitle}>Hyperlocal Delivery Fleet</Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.headerIconBtn}
            onPress={() => loadOrders(true)}
            disabled={refreshing}
          >
            <Ionicons name="refresh" size={19} color={refreshing ? '#059669' : '#64748b'} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.logoutBtn} onPress={handleSignOut}>
            <Ionicons name="log-out-outline" size={20} color="#64748b" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Non-blocking Status Toast */}
      {toastMsg ? (
        <View style={styles.toastBanner}>
          <Ionicons name="checkmark-circle" size={16} color="#059669" style={{ marginRight: 8 }} />
          <Text style={styles.toastText}>{toastMsg}</Text>
        </View>
      ) : null}

      {/* Total Floating Cash & Separate Advance Card */}
      <View style={styles.floatingCard}>
        <View style={styles.floatingHeaderRow}>
          <View style={styles.floatingTitleGroup}>
            <View style={styles.floatingLabelRow}>
              <Ionicons name="wallet-outline" size={14} color="#047857" />
              <Text style={styles.floatingEyebrow}>TOTAL FLOATING CASH WITH YOU</Text>
            </View>
            <Text style={styles.floatingTotalValue}>
              ₹{formatRiderAmount(floatingSummary.totalCashInHand)}
            </Text>
            <Text style={styles.floatingSubtext}>
              COD cash + unsettled advance with you
            </Text>
          </View>
          <View style={styles.floatingCountBadge}>
            <Text style={styles.floatingCountText}>
              {floatingSummary.pendingOrdersCount} COD · {floatingSummary.pendingAdvancesCount} Adv
            </Text>
          </View>
        </View>

        <View style={styles.floatingMetricsRow}>
          <View style={styles.floatingMetricBox}>
            <Text style={styles.floatingMetricLabel}>COD Cash</Text>
            <Text style={styles.floatingMetricValue}>
              ₹{formatRiderAmount(floatingSummary.codCashInHand)}
            </Text>
          </View>
          <View
            style={[
              styles.floatingMetricBox,
              floatingSummary.advanceInHand > 0 && styles.floatingMetricBoxAdvance,
            ]}
          >
            <Text
              style={[
                styles.floatingMetricLabel,
                floatingSummary.advanceInHand > 0 && { color: '#92400e' },
              ]}
            >
              Advance Given
            </Text>
            <Text
              style={[
                styles.floatingMetricValue,
                floatingSummary.advanceInHand > 0 && { color: '#b45309' },
              ]}
            >
              ₹{formatRiderAmount(floatingSummary.advanceInHand)}
            </Text>
          </View>
          <View style={styles.floatingMetricBox}>
            <Text style={styles.floatingMetricLabel}>Settled Today</Text>
            <Text style={[styles.floatingMetricValue, { color: '#059669' }]}>
              ₹{formatRiderAmount(floatingSummary.totalHandedOver)}
            </Text>
          </View>
        </View>

        {floatingSummary.pendingAdvances.length > 0 ? (
          <View style={styles.floatingAdvancesList}>
            <Text style={styles.floatingAdvancesHeader}>ACTIVE ADVANCE GIVEN TO YOU</Text>
            {floatingSummary.pendingAdvances.map((adv, idx) => (
              <View key={adv.id || String(idx)} style={styles.floatingAdvanceRow}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={styles.floatingAdvanceNote} numberOfLines={1}>
                    {adv.note || 'Change Float'}
                  </Text>
                  <Text style={styles.floatingAdvanceMeta} numberOfLines={1}>
                    Given by {adv.givenBy || 'Desk'}
                  </Text>
                </View>
                <Text style={styles.floatingAdvanceAmount}>
                  ₹{formatRiderAmount(adv.amount)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {/* Tab Switcher */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tabBtn, tab === 'active' && styles.tabBtnActive]}
          onPress={() => setTab('active')}
        >
          <Text style={[styles.tabText, tab === 'active' && styles.tabTextActive]}>
            Active Deliveries ({activeOrders.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, tab === 'completed' && styles.tabBtnActive]}
          onPress={() => setTab('completed')}
        >
          <Text style={[styles.tabText, tab === 'completed' && styles.tabTextActive]}>
            Delivered ({completedOrders.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* List */}
      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color="#059669" size="large" />
          <Text style={styles.loadingText}>Syncing deliveries...</Text>
        </View>
      ) : (
        <FlatList
          data={tab === 'active' ? activeOrders : completedOrders}
          keyExtractor={item => item.id}
          renderItem={renderOrderItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadOrders(true)}
              tintColor="#059669"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <MaterialCommunityIcons name="package-variant" size={48} color="#cbd5e1" style={{ marginBottom: 12 }} />
              <Text style={styles.emptyTitle}>
                {tab === 'active' ? 'No Active Deliveries Right Now' : 'No Delivered History Yet'}
              </Text>
              <Text style={styles.emptySubtitle}>
                {tab === 'active'
                  ? 'Orders assigned by kitchen will appear here automatically.'
                  : 'Delivered orders will be archived here.'}
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f1f5f9',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#d1fae5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1e293b',
    marginRight: 8,
  },
  dutyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#d1fae5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  dutyDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#059669',
    marginRight: 4,
  },
  dutyText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#065f46',
    textTransform: 'uppercase',
  },
  headerSubtitle: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconBtn: {
    padding: 8,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
  },
  logoutBtn: {
    padding: 8,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
  },
  toastBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
  },
  toastText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#065f46',
  },
  floatingCard: {
    marginHorizontal: 14,
    marginTop: 10,
    padding: 12,
    borderRadius: 16,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#a7f3d0',
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 2,
  },
  floatingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  floatingTitleGroup: {
    flex: 1,
    marginRight: 8,
  },
  floatingLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  floatingEyebrow: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: '#047857',
  },
  floatingTotalValue: {
    fontSize: 24,
    fontWeight: '800',
    color: '#0f172a',
    marginTop: 2,
  },
  floatingSubtext: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 1,
  },
  floatingCountBadge: {
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  floatingCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#047857',
  },
  floatingMetricsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  floatingMetricBox: {
    flex: 1,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  floatingMetricBoxAdvance: {
    backgroundColor: '#fffbeb',
    borderColor: '#fde68a',
  },
  floatingMetricLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748b',
  },
  floatingMetricValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0f172a',
    marginTop: 2,
  },
  floatingAdvancesList: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
  },
  floatingAdvancesHeader: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
    color: '#b45309',
    marginBottom: 4,
  },
  floatingAdvanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    marginTop: 4,
  },
  floatingAdvanceNote: {
    fontSize: 12,
    fontWeight: '700',
    color: '#78350f',
  },
  floatingAdvanceMeta: {
    fontSize: 10,
    color: '#92400e',
    marginTop: 1,
  },
  floatingAdvanceAmount: {
    fontSize: 13,
    fontWeight: '800',
    color: '#b45309',
  },
  tabContainer: {
    flexDirection: 'row',
    margin: 14,
    backgroundColor: '#e2e8f0',
    borderRadius: 14,
    padding: 4,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
  },
  tabBtnActive: {
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748b',
  },
  tabTextActive: {
    color: '#059669',
    fontWeight: '700',
  },
  listContent: {
    paddingHorizontal: 14,
    paddingBottom: 24,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 14,
    marginBottom: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    paddingBottom: 10,
    marginBottom: 10,
  },
  badgeRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginRight: 8,
  },
  orderNumber: {
    fontSize: 14,
    fontWeight: '800',
    color: '#047857',
    backgroundColor: '#d1fae5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  orderAmount: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1e293b',
  },
  paymentStatusText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#059669',
    textTransform: 'uppercase',
  },
  progressBarRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 10,
  },
  progressStageCol: {
    flex: 1,
    alignItems: 'center',
  },
  progressStageTrack: {
    height: 4,
    width: '100%',
    borderRadius: 4,
    marginBottom: 4,
  },
  progressStageLabel: {
    fontSize: 9,
    textAlign: 'center',
  },
  sectionBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    padding: 10,
    marginBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  addressBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    padding: 10,
    marginBottom: 8,
  },
  microLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: '#94a3b8',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  customerName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1e293b',
  },
  customerPhone: {
    fontSize: 12,
    color: '#64748b',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    marginTop: 2,
  },
  callButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#059669',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  callButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
  },
  addressText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
    lineHeight: 16,
  },
  navButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#e0e7ff',
    borderWidth: 1,
    borderColor: '#c7d2fe',
    borderRadius: 10,
    paddingVertical: 8,
    marginTop: 4,
  },
  navButtonText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4338ca',
  },
  itemsBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    padding: 10,
    marginBottom: 10,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  itemText: {
    fontSize: 12,
    color: '#475569',
  },
  itemQty: {
    fontWeight: '700',
    color: '#059669',
  },
  itemPrice: {
    fontSize: 11,
    color: '#64748b',
  },
  actionsStack: {
    marginTop: 8,
    gap: 8,
  },
  actionBtn: {
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  pickupBtn: {
    backgroundColor: '#f59e0b',
  },
  transitBtn: {
    backgroundColor: '#2563eb',
  },
  arrivedBtn: {
    backgroundColor: '#7c3aed',
  },
  deliveredBtn: {
    backgroundColor: '#059669',
  },
  quickDeliveredBtn: {
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
  },
  actionBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#ffffff',
    textTransform: 'uppercase',
  },
  quickDeliveredBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#047857',
    textTransform: 'uppercase',
  },
  centerBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 60,
  },
  loadingText: {
    color: '#64748b',
    fontSize: 12,
    marginTop: 10,
  },
  emptyBox: {
    paddingVertical: 60,
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  emptyTitle: {
    color: '#334155',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptySubtitle: {
    color: '#94a3b8',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
});
