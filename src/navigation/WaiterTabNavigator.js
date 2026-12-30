import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import WaiterOrdersScreen from '../screens/WaiterOrdersScreen';
import WaiterCallsScreen from '../screens/WaiterCallsScreen';
import WaiterPunchScreen from '../screens/WaiterPunchScreen';
import AttendanceMobileScreen from '../screens/AttendanceMobileScreen';
import AccountScreen from '../screens/AccountScreen';
import { COLORS, FONTS } from '../lib/theme';
import { withScreenErrorBoundary } from '../components/ScreenErrorBoundary';
import { usePendingOrdersCount } from '../lib/usePendingOrdersCount';

const SafeWaiterOrdersScreen = withScreenErrorBoundary(WaiterOrdersScreen, 'WaiterDelivery');
const SafeWaiterCallsScreen = withScreenErrorBoundary(WaiterCallsScreen, 'WaiterCalls');
const SafeWaiterPunchScreen = withScreenErrorBoundary(WaiterPunchScreen, 'WaiterPunch');
const SafeAttendanceMobileScreen = withScreenErrorBoundary(AttendanceMobileScreen, 'WaiterAttendance');
const SafeAccountScreen = withScreenErrorBoundary(AccountScreen, 'WaiterAccount');

const Tab = createBottomTabNavigator();

export default function WaiterTabNavigator({ route }) {
  const profile = route?.params?.profile ?? {};
  const { newCount, activeCount } = usePendingOrdersCount(profile?.restaurant_id);
  const badgeStyle = { backgroundColor: newCount > 0 ? '#e11d48' : '#059669', color: '#ffffff', fontSize: 10, fontWeight: '800' };
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, Platform.OS === 'android' ? 14 : 0);

  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: COLORS.primary || '#059669',
        tabBarInactiveTintColor: '#94a3b8',
        tabBarStyle: {
          backgroundColor: '#ffffff',
          borderTopColor: '#e2e8f0',
          borderTopWidth: 1,
          height: (Platform.OS === 'ios' ? 60 : 64) + bottomInset,
          paddingBottom: bottomInset + (Platform.OS === 'ios' ? 0 : 6),
          paddingTop: 6,
          elevation: 16,
          shadowColor: '#000',
          shadowOpacity: 0.06,
          shadowRadius: 8,
        },
        tabBarLabelStyle: { ...FONTS.semiBold, fontSize: 10 },
      }}
    >
      <Tab.Screen
        name="Delivery"
        component={SafeWaiterOrdersScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Delivery',
          tabBarBadge: activeCount > 0 ? activeCount : undefined,
          tabBarBadgeStyle: badgeStyle,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="bicycle-outline" size={24} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Calls"
        component={SafeWaiterCallsScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Calls',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="notifications-outline" size={22} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Punch"
        component={SafeWaiterPunchScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Punch Order',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="add-circle-outline" size={24} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Attendance"
        component={SafeAttendanceMobileScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Attendance',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="camera-outline" size={22} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Account"
        component={SafeAccountScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Account',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person-outline" size={22} color={color} />
          ),
        }}
      />
    </Tab.Navigator>
  );
}
