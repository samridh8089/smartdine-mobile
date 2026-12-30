import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { View, Text, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../lib/theme';

import KitchenScreen from '../screens/KitchenScreen';
import MenuMobileScreen from '../screens/MenuMobileScreen';
import WaiterOrdersScreen from '../screens/WaiterOrdersScreen';
import WaiterCallsScreen from '../screens/WaiterCallsScreen';
import TableAssignmentScreen from '../screens/TableAssignmentScreen';
import InventoryMobileScreen from '../screens/InventoryMobileScreen';
import AccountScreen from '../screens/AccountScreen';
import { withScreenErrorBoundary } from '../components/ScreenErrorBoundary';
import { usePendingOrdersCount } from '../lib/usePendingOrdersCount';

const SafeKitchenScreen = withScreenErrorBoundary(KitchenScreen, 'SupervisorKDS');
const SafeMenuMobileScreen = withScreenErrorBoundary(MenuMobileScreen, 'SupervisorMenu');
const SafeWaiterOrdersScreen = withScreenErrorBoundary(WaiterOrdersScreen, 'SupervisorOrders');
const SafeWaiterCallsScreen = withScreenErrorBoundary(WaiterCallsScreen, 'SupervisorCalls');
const SafeTableAssignmentScreen = withScreenErrorBoundary(TableAssignmentScreen, 'SupervisorTableAssignment');
const SafeInventoryMobileScreen = withScreenErrorBoundary(InventoryMobileScreen, 'SupervisorInventory');
const SafeAccountScreen = withScreenErrorBoundary(AccountScreen, 'SupervisorAccount');

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function WaiterSupervisorStack({ route }) {
  const profile = route?.params?.profile;
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="WaiterCallsMain" component={SafeWaiterCallsScreen} initialParams={{ profile }} />
      <Stack.Screen name="TableAssignment" component={SafeTableAssignmentScreen} initialParams={{ profile }} />
    </Stack.Navigator>
  );
}

export default function SupervisorTabNavigator({ route }) {
  const profile = route?.params?.profile || {};
  const { newCount, activeCount } = usePendingOrdersCount(profile?.restaurant_id);
  const badgeStyle = { backgroundColor: newCount > 0 ? '#e11d48' : '#059669', color: '#ffffff', fontSize: 10, fontWeight: '800' };
  const department = (profile.department || '').toLowerCase().trim();

  // If department is Kitchen Supervisor
  if (department === 'kitchen') {
    return (
      <Tab.Navigator
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: COLORS.primary,
          tabBarInactiveTintColor: '#94a3b8',
          tabBarStyle: {
            backgroundColor: '#ffffff',
            borderTopColor: '#f1f5f9',
            height: Platform.OS === 'ios' ? 88 : 64,
            paddingBottom: Platform.OS === 'ios' ? 28 : 10,
            paddingTop: 8,
          },
          tabBarLabelStyle: {
            fontSize: 10,
            fontWeight: '700',
          },
        }}
      >
        <Tab.Screen
          name="SupervisorKDS"
          component={SafeKitchenScreen}
          initialParams={{ profile }}
          options={{
            tabBarLabel: 'Kitchen KDS',
            tabBarBadge: activeCount > 0 ? activeCount : undefined,
            tabBarBadgeStyle: badgeStyle,
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="flame-outline" size={size} color={color} />
            ),
          }}
        />
        <Tab.Screen
          name="SupervisorMenu"
          component={SafeMenuMobileScreen}
          initialParams={{ profile }}
          options={{
            tabBarLabel: 'Menu',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="book-outline" size={size} color={color} />
            ),
          }}
        />
        <Tab.Screen
          name="SupervisorInventory"
          component={SafeInventoryMobileScreen}
          initialParams={{ profile }}
          options={{
            tabBarLabel: 'Inventory',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="cube-outline" size={size} color={color} />
            ),
          }}
        />
        <Tab.Screen
          name="SupervisorAccount"
          component={SafeAccountScreen}
          initialParams={{ profile }}
          options={{
            tabBarLabel: 'Account',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="person-outline" size={size} color={color} />
            ),
          }}
        />
      </Tab.Navigator>
    );
  }

  // If department is Waiter Supervisor (or default)
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: '#94a3b8',
        tabBarStyle: {
          backgroundColor: '#ffffff',
          borderTopColor: '#f1f5f9',
          height: Platform.OS === 'ios' ? 88 : 64,
          paddingBottom: Platform.OS === 'ios' ? 28 : 10,
          paddingTop: 8,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
        },
      }}
    >
      <Tab.Screen
        name="SupervisorCalls"
        component={WaiterSupervisorStack}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Calls & Tables',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="notifications-outline" size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="SupervisorOrders"
        component={SafeWaiterOrdersScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Live Orders',
          tabBarBadge: activeCount > 0 ? activeCount : undefined,
          tabBarBadgeStyle: badgeStyle,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="restaurant-outline" size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="SupervisorAssignments"
        component={SafeTableAssignmentScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Table Roster',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="grid-outline" size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="SupervisorAccount"
        component={SafeAccountScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Account',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person-outline" size={size} color={color} />
          ),
        }}
      />
    </Tab.Navigator>
  );
}
