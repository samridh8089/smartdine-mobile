import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Switch,
  ActivityIndicator,
  Share,
  Linking,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { fetchWithAuth } from '../lib/apiClient';
import { CONFIG } from '../shared/config';
import { COLORS, RADIUS, SHADOWS, formatCurrency } from '../lib/theme';

function cleanPhone10(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

export default function DirectCustomerScreen({ route }) {
  const navigation = useNavigation();
  const profile = route?.params?.profile || {};
  const restaurantId = profile?.restaurant_id || profile?.restaurants?.id;

  // 1. State hooks (strictly before any early returns)
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activatingCoupon, setActivatingCoupon] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [restaurantSlug, setRestaurantSlug] = useState('');
  const [restaurantName, setRestaurantName] = useState(profile?.restaurant_name || 'Restaurant');
  const [config, setConfig] = useState({
    enabled: true,
    first_order_coupon: 'DIRECT15',
    cashback_enabled: true,
    cashback_percent: 10,
    cashback_max_per_order: 100,
    commission_rate_percent: 24,
    whatsapp_number: '',
    instagram_handle: '',
    google_maps_url: '',
    parcel_slip_headline: 'Order Direct · Zero Extra Fees',
    public_base_url: '',
    brand_tagline: '',
    best_dish_ids: [],
  });
  const [menuItems, setMenuItems] = useState([]);
  const [summary, setSummary] = useState({
    totalDirectRevenue: 0,
    estimatedCommissionSaved: 0,
    directOrdersCount: 0,
    uniqueCustomersCount: 0,
    repeatCustomersCount: 0,
    activeWalletLiability: 0,
    commissionRatePercent: 24,
  });
  const [customers, setCustomers] = useState([]);
  const [offers, setOffers] = useState([]);

  // 2. Memo hooks
  const webOrigin = useMemo(() => {
    const custom = String(config.public_base_url || '').trim().replace(/\/+$/, '');
    if (/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(custom)) return custom;
    const base = String(CONFIG.API_BASE_URL || '').trim().replace(/\/+$/, '');
    if (base && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) {
      return base;
    }
    return 'https://www.cleverops.in';
  }, [config.public_base_url]);

  const deliveryUrl = useMemo(
    () => (restaurantSlug ? `${webOrigin}/menu/${restaurantSlug}?mode=delivery` : ''),
    [webOrigin, restaurantSlug]
  );

  const isCouponActive = useMemo(() => {
    const code = String(config.first_order_coupon || 'DIRECT15').trim().toUpperCase();
    return offers.some(
      (o) =>
        String(o?.code || '').trim().toUpperCase() === code &&
        o?.is_active !== false &&
        o?.active !== false
    );
  }, [offers, config.first_order_coupon]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.phone || '').includes(q)
    );
  }, [customers, searchQuery]);

  // 3. Callbacks & Effects
  const loadData = useCallback(async () => {
    if (!restaurantId) {
      setLoading(false);
      return;
    }
    try {
      const res = await fetchWithAuth(
        `/api/staff/direct-customer?restaurantId=${encodeURIComponent(restaurantId)}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data?.restaurant?.slug) setRestaurantSlug(data.restaurant.slug);
        if (data?.restaurant?.name) setRestaurantName(data.restaurant.name);
        if (data?.config) setConfig(data.config);
        if (data?.summary) setSummary(data.summary);
        if (Array.isArray(data?.customers)) setCustomers(data.customers);
        if (Array.isArray(data?.offers)) setOffers(data.offers);
        if (Array.isArray(data?.menuItems)) setMenuItems(data.menuItems);
        return;
      }
    } catch (_) {}

    // Fallback direct Supabase read if API host is unreachable
    try {
      const { data: rest } = await supabase
        .from('restaurants')
        .select('name, slug, phone, settings')
        .eq('id', restaurantId)
        .maybeSingle();
      if (rest) {
        setRestaurantName(rest.name || 'Restaurant');
        setRestaurantSlug(rest.slug || '');
        if (rest.settings?.direct_customer_config) {
          setConfig((prev) => ({ ...prev, ...rest.settings.direct_customer_config }));
        }
        if (Array.isArray(rest.settings?.offers)) {
          setOffers(rest.settings.offers);
        }
      }
    } catch (_) {}
  }, [restaurantId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadData().finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [loadData]);

  const handleShareDirectLink = useCallback(async () => {
    if (!deliveryUrl) {
      Alert.alert('Link Unavailable', 'Restaurant slug is still loading.');
      return;
    }
    const code = config.first_order_coupon ? `Code ${config.first_order_coupon}` : 'Direct Order';
    const offerPart = config.cashback_enabled ? `${code}, ${config.cashback_percent}% Cashback` : code;
    const msg = `Order directly from ${restaurantName} (${offerPart})\n${deliveryUrl}`;
    try {
      await Share.share({ message: msg, url: deliveryUrl });
    } catch (e) {
      Alert.alert('Share Failed', e?.message || 'Could not open share sheet.');
    }
  }, [config.cashback_enabled, config.cashback_percent, config.first_order_coupon, deliveryUrl, restaurantName]);

  const handleShareWhatsApp = useCallback(() => {
    if (!deliveryUrl) return;
    const code = config.first_order_coupon ? `Code ${config.first_order_coupon}` : 'Direct Order';
    const offerPart = config.cashback_enabled ? `${code}, ${config.cashback_percent}% Cashback` : code;
    const msg = `Order directly from ${restaurantName} (${offerPart})\n${deliveryUrl}`;
    Linking.openURL(`https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`).catch(() =>
      Alert.alert('WhatsApp Unavailable', 'Could not open WhatsApp on this device.')
    );
  }, [config.cashback_enabled, config.cashback_percent, config.first_order_coupon, deliveryUrl, restaurantName]);

  const handleActivateCoupon = useCallback(async () => {
    if (!restaurantId) return;
    setActivatingCoupon(true);
    try {
      const code = String(config.first_order_coupon || 'DIRECT15').trim().toUpperCase() || 'DIRECT15';
      const res = await fetchWithAuth('/api/staff/direct-customer', {
        method: 'POST',
        body: JSON.stringify({
          restaurantId,
          action: 'enable_direct_coupon',
          code,
          discountPercent: 15,
          minOrderAmount: 199,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Failed to activate coupon');
      if (Array.isArray(json?.offers)) setOffers(json.offers);
      Alert.alert('Offer Active', `${code} (15% OFF) is now live on your Direct Store!`);
    } catch (e) {
      Alert.alert('Error', e?.message || 'Could not activate coupon');
    } finally {
      setActivatingCoupon(false);
    }
  }, [config.first_order_coupon, restaurantId]);

  const handleSaveWalletRules = useCallback(
    async (overrideConfig) => {
      if (!restaurantId) return;
      const nextCfg = overrideConfig || config;
      setSaving(true);
      try {
        const res = await fetchWithAuth('/api/staff/direct-customer', {
          method: 'POST',
          body: JSON.stringify({
            restaurantId,
            action: 'save_config',
            config: nextCfg,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || 'Save failed');
        if (json?.config) setConfig(json.config);
      } catch (e) {
        Alert.alert('Save Failed', e?.message || 'Could not save settings');
      } finally {
        setSaving(false);
      }
    },
    [config, restaurantId]
  );

  const handleCreditBonus = useCallback(
    async (phone, amount = 50) => {
      const clean = cleanPhone10(phone);
      if (!restaurantId || !clean) return;
      try {
        const res = await fetchWithAuth('/api/staff/direct-customer', {
          method: 'POST',
          body: JSON.stringify({
            restaurantId,
            action: 'credit_wallet',
            phone: clean,
            amount,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || 'Credit failed');
        setCustomers((prev) =>
          prev.map((c) =>
            c.phone === clean ? { ...c, walletBalance: Number(json?.balance ?? c.walletBalance + amount) } : c
          )
        );
        Alert.alert('Credited', `₹${amount} wallet credit added for ${clean}`);
      } catch (e) {
        Alert.alert('Failed', e?.message || 'Could not credit wallet');
      }
    },
    [restaurantId]
  );

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={20} color="#0f172a" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Direct Customer</Text>
        </View>
        <TouchableOpacity onPress={handleRefresh} style={styles.refreshBtn}>
          <Ionicons name="refresh" size={18} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} colors={[COLORS.primary]} />}
        >
          {/* KPIs */}
          <View style={styles.kpiRow}>
            <View style={[styles.kpiCard, styles.kpiGreen]}>
              <Text style={styles.kpiLblGreen}>Saved</Text>
              <Text style={styles.kpiVal}>{formatCurrency(summary.estimatedCommissionSaved)}</Text>
              <Text style={styles.kpiSub}>{summary.commissionRatePercent}% fee saved</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLbl}>Direct Orders</Text>
              <Text style={styles.kpiVal}>{formatCurrency(summary.totalDirectRevenue)}</Text>
              <Text style={styles.kpiSub}>{summary.directOrdersCount} orders</Text>
            </View>
          </View>

          <View style={styles.kpiRow}>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLbl}>Repeat</Text>
              <Text style={styles.kpiVal}>{summary.repeatCustomersCount}</Text>
              <Text style={styles.kpiSub}>of {summary.uniqueCustomersCount}</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLbl}>Wallet</Text>
              <Text style={styles.kpiVal}>{formatCurrency(summary.activeWalletLiability)}</Text>
              <Text style={styles.kpiSub}>{config.cashback_enabled ? `${config.cashback_percent}% ON` : 'OFF'}</Text>
            </View>
          </View>

          {/* Direct Store Share Card */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Order Link</Text>
            <Text style={styles.urlText} selectable>
              {deliveryUrl || 'Loading...'}
            </Text>
            <View style={styles.btnRow}>
              <TouchableOpacity style={styles.waBtn} onPress={handleShareWhatsApp}>
                <Ionicons name="logo-whatsapp" size={16} color="#ffffff" />
                <Text style={styles.waBtnText}>WhatsApp</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.shareBtn} onPress={handleShareDirectLink}>
                <Ionicons name="share-social-outline" size={16} color="#0f172a" />
                <Text style={styles.shareBtnText}>Share</Text>
              </TouchableOpacity>
            </View>

            {!isCouponActive && (
              <TouchableOpacity
                style={styles.couponBtn}
                onPress={handleActivateCoupon}
                disabled={activatingCoupon}
              >
                <Ionicons name="pricetag-outline" size={15} color="#ffffff" />
                <Text style={styles.couponBtnText}>
                  {activatingCoupon ? 'Saving...' : `Start ${config.first_order_coupon || 'DIRECT15'}`}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Cashback Wallet Toggle */}
          <View style={styles.card}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.cardTitle}>Cashback ({config.cashback_percent}%)</Text>
              </View>
              <Switch
                value={Boolean(config.cashback_enabled)}
                disabled={saving}
                onValueChange={(val) => {
                  const next = { ...config, cashback_enabled: val };
                  setConfig(next);
                  handleSaveWalletRules(next);
                }}
                trackColor={{ false: '#cbd5e1', true: COLORS.primary }}
                thumbColor="#ffffff"
              />
            </View>
          </View>

          {/* Customer Directory */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Customers ({filteredCustomers.length})</Text>
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search name or phone..."
              placeholderTextColor="#94a3b8"
              style={styles.searchInput}
            />

            {filteredCustomers.length === 0 ? (
              <Text style={styles.emptyText}>Customers appear here</Text>
            ) : (
              filteredCustomers.slice(0, 40).map((cust) => {
                const msg = `Hi ${cust.name}, order direct from ${restaurantName} (${
                  cust.walletBalance > 0
                    ? `₹${cust.walletBalance} wallet`
                    : `Code ${config.first_order_coupon || 'DIRECT15'}`
                })\n${deliveryUrl}`;
                return (
                  <View key={cust.phone} style={styles.custRow}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={styles.custName}>
                        {cust.name} · {cust.phone}
                      </Text>
                      <Text style={styles.custSub}>
                        {cust.ordersCount}x orders · {formatCurrency(cust.totalSpent)} · Wallet:{' '}
                        {formatCurrency(cust.walletBalance)}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.bonusChip}
                      onPress={() => handleCreditBonus(cust.phone, 50)}
                    >
                      <Text style={styles.bonusChipText}>+₹50</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.waChip}
                      onPress={() =>
                        Linking.openURL(`https://wa.me/91${cust.phone}?text=${encodeURIComponent(msg)}`).catch(() => {})
                      }
                    >
                      <Ionicons name="logo-whatsapp" size={14} color="#ffffff" />
                    </TouchableOpacity>
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    gap: 12,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#ecfdf5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
  subtitle: { fontSize: 11, fontWeight: '600', color: '#64748b' },
  scroll: { padding: 14, paddingBottom: 40, gap: 12 },
  kpiRow: { flexDirection: 'row', gap: 10 },
  kpiCard: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderRadius: RADIUS.lg || 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    ...SHADOWS.sm,
  },
  kpiGreen: {
    backgroundColor: '#ecfdf5',
    borderColor: '#a7f3d0',
  },
  kpiLbl: { fontSize: 11, fontWeight: '700', color: '#64748b' },
  kpiLblGreen: { fontSize: 11, fontWeight: '700', color: '#047857' },
  kpiVal: { fontSize: 20, fontWeight: '900', color: '#0f172a', marginTop: 4, fontVariant: ['tabular-nums'] },
  kpiSub: { fontSize: 11, fontWeight: '600', color: '#64748b', marginTop: 2 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 10,
  },
  cardTitle: { fontSize: 14, fontWeight: '800', color: '#0f172a' },
  urlText: {
    fontSize: 11,
    color: '#334155',
    backgroundColor: '#f1f5f9',
    padding: 10,
    borderRadius: 10,
  },
  btnRow: { flexDirection: 'row', gap: 8 },
  waBtn: {
    flex: 1,
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  waBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  shareBtn: {
    flex: 1,
    backgroundColor: '#f1f5f9',
    borderRadius: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  shareBtnText: { color: '#0f172a', fontSize: 12, fontWeight: '700' },
  couponBtn: {
    backgroundColor: '#0f172a',
    borderRadius: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  couponBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  searchInput: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 12,
    color: '#0f172a',
  },
  emptyText: { fontSize: 12, color: '#64748b', textAlign: 'center', paddingVertical: 14 },
  custRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    gap: 6,
  },
  custName: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  custSub: { fontSize: 11, color: '#64748b', marginTop: 2 },
  bonusChip: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  bonusChipText: { fontSize: 11, fontWeight: '700', color: '#059669' },
  waChip: {
    backgroundColor: '#059669',
    borderRadius: 8,
    padding: 8,
  },
});
