import React, { useState, useEffect, useCallback, useMemo } from 'react';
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
import { COLORS, FONTS, RADIUS, SHADOWS } from '../lib/theme';
import { getAuthoritativeOrderTotal, getOrderDeliveryFee } from '../lib/orderUtils';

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

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState('active'); // 'active' | 'completed'
  const [actionLoading, setActionLoading] = useState({});

  const loadOrders = useCallback(async (isPullToRefresh = false) => {
    if (isPullToRefresh) setRefreshing(true);
    try {
      // 1. Fetch recent delivery orders (include grand_total and breakdown so delivery fee is always reflected)
      const { data: rawOrders, error } = await supabase
        .from('orders')
        .select('id, order_type, table_name, status, payment_status, payment_method, subtotal, gst, tax_total, service_charge, discount_total, total, grand_total, takeaway_notes, special_instructions, created_at, order_items(id, menu_item_name, price, quantity)')
        .eq('restaurant_id', restaurantId)
        .or('order_type.eq.delivery,takeaway_notes.ilike.%[DELIVERY]%')
        .order('created_at', { ascending: false })
        .limit(30);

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
        const isExplicitOnline = /PAYMENT:\s*(ONLINE|UPI|PREPAID)/i.test(notes) ||
          order.payment_method === 'upi' ||
          order.payment_method === 'online' ||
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
          orderStatus: order.status,
          paymentStatus: order.payment_status,
          isCod,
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

      setOrders(formatted);
    } catch (e) {
      console.log('[RiderScreen] load error:', e?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    loadOrders();

    // Real-time subscription to order status changes
    const channel = supabase
      .channel(`rider-delivery-${restaurantId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantId}` },
        () => {
          loadOrders();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadOrders, restaurantId]);

  const activeOrders = useMemo(() => {
    return orders.filter(o => o.orderStatus !== 'completed' && o.orderStatus !== 'cancelled');
  }, [orders]);

  const completedOrders = useMemo(() => {
    return orders.filter(o => o.orderStatus === 'completed');
  }, [orders]);

  const handleUpdateStatus = async (orderId, targetStatus) => {
    setActionLoading(prev => ({ ...prev, [orderId]: true }));
    try {
      if (targetStatus === 'in_transit') {
        await supabase
          .from('orders')
          .update({
            status: 'served',
            updated_at: new Date().toISOString(),
          })
          .eq('id', orderId);
        await supabase
          .from('delivery_dispatches')
          .update({
            delivery_status: 'in_transit',
            status: 'in_transit',
            updated_at: new Date().toISOString(),
          })
          .eq('order_id', orderId);
        Alert.alert('Food Picked Up', 'Order is now out for delivery!');
      } else if (targetStatus === 'delivered') {
        const targetOrder = orders.find(o => o.id === orderId);
        const now = new Date().toISOString();
        const existingNotes = targetOrder?.rawTakeawayNotes || '';
        const isCod = Boolean(targetOrder?.isCod);
        const riderName = profile?.full_name || 'In-House Rider';
        let nextNotes = existingNotes;
        if (isCod && !existingNotes.includes('CASH_COLLECTED_BY:')) {
          nextNotes = existingNotes
            ? `${existingNotes} | PAYMENT_METHOD: Cash | CASH_COLLECTED_BY: ${riderName}`
            : `PAYMENT_METHOD: Cash | CASH_COLLECTED_BY: ${riderName}`;
        }
        await supabase
          .from('orders')
          .update({
            status: 'completed',
            payment_status: 'paid',
            payment_method: isCod ? 'cash' : 'online',
            ...(isCod ? { takeaway_notes: nextNotes } : {}),
            completed_at: now,
            paid_at: now,
            updated_at: now,
          })
          .eq('id', orderId);
        await supabase
          .from('delivery_dispatches')
          .update({
            delivery_status: 'delivered',
            status: 'delivered',
            updated_at: now,
          })
          .eq('order_id', orderId);
        Alert.alert('Delivered', 'Order marked as successfully delivered to customer!');
      }
      loadOrders();
    } catch (err) {
      Alert.alert('Update Failed', err?.message || 'Could not update status');
    } finally {
      setActionLoading(prev => ({ ...prev, [orderId]: false }));
    }
  };

  const handleSignOut = async () => {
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
  };

  const renderOrderItem = ({ item }) => {
    const isOutForDelivery = item.orderStatus === 'served';
    const isActionLoading = Boolean(actionLoading[item.id]);

    return (
      <View style={styles.card}>
        {/* Header */}
        <View style={styles.cardHeader}>
          <View style={styles.badgeRow}>
            <Text style={styles.orderNumber}>#{item.orderNumber}</Text>
            <View style={[styles.statusPill, isOutForDelivery ? styles.inTransitPill : styles.readyPill]}>
              <Text style={[styles.statusPillText, isOutForDelivery ? styles.inTransitText : styles.readyText]}>
                {isOutForDelivery ? 'Out for Delivery' : 'Ready for Pickup'}
              </Text>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.orderAmount}>₹{formatRiderAmount(item.totalAmount)}</Text>
            <Text style={styles.paymentStatusText}>
              {item.paymentStatus === 'paid'
                ? (item.isCod ? 'Cash Collected' : 'Prepaid UPI')
                : item.isCod
                ? 'Collect Cash'
                : 'UPI Verify'}
            </Text>
          </View>
        </View>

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

        {/* Action Button */}
        {tab === 'active' && (
          <View style={{ marginTop: 8 }}>
            {!isOutForDelivery ? (
              <TouchableOpacity
                style={[styles.actionBtn, styles.pickupBtn]}
                disabled={isActionLoading}
                onPress={() => handleUpdateStatus(item.id, 'in_transit')}
              >
                {isActionLoading ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <>
                    <MaterialCommunityIcons name="package-variant-closed" size={18} color="#ffffff" style={{ marginRight: 6 }} />
                    <Text style={styles.actionBtnText}>Pick Up Food from Kitchen</Text>
                  </>
                )}
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.actionBtn, styles.deliveredBtn]}
                disabled={isActionLoading}
                onPress={() => handleUpdateStatus(item.id, 'delivered')}
              >
                {isActionLoading ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <>
                    <Ionicons name="checkmark-circle" size={18} color="#ffffff" style={{ marginRight: 6 }} />
                    <Text style={styles.actionBtnText}>
                      {item.paymentStatus === 'paid' || !item.isCod
                        ? 'Confirm Delivered to Customer'
                        : `Collect ₹${formatRiderAmount(item.totalAmount)} Cash & Deliver`}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            )}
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

        <TouchableOpacity style={styles.logoutBtn} onPress={handleSignOut}>
          <Ionicons name="log-out-outline" size={20} color="#64748b" />
        </TouchableOpacity>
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
  logoutBtn: {
    padding: 8,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
  readyPill: {
    backgroundColor: '#d1fae5',
  },
  inTransitPill: {
    backgroundColor: '#fef3c7',
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  readyText: {
    color: '#065f46',
  },
  inTransitText: {
    color: '#92400e',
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
  deliveredBtn: {
    backgroundColor: '#059669',
  },
  actionBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#ffffff',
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
