import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Image } from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import * as Updates from 'expo-updates';
import * as Notifications from 'expo-notifications';

import { supabase } from './src/lib/supabase';
import { errorHandler } from './src/shared/errors/errorHandler';
import { setupNotificationChannel, sendLocalNotification, registerForPushNotificationsAsync } from './src/lib/notifications';
import LoginScreen from './src/screens/LoginScreen';
import OwnerSignupScreen from './src/screens/OwnerSignupScreen';
import MainTabNavigator from './src/navigation/MainTabNavigator';
import ManagerTabNavigator from './src/navigation/ManagerTabNavigator';
import SupervisorTabNavigator from './src/navigation/SupervisorTabNavigator';
import KitchenTabNavigator from './src/navigation/KitchenTabNavigator';
import WaiterTabNavigator from './src/navigation/WaiterTabNavigator';
import CashierTabNavigator from './src/navigation/CashierTabNavigator';
import SuperAdminScreen from './src/screens/SuperAdminScreen';
import TableAssignmentScreen from './src/screens/TableAssignmentScreen';
import StaffManagementScreen from './src/screens/StaffManagementScreen';
import InventoryMobileScreen from './src/screens/InventoryMobileScreen';
import MenuMobileScreen from './src/screens/MenuMobileScreen';
import SubscriptionScreen from './src/screens/SubscriptionScreen';
import PaymentHistoryScreen from './src/screens/PaymentHistoryScreen';
import AttendanceMobileScreen from './src/screens/AttendanceMobileScreen';
import OwnerWebScreen from './src/screens/OwnerWebScreen';
import RiderScreen from './src/screens/RiderScreen';
import DirectCustomerScreen from './src/screens/DirectCustomerScreen';
import { getAssignedTableIdsForWaiter } from './src/lib/tableAssignments';
import { withScreenErrorBoundary } from './src/components/ScreenErrorBoundary';

const SafeLoginScreen = withScreenErrorBoundary(LoginScreen, 'Login');
const SafeOwnerSignupScreen = withScreenErrorBoundary(OwnerSignupScreen, 'OwnerSignup');
const SafeOwnerWebScreen = withScreenErrorBoundary(OwnerWebScreen, 'OwnerWebPortal');
const SafeMainTabNavigator = withScreenErrorBoundary(MainTabNavigator, 'OwnerPortal');
const SafeManagerTabNavigator = withScreenErrorBoundary(ManagerTabNavigator, 'ManagerPortal');
const SafeSupervisorTabNavigator = withScreenErrorBoundary(SupervisorTabNavigator, 'SupervisorPortal');
const SafeKitchenTabNavigator = withScreenErrorBoundary(KitchenTabNavigator, 'KitchenPortal');
const SafeWaiterTabNavigator = withScreenErrorBoundary(WaiterTabNavigator, 'WaiterPortal');
const SafeCashierTabNavigator = withScreenErrorBoundary(CashierTabNavigator, 'CashierPortal');
const SafeRiderScreen = withScreenErrorBoundary(RiderScreen, 'RiderPortal');
const SafeSuperAdminScreen = withScreenErrorBoundary(SuperAdminScreen, 'SuperAdmin');
const SafeTableAssignmentScreen = withScreenErrorBoundary(TableAssignmentScreen, 'TableAssignment');
const SafeStaffManagementScreen = withScreenErrorBoundary(StaffManagementScreen, 'StaffManagement');
const SafeInventoryMobileScreen = withScreenErrorBoundary(InventoryMobileScreen, 'InventoryMobile');
const SafeMenuMobileScreen = withScreenErrorBoundary(MenuMobileScreen, 'MenuMobile');
const SafeSubscriptionScreen = withScreenErrorBoundary(SubscriptionScreen, 'Subscription');
const SafePaymentHistoryScreen = withScreenErrorBoundary(PaymentHistoryScreen, 'PaymentHistory');
const SafeAttendanceMobileScreen = withScreenErrorBoundary(AttendanceMobileScreen, 'AttendanceMobile');
const SafeDirectCustomerScreen = withScreenErrorBoundary(DirectCustomerScreen, 'DirectCustomer');

// Lock font scaling app-wide to prevent zoom and distortion
if (Text.defaultProps == null) Text.defaultProps = {};
Text.defaultProps.allowFontScaling = false;
if (TextInput.defaultProps == null) TextInput.defaultProps = {};
TextInput.defaultProps.allowFontScaling = false;

export const navigationRef = createNavigationContainerRef();

const Stack = createNativeStackNavigator();

// ─── Error Boundary ───────────────────────────────────────────────────────────
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    errorHandler.logError('RootErrorBoundary', error, {
      componentStack: info?.componentStack ? String(info.componentStack).slice(0, 600) : undefined,
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={errStyles.container}>
          <Ionicons name="warning-outline" size={48} color="#ef4444" style={{ marginBottom: 16 }} />
          <Text style={errStyles.title}>Something went wrong</Text>
          <Text style={errStyles.msg}>{this.state.error?.message || 'Unknown error'}</Text>
          <TouchableOpacity
            style={errStyles.btn}
            onPress={() => this.setState({ hasError: false, error: null })}
          >
            <Text style={errStyles.btnText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

const errStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1e293b', justifyContent: 'center', alignItems: 'center', padding: 24 },
  title: { color: '#fff', fontSize: 22, fontWeight: '700', marginBottom: 8 },
  msg: { color: '#94a3b8', fontSize: 13, textAlign: 'center', marginBottom: 32, lineHeight: 20 },
  btn: { backgroundColor: '#059669', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 10 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});

// ─── OTA Splash Screen ────────────────────────────────────────────────────────
function OTASplash({ message }) {
  return (
    <View style={errStyles.container}>
      <Image source={require('./assets/icon.png')} style={{ width: 64, height: 64, resizeMode: 'contain', marginBottom: 16 }} />
      <Text style={errStyles.title}>CleverOps</Text>
      <Text style={errStyles.msg}>{message || 'Updating app...'}</Text>
      <ActivityIndicator color="#059669" size="large" />
    </View>
  );
}

// ─── Root App ─────────────────────────────────────────────────────────────────
export default function App() {
  const [otaChecking, setOtaChecking] = useState(false);
  const [otaMessage, setOtaMessage] = useState('Checking for updates...');
  const otaCheckingRef = useRef(false);
  const otaLastCheckRef = useRef(0);

  useEffect(() => {
    setOtaChecking(false);
    let mounted = true;
    const OTA_COOLDOWN_MS = 15 * 60 * 1000;

    async function syncOtaUpdateSilently(force = false) {
      if (__DEV__ || otaCheckingRef.current || !Updates?.isEnabled) return;
      const now = Date.now();
      if (!force && now - otaLastCheckRef.current < OTA_COOLDOWN_MS) return;

      otaCheckingRef.current = true;
      otaLastCheckRef.current = now;
      try {
        const result = await Updates.checkForUpdateAsync();
        if (mounted && result?.isAvailable) {
          await Updates.fetchUpdateAsync();
        }
      } catch {
        // Offline or dev runtime fallback: keep running current cached bundle
      } finally {
        otaCheckingRef.current = false;
      }
    }

    syncOtaUpdateSilently(true);
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncOtaUpdateSilently(false);
      }
    });

    return () => {
      mounted = false;
      appStateSub?.remove?.();
    };
  }, []);

  useEffect(() => {
    // 1. Keep startup non-blocking; OTA downloads silently above and activates on restart
    setOtaChecking(false);

    // 2. Safe setup of notification channels on app startup & token refresh listener
    let tokenSubscription = null;
    try {
      setupNotificationChannel()
        .then(async () => {
          try {
            const { data: { user } } = await supabase.auth.getUser();
            if (user?.id) {
              const { registerForPushNotificationsAsync } = await import('./src/lib/notifications');
              await registerForPushNotificationsAsync(user.id);
            }
          } catch (regErr) {
            console.log('[App] Initial push token registration warning:', regErr?.message);
          }
        })
        .catch(e => console.log('[App] Notification setup warning:', e?.message));

      if (typeof Notifications?.addPushTokenListener === 'function') {
        tokenSubscription = Notifications.addPushTokenListener(async ({ data: newToken }) => {
          try {
            const { data: { user } } = await supabase.auth.getUser();
            if (user?.id && newToken) {
              const { registerForPushNotificationsAsync } = await import('./src/lib/notifications');
              await registerForPushNotificationsAsync(user.id);
              console.log('[NotificationDiagnostics] Token auto-refreshed in database');
            }
          } catch (e) {
            console.log('[App] Token refresh handler error:', e?.message);
          }
        });
      }

      if (typeof Notifications?.addNotificationReceivedListener === 'function') {
        Notifications.addNotificationReceivedListener((notification) => {
          try {
            console.log('[App] Remote notification received:', notification?.request?.content?.title);
          } catch (e) {
            console.log('[App] Notification receive error:', e?.message);
          }
        });
      }
    } catch (e) {
      console.log('[App] Notification setup error:', e?.message);
    }

    // 3. Notification Tap Listener — Route based on user role / screen on tap
    let responseSubscription = null;
    try {
      if (typeof Notifications?.addNotificationResponseReceivedListener === 'function') {
        responseSubscription = Notifications.addNotificationResponseReceivedListener(async () => {
          if (navigationRef.isReady()) {
            try {
              const { data: { user } } = await supabase.auth.getUser();
              if (user) {
                const { data: p } = await supabase.from('profiles').select('id, role, restaurant_id, full_name, email').eq('id', user.id).maybeSingle();
                let effectiveRole = p?.role;
                if (p?.restaurant_id) {
                  const { data: r } = await supabase.from('restaurants').select('settings').eq('id', p.restaurant_id).maybeSingle();
                  const sMeta = r?.settings?.staff_metadata?.[user.id];
                  if (sMeta?.role) effectiveRole = sMeta.role;
                }
                if (effectiveRole === 'rider' || effectiveRole === 'delivery' || effectiveRole === 'delivery_boy') {
                  navigationRef.navigate('RiderApp', {
                    profile: { ...(p || {}), id: user.id, role: effectiveRole },
                  });
                  return;
                } else if (effectiveRole === 'waiter') {
                  navigationRef.navigate('WaiterApp');
                  return;
                } else if (effectiveRole === 'kitchen') {
                  navigationRef.navigate('KitchenApp');
                  return;
                } else if (effectiveRole === 'owner' || effectiveRole === 'manager' || effectiveRole === 'cashier') {
                  navigationRef.navigate('OwnerWebApp');
                  return;
                }
              }
            } catch (e) {
              console.log('[App] Role check on tap error:', e?.message);
            }
            navigationRef.navigate('KitchenApp');
          }
        });
      }
    } catch (e) {
      console.log('[App] Notification response listener error:', e?.message);
    }

    // 4. Global Realtime Listener for new orders & customer requests in background / lockscreen
    let globalChannel = null;
    async function setupGlobalRealtimeListener() {
      try {
        if (globalChannel) {
          try {
            await supabase.removeChannel(globalChannel);
          } catch (cleanErr) {
            console.log('[App Global] Channel cleanup warning:', cleanErr?.message);
          }
          globalChannel = null;
        }

        let p = null;
        let authUserId = null;
        try {
          const cachedRaw = await AsyncStorage.getItem('@smartdine_auth_profile');
          if (cachedRaw) p = JSON.parse(cachedRaw);
        } catch (_) {}

        authUserId = p?.id || null;

        if (!p?.restaurant_id || !authUserId) {
          const { data: { user } } = await supabase.auth.getUser();
          if (!user) return;
          authUserId = user.id;
          registerForPushNotificationsAsync(user.id).catch(e => console.log('[App] Push token startup registration:', e?.message));
          if (!p?.restaurant_id) {
            const { data: fetchedP } = await supabase
              .from('profiles')
              .select('id, restaurant_id, role, department')
              .eq('id', user.id)
              .maybeSingle();
            p = fetchedP;
          }
        } else {
          supabase.auth.getUser().then(({ data: { user } }) => {
            if (user?.id) registerForPushNotificationsAsync(user.id).catch(() => {});
          }).catch(() => {});
        }

        const restId = p?.restaurant_id;
        if (!restId) return;

        // Fetch assigned tables for waiter
        let assignedTables = [];
        if (p.role === 'waiter' && authUserId) {
          assignedTables = await getAssignedTableIdsForWaiter(restId, authUserId);
        }


        globalChannel = supabase
          .channel(`global-app-events-${restId}`)
          .on('postgres_changes', {
            event: 'INSERT', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restId}`,
          }, async (payload) => {
            console.log('[App Global] New order inserted:', payload.new?.id);
            const roleNorm = (p.role || '').toLowerCase().trim();
            const deptNorm = (p.department || '').toLowerCase().trim();
            const orderTableId = payload.new?.table_id;

            // Kitchen / Kitchen Supervisor / Owner / Manager
            if (
              ['kitchen', 'kds', 'kitchen_staff', 'owner', 'manager'].includes(roleNorm) ||
              (roleNorm === 'supervisor' && (deptNorm === 'kitchen' || !deptNorm))
            ) {
              const { startAlarm } = await import('./src/lib/alarmManager');
              startAlarm('new_order', '🔔 New Order Arrived!', 'A new order needs attention.');
            }

            // Waiters must NEVER ring on new food orders — only on Customer Call / Bill Request & Food Ready.
          })
          .on('postgres_changes', {
            event: 'UPDATE', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restId}`,
          }, async (payload) => {
            const nextStatus = String(payload?.new?.status || '').toLowerCase();
            if (nextStatus === 'accepted' || nextStatus === 'cancelled') {
              const { stopAlarm } = await import('./src/lib/alarmManager');
              stopAlarm('new_order');
            }
          })
          .on('postgres_changes', {
            event: 'INSERT', schema: 'public', table: 'customer_requests', filter: `restaurant_id=eq.${restId}`,
          }, async (payload) => {
            console.log('[App Global] New customer request inserted:', payload.new?.id);
            const reqTableId = payload.new?.table_id;
            const roleNorm = (p.role || '').toLowerCase().trim();
            const deptNorm = (p.department || '').toLowerCase().trim();

            const isAllowedWaiter = roleNorm === 'waiter' && (!reqTableId || assignedTables.length === 0 || assignedTables.includes(reqTableId));
            const isManagerOrOwner = ['owner', 'manager'].includes(roleNorm);
            const isWaiterSupervisor = roleNorm === 'supervisor' && (deptNorm === 'waiter' || !deptNorm);

            if (isAllowedWaiter || isManagerOrOwner || isWaiterSupervisor) {
              const { startAlarm } = await import('./src/lib/alarmManager');
              startAlarm('waiter_call', '🔔 Customer Call', 'A customer at a table needs assistance');
            }
          })
          .on('postgres_changes', {
            event: 'UPDATE', schema: 'public', table: 'customer_requests', filter: `restaurant_id=eq.${restId}`,
          }, async (payload) => {
            const nextStatus = String(payload?.new?.status || '').toLowerCase();
            if (nextStatus === 'accepted' || nextStatus === 'completed') {
              const { stopAlarm } = await import('./src/lib/alarmManager');
              stopAlarm('waiter_call');
            }
          })
          .on('postgres_changes', {
            event: 'UPDATE', schema: 'public', table: 'restaurants', filter: `id=eq.${restId}`,
          }, (payload) => {
            console.log('[App Global] Restaurant row updated in realtime:', payload.new?.id);
          })
          .subscribe();
      } catch (e) {
        console.log('[App Global] Listener error:', e?.message);
      }
    }
    setupGlobalRealtimeListener();

    // 5. Listen for sign-out to reset navigation (with offline & transient error protection)
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event) => {
      if (event === 'SIGNED_OUT') {
        // Check if user explicitly logged out or if this is a transient network/refresh hiccup
        const cachedRaw = await AsyncStorage.getItem('@smartdine_auth_profile').catch(() => null);
        if (!cachedRaw) {
          // Explicit logout - safely reset navigation
          if (globalChannel) {
            supabase.removeChannel(globalChannel);
            globalChannel = null;
          }
          try {
            if (navigationRef.isReady()) {
              const currentRoute = navigationRef.getCurrentRoute()?.name;
              if (currentRoute && currentRoute !== 'Login' && currentRoute !== 'OwnerSignup') {
                navigationRef.reset({ index: 0, routes: [{ name: 'Login', params: { skipSplash: true } }] });
              }
            }
          } catch (e) {
            console.log('[App] Nav reset error:', e?.message);
          }
        } else {
          console.log('[App] Transient SIGNED_OUT event ignored. Active profile preserved in memory & storage.');
          // Attempt silent session recovery
          try {
            await supabase.auth.refreshSession();
          } catch (_) {}
        }
      } else if (event === 'SIGNED_IN') {
        setupGlobalRealtimeListener();
        supabase.auth.getUser().then(async ({ data: { user } }) => {
          if (user?.id) {
            const { registerForPushNotificationsAsync } = await import('./src/lib/notifications');
            await registerForPushNotificationsAsync(user.id);
          }
        }).catch(() => {});
      }
    });

    return () => {
      tokenSubscription?.remove?.();
      responseSubscription?.remove?.();
      subscription?.unsubscribe?.();
      if (globalChannel) {
        supabase.removeChannel(globalChannel);
        globalChannel = null;
      }
    };
  }, []);

  // Show OTA splash until check is complete
  if (otaChecking) {
    return <OTASplash message={otaMessage} />;
  }

  return (
    <ErrorBoundary>
      <StatusBar style="auto" />
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator
          initialRouteName="Login"
          screenOptions={{ headerShown: false, animation: 'none' }}
        >
          {/* Auth */}
          <Stack.Screen name="Login" component={SafeLoginScreen} />
          <Stack.Screen name="OwnerSignup" component={SafeOwnerSignupScreen} />

          {/* Owner Portal (Responsive Web Dashboard) */}
          <Stack.Screen name="OwnerWebApp" component={SafeOwnerWebScreen} />
          <Stack.Screen name="MainApp" component={SafeMainTabNavigator} />

          {/* Manager Portal */}
          <Stack.Screen name="ManagerApp" component={SafeManagerTabNavigator} />

          {/* Supervisor Portal */}
          <Stack.Screen name="SupervisorApp" component={SafeSupervisorTabNavigator} />

          {/* Kitchen Staff Portal */}
          <Stack.Screen name="KitchenApp" component={SafeKitchenTabNavigator} />

          {/* Waiter Portal */}
          <Stack.Screen name="WaiterApp" component={SafeWaiterTabNavigator} />

          {/* Cashier Portal */}
          <Stack.Screen name="CashierApp" component={SafeCashierTabNavigator} />
          <Stack.Screen name="RiderApp" component={SafeRiderScreen} />

          {/* Super Admin Portal */}
          <Stack.Screen name="SuperAdmin" component={SafeSuperAdminScreen} />

          {/* Shared Operational Screens */}
          <Stack.Screen name="TableAssignment" component={SafeTableAssignmentScreen} />
          <Stack.Screen name="StaffManagement" component={SafeStaffManagementScreen} />
          <Stack.Screen name="Inventory" component={SafeInventoryMobileScreen} />
          <Stack.Screen name="InventoryMobile" component={SafeInventoryMobileScreen} />
          <Stack.Screen name="MenuManagement" component={SafeMenuMobileScreen} />
          <Stack.Screen name="Subscription" component={SafeSubscriptionScreen} />
          <Stack.Screen name="PaymentHistory" component={SafePaymentHistoryScreen} />
          <Stack.Screen name="AttendanceMobile" component={SafeAttendanceMobileScreen} />
          <Stack.Screen name="DirectCustomer" component={SafeDirectCustomerScreen} />
        </Stack.Navigator>
      </NavigationContainer>
    </ErrorBoundary>
  );
}
