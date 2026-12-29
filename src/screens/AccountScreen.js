import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useState, useEffect } from 'react';
import { useUiLanguage } from '../lib/uiCopy';
import {
  View, Text, StyleSheet, TouchableOpacity, Alert,
  ActivityIndicator, Modal, TextInput, ScrollView, Linking,
  Platform, AppState, Switch, KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { fetchWithAuth, setActiveOutletId } from '../lib/apiClient';
import { COLORS } from '../lib/theme';
import { getNotificationDiagnostics } from '../lib/notifications';
import { getMobilePrinterConfig, saveMobilePrinterConfig, printMobileReceiptBill } from '../lib/thermalPrinter';

const MAX_MOBILE_GAME_STAGE = 50;

const DEFAULT_MOBILE_GAME_STAGES = [
  { stage: 1, label: '₹15 OFF Next Order', discount_type: 'flat', discount_value: 15, max_discount: 0, min_order_amount: 149 },
  { stage: 2, label: '₹30 OFF Next Order', discount_type: 'flat', discount_value: 30, max_discount: 0, min_order_amount: 199 },
  { stage: 3, label: '10% OFF Next Order', discount_type: 'percentage', discount_value: 10, max_discount: 75, min_order_amount: 249 },
  { stage: 4, label: '15% OFF Next Order', discount_type: 'percentage', discount_value: 15, max_discount: 120, min_order_amount: 299 },
  { stage: 5, label: '20% OFF Next Order', discount_type: 'percentage', discount_value: 20, max_discount: 150, min_order_amount: 349 },
  { stage: 6, label: '25% OFF Next Order', discount_type: 'percentage', discount_value: 25, max_discount: 200, min_order_amount: 399 },
  { stage: 7, label: '₹125 OFF Feast', discount_type: 'flat', discount_value: 125, max_discount: 0, min_order_amount: 449 },
  { stage: 8, label: '30% OFF Master Bonus', discount_type: 'percentage', discount_value: 30, max_discount: 250, min_order_amount: 499 },
];

function getDefaultMobileStageReward(stageNum) {
  const s = Math.min(MAX_MOBILE_GAME_STAGE, Math.max(1, Math.round(stageNum || 1)));
  if (s <= DEFAULT_MOBILE_GAME_STAGES.length) {
    return { ...DEFAULT_MOBILE_GAME_STAGES[s - 1] };
  }
  const tier = Math.floor((s - 1) / 5);
  const isFiveMilestone = s % 5 === 0;
  const pct = Math.min(50, 25 + tier * 3 + (isFiveMilestone ? 2 : 0));
  const cap = Math.min(500, 200 + tier * 35 + (isFiveMilestone ? 25 : 0));
  const minBill = Math.min(999, 449 + tier * 50);
  return {
    stage: s,
    label: isFiveMilestone ? `${pct}% OFF Milestone S${s}` : `${pct}% OFF Stage ${s}`,
    discount_type: 'percentage',
    discount_value: pct,
    max_discount: cap,
    min_order_amount: minBill,
  };
}

function isMobileMilestoneStage(stageNum, finalStage) {
  if (finalStage <= 8) return stageNum >= 1 && stageNum <= finalStage;
  if (stageNum === finalStage || stageNum <= 3) return true;
  return stageNum % 5 === 0;
}

export default function AccountScreen({ route }) {
  const { lang: uiLang, setLanguage: setUiLang, t } = useUiLanguage();
  const profile = route?.params?.profile ?? {};
  const navigation = useNavigation();
  const restaurantId = profile.restaurant_id || profile.restaurants?.id;

  const [signingOut, setSigningOut] = useState(false);
  const [restaurantData, setRestaurantData] = useState(profile.restaurants || null);

  // Change Password State
  const [changePassVisible, setChangePassVisible] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPass, setUpdatingPass] = useState(false);
  const [tapCount, setTapCount] = useState(0);
  const [debugVisible, setDebugVisible] = useState(false);

  // Audit Logs State
  const [auditModalVisible, setAuditModalVisible] = useState(false);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Bookings State
  const [bookingsModalVisible, setBookingsModalVisible] = useState(false);
  const [bookings, setBookings] = useState([]);
  const [loadingBookings, setLoadingBookings] = useState(false);

  // Restaurant Settings State
  const [settingsModalVisible, setSettingsModalVisible] = useState(false);
  const [editRestName, setEditRestName] = useState('');
  const [editRestPhone, setEditRestPhone] = useState('');
  const [editRestGstin, setEditRestGstin] = useState('');
  const [editRapidoParcelEnabled, setEditRapidoParcelEnabled] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Customer Reward Game / Spin Settings State (Owner Parity)
  const [rewardModalVisible, setRewardModalVisible] = useState(false);
  const [loadingRewardConfig, setLoadingRewardConfig] = useState(false);
  const [savingRewardConfig, setSavingRewardConfig] = useState(false);
  const [rewardMode, setRewardMode] = useState('spin');
  const [gameFinalStage, setGameFinalStage] = useState(5);
  const [gameMinOrder, setGameMinOrder] = useState('149');
  const [gameMaxLives, setGameMaxLives] = useState('10');
  const [gameDifficulty, setGameDifficulty] = useState('hard');
  const [gameExpiryDays, setGameExpiryDays] = useState('7');
  const [gameSameTableRedeem, setGameSameTableRedeem] = useState(false);
  const [gameReloadMinOrder, setGameReloadMinOrder] = useState('149');
  const [gameReloadLives, setGameReloadLives] = useState('5');
  const [gameStages, setGameStages] = useState(DEFAULT_MOBILE_GAME_STAGES.slice(0, 5));
  const [showAllMobileStages, setShowAllMobileStages] = useState(false);
  const [cachedSpinRewards, setCachedSpinRewards] = useState([]);
  const [rewardAnalytics, setRewardAnalytics] = useState(null);
  const [rewardMenuItems, setRewardMenuItems] = useState([]);
  const [mobileOffers, setMobileOffers] = useState([]);
  const [newCouponTitle, setNewCouponTitle] = useState('');
  const [newCouponCode, setNewCouponCode] = useState('');
  const [newCouponValue, setNewCouponValue] = useState('');
  const [newCouponType, setNewCouponType] = useState('percentage');
  const [savingCoupon, setSavingCoupon] = useState(false);

  // Mobile Thermal Printer Settings
  const [printerModalVisible, setPrinterModalVisible] = useState(false);
  const [printerMode, setPrinterMode] = useState('rawbt');
  const [printerWidth, setPrinterWidth] = useState('80mm');
  const [printerAutoKot, setPrinterAutoKot] = useState(false);

  // Multi-Outlet Switcher State
  const [outlets, setOutlets] = useState([]);
  const [outletModalVisible, setOutletModalVisible] = useState(false);
  const [switchingOutlet, setSwitchingOutlet] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadOutlets() {
      try {
        const res = await fetchWithAuth('/api/staff/outlets');
        if (res.ok) {
          const json = await res.json();
          if (active && Array.isArray(json.outlets)) {
            setOutlets(json.outlets);
          }
        }
      } catch (_) {}
    }
    loadOutlets();
    return () => { active = false; };
  }, [restaurantId]);

  useEffect(() => {
    let active = true;
    async function loadRest() {
      if (!restaurantId) return;
      const { data } = await supabase.from('restaurants').select('*').eq('id', restaurantId).maybeSingle();
      if (active && data) setRestaurantData(data);
    }
    loadRest();

    if (restaurantId) {
      const channelName = `account-rest-${restaurantId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const channel = supabase
        .channel(channelName)
        .on('postgres_changes', {
          event: 'UPDATE',
          schema: 'public',
          table: 'restaurants',
          filter: `id=eq.${restaurantId}`
        }, (payload) => {
          console.log('[AccountScreen] Realtime restaurant update:', payload.new);
          if (active && payload.new) setRestaurantData(payload.new);
        })
        .subscribe();

      return () => {
        active = false;
        supabase.removeChannel(channel);
      };
    }
    return () => {
      active = false;
    };
  }, [restaurantId]);

  const role = (profile.role || 'OWNER').toUpperCase();
  const department = profile.department ? profile.department.toUpperCase() : '';
  const restaurantName = profile.restaurant_name || restaurantData?.name || profile.restaurants?.name || 'CleverOps Restaurant';
  const planName = (restaurantData?.subscription_plan || 'pro').toUpperCase();
  const planStatus = restaurantData?.subscription_status || 'active';

  const handleSignOut = () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out from CleverOps?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            setSigningOut(true);
            try {
              await AsyncStorage.removeItem('@smartdine_auth_profile').catch(() => {});
                await supabase.auth.signOut().catch(() => {});
              const keys = [
                '@smartdine_user_session',
                '@smartdine_kitchen_pending_queue',
                '@smartdine_waiter_pending_orders',
                '@smartdine_waiter_pending_calls',
                '@smartdine_owner_pending_orders'
              ];
              await AsyncStorage.multiRemove(keys).catch(() => {});
              await AsyncStorage.clear().catch(() => {});
            } catch (e) {
              console.log('[AccountScreen] signOut error:', e?.message);
            }
            try {
              navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
            } catch (e2) {
              console.log('[AccountScreen] nav reset error:', e2?.message);
            }
            setSigningOut(false);
          },
        },
      ]
    );
  };

  const handleChangePassword = async () => {
    if (newPassword.length < 6) {
      Alert.alert('Validation Error', 'New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('Validation Error', 'Passwords do not match.');
      return;
    }

    setUpdatingPass(true);
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (error) throw error;
      Alert.alert('Password Updated', 'Your password has been changed successfully.');
      setChangePassVisible(false);
      setNewPassword('');
      setConfirmPassword('');
    } catch (e) {
      Alert.alert('Update Failed', e?.message || 'Could not update password.');
    } finally {
      setUpdatingPass(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!editRestName.trim()) {
      Alert.alert('Validation', 'Please enter restaurant name.');
      return;
    }
    setSavingSettings(true);
    try {
      const { data: rest } = await supabase.from('restaurants').select('settings').eq('id', restaurantId).maybeSingle();
      const settings = {
        ...(rest?.settings || {}),
        phone: editRestPhone.trim(),
        gstin: editRestGstin.trim(),
        delivery_rapido_parcel_enabled: Boolean(editRapidoParcelEnabled),
      };
      await supabase.from('restaurants').update({ name: editRestName.trim(), settings }).eq('id', restaurantId);
      await fetchWithAuth('/api/staff/customer-ux-settings', {
        method: 'POST',
        body: JSON.stringify({
          restaurantId,
          type: 'rapido_parcel',
          enabled: Boolean(editRapidoParcelEnabled),
        }),
      }).catch(() => null);
      setRestaurantData(prev => ({ ...prev, name: editRestName.trim(), settings }));
      Alert.alert('Settings Saved', 'Restaurant profile and settings updated successfully.');
      setSettingsModalVisible(false);
    } catch (e) {
      Alert.alert('Save Failed', e?.message || 'Could not save settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const loadAuditLogs = async () => {
    if (!restaurantId) return;
    setLoadingAudit(true);
    try {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false })
        .limit(30);

      if (error || !data || data.length === 0) {
        const { data: ords } = await supabase
          .from('orders')
          .select('id, created_at, status, total, table_name, payment_status')
          .eq('restaurant_id', restaurantId)
          .order('created_at', { ascending: false })
          .limit(15);
        const fallbackLogs = (ords || []).map(o => ({
          id: o.id,
          action: 'order_sync',
          created_at: o.created_at,
          user_name: 'System',
          details: { message: `Order #${o.id.slice(0, 6)} (${o.table_name || 'Table'}) - ${o.status.toUpperCase()} - Total ₹${o.total || 0}` }
        }));
        setAuditLogs(fallbackLogs);
      } else {
        setAuditLogs(data);
      }
    } catch (e) {
      console.log('Audit load error:', e?.message);
    } finally {
      setLoadingAudit(false);
    }
  };

  const loadBookings = async () => {
    if (!restaurantId) return;
    setLoadingBookings(true);
    try {
      const { data: rest } = await supabase
        .from('restaurants')
        .select('settings')
        .eq('id', restaurantId)
        .maybeSingle();
      const tableStates = rest?.settings?.table_states || {};
      const bookingList = [];
      Object.entries(tableStates).forEach(([tblId, st]) => {
        if (st.occupancy_status === 'reserved' || st.reservation_time) {
          bookingList.push({
            tableId: tblId,
            guestName: st.reservation_party_name || 'Reserved Guest',
            time: st.reservation_time || 'Today',
            guests: st.guest_count || 4,
            status: 'confirmed',
          });
        }
      });
      setBookings(bookingList);
    } catch (e) {
      console.log('Bookings load error:', e?.message);
    } finally {
      setLoadingBookings(false);
    }
  };

  const openRewardModal = async () => {
    if (!restaurantId) return;
    setRewardModalVisible(true);
    setLoadingRewardConfig(true);
    try {
      const [res, offersRes] = await Promise.all([
        fetchWithAuth(`/api/staff/customer-ux-settings?restaurantId=${encodeURIComponent(restaurantId)}`, {
          method: 'GET',
        }),
        fetchWithAuth(`/api/staff/offers?restaurantId=${encodeURIComponent(restaurantId)}`, {
          method: 'GET',
        }).catch(() => null),
      ]);
      const json = await res.json().catch(() => ({}));
      if (offersRes?.ok) {
        const offersJson = await offersRes.json().catch(() => ({}));
        setMobileOffers(Array.isArray(offersJson?.offers) ? offersJson.offers : []);
      }
      if (res.ok && json?.success) {
        setRewardMode(json.reward_mode || 'spin');
        const cfg = json.game_reward_config || {};
        const finalStg = Math.min(MAX_MOBILE_GAME_STAGE, Math.max(2, Number(cfg.final_stage || 5)));
        setGameFinalStage(finalStg);
        setGameMinOrder(String(cfg.min_order_to_play ?? 149));
        setGameMaxLives(String(cfg.max_lives ?? 10));
        setGameDifficulty(cfg.difficulty === 'extreme' ? 'extreme' : 'hard');
        setGameExpiryDays(String(cfg.voucher_expiry_days ?? 7));
        setGameSameTableRedeem(Boolean(cfg.allow_same_table_redeem));
        setGameReloadMinOrder(String(cfg.reload_order_amount ?? 149));
        setGameReloadLives(String(cfg.reload_lives ?? 5));
        const incomingStages = Array.isArray(cfg.stages) ? cfg.stages : [];
        const hydratedStages = [];
        for (let i = 1; i <= finalStg; i++) {
          const match = incomingStages.find(st => Number(st?.stage) === i);
          hydratedStages.push(match || getDefaultMobileStageReward(i));
        }
        setGameStages(hydratedStages);
        setCachedSpinRewards(Array.isArray(json.spin_rewards) ? json.spin_rewards : []);
        setRewardAnalytics(json.analytics || null);
        setRewardMenuItems(Array.isArray(json.menu_items) ? json.menu_items : []);
      } else {
        const s = restaurantData?.settings || {};
        setRewardMode(s.reward_mode || (s.spin_wheel_enabled === false ? 'off' : 'spin'));
      }
    } catch (e) {
      console.log('Reward config load warning:', e?.message);
    } finally {
      setLoadingRewardConfig(false);
    }
  };

  const setMobileFinalStageExact = (rawNext) => {
    const nextFinal = Math.min(MAX_MOBILE_GAME_STAGE, Math.max(2, Math.round(Number(rawNext || 5))));
    setGameFinalStage(nextFinal);
    setGameStages(prev => {
      const next = [];
      for (let i = 1; i <= nextFinal; i++) {
        const match = prev.find(st => Number(st.stage) === i);
        next.push(match || getDefaultMobileStageReward(i));
      }
      return next;
    });
  };

  const handleMobileFinalStageChange = (delta) => {
    setMobileFinalStageExact(gameFinalStage + delta);
  };

  const updateMobileStageByNumber = (stageNum, updater) => {
    setGameStages(prev => prev.map(item => (Number(item.stage) === Number(stageNum) ? updater(item) : item)));
  };

  const handleCreateMobileCoupon = async () => {
    if (!restaurantId || savingCoupon) return;
    const cleanCode = newCouponCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const numericVal = Number(newCouponValue);
    if (!cleanCode || !Number.isFinite(numericVal) || numericVal <= 0) {
      Alert.alert('Invalid Coupon', 'Enter a valid promo code and positive discount value.');
      return;
    }
    setSavingCoupon(true);
    try {
      const res = await fetchWithAuth('/api/staff/offers', {
        method: 'POST',
        headers: { 'x-restaurant-id': restaurantId },
        body: JSON.stringify({
          restaurantId,
          title: newCouponTitle.trim() || `${cleanCode} Discount`,
          code: cleanCode,
          discount_type: newCouponType,
          discount_value: numericVal,
          min_order_amount: 0,
          is_active: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to create coupon');
      }
      if (Array.isArray(json.offers)) setMobileOffers(json.offers);
      setNewCouponTitle('');
      setNewCouponCode('');
      setNewCouponValue('');
    } catch (e) {
      Alert.alert('Coupon Error', e?.message || 'Could not create promo coupon.');
    } finally {
      setSavingCoupon(false);
    }
  };

  const handleToggleMobileCoupon = async (offer) => {
    if (!restaurantId || !offer?.id) return;
    try {
      const res = await fetchWithAuth('/api/staff/offers', {
        method: 'PUT',
        headers: { 'x-restaurant-id': restaurantId },
        body: JSON.stringify({
          restaurantId,
          id: offer.id,
          is_active: offer.is_active === false,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success && Array.isArray(json.offers)) {
        setMobileOffers(json.offers);
      }
    } catch (_) {}
  };

  const handleDeleteMobileCoupon = (offer) => {
    if (!restaurantId || !offer?.id) return;
    Alert.alert('Delete Coupon', `Remove promo code "${offer.code}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await fetchWithAuth('/api/staff/offers', {
              method: 'DELETE',
              headers: { 'x-restaurant-id': restaurantId },
              body: JSON.stringify({ restaurantId, id: offer.id }),
            });
            const json = await res.json().catch(() => ({}));
            if (res.ok && json?.success && Array.isArray(json.offers)) {
              setMobileOffers(json.offers);
            }
          } catch (_) {}
        },
      },
    ]);
  };

  const handleSaveRewardConfig = async () => {
    if (!restaurantId || savingRewardConfig) return;
    setSavingRewardConfig(true);
    try {
      const payload = {
        type: 'spin_rewards',
        restaurantId,
        rewardMode,
        spinWheelEnabled: rewardMode === 'spin',
        spinRewards: cachedSpinRewards,
        gameRewardConfig: {
          final_stage: gameFinalStage,
          min_order_to_play: Math.max(0, Number(gameMinOrder) || 0),
          max_lives: Math.min(25, Math.max(3, Number(gameMaxLives) || 10)),
          difficulty: gameDifficulty,
          voucher_expiry_days: Math.min(30, Math.max(1, Number(gameExpiryDays) || 7)),
          allow_same_table_redeem: gameSameTableRedeem,
          reload_order_amount: Math.max(0, Number(gameReloadMinOrder) || 0),
          reload_lives: Math.min(25, Math.max(1, Number(gameReloadLives) || 5)),
          stages: gameStages.map((st, idx) => ({
            ...st,
            stage: idx + 1,
            discount_value: st.discount_type === 'free_item'
              ? Math.max(0, Number(st.free_item_price ?? st.discount_value) || 0)
              : Math.max(1, Number(st.discount_value) || 10),
            min_order_amount: Math.max(0, Number(st.min_order_amount) || 0),
            max_discount: st.discount_type === 'free_item'
              ? Math.max(0, Number(st.free_item_price ?? st.discount_value) || 0)
              : st.discount_type === 'percentage'
                ? Math.max(0, Number(st.max_discount) || 0)
                : 0,
            ...(st.discount_type === 'free_item'
              ? {
                  free_item_id: st.free_item_id || null,
                  free_item_name: st.free_item_name || 'Special Dish',
                  free_item_price: Math.max(0, Number(st.free_item_price ?? st.discount_value) || 0),
                }
              : {}),
          })),
        },
      };
      const res = await fetchWithAuth('/api/staff/customer-ux-settings', {
        method: 'POST',
        headers: { 'x-restaurant-id': restaurantId },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to save reward settings');
      }
      setRestaurantData(prev => ({
        ...prev,
        settings: {
          ...(prev?.settings || {}),
          reward_mode: json.reward_mode,
          spin_wheel_enabled: json.spin_wheel_enabled,
          game_reward_config: json.game_reward_config,
        },
      }));
      Alert.alert('Saved', 'Customer reward game & mode updated for QR orders.');
      setRewardModalVisible(false);
    } catch (e) {
      Alert.alert('Save Failed', e?.message || 'Could not update reward settings.');
    } finally {
      setSavingRewardConfig(false);
    }
  };

  const isOwner = profile.role === 'owner' || profile.role === 'super_admin';
  const isManagement = isOwner || profile.role === 'manager';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Profile Card */}
        <View style={styles.profileCard}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarText}>{profile.full_name?.[0]?.toUpperCase() || 'S'}</Text>
          </View>
          <Text style={styles.nameText}>{profile.full_name || 'Staff User'}</Text>
          <Text style={styles.emailText}>{profile.email || ''}</Text>
          {restaurantName ? (
            <Text style={styles.restaurantName}>{restaurantName}</Text>
          ) : null}

          <Text style={{ fontSize: 12, fontWeight: '600', color: '#475569', marginTop: 8, textAlign: 'center' }}>
            {[
              role ? role.charAt(0).toUpperCase() + role.slice(1) : null,
              `${planName} (${planStatus})`,
              department || null,
            ].filter(Boolean).join(' · ')}
          </Text>
        </View>

        {/* Per-Device Language Toggle */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>{t('langSection')}</Text>
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingBottom: 12 }}>
            <TouchableOpacity
              onPress={() => setUiLang('en')}
              activeOpacity={0.8}
              style={{
                flex: 1,
                paddingVertical: 10,
                borderRadius: 12,
                alignItems: 'center',
                borderWidth: 1,
                borderColor: uiLang === 'en' ? '#0f172a' : '#e2e8f0',
                backgroundColor: uiLang === 'en' ? '#0f172a' : '#f8fafc',
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: uiLang === 'en' ? '#ffffff' : '#475569' }}>
                English
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setUiLang('hi')}
              activeOpacity={0.8}
              style={{
                flex: 1,
                paddingVertical: 10,
                borderRadius: 12,
                alignItems: 'center',
                borderWidth: 1,
                borderColor: uiLang === 'hi' ? '#0f172a' : '#e2e8f0',
                backgroundColor: uiLang === 'hi' ? '#0f172a' : '#f8fafc',
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: uiLang === 'hi' ? '#ffffff' : '#475569' }}>
                Hinglish
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Multi-Outlet Switcher (shown only when user has 2+ authorized branches) */}
        {outlets.length > 1 && (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>{t('branchSection')}</Text>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => setOutletModalVisible(true)}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#ecfdf5' }]}>
                <Ionicons name="storefront-outline" size={20} color="#059669" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>Switch Outlet ({outlets.length})</Text>
                <Text style={styles.menuItemSub} numberOfLines={1}>Current: {restaurantName}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>
          </View>
        )}

        {/* Subscription & Billing Section (Owner Only) */}
        {isOwner && (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>{t('billingSection')}</Text>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('Subscription', { profile })}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#eff6ff' }]}>
                <Ionicons name="card-outline" size={20} color="#0284c7" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>{t('subPlans')}</Text>
                <Text style={styles.menuItemSub}>Active: {planName} Plan · Razorpay Billing</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('PaymentHistory', { profile })}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#f0fdf4' }]}>
                <Ionicons name="receipt-outline" size={20} color="#16a34a" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>{t('paymentHistory')}</Text>
                <Text style={styles.menuItemSub}>Invoices & Razorpay transaction receipts</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>
          </View>
        )}

        {/* Quick Management Links (for Owner / Manager / Supervisor) */}
        {isManagement && (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>{t('toolsSection')}</Text>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('TableAssignment', { profile })}
            >
              <View style={styles.menuIconBg}>
                <Ionicons name="grid-outline" size={20} color={COLORS.primary} />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>{t('tableAssignments')}</Text>
                <Text style={styles.menuItemSub}>Assign dining tables to waiters</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('StaffManagement', { profile })}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#eff6ff' }]}>
                <Ionicons name="people-outline" size={20} color="#1d4ed8" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>{t('staffMgmt')}</Text>
                <Text style={styles.menuItemSub}>Manage logins, roles & active status</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => {
                loadBookings();
                setBookingsModalVisible(true);
              }}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#fdf2f8' }]}>
                <Ionicons name="calendar-outline" size={20} color="#db2777" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>{t('tableBookings')}</Text>
                <Text style={styles.menuItemSub}>View guest table reservations</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('Inventory', { profile })}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#fffbeb' }]}>
                <Ionicons name="cube-outline" size={20} color="#b45309" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>{t('inventoryRecipes')}</Text>
                <Text style={styles.menuItemSub}>View real-time stock levels & recipes</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>
          </View>
        )}

        {/* Security & Preferences Section (Aligned with Web Settings -> Security, Devices & Audit Logs) */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>SECURITY & PREFERENCES</Text>
          <TouchableOpacity
            style={styles.menuItem}
            onPress={() => setChangePassVisible(true)}
          >
            <View style={[styles.menuIconBg, { backgroundColor: '#f0fdf4' }]}>
              <Ionicons name="lock-closed-outline" size={20} color="#16a34a" />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={styles.menuItemText}>Change Password</Text>
              <Text style={styles.menuItemSub}>Update your login credentials</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
          </TouchableOpacity>

          {isOwner && (
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => {
                setEditRestName(restaurantData?.name || restaurantName || '');
                setEditRestPhone(restaurantData?.settings?.phone || '');
                setEditRestGstin(restaurantData?.settings?.gstin || '');
                setEditRapidoParcelEnabled(restaurantData?.settings?.delivery_rapido_parcel_enabled === true);
                setSettingsModalVisible(true);
              }}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#fef3c7' }]}>
                <Ionicons name="settings-outline" size={20} color="#d97706" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>Restaurant Settings</Text>
                <Text style={styles.menuItemSub}>Name, contact, GSTIN & defaults</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>
          )}

          {isOwner && (
            <TouchableOpacity
              style={styles.menuItem}
              onPress={async () => {
                const cfg = await getMobilePrinterConfig();
                setPrinterMode(cfg.mode);
                setPrinterWidth(cfg.paperWidth);
                setPrinterAutoKot(cfg.autoPrintKot);
                setPrinterModalVisible(true);
              }}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#ecfdf5' }]}>
                <Ionicons name="print-outline" size={20} color="#059669" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>Thermal Printers</Text>
                <Text style={styles.menuItemSub}>Bluetooth / USB Printer (RawBT) · 58/80mm</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>
          )}

          {isOwner && (
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => {
                loadAuditLogs();
                setAuditModalVisible(true);
              }}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#f1f5f9' }]}>
                <Ionicons name="newspaper-outline" size={20} color="#475569" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>Activity History</Text>
                <Text style={styles.menuItemSub}>Recent changes & staff actions</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>
          )}
        </View>

        {isOwner && (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>GROWTH & REACH</Text>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('DirectCustomer', { profile })}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#ecfdf5' }]}>
                <Ionicons name="megaphone-outline" size={20} color={COLORS.primary} />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>Direct Customer</Text>
                <Text style={styles.menuItemSub}>0% commission link, wallet &amp; WhatsApp</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={openRewardModal}
            >
              <View style={[styles.menuIconBg, { backgroundColor: '#ecfdf5' }]}>
                <Ionicons name="game-controller-outline" size={20} color={COLORS.primary} />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>Offers, Coupons &amp; Rewards</Text>
                <Text style={styles.menuItemSub}>Promo coupons, Spin Wheel &amp; Trap Game</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </TouchableOpacity>
          </View>
        )}

        {/* Support & Help Section */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>24/7 SUPPORT & HELP DESK</Text>
          
          {/* Primary Support Contact */}
          <View style={{ marginBottom: 16, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
              <View style={[styles.menuIconBg, { backgroundColor: '#eff6ff' }]}>
                <Ionicons name="headset" size={20} color="#2563eb" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>Deepak Kumar Soni (Primary Support)</Text>
                <Text style={styles.menuItemSub}>+91 89492 66064 · Onboarding & System Help</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#e2e8f0', paddingVertical: 8, borderRadius: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                activeOpacity={0.7}
                onPress={() => Linking.openURL('tel:+918949266064')}
              >
                <Ionicons name="call-outline" size={14} color="#0f172a" style={{ marginRight: 6 }} />
                <Text style={{ color: '#0f172a', fontWeight: '600', fontSize: 12 }}>Call 89492 66064</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#e2e8f0', paddingVertical: 8, borderRadius: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                activeOpacity={0.7}
                onPress={() => Linking.openURL('https://wa.me/918949266064?text=Hi%20Deepak%2C%20I%20need%20help%20with%20my%20SmartDine%20POS.')}
              >
                <Ionicons name="logo-whatsapp" size={14} color="#16a34a" style={{ marginRight: 6 }} />
                <Text style={{ color: '#15803d', fontWeight: '600', fontSize: 12 }}>WhatsApp</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Secondary Support Contact */}
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
              <View style={[styles.menuIconBg, { backgroundColor: '#f8fafc' }]}>
                <Ionicons name="call-outline" size={20} color="#0f172a" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.menuItemText}>Technical Support Helpline</Text>
                <Text style={styles.menuItemSub}>+91 77420 54535 · 24x7 Emergency Help</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#e2e8f0', paddingVertical: 8, borderRadius: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                activeOpacity={0.7}
                onPress={() => Linking.openURL('tel:+917742054535')}
              >
                <Ionicons name="call-outline" size={14} color="#0f172a" style={{ marginRight: 6 }} />
                <Text style={{ color: '#0f172a', fontWeight: '600', fontSize: 12 }}>Call 77420 54535</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#e2e8f0', paddingVertical: 8, borderRadius: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                activeOpacity={0.7}
                onPress={() => Linking.openURL('https://wa.me/917742054535?text=Hi%20CleverOps%20Support%2C%20I%20need%20technical%20help%20with%20my%20POS.')}
              >
                <Ionicons name="logo-whatsapp" size={14} color="#16a34a" style={{ marginRight: 6 }} />
                <Text style={{ color: '#15803d', fontWeight: '600', fontSize: 12 }}>WhatsApp</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* Sign Out Button */}
        <TouchableOpacity
          style={[styles.signOutBtn, signingOut && { opacity: 0.6 }]}
          onPress={handleSignOut}
          disabled={signingOut}
          activeOpacity={0.8}
        >
          {signingOut ? (
            <ActivityIndicator size="small" color="#ef4444" style={{ marginRight: 8 }} />
          ) : (
            <Ionicons name="log-out-outline" size={20} color="#ef4444" style={{ marginRight: 8 }} />
          )}
          <Text style={styles.signOutBtnText}>{signingOut ? 'Signing Out...' : 'Sign Out'}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => {
            const next = tapCount + 1;
            setTapCount(next);
            if (next >= 5) {
              setDebugVisible(true);
              setTapCount(0);
            }
          }}
          activeOpacity={0.7}
        >
          <Text style={styles.footerBrand}>Powered by CleverOps · v1.0.0 (Tap for Debug)</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Hidden Debug Panel Modal (5-Tap Activated) */}
      <Modal
        visible={debugVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setDebugVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: '#0f172a' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <Text style={{ color: '#38bdf8', fontSize: 18, fontWeight: '700' }}>App Info</Text>
              <TouchableOpacity onPress={() => setDebugVisible(false)}>
                <Ionicons name="close" size={24} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            <View style={{ gap: 8, marginBottom: 20 }}>
              <Text style={{ color: '#e2e8f0', fontSize: 13 }}>Device: Android (SDK {String(Platform.Version || '33+')})</Text>
              <Text style={{ color: '#e2e8f0', fontSize: 13 }}>
                Notification ID: {
                  (() => {
                    const raw = profile?.push_token || getNotificationDiagnostics()?.token;
                    if (!raw) return 'Pending Registration';
                    return raw.length > 20 ? `${raw.slice(0, 15)}...${raw.slice(-6)}` : raw;
                  })()
                }
              </Text>
              <Text style={{ color: '#e2e8f0', fontSize: 13 }}>
                Push Status: {profile?.push_token ? 'REGISTERED (Active)' : 'WAITING'}
              </Text>
              <Text style={{ color: '#e2e8f0', fontSize: 13 }}>
                Permission: {(getNotificationDiagnostics()?.permissionStatus || 'granted').toUpperCase()} (POST_NOTIFICATIONS)
              </Text>
              <Text style={{ color: '#e2e8f0', fontSize: 13 }}>
                Channels: smartdine_kitchen, waiter, owner (MAX, Sound: order_tune)
              </Text>
              <Text style={{ color: '#e2e8f0', fontSize: 13 }}>
                App State: {(AppState.currentState || 'active').toUpperCase()}
              </Text>
              <Text style={{ color: '#e2e8f0', fontSize: 13 }}>
                Last Push Alert: {getNotificationDiagnostics()?.lastReceivedPush ? `${getNotificationDiagnostics().lastReceivedPush.title} (${getNotificationDiagnostics().lastReceivedPush.time})` : 'None in current session'}
              </Text>
              <Text style={{ color: '#e2e8f0', fontSize: 13 }}>
                Restaurant ID: {restaurantId || 'N/A'}
              </Text>
              <Text style={{ color: '#e2e8f0', fontSize: 13 }}>
                Role: {role} {department ? `(${department})` : ''}
              </Text>
            </View>

            <TouchableOpacity
              onPress={() => setDebugVisible(false)}
              style={{ backgroundColor: '#0284c7', paddingVertical: 10, borderRadius: 8, alignItems: 'center' }}
            >
              <Text style={{ color: '#fff', fontWeight: '700' }}>Close Diagnostics</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Change Password Modal */}
      <Modal
        visible={changePassVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setChangePassVisible(false)}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxHeight: '85%' }]}>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={styles.modalTitle}>Change Password</Text>
            <Text style={styles.modalSub}>Enter your new secure password below.</Text>

            <Text style={styles.fieldLabel}>NEW PASSWORD</Text>
            <TextInput
              style={styles.input}
              placeholder="Minimum 6 characters"
              secureTextEntry
              value={newPassword}
              onChangeText={setNewPassword}
            />

            <Text style={styles.fieldLabel}>CONFIRM NEW PASSWORD</Text>
            <TextInput
              style={styles.input}
              placeholder="Re-enter new password"
              secureTextEntry
              value={confirmPassword}
              onChangeText={setConfirmPassword}
            />
          </ScrollView>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#e2e8f0' }}>
              <TouchableOpacity
                onPress={() => setChangePassVisible(false)}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleChangePassword}
                disabled={updatingPass}
                style={styles.saveBtn}
              >
                {updatingPass ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={styles.saveBtnText}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Audit Logs Modal */}
      <Modal
        visible={auditModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAuditModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxHeight: '80%', maxWidth: 420 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.modalTitle}>Audit Logs</Text>
              <TouchableOpacity onPress={() => setAuditModalVisible(false)} style={{ padding: 6 }}>
                <Ionicons name="close" size={20} color="#64748b" />
              </TouchableOpacity>
            </View>
            {loadingAudit ? (
              <ActivityIndicator color={COLORS.primary} size="large" style={{ marginVertical: 24 }} />
            ) : auditLogs.length === 0 ? (
              <Text style={{ textAlign: 'center', color: '#94a3b8', marginVertical: 24 }}>{t('activityHere')}</Text>
            ) : (
              <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
                {auditLogs.map((log, idx) => (
                  <View key={log.id || idx} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#0f172a' }}>{log.action || 'Event'}</Text>
                      <Text style={{ fontSize: 10, color: '#94a3b8' }}>{log.created_at ? new Date(log.created_at).toLocaleTimeString() : ''}</Text>
                    </View>
                    <Text style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{log.details?.message || log.details?.action || log.user_name || 'System event'}</Text>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Table Bookings Modal */}
      <Modal
        visible={bookingsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setBookingsModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxHeight: '80%', maxWidth: 420 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.modalTitle}>Table Bookings</Text>
              <TouchableOpacity onPress={() => setBookingsModalVisible(false)} style={{ padding: 6 }}>
                <Ionicons name="close" size={20} color="#64748b" />
              </TouchableOpacity>
            </View>
            {loadingBookings ? (
              <ActivityIndicator color={COLORS.primary} size="large" style={{ marginVertical: 24 }} />
            ) : bookings.length === 0 ? (
              <View style={{ alignItems: 'center', paddingVertical: 24 }}>
                <Ionicons name="calendar-outline" size={36} color="#cbd5e1" style={{ marginBottom: 8 }} />
                <Text style={{ color: '#94a3b8', fontSize: 13 }}>{t('allClearToday')}</Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
                {bookings.map((b, idx) => (
                  <View key={idx} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={{ fontSize: 14, fontWeight: '700', color: '#0f172a' }}>{b.guestName}</Text>
                      <Text style={{ fontSize: 12, fontWeight: '600', color: COLORS.primary }}>{b.time}</Text>
                    </View>
                    <Text style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Table {b.tableId} • {b.guests} Guests</Text>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Restaurant Settings Modal */}
      <Modal
        visible={settingsModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSettingsModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxHeight: '85%' }]}>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={styles.modalTitle}>Restaurant Settings</Text>
            <Text style={styles.modalSub}>Update restaurant profile and billing defaults</Text>

            <Text style={styles.fieldLabel}>RESTAURANT NAME</Text>
            <TextInput
              style={styles.input}
              value={editRestName}
              onChangeText={setEditRestName}
              placeholder="Restaurant Name"
            />

            <Text style={styles.fieldLabel}>CONTACT PHONE</Text>
            <TextInput
              style={styles.input}
              value={editRestPhone}
              onChangeText={setEditRestPhone}
              placeholder="+91 9876543210"
              keyboardType="phone-pad"
            />

            <Text style={styles.fieldLabel}>GSTIN / TAX NUMBER</Text>
            <TextInput
              style={styles.input}
              value={editRestGstin}
              onChangeText={setEditRestGstin}
              placeholder="e.g. 08AAAAA0000A1Z5"
              autoCapitalize="characters"
            />

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#f8fafc' }}>
              <Text style={{ fontSize: 12, fontWeight: '800', color: '#0f172a', flex: 1, paddingRight: 10 }}>
                Rapido Parcel
              </Text>
              <Switch
                value={editRapidoParcelEnabled}
                onValueChange={setEditRapidoParcelEnabled}
                trackColor={{ false: '#cbd5e1', true: '#059669' }}
                thumbColor="#ffffff"
              />
            </View>
          </ScrollView>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#e2e8f0' }}>
              <TouchableOpacity onPress={() => setSettingsModalVisible(false)} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveBtn}
                disabled={savingSettings}
                onPress={handleSaveSettings}
              >
                {savingSettings ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.saveBtnText}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      {/* Customer Reward Mode & Trap Game Modal (Owner Only) */}
      <Modal
        visible={rewardModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setRewardModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxHeight: '88%', maxWidth: 440 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={styles.modalTitle}>Offers, Coupons &amp; Rewards</Text>
              <TouchableOpacity onPress={() => setRewardModalVisible(false)} style={{ padding: 4 }}>
                <Ionicons name="close" size={20} color="#64748b" />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSub}>Shown on live order tracking</Text>

            {loadingRewardConfig ? (
              <ActivityIndicator color={COLORS.primary} size="large" style={{ marginVertical: 28 }} />
            ) : (
              <ScrollView style={{ maxHeight: 430 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <Text style={styles.fieldLabel}>REWARD MODE</Text>
                <View style={{ flexDirection: 'row', gap: 6, marginBottom: 12 }}>
                  {[
                    { key: 'off', label: 'Off' },
                    { key: 'spin', label: 'Spin Wheel' },
                    { key: 'game', label: 'Trap Game' },
                  ].map(opt => {
                    const active = rewardMode === opt.key;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        onPress={() => setRewardMode(opt.key)}
                        style={{
                          flex: 1,
                          paddingVertical: 8,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: active ? COLORS.primary : '#e2e8f0',
                          backgroundColor: active ? COLORS.primaryLight : COLORS.surfaceSecondary,
                          alignItems: 'center',
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '700', color: active ? COLORS.primaryDark : '#475569' }}>
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {rewardMode === 'off' && (
                  <Text style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
                    Spin Wheel &amp; Game OFF on tracking page.
                  </Text>
                )}

                {rewardMode === 'spin' && (
                  <Text style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
                    Spin Wheel active. Edit slices in Web Offers Settings.
                  </Text>
                )}

                {rewardMode === 'game' && (
                  <View>
                    {rewardAnalytics && (
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, marginBottom: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 9, color: COLORS.textSecondary, fontWeight: '700' }}>PLAYS</Text>
                          <Text style={{ fontSize: 13, color: COLORS.textPrimary, fontWeight: '800' }}>{rewardAnalytics.totalRuns}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 9, color: COLORS.textSecondary, fontWeight: '700' }}>CLEARS</Text>
                          <Text style={{ fontSize: 13, color: COLORS.textPrimary, fontWeight: '800' }}>{rewardAnalytics.masterClears}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 9, color: COLORS.primaryDark, fontWeight: '700' }}>REDEEM</Text>
                          <Text style={{ fontSize: 13, color: '#065f46', fontWeight: '800' }}>{rewardAnalytics.redeemedVouchers}</Text>
                        </View>
                        <View style={{ flex: 1.3 }}>
                          <Text style={{ fontSize: 9, color: COLORS.primaryDark, fontWeight: '700' }}>EXTRA SALES</Text>
                          <Text style={{ fontSize: 13, color: '#065f46', fontWeight: '800' }}>
                            ₹{Math.round(rewardAnalytics.extraRevenueTotal || 0)} ({rewardAnalytics.extraOrdersCount || 0})
                          </Text>
                        </View>
                      </View>
                    )}

                    <Text style={styles.fieldLabel}>FINAL STAGE CAP (2–50)</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                      <TouchableOpacity
                        onPress={() => handleMobileFinalStageChange(-1)}
                        style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 8, backgroundColor: '#f1f5f9' }}
                      >
                        <Text style={{ fontWeight: '800', fontSize: 16 }}>-</Text>
                      </TouchableOpacity>
                      <Text style={{ fontWeight: '800', fontSize: 14, color: '#0f172a' }}>
                        {gameFinalStage} Stages (Hard Stop)
                      </Text>
                      <TouchableOpacity
                        onPress={() => handleMobileFinalStageChange(1)}
                        style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 8, backgroundColor: '#f1f5f9' }}
                      >
                        <Text style={{ fontWeight: '800', fontSize: 16 }}>+</Text>
                      </TouchableOpacity>
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                      {[5, 8, 15, 25, 50].map(preset => (
                        <TouchableOpacity
                          key={preset}
                          onPress={() => setMobileFinalStageExact(preset)}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 5,
                            borderRadius: 7,
                            backgroundColor: gameFinalStage === preset ? '#0f172a' : '#f1f5f9',
                            borderWidth: 1,
                            borderColor: gameFinalStage === preset ? '#0f172a' : '#cbd5e1',
                          }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: '800', color: gameFinalStage === preset ? '#ffffff' : '#334155' }}>
                            {preset} Stages
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>

                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabel}>MIN ORDER (₹)</Text>
                        <TextInput
                          style={styles.input}
                          value={gameMinOrder}
                          onChangeText={setGameMinOrder}
                          keyboardType="numeric"
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabel}>LIVES (3-25)</Text>
                        <TextInput
                          style={styles.input}
                          value={gameMaxLives}
                          onChangeText={setGameMaxLives}
                          keyboardType="numeric"
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabel}>EXPIRY (1=TODAY)</Text>
                        <TextInput
                          style={styles.input}
                          value={gameExpiryDays}
                          onChangeText={setGameExpiryDays}
                          keyboardType="numeric"
                        />
                      </View>
                    </View>

                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabel}>RELOAD ORDER ₹ (0=OFF)</Text>
                        <TextInput
                          style={styles.input}
                          value={gameReloadMinOrder}
                          onChangeText={setGameReloadMinOrder}
                          keyboardType="numeric"
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabel}>+EXTRA LIVES</Text>
                        <TextInput
                          style={styles.input}
                          value={gameReloadLives}
                          onChangeText={setGameReloadLives}
                          keyboardType="numeric"
                        />
                      </View>
                    </View>

                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 10 }}>
                      <TouchableOpacity
                        onPress={() => setGameDifficulty(d => (d === 'hard' ? 'extreme' : 'hard'))}
                        style={{
                          flex: 1,
                          paddingVertical: 8,
                          paddingHorizontal: 10,
                          borderRadius: 8,
                          backgroundColor: gameDifficulty === 'extreme' ? '#fee2e2' : '#f1f5f9',
                          borderWidth: 1,
                          borderColor: gameDifficulty === 'extreme' ? '#ef4444' : '#cbd5e1',
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#0f172a', textAlign: 'center' }}>
                          Mode: {gameDifficulty === 'extreme' ? 'Extreme' : 'Hard'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => setGameSameTableRedeem(v => !v)}
                        style={{
                          flex: 1.3,
                          paddingVertical: 8,
                          paddingHorizontal: 10,
                          borderRadius: 8,
                          backgroundColor: gameSameTableRedeem ? '#dcfce7' : '#f1f5f9',
                          borderWidth: 1,
                          borderColor: gameSameTableRedeem ? '#16a34a' : '#cbd5e1',
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#0f172a', textAlign: 'center' }}>
                          {gameSameTableRedeem ? 'Redeem: Same Table Now' : 'Redeem: Next Order Only'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                      <Text style={[styles.fieldLabel, { marginBottom: 0 }]}>
                        STAGE REWARD VALUES ({gameFinalStage > 8 && !showAllMobileStages ? 'MILESTONES' : `1–${gameFinalStage}`})
                      </Text>
                      {gameFinalStage > 8 && (
                        <TouchableOpacity
                          onPress={() => setShowAllMobileStages(v => !v)}
                          style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: '#e2e8f0' }}
                        >
                          <Text style={{ fontSize: 10, fontWeight: '800', color: '#0f172a' }}>
                            {showAllMobileStages ? 'Milestones Only' : `Show All ${gameFinalStage}`}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingBottom: 4 }}>
                      <Text style={{ fontSize: 9, fontWeight: '800', color: '#64748b', width: 34 }}>STAGE</Text>
                      <Text style={{ fontSize: 9, fontWeight: '800', color: '#64748b', width: 38 }}>TYPE</Text>
                      <Text style={{ fontSize: 9, fontWeight: '800', color: '#64748b', flex: 1.3 }}>VALUE / DISH</Text>
                      <Text style={{ fontSize: 9, fontWeight: '800', color: '#64748b', flex: 1 }}>MIN BILL ₹</Text>
                    </View>
                    {(gameFinalStage > 8 && !showAllMobileStages
                      ? gameStages.filter(st => isMobileMilestoneStage(Number(st.stage), gameFinalStage))
                      : gameStages
                    ).map((st) => (
                      <View
                        key={st.stage}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          marginBottom: 8,
                          backgroundColor: st.stage === gameFinalStage ? '#ecfdf5' : COLORS.surfaceSecondary,
                          padding: 8,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: st.stage === gameFinalStage ? COLORS.primary : '#e2e8f0',
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '800', width: 34, color: st.stage === gameFinalStage ? COLORS.primaryDark : '#0f172a' }}>
                          S{st.stage}{st.stage === gameFinalStage ? '*' : ''}
                        </Text>
                        <TouchableOpacity
                          onPress={() => {
                            updateMobileStageByNumber(st.stage, item => {
                              const nextType = item.discount_type === 'flat' ? 'percentage' : item.discount_type === 'percentage' ? 'free_item' : 'flat';
                              if (nextType === 'free_item') {
                                const firstDish = rewardMenuItems[0];
                                const dishName = firstDish?.name || item.free_item_name || 'Special Dish';
                                const dishPrice = Math.max(0, Math.round(Number(firstDish?.price ?? item.free_item_price ?? 99)));
                                return {
                                  ...item,
                                  discount_type: 'free_item',
                                  free_item_id: firstDish?.id || null,
                                  free_item_name: dishName,
                                  free_item_price: dishPrice,
                                  discount_value: dishPrice,
                                  label: `Free ${dishName}`,
                                };
                              }
                              const safeVal = Math.max(1, Number(item.discount_value) || (nextType === 'flat' ? 20 : 10));
                              return {
                                ...item,
                                discount_type: nextType,
                                discount_value: safeVal,
                                free_item_id: null,
                                free_item_name: null,
                                free_item_price: 0,
                                label: nextType === 'flat' ? `₹${safeVal} OFF Next Order` : `${safeVal}% OFF Next Order`,
                              };
                            });
                          }}
                          style={{ paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, backgroundColor: st.discount_type === 'free_item' ? '#dcfce7' : '#e2e8f0' }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: '800', color: st.discount_type === 'free_item' ? '#166534' : '#0f172a' }}>
                            {st.discount_type === 'free_item' ? 'Free' : st.discount_type === 'flat' ? '₹' : '%'}
                          </Text>
                        </TouchableOpacity>
                        {st.discount_type === 'free_item' ? (
                          rewardMenuItems.length > 0 ? (
                            <TouchableOpacity
                              onPress={() => {
                                const curIdx = rewardMenuItems.findIndex(m => m.id === st.free_item_id);
                                const nextDish = rewardMenuItems[(curIdx + 1) % rewardMenuItems.length];
                                const dPrice = Math.max(0, Math.round(Number(nextDish?.price || 0)));
                                updateMobileStageByNumber(st.stage, item => ({
                                  ...item,
                                  free_item_id: nextDish.id,
                                  free_item_name: nextDish.name,
                                  free_item_price: dPrice,
                                  discount_value: dPrice,
                                  label: `Free ${nextDish.name}`,
                                }));
                              }}
                              style={{ flex: 1.5, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6, backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#86efac' }}
                            >
                              <Text numberOfLines={1} style={{ fontSize: 11, fontWeight: '700', color: '#065f46' }}>
                                {st.free_item_name || 'Tap to pick dish'}
                              </Text>
                            </TouchableOpacity>
                          ) : (
                            <TextInput
                              style={[styles.input, { flex: 1.5, marginBottom: 0, paddingVertical: 5 }]}
                              value={st.free_item_name || ''}
                              onChangeText={(txt) => {
                                updateMobileStageByNumber(st.stage, item => ({
                                  ...item,
                                  free_item_name: txt,
                                  label: txt.trim() ? `Free ${txt.trim()}` : 'Free Dish',
                                }));
                              }}
                              placeholder="Dish Name"
                            />
                          )
                        ) : (
                          <TextInput
                            style={[styles.input, { flex: 1, marginBottom: 0, paddingVertical: 5 }]}
                            value={String(st.discount_value ?? '')}
                            keyboardType="numeric"
                            onChangeText={(txt) => {
                              const clean = txt.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                              const val = clean === '' ? '' : Number(clean);
                              updateMobileStageByNumber(st.stage, item => ({
                                ...item,
                                discount_value: val,
                                label:
                                  val === ''
                                    ? item.label
                                    : item.discount_type === 'flat'
                                      ? `₹${val} OFF Next Order`
                                      : `${val}% OFF Next Order`,
                              }));
                            }}
                            placeholder="Val"
                          />
                        )}
                        <TextInput
                          style={[styles.input, { flex: 1, marginBottom: 0, paddingVertical: 5 }]}
                          value={String(st.min_order_amount ?? '')}
                          keyboardType="numeric"
                          onChangeText={(txt) => {
                            const clean = txt.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                            const minVal = clean === '' ? '' : Number(clean);
                            updateMobileStageByNumber(st.stage, item => ({ ...item, min_order_amount: minVal }));
                          }}
                          placeholder="Min ₹"
                        />
                      </View>
                    ))}
                  </View>
                )}

                {/* PROMO COUPONS (Offers & Discounts Parity) */}
                <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#e2e8f0' }}>
                  <Text style={styles.fieldLabel}>PROMO COUPONS ({mobileOffers.length})</Text>

                  <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
                    <TextInput
                      style={[styles.input, { flex: 1.3, marginBottom: 0, paddingVertical: 6 }]}
                      placeholder="Code (e.g. SAVE10)"
                      autoCapitalize="characters"
                      value={newCouponCode}
                      onChangeText={setNewCouponCode}
                    />
                    <TextInput
                      style={[styles.input, { flex: 0.9, marginBottom: 0, paddingVertical: 6 }]}
                      placeholder="Value"
                      keyboardType="numeric"
                      value={newCouponValue}
                      onChangeText={setNewCouponValue}
                    />
                    <TouchableOpacity
                      onPress={() => setNewCouponType(t => (t === 'percentage' ? 'flat' : 'percentage'))}
                      style={{ paddingHorizontal: 10, justifyContent: 'center', borderRadius: 8, backgroundColor: '#e2e8f0' }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#0f172a' }}>
                        {newCouponType === 'percentage' ? '%' : '₹'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={handleCreateMobileCoupon}
                      disabled={savingCoupon}
                      style={{ paddingHorizontal: 12, justifyContent: 'center', borderRadius: 8, backgroundColor: COLORS.primary }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#ffffff' }}>
                        {savingCoupon ? '...' : '+ Add'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {mobileOffers.map((offer) => (
                    <View
                      key={offer.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        backgroundColor: offer.is_active !== false ? '#f8fafc' : '#f1f5f9',
                        padding: 8,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: '#e2e8f0',
                        marginBottom: 6,
                      }}
                    >
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#0f172a' }}>
                          {offer.code} · {offer.discount_type === 'flat' ? `₹${offer.discount_value}` : `${offer.discount_value}%`} OFF
                        </Text>
                        <Text style={{ fontSize: 10, color: '#64748b' }} numberOfLines={1}>
                          {offer.title} {offer.is_active === false ? '· PAUSED' : '· ACTIVE'}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TouchableOpacity
                          onPress={() => handleToggleMobileCoupon(offer)}
                          style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: offer.is_active !== false ? '#ecfdf5' : '#e2e8f0' }}
                        >
                          <Text style={{ fontSize: 10, fontWeight: '800', color: offer.is_active !== false ? '#059669' : '#475569' }}>
                            {offer.is_active !== false ? 'ON' : 'OFF'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleDeleteMobileCoupon(offer)}
                          style={{ paddingHorizontal: 6, paddingVertical: 4, borderRadius: 6, backgroundColor: '#fee2e2' }}
                        >
                          <Ionicons name="trash-outline" size={14} color="#dc2626" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              </ScrollView>
            )}

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 14 }}>
              <TouchableOpacity onPress={() => setRewardModalVisible(false)} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveBtn}
                disabled={savingRewardConfig || loadingRewardConfig}
                onPress={handleSaveRewardConfig}
              >
                {savingRewardConfig ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.saveBtnText}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Thermal Printer Settings Modal */}
      <Modal
        visible={printerModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPrinterModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Thermal Printer Setup</Text>
            <Text style={styles.modalSub}>Set up Bluetooth / USB (RawBT) or Share printing.</Text>

            <Text style={styles.fieldLabel}>PRINT DRIVER MODE</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {[
                { id: 'rawbt', label: 'RawBT (Bluetooth/USB)' },
                { id: 'share', label: 'System Share' },
              ].map((opt) => (
                <TouchableOpacity
                  key={opt.id}
                  onPress={() => setPrinterMode(opt.id)}
                  style={{
                    flex: 1,
                    paddingVertical: 10,
                    paddingHorizontal: 8,
                    borderRadius: 10,
                    borderWidth: 1.5,
                    borderColor: printerMode === opt.id ? COLORS.primary : '#e2e8f0',
                    backgroundColor: printerMode === opt.id ? '#ecfdf5' : '#f8fafc',
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: printerMode === opt.id ? COLORS.primary : '#475569' }}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.fieldLabel}>PAPER ROLL WIDTH</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {['80mm', '58mm'].map((w) => (
                <TouchableOpacity
                  key={w}
                  onPress={() => setPrinterWidth(w)}
                  style={{
                    flex: 1,
                    paddingVertical: 10,
                    borderRadius: 10,
                    borderWidth: 1.5,
                    borderColor: printerWidth === w ? COLORS.primary : '#e2e8f0',
                    backgroundColor: printerWidth === w ? '#ecfdf5' : '#f8fafc',
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: printerWidth === w ? COLORS.primary : '#475569' }}>
                    {w}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              onPress={() => setPrinterAutoKot(!printerAutoKot)}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, paddingVertical: 8 }}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: '#0f172a', flex: 1 }}>Auto-Print KOT on Accept</Text>
              <Ionicons name={printerAutoKot ? 'checkbox' : 'square-outline'} size={22} color={printerAutoKot ? COLORS.primary : '#94a3b8'} />
            </TouchableOpacity>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 }}>
              <TouchableOpacity
                onPress={() => {
                  printMobileReceiptBill({
                    restaurantName: restaurantData?.name || 'CleverOps POS',
                    formattedOrderId: 'TEST-001',
                    tableLabel: `${printerWidth} Test`,
                    timestamp: new Date().toLocaleString(),
                    items: [{ name: 'Filter Coffee', quantity: 1, price: 60 }],
                    subtotal: 60,
                    gstAmount: 3,
                    grandTotal: 63,
                    paymentSummary: 'TEST OK',
                  });
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.primary }}>Test Print</Text>
              </TouchableOpacity>

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity onPress={() => setPrinterModalVisible(false)} style={styles.cancelBtn}>
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.saveBtn}
                  onPress={async () => {
                    await saveMobilePrinterConfig({ mode: printerMode, paperWidth: printerWidth, autoPrintKot: printerAutoKot });
                    setPrinterModalVisible(false);
                    Alert.alert('Saved', 'Mobile thermal printer configuration updated.');
                  }}
                >
                  <Text style={styles.saveBtnText}>Save</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </Modal>

      {/* Multi-Outlet Switcher Modal */}
      <Modal
        visible={outletModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setOutletModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Switch Active Branch</Text>
            <View style={{ gap: 8, maxHeight: 320 }}>
              {outlets.map((outlet) => {
                const isSelected = outlet.id === restaurantId;
                return (
                  <TouchableOpacity
                    key={outlet.id}
                    disabled={switchingOutlet}
                    onPress={async () => {
                      if (isSelected) {
                        setOutletModalVisible(false);
                        return;
                      }
                      setSwitchingOutlet(true);
                      try {
                        await setActiveOutletId(outlet.id);
                        const nextProfile = {
                          ...profile,
                          restaurant_id: outlet.id,
                          restaurant_name: outlet.name,
                          role: outlet.role || profile.role,
                        };
                        await AsyncStorage.setItem('@smartdine_auth_profile', JSON.stringify(nextProfile));
                        await AsyncStorage.setItem('@smartdine_restaurant_id', String(outlet.id));
                        const roleKey = String(nextProfile.role || 'owner').toLowerCase();
                        const routeMap = {
                          chef: 'KitchenApp',
                          head_chef: 'KitchenApp',
                          kitchen: 'KitchenApp',
                          kitchen_helper: 'KitchenApp',
                          waiter: 'WaiterApp',
                          captain: 'WaiterApp',
                          cashier: 'CashierApp',
                          rider: 'RiderApp',
                          delivery: 'RiderApp',
                          delivery_boy: 'RiderApp',
                          supervisor: 'SupervisorApp',
                          manager: 'OwnerWebApp',
                          owner: 'OwnerWebApp',
                          super_admin: 'SuperAdmin',
                        };
                        const targetScreen = routeMap[roleKey] || 'MainApp';
                        setOutletModalVisible(false);
                        navigation.reset({ index: 0, routes: [{ name: targetScreen, params: { profile: nextProfile } }] });
                      } catch (err) {
                        Alert.alert('Switch Failed', err?.message || 'Could not switch outlet');
                      } finally {
                        setSwitchingOutlet(false);
                      }
                    }}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: isSelected ? COLORS.primary : '#e2e8f0',
                      backgroundColor: isSelected ? '#ecfdf5' : '#f8fafc',
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>
                        {outlet.name} {outlet.is_headquarters ? '(HQ)' : ''}
                      </Text>
                      <Text style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                        {(outlet.branch_code || outlet.role || 'branch').toUpperCase()}
                      </Text>
                    </View>
                    {isSelected && <Ionicons name="checkmark-circle" size={20} color={COLORS.primary} />}
                  </TouchableOpacity>
                );
              })}
            </View>
            <TouchableOpacity
              onPress={() => setOutletModalVisible(false)}
              style={[styles.cancelBtn, { marginTop: 14, width: '100%', alignItems: 'center' }]}
            >
              <Text style={styles.cancelBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  scrollContent: {
    padding: 16,
    alignItems: 'center',
  },
  profileCard: {
    width: '100%',
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    elevation: 1,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 6,
  },
  avatarCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  avatarText: {
    color: '#ffffff',
    fontSize: 28,
    fontWeight: '700',
  },
  nameText: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0f172a',
  },
  emailText: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 2,
    fontFamily: 'monospace',
  },
  restaurantName: {
    fontSize: 13,
    color: COLORS.primary,
    fontWeight: '600',
    marginTop: 6,
  },
  badgeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  roleBadge: {
    backgroundColor: '#ecfdf5',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
  },
  roleBadgeText: {
    color: COLORS.primary,
    fontWeight: '700',
    fontSize: 11,
    letterSpacing: 0.5,
  },
  sectionCard: {
    width: '100%',
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  sectionTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#94a3b8',
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  menuIconBg: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#ecfdf5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuItemText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
  },
  menuItemSub: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 1,
  },
  signOutBtn: {
    width: '100%',
    backgroundColor: '#ffffff',
    paddingVertical: 14,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#fecaca',
    marginBottom: 20,
  },
  signOutBtnText: {
    fontSize: 15,
    color: '#ef4444',
    fontWeight: '700',
  },
  footerBrand: {
    fontSize: 12,
    color: '#94a3b8',
    marginBottom: 16,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0f172a',
  },
  modalSub: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 2,
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748b',
    letterSpacing: 0.5,
    marginBottom: 6,
    marginTop: 10,
  },
  input: {
    backgroundColor: '#f8fafc',
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0f172a',
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  cancelBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748b',
  },
  saveBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  saveBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#ffffff',
  },
});
