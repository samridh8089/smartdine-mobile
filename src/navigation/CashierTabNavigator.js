import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import CashierScreen from '../screens/CashierScreen';
import WaiterPunchScreen from '../screens/WaiterPunchScreen';
import AccountScreen from '../screens/AccountScreen';
import { COLORS, FONTS } from '../lib/theme';
import { withScreenErrorBoundary } from '../components/ScreenErrorBoundary';
import { usePendingOrdersCount } from '../lib/usePendingOrdersCount';

const SafeCashierScreen = withScreenErrorBoundary(CashierScreen, 'CashierOrdersPay');
const SafeWaiterPunchScreen = withScreenErrorBoundary(WaiterPunchScreen, 'CashierPunch');
const SafeAccountScreen = withScreenErrorBoundary(AccountScreen, 'CashierAccount');

const Tab = createBottomTabNavigator();

export default function CashierTabNavigator({ route }) {
  const profile = route?.params?.profile ?? {};
  const { newCount, activeCount } = usePendingOrdersCount(profile?.restaurant_id);
  const badgeStyle = { backgroundColor: newCount > 0 ? '#e11d48' : '#059669', color: '#ffffff', fontSize: 10, fontWeight: '800' };

  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: '#94a3b8',
        tabBarStyle: {
          backgroundColor: '#ffffff',
          borderTopColor: '#f1f5f9',
          borderTopWidth: 1,
          height: 64,
          paddingBottom: 8,
          paddingTop: 6,
          elevation: 12,
        },
        tabBarLabelStyle: { ...FONTS.semiBold, fontSize: 11 },
      }}
    >
      <Tab.Screen
        name="OrdersPay"
        component={SafeCashierScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Orders & Pay',
          tabBarBadge: activeCount > 0 ? activeCount : undefined,
          tabBarBadgeStyle: badgeStyle,
          tabBarIcon: ({ focused, color }) => (
            <Ionicons name={focused ? 'cash' : 'cash-outline'} size={24} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Punch"
        component={SafeWaiterPunchScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Punch Order',
          tabBarIcon: ({ focused, color }) => (
            <Ionicons name={focused ? 'add-circle' : 'add-circle-outline'} size={24} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Account"
        component={SafeAccountScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Account',
          tabBarIcon: ({ focused, color }) => (
            <Ionicons name={focused ? 'person' : 'person-outline'} size={22} color={color} />
          ),
        }}
      />
    </Tab.Navigator>
  );
}
