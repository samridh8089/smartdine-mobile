import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useUiLanguage } from '../lib/uiCopy';
import {
  View, Text, StyleSheet, ScrollView, RefreshControl,
  ActivityIndicator, TouchableOpacity, TextInput, Modal, Linking, Alert,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { supabase } from '../lib/supabase';
import { fetchWithAuth, getValidAccessToken } from '../lib/apiClient';
import { CONFIG } from '../shared/config';
import { COLORS, formatCurrency } from '../lib/theme';
import { getAuthoritativeOrderTotal, parseCustomerDetailsFromOrder } from '../lib/orderUtils';
import { GlidingTabPill } from '../components/SpringMotion';

export default function ReportsScreen({ route }) {
  const { t } = useUiLanguage();
  const profile = route?.params?.profile ?? {};
  const restaurantId = profile?.restaurant_id;
  const initialSectionParam = route?.params?.initialSection === 'customers' ? 'customers' : 'all';

  const [reportTab, setReportTab] = useState(initialSectionParam);
  const [customerSearch, setCustomerSearch] = useState('');
  const [timeRange, setTimeRange] = useState('today'); // 'today' | 'yesterday' | 'weekly' | 'monthly' | 'custom'
  const [customStartDate, setCustomStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return d.toISOString().split('T')[0];
  });
  const [customEndDate, setCustomEndDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [showTaxPackModal, setShowTaxPackModal] = useState(false);
  const [taxPackBusy, setTaxPackBusy] = useState(false);
  const roleLower = String(profile?.role || '').toLowerCase();
  const canExportTaxPack = roleLower === 'owner' || roleLower === 'manager' || roleLower === 'super_admin';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [dishReviews, setDishReviews] = useState([]);
  const [reviewsSummary, setReviewsSummary] = useState({ totalReviews: 0, avgRating: 0, negativeCount: 0, flaggedDishes: [] });
  const [borzoLedger, setBorzoLedger] = useState({
    summary: {
      totalDispatches: 0,
      deliveredDispatches: 0,
      activeDispatches: 0,
      cancelledDispatches: 0,
      totalCustomerFeeCollected: 0,
      totalBorzoWalletDeducted: 0,
      totalMaintenanceFee: 0,
      totalWalletDeducted: 0,
      netDeliveryMargin: 0,
    },
    rows: [],
  });
  const [walletContext, setWalletContext] = useState(null);
  const [walletTransactions, setWalletTransactions] = useState([]);
  const [customRechargeText, setCustomRechargeText] = useState('500');
  const [rechargingWallet, setRechargingWallet] = useState(false);

  const [metrics, setMetrics] = useState({
    totalRevenue: 0,
    completedOrdersCount: 0,
    avgOrderValue: 0,
    paidCount: 0,
    pendingCount: 0,
    dineInRevenue: 0,
    dineInCount: 0,
    takeawayRevenue: 0,
    takeawayCount: 0,
    cashRevenue: 0,
    upiRevenue: 0,
    cardRevenue: 0,
    onlineRevenue: 0,
    otherRevenue: 0,
    staffCollections: [],
    topItems: [],
    chartData: [],
    cancelledCount: 0,
    totalCancelledLost: 0,
    cancellationReasons: [],
    customerSummary: { totalCustomers: 0, newCustomers: 0, returningCustomers: 0, avgOrderValue: 0 },
    customerContacts: [],
  });

  useEffect(() => {
    if (route?.params?.initialSection === 'customers') {
      setReportTab('customers');
    } else if (route?.params?.initialSection === 'borzo' || route?.params?.initialSection === 'wallet') {
      setReportTab('borzo');
    } else if (route?.params?.initialSection === 'all') {
      setReportTab('all');
    }
  }, [route?.params?.initialSection]);

  const loadReportData = useCallback(async () => {
    if (!restaurantId) { setLoading(false); setRefreshing(false); return; }
    try {
      let fromDate = new Date();
      let toDate = new Date();

      if (timeRange === 'today') {
        fromDate.setHours(0, 0, 0, 0);
        toDate.setHours(23, 59, 59, 999);
      } else if (timeRange === 'yesterday') {
        fromDate.setDate(fromDate.getDate() - 1);
        fromDate.setHours(0, 0, 0, 0);
        toDate.setDate(toDate.getDate() - 1);
        toDate.setHours(23, 59, 59, 999);
      } else if (timeRange === 'weekly') {
        fromDate.setDate(fromDate.getDate() - 7);
        fromDate.setHours(0, 0, 0, 0);
        toDate.setHours(23, 59, 59, 999);
      } else if (timeRange === 'monthly') {
        fromDate.setDate(1);
        fromDate.setHours(0, 0, 0, 0);
        toDate.setHours(23, 59, 59, 999);
      } else if (timeRange === 'custom') {
        fromDate = new Date(customStartDate + 'T00:00:00.000Z');
        toDate = new Date(customEndDate + 'T23:59:59.999Z');
      }

      const { data: ordersData, error: ordersErr } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .eq('restaurant_id', restaurantId)
        .gte('created_at', fromDate.toISOString())
        .lte('created_at', toDate.toISOString())
        .order('created_at', { ascending: true });

      if (ordersErr) {
        setIsOffline(true);
      } else {
        setIsOffline(false);
      }

      const allOrders = ordersData || [];
      const validOrders = allOrders.filter(o => o.status !== 'cancelled');
      const settledOrders = allOrders.filter(o => o.status === 'completed' || (o.status === 'served' && o.payment_status === 'paid') || o.payment_status === 'paid');
      const cancelledOrders = allOrders.filter(o => o.status === 'cancelled');

      const totalRevenue = settledOrders.reduce((s, o) => s + getAuthoritativeOrderTotal(o), 0);
      const completedCount = settledOrders.length;
      const avgOrderValue = completedCount > 0 ? totalRevenue / completedCount : 0;
      const paidCount = validOrders.filter(o => o.payment_status === 'paid').length;
      const pendingCount = validOrders.filter(o => o.payment_status === 'pending').length;

      const dineInOrders = validOrders.filter(o => o.order_type === 'dine_in');
      const takeawayOrders = validOrders.filter(o => o.order_type === 'takeaway');

      const dineInRevenue = dineInOrders.reduce((s, o) => s + getAuthoritativeOrderTotal(o), 0);
      const takeawayRevenue = takeawayOrders.reduce((s, o) => s + getAuthoritativeOrderTotal(o), 0);

      // Payment Split Breakdown
      let cashRevenue = 0;
      let upiRevenue = 0;
      let cardRevenue = 0;
      let onlineRevenue = 0;
      let otherRevenue = 0;
      const staffMap = {};

      settledOrders.forEach(o => {
        const amt = getAuthoritativeOrderTotal(o);
        const method = (o.payment_method || o.payment_mode || 'cash').toLowerCase().trim();
        const payRef = String(o.payment_reference || '').trim();
        const isRazorpay =
          o.marked_paid_by === 'Razorpay' ||
          payRef.startsWith('pay_') ||
          ['netbanking', 'wallet', 'emi', 'paylater', 'razorpay', 'razorpay_upi'].includes(method);
        const staff = o.server_name || o.waiter_name || o.staff_name || 'Staff / Counter';

        if (!staffMap[staff]) {
          staffMap[staff] = { name: staff, cash: 0, upi: 0, card: 0, total: 0 };
        }

        if (isRazorpay) {
          onlineRevenue += amt;
          if (method.includes('card')) {
            cardRevenue += amt;
            staffMap[staff].card += amt;
          } else {
            upiRevenue += amt;
            staffMap[staff].upi += amt;
          }
        } else if (method.includes('upi') || method.includes('online') || method.includes('qr') || method.includes('gpay') || method.includes('phonepe') || method.includes('paytm')) {
          upiRevenue += amt;
          staffMap[staff].upi += amt;
        } else if (method.includes('card') || method.includes('pos')) {
          cardRevenue += amt;
          staffMap[staff].card += amt;
        } else if (method.includes('cash')) {
          cashRevenue += amt;
          staffMap[staff].cash += amt;
        } else {
          otherRevenue += amt;
          staffMap[staff].upi += amt;
        }
        staffMap[staff].total += amt;
      });

      const staffCollections = Object.values(staffMap).sort((a, b) => b.total - a.total);

      // Cancellation Analysis
      const cancelMap = {};
      let totalCancelledLost = 0;
      cancelledOrders.forEach(o => {
        const reason = o.cancellation_reason || o.cancel_reason || 'No reason provided';
        if (!cancelMap[reason]) {
          cancelMap[reason] = { reason, count: 0, lostAmount: 0 };
        }
        const isPaid = o.payment_status === 'paid';
        const lost = isPaid ? 0 : getAuthoritativeOrderTotal(o);
        cancelMap[reason].count += 1;
        cancelMap[reason].lostAmount += lost;
        totalCancelledLost += lost;
      });
      const cancellationReasons = Object.values(cancelMap).sort((a, b) => b.count - a.count);

      // Top selling items
      const itemMap = {};
      validOrders.forEach(o => {
        (o.order_items || []).forEach(i => {
          const name = i.menu_item_name || i.name || i.item_name || i.menu_items?.name || 'Item';
          if (!itemMap[name]) itemMap[name] = { name, qty: 0, revenue: 0 };
          itemMap[name].qty += i.quantity || 1;
          itemMap[name].revenue += (Number(i.price) || 0) * (Number(i.quantity) || 1);
        });
      });

      const topItems = Object.values(itemMap).sort((a, b) => b.qty - a.qty).slice(0, 5);

      // Chart data
      const hourBuckets = {};
      validOrders.forEach(o => {
        const dt = new Date(o.created_at);
        const label = (timeRange === 'today' || timeRange === 'yesterday') ? `${dt.getHours()}:00` : `${dt.getMonth() + 1}/${dt.getDate()}`;
        hourBuckets[label] = (hourBuckets[label] || 0) + getAuthoritativeOrderTotal(o);
      });

      const chartData = Object.entries(hourBuckets).map(([label, val]) => ({ label, val })).slice(-8);

      // Customer CRM & Marketing Directory aggregation
      const customerMap = {};
      validOrders.forEach(o => {
        const cust = parseCustomerDetailsFromOrder(o);
        const digits = String(cust.phone || '').replace(/\D/g, '');
        const cleanPhone = digits.length >= 10 ? digits.slice(-10) : '';
        const cleanName = (cust.name || '').trim();
        if (!cleanPhone && !cleanName) return;

        const key = cleanPhone || `name_${cleanName.toLowerCase()}`;
        if (!customerMap[key]) {
          customerMap[key] = {
            key,
            name: cleanName || (cleanPhone ? `Guest ${cleanPhone.slice(-4)}` : 'Guest'),
            phone: cleanPhone,
            orderCount: 0,
            totalSpent: 0,
            lastVisit: o.created_at,
            channels: new Set(),
          };
        }
        const entry = customerMap[key];
        if (cleanName && entry.name.startsWith('Guest ')) entry.name = cleanName;
        entry.orderCount += 1;
        entry.totalSpent += getAuthoritativeOrderTotal(o);
        if (new Date(o.created_at).getTime() > new Date(entry.lastVisit).getTime()) {
          entry.lastVisit = o.created_at;
        }
        const oType = String(o.order_type || 'dine_in').toLowerCase();
        entry.channels.add(oType === 'delivery' ? 'Delivery' : oType === 'takeaway' ? 'Takeaway' : oType === 'reservation' ? 'Reservation' : 'Dine-In');
      });

      const customerContacts = Object.values(customerMap)
        .map(c => ({
          ...c,
          channels: Array.from(c.channels),
          avgOrderValue: c.orderCount > 0 ? c.totalSpent / c.orderCount : 0,
        }))
        .sort((a, b) => b.totalSpent - a.totalSpent);

      const totalCustomers = customerContacts.length;
      const returningCustomers = customerContacts.filter(c => c.orderCount > 1).length;
      const newCustomers = Math.max(0, totalCustomers - returningCustomers);

      setMetrics({
        totalRevenue,
        completedOrdersCount: completedCount,
        avgOrderValue,
        paidCount,
        pendingCount,
        dineInRevenue,
        dineInCount: dineInOrders.length,
        takeawayRevenue,
        takeawayCount: takeawayOrders.length,
        cashRevenue,
        upiRevenue,
        cardRevenue,
        onlineRevenue,
        otherRevenue,
        staffCollections,
        topItems,
        chartData,
        cancelledCount: cancelledOrders.length,
        totalCancelledLost,
        cancellationReasons,
        customerSummary: {
          totalCustomers,
          newCustomers,
          returningCustomers,
          avgOrderValue,
        },
        customerContacts,
      });

      try {
        const revRes = await fetchWithAuth(`/api/staff/reviews?restaurantId=${encodeURIComponent(restaurantId)}`);
        if (revRes?.ok) {
          const revJson = await revRes.json().catch(() => ({}));
          if (Array.isArray(revJson?.reviews)) setDishReviews(revJson.reviews);
          if (revJson?.summary) setReviewsSummary(revJson.summary);
        }
      } catch (_) {}

      try {
        const toIstDateStr = (dt) =>
          new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(dt);
        const startStr = timeRange === 'custom' ? customStartDate : toIstDateStr(fromDate);
        const endStr = timeRange === 'custom' ? customEndDate : toIstDateStr(toDate);
        const [borzoRes, walletRes] = await Promise.all([
          fetchWithAuth(
            `/api/delivery/borzo-ledger?restaurantId=${encodeURIComponent(restaurantId)}&startDate=${encodeURIComponent(startStr)}&endDate=${encodeURIComponent(endStr)}`
          ),
          fetchWithAuth(`/api/wallet?restaurantId=${encodeURIComponent(restaurantId)}&limit=30`),
        ]);
        if (borzoRes?.ok) {
          const borzoJson = await borzoRes.json().catch(() => ({}));
          if (borzoJson?.success) {
            setBorzoLedger({
              summary: borzoJson.summary || {
                totalDispatches: 0,
                deliveredDispatches: 0,
                activeDispatches: 0,
                cancelledDispatches: 0,
                totalCustomerFeeCollected: 0,
                totalBorzoWalletDeducted: 0,
                totalMaintenanceFee: 0,
                totalWalletDeducted: 0,
                netDeliveryMargin: 0,
              },
              rows: Array.isArray(borzoJson.rows) ? borzoJson.rows : [],
            });
            if (borzoJson.wallet) setWalletContext(borzoJson.wallet);
          }
        }
        if (walletRes?.ok) {
          const walletJson = await walletRes.json().catch(() => ({}));
          if (walletJson?.success) {
            if (walletJson.wallet) setWalletContext(walletJson.wallet);
            setWalletTransactions(Array.isArray(walletJson.transactions) ? walletJson.transactions : []);
          }
        }
      } catch (_) {}

    } catch (e) {
      console.log('Reports load error:', e?.message);
      setIsOffline(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [restaurantId, timeRange, customStartDate, customEndDate]);

  useEffect(() => {
    loadReportData();
  }, [loadReportData]);

  useEffect(() => {
    if (!restaurantId) return;
    const channel = supabase
      .channel(`mobile_wallet_${restaurantId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'restaurant_wallets', filter: `restaurant_id=eq.${restaurantId}` },
        () => { loadReportData(); }
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [restaurantId, loadReportData]);

  const handleMobileWalletRecharge = async (amountOverride) => {
    const amt = Number(amountOverride ?? customRechargeText);
    if (!restaurantId || !Number.isFinite(amt) || amt < 10 || amt > 100000) {
      Alert.alert('Invalid Amount', 'Please enter a recharge amount between ₹10 and ₹1,00,000.');
      return;
    }
    setRechargingWallet(true);
    try {
      const res = await fetchWithAuth('/api/wallet/recharge/create-order', {
        method: 'POST',
        body: JSON.stringify({ restaurantId, amountInr: amt }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res?.ok || !data?.orderId) {
        throw new Error(data?.message || data?.error || 'Could not initialize wallet recharge.');
      }
      if (data.sandbox) {
        const verRes = await fetchWithAuth('/api/wallet/recharge/verify', {
          method: 'POST',
          body: JSON.stringify({
            restaurantId,
            amountInr: amt,
            razorpay_order_id: data.orderId,
            razorpay_payment_id: `pay_wallet_sandbox_${Date.now()}`,
            razorpay_signature: 'sandbox_verified',
          }),
        });
        const verData = await verRes.json().catch(() => ({}));
        if (!verRes?.ok || !verData?.success) {
          throw new Error(verData?.message || 'Sandbox recharge failed');
        }
        Alert.alert('Wallet Recharged', `₹${amt} credited (Sandbox). New balance: ${formatCurrency(verData.balance || 0)}`);
        await loadReportData();
        return;
      }
      const baseUrl = (CONFIG.API_BASE_URL || 'https://www.cleverops.in').replace(/\/$/, '');
      const checkoutUrl = `${baseUrl}/checkout?flow=wallet_recharge&orderId=${encodeURIComponent(data.orderId)}&amount=${encodeURIComponent(amt)}&restaurantId=${encodeURIComponent(restaurantId)}&keyId=${encodeURIComponent(data.keyId || '')}&restaurantName=${encodeURIComponent(profile?.restaurant_name || 'Restaurant')}`;
      await Linking.openURL(checkoutUrl);
    } catch (err) {
      Alert.alert('Recharge Error', err?.message || 'Failed to launch Razorpay wallet recharge.');
    } finally {
      setRechargingWallet(false);
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    const list = metrics.customerContacts || [];
    if (!q) return list;
    return list.filter(c =>
      (c.name || '').toLowerCase().includes(q) ||
      (c.phone || '').includes(q)
    );
  }, [metrics.customerContacts, customerSearch]);

  const maxChartVal = Math.max(...metrics.chartData.map(c => c.val), 1);

  const getRangeLabel = () => {
    switch (timeRange) {
      case 'today': return 'Today';
      case 'yesterday': return 'Yesterday';
      case 'weekly': return 'This Week';
      case 'monthly': return 'This Month';
      case 'custom': return `${customStartDate} to ${customEndDate}`;
      default: return 'Period';
    }
  };

  const resolveMobileTaxBounds = (preset = 'current') => {
    if (preset === 'fy2526') return { from: '2025-04-01', to: '2026-03-31' };
    if (preset === 'fy2627') return { from: '2026-04-01', to: '2027-03-31' };
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    if (timeRange === 'today') return { from: todayStr, to: todayStr };
    if (timeRange === 'yesterday') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const yStr = y.toISOString().split('T')[0];
      return { from: yStr, to: yStr };
    }
    if (timeRange === 'weekly') {
      const w = new Date(now);
      w.setDate(w.getDate() - 6);
      return { from: w.toISOString().split('T')[0], to: todayStr };
    }
    if (timeRange === 'monthly') {
      const mStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
      return { from: mStart, to: todayStr };
    }
    return { from: customStartDate, to: customEndDate };
  };

  const handleDownloadMobileTaxPack = async (preset = 'current', format = 'zip') => {
    if (!restaurantId || taxPackBusy) return;
    setTaxPackBusy(true);
    try {
      const token = await getValidAccessToken();
      if (!token) {
        Alert.alert('Session Expired', 'Please sign in again to export tax records.');
        return;
      }
      const { from, to } = resolveMobileTaxBounds(preset);
      const baseUrl = (CONFIG.API_BASE_URL || 'https://www.cleverops.in').replace(/\/$/, '');
      const url = `${baseUrl}/api/restaurant/tax-export?restaurantId=${encodeURIComponent(restaurantId)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&format=${encodeURIComponent(format)}`;
      const ext = format === 'zip' ? 'zip' : 'csv';
      const localPath = `${FileSystem.cacheDirectory}CleverOps_Tax_Pack_${from}_to_${to}.${ext}`;

      const dlRes = await FileSystem.downloadAsync(url, localPath, {
        headers: {
          Authorization: `Bearer ${token}`,
          'x-staff-token': token,
        },
      });
      if (!dlRes || dlRes.status !== 200) {
        throw new Error(`Export failed with HTTP ${dlRes?.status || 'unknown'}`);
      }

      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        Alert.alert('Saved', `Tax pack saved at ${dlRes.uri}`);
        return;
      }
      await Sharing.shareAsync(dlRes.uri, {
        mimeType: format === 'zip' ? 'application/zip' : 'text/csv',
        UTI: format === 'zip' ? 'public.zip-archive' : 'public.comma-separated-values-text',
        dialogTitle: 'Share CA / Tax Scrutiny Pack',
      });
      setShowTaxPackModal(false);
    } catch (err) {
      Alert.alert('Export Failed', err?.message || 'Unable to generate CA Tax Scrutiny Pack.');
    } finally {
      setTaxPackBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text style={[styles.title, { marginBottom: 8 }]}>Reports &amp; Analytics</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }} contentContainerStyle={{ paddingHorizontal: 16 }}>
          <GlidingTabPill
            activeKey={reportTab}
            onSelect={setReportTab}
            containerStyle={styles.sectionTogglePill}
            tabStyle={styles.sectionToggleBtn}
            textStyle={styles.sectionToggleText}
            activeTextStyle={styles.sectionToggleTextActive}
            items={[
              { key: 'all', label: 'All' },
              { key: 'customers', label: `Customers (${metrics.customerSummary?.totalCustomers || 0})` },
              { key: 'reviews', label: `Reviews${(reviewsSummary?.negativeCount || 0) > 0 ? ` (${reviewsSummary.negativeCount}!)` : ''}` },
              { key: 'borzo', label: `Borzo (${borzoLedger.summary?.totalDispatches || 0})` },
            ]}
          />
        </ScrollView>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rangeScroll}>
          {[
            { id: 'today', label: 'Today' },
            { id: 'yesterday', label: 'Yesterday' },
            { id: 'weekly', label: 'This Week' },
            { id: 'monthly', label: 'This Month' },
            { id: 'custom', label: 'Custom Range' },
          ].map(tab => (
            <TouchableOpacity
              key={tab.id}
              style={[styles.rangeBtn, timeRange === tab.id && styles.rangeBtnActive]}
              onPress={() => {
                setTimeRange(tab.id);
                if (tab.id === 'custom') setShowCustomModal(true);
              }}
            >
              <Text style={[styles.rangeBtnText, timeRange === tab.id && styles.rangeBtnTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {isOffline && (
        <View style={styles.offlineBanner}>
          <Ionicons name="wifi-outline" size={16} color="#ffffff" style={{ marginRight: 8 }} />
          <Text style={styles.offlineBannerText}>Offline mode — Changes will auto-sync on reconnect</Text>
        </View>
      )}

      {loading && !refreshing ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadReportData(); }} />
          }
        >
          {reportTab === 'borzo' ? (
            <View>
              {/* Prepaid Service Wallet Summary + Recharge */}
              <View style={[styles.card, { borderColor: '#a7f3d0', borderWidth: 1, marginBottom: 14 }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <View>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: '#047857', textTransform: 'uppercase' }}>
                      Wallet
                    </Text>
                    <Text style={{ fontSize: 24, fontWeight: '900', color: '#0f172a', marginTop: 2 }}>
                      {formatCurrency(walletContext?.balance ?? 0)}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                      Delivery: ₹{walletContext?.maintenanceFee ?? 10} · Menu: ₹{walletContext?.aiMenuScanFee ?? 10} · Recipe: ₹{walletContext?.aiRecipeFee ?? 5}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => handleMobileWalletRecharge()}
                    disabled={rechargingWallet}
                    style={{ backgroundColor: '#059669', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 }}
                  >
                    <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>
                      {rechargingWallet ? 'Opening...' : 'Add Money'}
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={{ flexDirection: 'row', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                  {(walletContext?.rechargePresets || [200, 500, 1000, 2500]).slice(0, 4).map((preset) => (
                    <TouchableOpacity
                      key={preset}
                      onPress={() => setCustomRechargeText(String(preset))}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: Number(customRechargeText) === preset ? '#059669' : '#cbd5e1',
                        backgroundColor: Number(customRechargeText) === preset ? '#ecfdf5' : '#f8fafc',
                      }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: '800', color: Number(customRechargeText) === preset ? '#047857' : '#334155' }}>
                        ₹{preset}
                      </Text>
                    </TouchableOpacity>
                  ))}
                  <TextInput
                    value={customRechargeText}
                    onChangeText={setCustomRechargeText}
                    keyboardType="numeric"
                    placeholder="Amount"
                    style={{
                      minWidth: 76,
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: '#cbd5e1',
                      backgroundColor: '#fff',
                      fontSize: 12,
                      fontWeight: '700',
                    }}
                  />
                </View>
              </View>

              <Text style={styles.sectionTitle}>Borzo Courier Wallet Ledger ({getRangeLabel()})</Text>
              <View style={styles.grid}>
                <View style={styles.metricTile}>
                  <Text style={styles.metricTileValue}>{borzoLedger.summary?.totalDispatches || 0}</Text>
                  <Text style={styles.metricTileLabel}>
                    Courier Orders ({borzoLedger.summary?.cancelledDispatches || 0} Cancelled{(borzoLedger.summary?.rapidoDispatches || 0) > 0 ? ` · ${borzoLedger.summary.rapidoDispatches} Rapido` : ''})
                  </Text>
                </View>
                <View style={styles.metricTile}>
                  <Text style={[styles.metricTileValue, { color: COLORS.primary }]}>
                    {formatCurrency(borzoLedger.summary?.totalCustomerFeeCollected || 0)}
                  </Text>
                  <Text style={styles.metricTileLabel}>Customer Fee</Text>
                </View>
                <View style={styles.metricTile}>
                  <Text style={styles.metricTileValue}>
                    {formatCurrency(borzoLedger.summary?.totalWalletDeducted ?? borzoLedger.summary?.totalBorzoWalletDeducted ?? 0)}
                  </Text>
                  <Text style={styles.metricTileLabel}>
                    Wallet Cost ({formatCurrency(borzoLedger.summary?.totalBorzoWalletDeducted || 0)} + Fee {formatCurrency(borzoLedger.summary?.totalMaintenanceFee || 0)})
                    {(borzoLedger.summary?.totalSelfPaidCourierFee || 0) > 0 ? ` · Rapido Self-Paid ${formatCurrency(borzoLedger.summary.totalSelfPaidCourierFee)}` : ''}
                  </Text>
                </View>
                <View style={styles.metricTile}>
                  <Text
                    style={[
                      styles.metricTileValue,
                      {
                        color:
                          (borzoLedger.summary?.netDeliveryMargin || 0) < 0 ? '#dc2626' : '#059669',
                      },
                    ]}
                  >
                    {(borzoLedger.summary?.netDeliveryMargin || 0) < 0 ? '-' : '+'}
                    {formatCurrency(Math.abs(borzoLedger.summary?.netDeliveryMargin || 0))}
                  </Text>
                  <Text style={styles.metricTileLabel}>Net Delivery Margin</Text>
                </View>
              </View>

              <Text style={styles.sectionTitle}>Order-wise Borzo Settlement</Text>
              {(borzoLedger.rows || []).length === 0 ? (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyText}>{t('dispatchesHere')}</Text>
                </View>
              ) : (
                borzoLedger.rows.map((row) => (
                  <View key={row.id} style={[styles.listRow, { flexDirection: 'column', alignItems: 'stretch' }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>
                        {row.orderNumber} · {row.isSelfPaid || row.provider === 'rapido' ? 'Rapido (Self-Paid)' : row.provider === 'shiprocket_quick' ? (row.courierPartnerName || 'Shiprocket') : 'Borzo'} #{row.borzoOrderId || '—'}
                      </Text>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '800',
                          color: row.isCancelled ? '#dc2626' : row.isDelivered ? '#059669' : '#d97706',
                        }}
                      >
                        {row.isCancelled ? 'CANCELLED' : String(row.deliveryStatus || '').toUpperCase()}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
                      <Text style={styles.topSubtext}>
                        {row.isSelfPaid || row.provider === 'rapido'
                          ? `Cust: ${formatCurrency(row.customerPaidFee)} · Rapido Paid: ${formatCurrency(row.selfPaidCourierFee ?? 0)} · Wallet: ₹0`
                          : `Cust: ${formatCurrency(row.customerPaidFee)} · ${row.provider === 'shiprocket_quick' ? 'Shiprocket' : 'Borzo'}: ${formatCurrency(row.borzoWalletDeducted ?? 0)} + Fee: ${formatCurrency(row.isCancelled ? 0 : (row.maintenanceFee ?? 0))} = ${formatCurrency(row.totalWalletDeducted ?? row.borzoWalletDeducted ?? 0)}`}
                        {row.distanceKm ? ` · ${row.distanceKm} km` : ''}
                      </Text>
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '800',
                          color: row.netMargin < 0 ? '#dc2626' : '#059669',
                        }}
                      >
                        {row.netMargin < 0 ? '-' : '+'}
                        {formatCurrency(Math.abs(row.netMargin))}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </View>
          ) : reportTab === 'reviews' ? (
            <View>
              <Text style={styles.sectionTitle}>Dish Ratings &amp; Negative Alerts</Text>
              <View style={styles.grid}>
                <View style={styles.metricTile}>
                  <Text style={styles.metricTileValue}>
                    {reviewsSummary?.avgRating ? `${reviewsSummary.avgRating.toFixed(1)} / 5` : '—'}
                  </Text>
                  <Text style={styles.metricTileLabel}>Avg Food Rating</Text>
                </View>
                <View style={styles.metricTile}>
                  <Text style={styles.metricTileValue}>{reviewsSummary?.totalReviews || 0}</Text>
                  <Text style={styles.metricTileLabel}>Total Reviews</Text>
                </View>
                <View style={[styles.metricTile, (reviewsSummary?.negativeCount || 0) > 0 && { borderColor: '#fca5a5', borderWidth: 1, backgroundColor: '#fef2f2' }]}>
                  <Text style={[styles.metricTileValue, { color: '#dc2626' }]}>{reviewsSummary?.negativeCount || 0}</Text>
                  <Text style={styles.metricTileLabel}>Negative Alerts</Text>
                </View>
              </View>

              {(reviewsSummary?.negativeCount || 0) > 0 && (
                <View style={[styles.card, { backgroundColor: '#fef2f2', borderColor: '#fecaca', borderWidth: 1 }]}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: '#b91c1c' }}>
                    Negative Dish Alert ({reviewsSummary.negativeCount} low rating{reviewsSummary.negativeCount > 1 ? 's' : ''})
                  </Text>
                  <Text style={{ fontSize: 11, color: '#991b1b', marginTop: 3 }}>
                    Flagged dishes:{' '}
                    {(reviewsSummary.flaggedDishes || [])
                      .slice(0, 4)
                      .map((d) => `${d.menuItemName} (${d.negativeCount} low)`)
                      .join(', ')}
                  </Text>
                  <Text style={{ fontSize: 10, color: '#7f1d1d', marginTop: 4 }}>
                    Tip: Open Menu Management → Reviews to edit or delete any review.
                  </Text>
                </View>
              )}

              {dishReviews.length === 0 ? (
                <View style={[styles.card, { alignItems: 'center', paddingVertical: 28 }]}>
                  <Ionicons name="star-outline" size={32} color="#cbd5e1" style={{ marginBottom: 8 }} />
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#475569' }}>
                    {t('guestRatingsHere')}
                  </Text>
                </View>
              ) : (
                dishReviews.map((rev) => {
                  const isNeg = rev.rating <= 2;
                  return (
                    <View
                      key={rev.id}
                      style={[
                        styles.card,
                        isNeg && { backgroundColor: '#fef2f2', borderColor: '#fca5a5', borderWidth: 1.5 },
                      ]}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <Text style={styles.topName}>{rev.menu_item_name}</Text>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: isNeg ? '#dc2626' : '#d97706' }}>
                          {isNeg ? 'ALERT · ' : ''}{rev.rating}/5
                        </Text>
                      </View>
                      <Text style={styles.topSubtext}>By {rev.customer_name || 'Guest'}</Text>
                      {!!rev.comment && (
                        <Text style={{ fontSize: 12, color: '#334155', marginTop: 6 }}>
                          &ldquo;{rev.comment}&rdquo;
                        </Text>
                      )}
                      {!!rev.owner_reply && (
                        <Text style={{ fontSize: 11, color: '#047857', marginTop: 4, fontWeight: '600' }}>
                          Note: {rev.owner_reply}
                        </Text>
                      )}
                    </View>
                  );
                })
              )}
            </View>
          ) : reportTab === 'customers' ? (
            <View>
              <Text style={styles.sectionTitle}>Repeat Customers ({getRangeLabel()})</Text>
              <View style={styles.grid}>
                <View style={styles.metricTile}>
                  <Text style={styles.metricTileValue}>{metrics.customerSummary?.totalCustomers || 0}</Text>
                  <Text style={styles.metricTileLabel}>Total Guests</Text>
                </View>
                <View style={styles.metricTile}>
                  <Text style={[styles.metricTileValue, { color: '#2563eb' }]}>{metrics.customerSummary?.newCustomers || 0}</Text>
                  <Text style={styles.metricTileLabel}>New Guests</Text>
                </View>
                <View style={styles.metricTile}>
                  <Text style={[styles.metricTileValue, { color: '#7c3aed' }]}>{metrics.customerSummary?.returningCustomers || 0}</Text>
                  <Text style={styles.metricTileLabel}>Repeat Diners</Text>
                </View>
                <View style={styles.metricTile}>
                  <Text style={[styles.metricTileValue, { color: COLORS.primary }]}>{formatCurrency(metrics.customerSummary?.avgOrderValue || 0)}</Text>
                  <Text style={styles.metricTileLabel}>Avg Guest Spend</Text>
                </View>
              </View>

              <Text style={styles.sectionTitle}>Customer Marketing Directory</Text>
              <TextInput
                style={[styles.textInput, { marginBottom: 12 }]}
                placeholder="Search guest name or mobile number..."
                placeholderTextColor="#94a3b8"
                value={customerSearch}
                onChangeText={setCustomerSearch}
              />

              {filteredCustomers.length === 0 ? (
                <View style={[styles.card, { alignItems: 'center', paddingVertical: 28 }]}>
                  <Ionicons name="people-outline" size={32} color="#cbd5e1" style={{ marginBottom: 8 }} />
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#475569' }}>
                    {(metrics.customerContacts || []).length === 0
                      ? t('customerNumbersHere')
                      : t('nothingFound')}
                  </Text>
                </View>
              ) : (
                filteredCustomers.map((cust) => (
                  <View key={cust.key} style={styles.card}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={styles.topName}>{cust.name}</Text>
                        <Text style={styles.topSubtext}>
                          {cust.phone ? `+91 ${cust.phone}` : 'No phone'} • {cust.orderCount} {cust.orderCount === 1 ? 'order' : 'orders'}
                        </Text>
                      </View>
                      <Text style={styles.topRev}>{formatCurrency(cust.totalSpent)}</Text>
                    </View>

                    {(cust.channels || []).length > 0 && (
                      <Text style={{ fontSize: 11, fontWeight: '600', color: '#475569', marginBottom: cust.phone ? 8 : 0 }}>
                        {(cust.channels || []).join(' · ')}
                      </Text>
                    )}

                    {!!cust.phone && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9' }}>
                        <TouchableOpacity
                          style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 4 }}
                          onPress={() => Linking.openURL(`https://wa.me/91${cust.phone}?text=${encodeURIComponent(`Hello ${cust.name}, greetings from our restaurant!`)}`).catch(() => {})}
                        >
                          <Ionicons name="logo-whatsapp" size={14} color="#16a34a" style={{ marginRight: 5 }} />
                          <Text style={{ fontSize: 12, fontWeight: '600', color: '#15803d' }}>WhatsApp</Text>
                        </TouchableOpacity>
                        <View style={{ width: 1, height: 14, backgroundColor: '#e2e8f0' }} />
                        <TouchableOpacity
                          style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 4 }}
                          onPress={() => Linking.openURL(`tel:+91${cust.phone}`).catch(() => {})}
                        >
                          <Ionicons name="call-outline" size={14} color="#475569" style={{ marginRight: 5 }} />
                          <Text style={{ fontSize: 12, fontWeight: '600', color: '#0f172a' }}>Call</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                ))
              )}
            </View>
          ) : (
            <>
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardHeaderTitle}>Sales & Revenue</Text>
            </View>

            <Text style={styles.totalRevText}>{formatCurrency(metrics.totalRevenue)}</Text>
            <Text style={styles.revSubtext}>Total Revenue ({getRangeLabel()})</Text>

            {metrics.chartData.length > 0 ? (
              <View style={styles.chartContainer}>
                {metrics.chartData.map((bar, idx) => {
                  const heightPct = Math.max((bar.val / maxChartVal) * 100, 10);
                  return (
                    <View key={idx} style={styles.chartCol}>
                      <View style={styles.barTrack}>
                        <View style={[styles.barFill, { height: `${heightPct}%` }]} />
                      </View>
                      <Text style={styles.barLabel}>{bar.label}</Text>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>

          {/* Payment Breakdown Card */}
          <Text style={styles.sectionTitle}>Payment Breakdown</Text>
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardHeaderTitle}>Today's Payment Breakdown ({getRangeLabel()})</Text>
            </View>

            <View style={styles.paymentMethodGrid}>
              <View style={styles.paymentMethodPill}>
                <Text style={styles.paymentMethodLabel}>Cash</Text>
                <Text style={styles.paymentMethodValue}>{formatCurrency(metrics.cashRevenue || 0)}</Text>
              </View>

              <View style={styles.paymentMethodPill}>
                <Text style={styles.paymentMethodLabel}>UPI</Text>
                <Text style={styles.paymentMethodValue}>{formatCurrency(metrics.upiRevenue || 0)}</Text>
              </View>

              <View style={styles.paymentMethodPill}>
                <Text style={styles.paymentMethodLabel}>Card</Text>
                <Text style={styles.paymentMethodValue}>{formatCurrency(metrics.cardRevenue || 0)}</Text>
              </View>

              <View style={styles.paymentMethodPill}>
                <Text style={styles.paymentMethodLabel}>Online (Razorpay)</Text>
                <Text style={[styles.paymentMethodValue, { color: '#059669' }]}>{formatCurrency(metrics.onlineRevenue || 0)}</Text>
              </View>
            </View>

            <View style={styles.paymentTotalRow}>
              <Text style={styles.paymentTotalLabel}>Total Settled</Text>
              <Text style={styles.paymentTotalValue}>{formatCurrency(metrics.totalRevenue || 0)}</Text>
            </View>
          </View>

          {/* Staff Payment Collections Card */}
          {metrics.staffCollections && metrics.staffCollections.length > 0 && (
            <>
              <Text style={styles.sectionTitle}>Staff Payment Collections</Text>
              <View style={styles.card}>
                <View style={styles.cardHeaderRow}>
                  <Text style={styles.cardHeaderTitle}>Collected by Staff ({getRangeLabel()})</Text>
                </View>

                {metrics.staffCollections.map((sc, idx) => (
                  <View key={idx} style={[styles.staffColRow, idx === metrics.staffCollections.length - 1 && { borderBottomWidth: 0 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.staffColName}>{sc.name}</Text>
                      <Text style={styles.staffColBreakdown}>
                        Cash: {formatCurrency(sc.cash)} • UPI: {formatCurrency(sc.upi)}{sc.card > 0 ? ` • Card: ${formatCurrency(sc.card)}` : ''}
                      </Text>
                    </View>
                    <Text style={styles.staffColTotal}>{formatCurrency(sc.total)}</Text>
                  </View>
                ))}
              </View>
            </>
          )}

          <Text style={styles.sectionTitle}>Key Performance Metrics</Text>
          <View style={styles.grid}>
            <View style={styles.metricTile}>
              <Text style={styles.metricTileValue}>{metrics.completedOrdersCount}</Text>
              <Text style={styles.metricTileLabel}>Settled Orders</Text>
            </View>

            <View style={styles.metricTile}>
              <Text style={styles.metricTileValue}>{formatCurrency(metrics.avgOrderValue)}</Text>
              <Text style={styles.metricTileLabel}>Avg Order Value</Text>
            </View>

            <View style={styles.metricTile}>
              <Text style={styles.metricTileValue}>{metrics.paidCount}</Text>
              <Text style={styles.metricTileLabel}>Verified Paid</Text>
            </View>

            <View style={styles.metricTile}>
              <Text style={styles.metricTileValue}>{metrics.pendingCount}</Text>
              <Text style={styles.metricTileLabel}>Payment Pending</Text>
            </View>
          </View>

          <Text style={styles.sectionTitle}>Dining Channel Breakdown</Text>
          <View style={styles.card}>
            <View style={styles.splitRow}>
              <View style={styles.splitCol}>
                <Text style={styles.splitLabel}>Dine-In</Text>
                <Text style={styles.splitVal}>{formatCurrency(metrics.dineInRevenue)}</Text>
                <Text style={styles.splitSub}>{metrics.dineInCount} orders</Text>
              </View>

              <View style={styles.splitDivider} />

              <View style={styles.splitCol}>
                <Text style={styles.splitLabel}>Takeaway</Text>
                <Text style={styles.splitVal}>{formatCurrency(metrics.takeawayRevenue)}</Text>
                <Text style={styles.splitSub}>{metrics.takeawayCount} orders</Text>
              </View>
            </View>
          </View>

          {metrics.topItems && metrics.topItems.length > 0 && (
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardHeaderTitle}>Top Selling Dishes ({getRangeLabel()})</Text>
              </View>
              {metrics.topItems.map((item, idx) => (
                <View key={idx} style={[styles.topRow, idx === metrics.topItems.length - 1 && { borderBottomWidth: 0 }]}>
                  <View style={[styles.rankBadge, { backgroundColor: '#fef3c7' }]}>
                    <Text style={[styles.rankText, { color: '#d97706' }]}>#{idx + 1}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.topName}>{item.name}</Text>
                    <Text style={styles.topSubtext}>{item.qty} units sold</Text>
                  </View>
                  <Text style={styles.topRev}>{formatCurrency(item.revenue)}</Text>
                </View>
              ))}
            </View>
          )}

          <Text style={styles.sectionTitle}>Order Cancellations & Loss</Text>
          <View style={styles.card}>
            <View style={styles.splitRow}>
              <View style={styles.splitCol}>
                <Text style={styles.splitLabel}>Cancelled Orders</Text>
                <Text style={[styles.splitVal, { color: '#ef4444' }]}>{metrics.cancelledCount || 0}</Text>
              </View>

              <View style={styles.splitDivider} />

              <View style={styles.splitCol}>
                <Text style={styles.splitLabel}>Unpaid Loss</Text>
                <Text style={[styles.splitVal, { color: '#ea580c' }]}>{formatCurrency(metrics.totalCancelledLost || 0)}</Text>
              </View>
            </View>

            {metrics.cancellationReasons && metrics.cancellationReasons.length > 0 && (
              <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: '#f1f5f9', paddingTop: 10 }}>
                <Text style={styles.subSectionTitle}>Cancellation Reasons</Text>
                {metrics.cancellationReasons.map((cr, idx) => (
                  <View key={idx} style={styles.cancelReasonRow}>
                    <Text style={styles.cancelReasonText}>• {cr.reason}</Text>
                    <Text style={styles.cancelReasonCount}>{cr.count} orders ({formatCurrency(cr.lostAmount)})</Text>
                  </View>
                ))}
              </View>
            )}
          </View>

          {canExportTaxPack && (
            <View style={[styles.card, { borderColor: '#a7f3d0', backgroundColor: '#ecfdf5' }]}>
              <View style={[styles.cardHeaderRow, { justifyContent: 'space-between', marginBottom: 6 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="shield-checkmark-outline" size={18} color="#047857" />
                  <Text style={[styles.cardHeaderTitle, { color: '#065f46' }]}>CA / Tax Scrutiny Pack</Text>
                </View>
              </View>
              <Text style={{ fontSize: 12, color: '#065f46', marginBottom: 12 }}>
                Export Bill-Wise Sales (with Waiter &amp; Payment split), Daily Cash &amp; Bank Deposits, Cancelled/Modified Bills &amp; SHA-256 Manifest.
              </Text>
              <TouchableOpacity
                style={[styles.modalSubmitBtn, { marginTop: 0, backgroundColor: '#059669' }]}
                disabled={taxPackBusy}
                onPress={() => setShowTaxPackModal(true)}
              >
                <Text style={styles.modalSubmitBtnText}>
                  {taxPackBusy ? 'Preparing Tax Pack...' : 'Export / Share CA Tax Pack (.ZIP)'}
                </Text>
              </TouchableOpacity>
            </View>
          )}
            </>
          )}
        </ScrollView>
      )}

      <Modal visible={showCustomModal} transparent animationType="fade" onRequestClose={() => setShowCustomModal(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select Custom Date Range</Text>
              <TouchableOpacity onPress={() => setShowCustomModal(false)}>
                <Ionicons name="close" size={20} color="#64748b" />
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>Start Date (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.textInput}
              value={customStartDate}
              placeholder="e.g. 2026-08-01"
              onChangeText={setCustomStartDate}
            />

            <Text style={styles.inputLabel}>End Date (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.textInput}
              value={customEndDate}
              placeholder="e.g. 2026-08-20"
              onChangeText={setCustomEndDate}
            />

            <View style={{ flexDirection: 'row', gap: 6, marginVertical: 12 }}>
              <TouchableOpacity
                style={styles.quickPresetChip}
                onPress={() => {
                  const d = new Date();
                  d.setDate(d.getDate() - 7);
                  setCustomStartDate(d.toISOString().split('T')[0]);
                  setCustomEndDate(new Date().toISOString().split('T')[0]);
                }}
              >
                <Text style={styles.quickPresetText}>Last 7 Days</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickPresetChip}
                onPress={() => {
                  const d = new Date();
                  d.setDate(d.getDate() - 30);
                  setCustomStartDate(d.toISOString().split('T')[0]);
                  setCustomEndDate(new Date().toISOString().split('T')[0]);
                }}
              >
                <Text style={styles.quickPresetText}>Last 30 Days</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.modalSubmitBtn}
              onPress={() => {
                setShowCustomModal(false);
                loadReportData();
              }}
            >
              <Text style={styles.modalSubmitBtnText}>Apply Date Range</Text>
            </TouchableOpacity>
          </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={showTaxPackModal} transparent animationType="fade" onRequestClose={() => setShowTaxPackModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>CA / Tax Scrutiny Pack (.ZIP)</Text>
              <TouchableOpacity onPress={() => setShowTaxPackModal(false)}>
                <Ionicons name="close" size={20} color="#64748b" />
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 12, color: '#475569', marginBottom: 12 }}>
              Select period for GST/IT CSV pack:
            </Text>
            <TouchableOpacity
              style={[styles.modalSubmitBtn, { marginTop: 0, backgroundColor: '#059669' }]}
              disabled={taxPackBusy}
              onPress={() => handleDownloadMobileTaxPack('current', 'zip')}
            >
              <Text style={styles.modalSubmitBtnText}>
                {taxPackBusy ? 'Generating ZIP...' : `Share Current Range (${getRangeLabel()})`}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.modalSubmitBtn, { marginTop: 8, backgroundColor: '#0f172a' }]}
              disabled={taxPackBusy}
              onPress={() => handleDownloadMobileTaxPack('fy2526', 'zip')}
            >
              <Text style={styles.modalSubmitBtnText}>Share Full FY 2025-26 (.ZIP)</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.modalSubmitBtn, { marginTop: 8, backgroundColor: '#334155' }]}
              disabled={taxPackBusy}
              onPress={() => handleDownloadMobileTaxPack('fy2627', 'zip')}
            >
              <Text style={styles.modalSubmitBtnText}>Share Full FY 2026-27 (.ZIP)</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: { backgroundColor: '#ffffff', paddingTop: 12, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  title: { fontSize: 20, fontWeight: '800', color: '#0f172a', paddingHorizontal: 16 },
  subTitle: { fontSize: 11, color: '#64748b', paddingHorizontal: 16, marginTop: 2, marginBottom: 10 },
  rangeScroll: { paddingHorizontal: 16, gap: 6, paddingBottom: 4 },
  rangeBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#e2e8f0' },
  rangeBtnActive: { backgroundColor: '#dbeafe', borderColor: '#3b82f6' },
  rangeBtnText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  rangeBtnTextActive: { color: '#3b82f6', fontWeight: '700' },
  offlineBanner: { backgroundColor: '#3b82f6', paddingVertical: 8, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  offlineBannerText: { color: '#ffffff', fontWeight: '600', fontSize: 12 },
  scrollContent: { padding: 16, paddingBottom: 60 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  card: { backgroundColor: '#ffffff', borderRadius: 14, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: '#e2e8f0', elevation: 1 },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  cardHeaderTitle: { fontSize: 15, fontWeight: '700', color: '#0f172a' },
  totalRevText: { fontSize: 26, fontWeight: '800', color: COLORS.primary },
  revSubtext: { fontSize: 12, color: '#64748b', marginTop: 2, marginBottom: 16 },
  chartContainer: { flexDirection: 'row', alignItems: 'flex-end', height: 120, paddingTop: 10 },
  chartCol: { flex: 1, alignItems: 'center', height: '100%' },
  barTrack: { flex: 1, width: 14, backgroundColor: '#f1f5f9', borderRadius: 7, justifyContent: 'flex-end', overflow: 'hidden' },
  barFill: { width: '100%', backgroundColor: COLORS.primary, borderRadius: 7 },
  barLabel: { fontSize: 10, color: '#94a3b8', marginTop: 6 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#0f172a', marginBottom: 10, marginTop: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16 },
  metricTile: { flex: 1, minWidth: '45%', backgroundColor: '#ffffff', padding: 14, borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0' },
  metricTileValue: { fontSize: 18, fontWeight: '800', color: '#0f172a' },
  metricTileLabel: { fontSize: 11, color: '#64748b', marginTop: 2, fontWeight: '600' },
  splitRow: { flexDirection: 'row', alignItems: 'center' },
  splitCol: { flex: 1, alignItems: 'center' },
  splitDivider: { width: 1, height: 40, backgroundColor: '#f1f5f9' },
  splitLabel: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  splitVal: { fontSize: 18, fontWeight: '800', color: '#0f172a', marginVertical: 2 },
  splitSub: { fontSize: 11, color: '#94a3b8' },
  topRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  rankBadge: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  rankText: { fontSize: 11, fontWeight: '700' },
  topName: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  topSubtext: { fontSize: 11, color: '#64748b', marginTop: 1 },
  topRev: { fontSize: 13, fontWeight: '700', color: '#059669' },
  subSectionTitle: { fontSize: 12, fontWeight: '700', color: '#64748b', marginBottom: 6 },
  cancelReasonRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  cancelReasonText: { fontSize: 12, color: '#475569', flex: 1 },
  cancelReasonCount: { fontSize: 12, fontWeight: '600', color: '#ef4444' },
  paymentMethodGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  paymentMethodPill: {
    flex: 1,
    backgroundColor: '#f1f5f9',
    borderRadius: 10,
    padding: 12,
    alignItems: 'center',
  },
  paymentMethodLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748b',
    textTransform: 'uppercase',
  },
  paymentMethodValue: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0f172a',
    marginTop: 4,
  },
  paymentTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    paddingTop: 10,
  },
  paymentTotalLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  paymentTotalValue: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.primary,
  },
  staffColRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  staffColName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0f172a',
  },
  staffColBreakdown: {
    fontSize: 11.5,
    color: '#64748b',
    marginTop: 2,
    fontWeight: '600',
  },
  staffColTotal: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0f172a',
  },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.6)', justifyContent: 'center', padding: 20 },
  modalCard: { backgroundColor: '#ffffff', borderRadius: 16, padding: 20 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  modalTitle: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginTop: 10, marginBottom: 4 },
  textInput: { backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, color: '#0f172a' },
  quickPresetChip: { backgroundColor: '#f1f5f9', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  quickPresetText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  modalSubmitBtn: { backgroundColor: COLORS.primary, paddingVertical: 12, borderRadius: 10, alignItems: 'center', marginTop: 14 },
  modalSubmitBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  sectionTogglePill: { flexDirection: 'row', backgroundColor: '#f1f5f9', borderRadius: 10, padding: 3 },
  sectionToggleBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  sectionToggleBtnActive: { backgroundColor: '#ffffff', elevation: 1 },
  sectionToggleText: { fontSize: 11, fontWeight: '700', color: '#64748b' },
  sectionToggleTextActive: { color: COLORS.primary },
  channelBadge: { backgroundColor: '#eff6ff', borderWidth: 1, borderColor: '#dbeafe', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  channelBadgeText: { fontSize: 10, fontWeight: '700', color: '#1d4ed8' },
  crmActionBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  crmActionBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
});
