import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Alert, RefreshControl, Linking
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons, Feather, FontAwesome5 } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { COLORS, FONTS, formatCurrency } from '../lib/theme';
import { createRazorpayOrder } from '../lib/razorpayService';

const API_BASE_URL = 'https://www.cleverops.in';

export default function SubscriptionScreen({ route, navigation }) {
  const profile = route?.params?.profile || {};
  const restaurantId = profile.restaurant_id || profile.restaurants?.id || profile.id;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pricingPlans, setPricingPlans] = useState([]);
  const [restaurantData, setRestaurantData] = useState(null);
  const [billingInterval, setBillingInterval] = useState('monthly'); // 'monthly' | 'yearly'
  const [purchasingPlanId, setPurchasingPlanId] = useState(null);

  useEffect(() => {
    loadData();

    // Setup Supabase Realtime listener on restaurant table
    if (restaurantId) {
      const channel = supabase
        .channel(`restaurant-sub-${restaurantId}`)
        .on('postgres_changes', {
          event: 'UPDATE',
          schema: 'public',
          table: 'restaurants',
          filter: `id=eq.${restaurantId}`
        }, (payload) => {
          console.log('[SubscriptionScreen] Realtime restaurant update:', payload.new);
          if (payload.new) {
            setRestaurantData(payload.new);
          }
        })
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }
  }, [restaurantId]);

  async function loadData() {
    try {
      setLoading(true);

      // 1. Fetch Pricing Plans dynamically
      const { data: plans, error: pErr } = await supabase
        .from('pricing_plans')
        .select('*')
        .order('price_monthly', { ascending: true });

      if (plans && plans.length > 0) {
        setPricingPlans(plans);
      } else {
        // Fallback default plans
        setPricingPlans([
          {
            id: 'starter',
            name: 'Starter Plan',
            price_monthly: 299,
            price_yearly: 2990,
            features: ['5 Dining Tables & Dynamic QR Codes', 'Standard KDS', 'Live Dine-In Ordering', 'Daily Revenue Analytics']
          },
          {
            id: 'pro',
            name: 'Pro Plan',
            price_monthly: 599,
            price_yearly: 5990,
            features: ['20 Dining Tables & Smart QRs', 'Waiter Calling Bell', 'Promotions & Discounts', 'Advanced Sales & Tax Reports', 'Multi-Staff Role Portals']
          },
          {
            id: 'premium',
            name: 'Premium Plan',
            price_monthly: 999,
            price_yearly: 9990,
            features: ['Unlimited Tables & QRs', 'Recipe & Inventory Engine', 'Custom Restaurant Branding', 'Realtime Multi-Device Sync', '24/7 Priority Support']
          }
        ]);
      }

      // 2. Fetch Restaurant Current Plan & Status
      let activeRestId = restaurantId;
      if (!activeRestId) {
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (user?.id) {
            const { data: p } = await supabase.from('profiles').select('restaurant_id, email').eq('id', user.id).maybeSingle();
            if (p?.restaurant_id) {
              activeRestId = p.restaurant_id;
            } else if (p?.email) {
              const { data: r } = await supabase.from('restaurants').select('*').limit(10);
              const matched = (r || []).find(item => item.settings?.owner_email === p.email);
              if (matched) activeRestId = matched.id;
            }
          }
        } catch (e) {}
      }

      if (activeRestId) {
        const { data: rest, error: rErr } = await supabase
          .from('restaurants')
          .select('*')
          .eq('id', activeRestId)
          .maybeSingle();

        if (rest) {
          setRestaurantData(rest);
          if (rest.billing_interval) {
            setBillingInterval(rest.billing_interval);
          }
        }
      }
    } catch (e) {
      console.log('[SubscriptionScreen] Load error:', e?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  const currentPlanId = (restaurantData?.subscription_plan || 'starter').toLowerCase();
  const currentStatus = restaurantData?.subscription_status || 'trial';
  const expiryDate = restaurantData?.trial_ends_at ? new Date(restaurantData.trial_ends_at).toLocaleDateString() : 'N/A';

  const handleBuyPlan = async (plan) => {
    const isOwner = profile.role === 'owner' || profile.role === 'super_admin';
    if (!isOwner) {
      Alert.alert('Permission Denied', 'Only the Restaurant Owner can purchase or modify subscription plans.');
      return;
    }

    const PLAN_RANK = { starter: 1, pro: 2, premium: 3, custom: 4 };
    const curRank = PLAN_RANK[currentPlanId] || 1;
    const tgtRank = PLAN_RANK[plan.id.toLowerCase()] || 1;
    const isDowngrade = tgtRank < curRank && currentStatus === 'active';

    if (isDowngrade) {
      Alert.alert(
        'Confirm Plan Downgrade',
        `You are currently on the ${currentPlanId.toUpperCase()} plan. Downgrading to ${plan.name || plan.id.toUpperCase()} may reduce your active table and menu item limits. Proceed with downgrade?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Proceed', onPress: () => executeOrder(plan) }
        ]
      );
      return;
    }

    executeOrder(plan);
  };

  const executeOrder = async (plan) => {
    setPurchasingPlanId(plan.id);
    try {
      const price = billingInterval === 'yearly' ? (plan.price_yearly || plan.price_monthly * 10) : plan.price_monthly;

      // 1. Create real Razorpay order on server
      const orderData = await createRazorpayOrder({
        amount: price,
        currency: 'INR',
        plan: plan.id,
        restaurantId,
        billingInterval
      });

      if (!orderData || !orderData.order_id) {
        throw new Error('Failed to initialize payment order on server');
      }

      // 2. Open Official Real Razorpay Gateway (Google Pay, PhonePe, Cards with Bank OTP, Netbanking)
      const publicKeyParam = (orderData.keyId || orderData.key)
        ? `&keyId=${encodeURIComponent(orderData.keyId || orderData.key)}`
        : '';
      const checkoutUrl = `${API_BASE_URL}/checkout?orderId=${encodeURIComponent(orderData.order_id)}&amount=${price}&plan=${encodeURIComponent(plan.id)}&restaurantId=${encodeURIComponent(restaurantId)}&billingInterval=${encodeURIComponent(billingInterval)}${publicKeyParam}&restaurantName=${encodeURIComponent(restaurantData?.name || 'Restaurant')}&email=${encodeURIComponent(profile?.email || '')}&isSignup=false&isUpgrade=true`;
      
      await Linking.openURL(checkoutUrl);
    } catch (err) {
      console.log('[SubscriptionScreen Pay Error]:', err?.message);
      Alert.alert('Payment Error', err?.message || 'Could not open Razorpay checkout.');
    } finally {
      setPurchasingPlanId(null);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color="#0f172a" />
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>Subscription & Plans</Text>
          <Text style={styles.headerSubtitle}>Upgrade or manage your CleverOps SaaS plan</Text>
        </View>
        <TouchableOpacity onPress={() => navigation.navigate('PaymentHistory', { profile })} style={styles.historyBtn}>
          <Ionicons name="receipt-outline" size={20} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.loadingText}>Loading subscription plans...</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadData(); }} />}
          showsVerticalScrollIndicator={false}
        >
          {/* Current Active Plan Status Banner */}
          <View style={styles.currentPlanCard}>
            <View style={styles.planBadgeRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={[styles.statusDot, { backgroundColor: currentStatus === 'active' ? '#059669' : '#d97706' }]} />
                <Text style={{ fontSize: 11, fontWeight: '700', color: currentStatus === 'active' ? '#047857' : '#b45309' }}>
                  {currentStatus.toUpperCase()} PLAN
                </Text>
              </View>
              <Text style={styles.expiryText}>Expires: {expiryDate}</Text>
            </View>

            <Text style={styles.currentPlanTitle}>{currentPlanId.toUpperCase()} PLAN</Text>
            <Text style={styles.currentPlanSub}>
              Realtime multi-device synchronization &amp; automated order workflow enabled.
            </Text>

            {/* Clear Plan-Gated Feature Visibility */}
            <View style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#f1f5f9', gap: 6 }}>
              <Text style={{ fontSize: 10, fontWeight: '800', color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Module Access Overview
              </Text>
              {[
                { label: 'Digital QR Menu, KDS & GST Billing', unlocked: true },
                { label: 'Inventory, Recipes & Auto-Hide Sold-Out Dishes', unlocked: currentPlanId !== 'starter', required: 'PRO' },
                { label: 'Waiter Call, Bill Request & Live Tracking', unlocked: currentPlanId !== 'starter', required: 'PRO' },
                { label: 'AI Menu OCR & Recipe Generator Credits', unlocked: currentPlanId !== 'starter', required: 'PRO' },
                { label: 'Unlimited Tables & Multi-Outlet Controls', unlocked: currentPlanId === 'premium' || currentPlanId === 'custom', required: 'PREMIUM' },
              ].map((feat, fIdx) => (
                <View key={fIdx} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, gap: 6 }}>
                    <Ionicons
                      name={feat.unlocked ? 'checkmark-circle' : 'lock-closed'}
                      size={14}
                      color={feat.unlocked ? '#059669' : '#d97706'}
                    />
                    <Text style={{ fontSize: 11.5, color: feat.unlocked ? '#0f172a' : '#64748b', fontWeight: feat.unlocked ? '600' : '500', flex: 1 }}>
                      {feat.label}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 10, fontWeight: '800', color: feat.unlocked ? '#059669' : '#b45309' }}>
                    {feat.unlocked ? 'UNLOCKED' : feat.required}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          {/* Billing Cycle Toggle */}
          <View style={styles.toggleWrapper}>
            <TouchableOpacity
              style={[styles.toggleBtn, billingInterval === 'monthly' && styles.toggleBtnActive]}
              onPress={() => setBillingInterval('monthly')}
            >
              <Text style={[styles.toggleText, billingInterval === 'monthly' && styles.toggleTextActive]}>
                Monthly Billing
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.toggleBtn, billingInterval === 'yearly' && styles.toggleBtnActive]}
              onPress={() => setBillingInterval('yearly')}
            >
              <Text style={[styles.toggleText, billingInterval === 'yearly' && styles.toggleTextActive]}>
                Annual (Save 20%)
              </Text>
            </TouchableOpacity>
          </View>

          {/* Pricing Plans List */}
          {(() => {
            const uniquePlans = pricingPlans.filter((p, index, self) => {
              const pid = (p.id || '').toLowerCase();
              const isStandard = ['starter', 'pro', 'premium', 'custom'].includes(pid);
              return isStandard && index === self.findIndex(t => t.id.toLowerCase() === pid);
            });

            const PLAN_RANK = { starter: 1, pro: 2, premium: 3, custom: 4 };
            const currentRank = PLAN_RANK[(currentPlanId || 'starter').toLowerCase()] || 1;
            const currentInterval = (restaurantData?.billing_interval || 'monthly').toLowerCase();

            return uniquePlans.map((plan) => {
              const targetRank = PLAN_RANK[plan.id.toLowerCase()] || 1;
              const isCurrent = currentPlanId === plan.id.toLowerCase() && currentStatus === 'active' && billingInterval.toLowerCase() === currentInterval;
              const isSamePlanDifferentInterval = currentPlanId === plan.id.toLowerCase() && currentStatus === 'active' && billingInterval.toLowerCase() !== currentInterval;
              const isExpiredCurrentPlan = currentPlanId === plan.id.toLowerCase() && currentStatus !== 'active';
              const isUpgrade = targetRank > currentRank;
              const isDowngrade = targetRank < currentRank;
              const isCustom = plan.id.toLowerCase().includes('custom') || plan.plan_type === 'custom';
              const price = billingInterval === 'yearly'
                ? (plan.price_yearly || plan.price_monthly * 10)
                : plan.price_monthly;

              // Extract clean features array (ignoring __SPECS__)
              const rawFeatures = Array.isArray(plan.features) ? plan.features : [];
              const cleanFeatures = rawFeatures.filter(f => typeof f === 'string' && !f.startsWith('__SPECS__'));

              let buttonText = `Upgrade to ${plan.name || plan.id.toUpperCase()}`;
              if (isCurrent) {
                buttonText = 'Current Active Plan';
              } else if (isExpiredCurrentPlan) {
                buttonText = `Renew ${plan.name || plan.id.toUpperCase()} Plan`;
              } else if (isSamePlanDifferentInterval) {
                buttonText = billingInterval === 'yearly' ? 'Switch to Annual (Save 20%)' : 'Switch to Monthly';
              } else if (isDowngrade) {
                buttonText = `Downgrade to ${plan.name || plan.id.toUpperCase()}`;
              } else if (isUpgrade) {
                buttonText = `Upgrade to ${plan.name || plan.id.toUpperCase()}`;
              }

            return (
              <View
                key={plan.id}
                style={[
                  styles.planCard,
                  isCurrent && styles.planCardCurrent,
                  plan.id === 'pro' && styles.planCardPopular
                ]}
              >
                {plan.id === 'pro' && (
                  <Text style={{ fontSize: 10, fontWeight: '800', color: '#059669', letterSpacing: 0.6, marginBottom: 4 }}>
                    MOST POPULAR
                  </Text>
                )}

                <View style={styles.planCardHeader}>
                  <View>
                    <Text style={styles.planName}>{plan.name || plan.id.toUpperCase()}</Text>
                    {isCustom ? (
                      <Text style={[styles.priceAmount, { fontSize: 18, color: COLORS.primary }]}>Custom Pricing</Text>
                    ) : (
                      <Text style={styles.planPriceRow}>
                        <Text style={styles.currencySymbol}>₹</Text>
                        <Text style={styles.priceAmount}>{price}</Text>
                        <Text style={styles.periodText}>/{billingInterval === 'yearly' ? 'year' : 'month'}</Text>
                      </Text>
                    )}
                  </View>

                  {isCurrent && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Ionicons name="checkmark-circle" size={15} color="#059669" />
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#059669' }}>Current Plan</Text>
                    </View>
                  )}
                </View>

                {/* Features List */}
                <View style={styles.featuresContainer}>
                  {cleanFeatures.map((feat, idx) => (
                    <View key={idx} style={styles.featureItem}>
                      <Ionicons name="checkmark-circle" size={16} color="#059669" style={{ marginRight: 8, marginTop: 2 }} />
                      <Text style={styles.featureText}>{feat}</Text>
                    </View>
                  ))}
                </View>

                {/* Action Button */}
                {isCustom ? (
                  <TouchableOpacity
                    style={[styles.buyBtn, { backgroundColor: '#0284c7' }]}
                    onPress={() => Linking.openURL('tel:8949266064')}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="call" size={16} color="#ffffff" style={{ marginRight: 8 }} />
                    <Text style={styles.buyBtnText}>Talk to Sales — 8949266064</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={[
                      styles.buyBtn,
                      isCurrent && styles.buyBtnDisabled,
                      purchasingPlanId === plan.id && { opacity: 0.7 }
                    ]}
                    onPress={() => handleBuyPlan(plan)}
                    disabled={isCurrent || purchasingPlanId === plan.id}
                    activeOpacity={0.8}
                  >
                    {purchasingPlanId === plan.id ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <>
                        <FontAwesome5 name="shield-alt" size={14} color="#ffffff" style={{ marginRight: 8 }} />
                        <Text style={styles.buyBtnText}>
                          {buttonText}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}
              </View>
            );
          });
        })()}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9'
  },
  backBtn: { padding: 6, borderRadius: 8, backgroundColor: '#f8fafc' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#0f172a' },
  headerSubtitle: { fontSize: 11, color: '#64748b', marginTop: 1 },
  historyBtn: { padding: 8, borderRadius: 8, backgroundColor: '#ecfdf5' },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  loadingText: { marginTop: 12, color: '#64748b', fontSize: 13 },
  scrollContent: { padding: 16, paddingBottom: 40 },
  currentPlanCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 16
  },
  planBadgeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  activeStatusPill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  statusDot: { width: 6, height: 6, borderRadius: 3, marginRight: 6 },
  statusPillText: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  expiryText: { fontSize: 12, color: '#64748b', fontWeight: '600' },
  currentPlanTitle: { fontSize: 20, fontWeight: '800', color: '#0f172a', marginBottom: 4 },
  currentPlanSub: { fontSize: 12, color: '#64748b', lineHeight: 18 },
  toggleWrapper: {
    flexDirection: 'row',
    backgroundColor: '#e2e8f0',
    borderRadius: 12,
    padding: 4,
    marginBottom: 16
  },
  toggleBtn: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 8 },
  toggleBtnActive: { backgroundColor: '#ffffff', elevation: 2, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 4 },
  toggleText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  toggleTextActive: { color: COLORS.primary, fontWeight: '700' },
  planCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    marginBottom: 16,
    position: 'relative'
  },
  planCardCurrent: { borderColor: COLORS.primary, backgroundColor: '#fcfdfd' },
  planCardPopular: { borderColor: '#0284c7' },
  popularBadge: {
    position: 'absolute',
    top: -10,
    right: 20,
    backgroundColor: '#0284c7',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 8
  },
  popularBadgeText: { color: '#ffffff', fontSize: 9.5, fontWeight: '800', letterSpacing: 0.5 },
  planCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 },
  planName: { fontSize: 18, fontWeight: '800', color: '#0f172a', marginBottom: 4 },
  planPriceRow: { flexDirection: 'row', alignItems: 'baseline' },
  currencySymbol: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  priceAmount: { fontSize: 26, fontWeight: '900', color: '#0f172a' },
  periodText: { fontSize: 12, color: '#64748b', marginLeft: 4, fontWeight: '600' },
  currentBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ecfdf5',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10
  },
  currentBadgeText: { fontSize: 11, fontWeight: '700', color: '#059669' },
  featuresContainer: { borderTopWidth: 1, borderTopColor: '#f1f5f9', paddingTop: 14, marginBottom: 16 },
  featureItem: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 8 },
  featureText: { fontSize: 12.5, color: '#334155', flex: 1, lineHeight: 18 },
  buyBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 12,
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center'
  },
  buyBtnDisabled: { backgroundColor: '#94a3b8' },
  buyBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' }
});
