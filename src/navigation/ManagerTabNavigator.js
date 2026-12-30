import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { View, Text, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../lib/theme';

import DashboardScreen from '../screens/DashboardScreen';
import KitchenScreen from '../screens/KitchenScreen';
import WaiterOrdersScreen from '../screens/WaiterOrdersScreen';
import TableAssignmentScreen from '../screens/TableAssignmentScreen';
import StaffManagementScreen from '../screens/StaffManagementScreen';
import InventoryMobileScreen from '../screens/InventoryMobileScreen';
import MenuMobileScreen from '../screens/MenuMobileScreen';
import AccountScreen from '../screens/AccountScreen';
import OrdersScreen from '../screens/OrdersScreen';
import ReportsScreen from '../screens/ReportsScreen';
import DirectCustomerScreen from '../screens/DirectCustomerScreen';
import { withScreenErrorBoundary } from '../components/ScreenErrorBoundary';
import { usePendingOrdersCount } from '../lib/usePendingOrdersCount';

const SafeDashboardScreen = withScreenErrorBoundary(DashboardScreen, 'ManagerOverview');
const SafeKitchenScreen = withScreenErrorBoundary(KitchenScreen, 'ManagerKDS');
const SafeWaiterOrdersScreen = withScreenErrorBoundary(WaiterOrdersScreen, 'ManagerOrders');
const SafeOrdersScreen = withScreenErrorBoundary(OrdersScreen, 'ManagerAllOrders');
const SafeTableAssignmentScreen = withScreenErrorBoundary(TableAssignmentScreen, 'ManagerTableAssignment');
const SafeStaffManagementScreen = withScreenErrorBoundary(StaffManagementScreen, 'ManagerStaff');
const SafeInventoryMobileScreen = withScreenErrorBoundary(InventoryMobileScreen, 'ManagerInventory');
const SafeMenuMobileScreen = withScreenErrorBoundary(MenuMobileScreen, 'ManagerMenu');
const SafeReportsScreen = withScreenErrorBoundary(ReportsScreen, 'ManagerReports');
const SafeDirectCustomerScreen = withScreenErrorBoundary(DirectCustomerScreen, 'ManagerDirectCustomer');
const SafeAccountScreen = withScreenErrorBoundary(AccountScreen, 'ManagerAccount');

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function ManagerOrdersStack({ route }) {
  const profile = route?.params?.profile;
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="ManagerOrdersMain" component={SafeWaiterOrdersScreen} initialParams={{ profile }} />
      <Stack.Screen name="ManagerAllOrders" component={SafeOrdersScreen} initialParams={{ profile }} />
      <Stack.Screen name="TableAssignment" component={SafeTableAssignmentScreen} initialParams={{ profile }} />
    </Stack.Navigator>
  );
}

function ManagerOpsStack({ route }) {
  const profile = route?.params?.profile;
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="ManagerOpsDashboard" component={SafeDashboardScreen} initialParams={{ profile }} />
      <Stack.Screen name="MenuManagement" component={SafeMenuMobileScreen} initialParams={{ profile }} />
      <Stack.Screen name="TableAssignment" component={SafeTableAssignmentScreen} initialParams={{ profile }} />
      <Stack.Screen name="StaffManagement" component={SafeStaffManagementScreen} initialParams={{ profile }} />
      <Stack.Screen name="Inventory" component={SafeInventoryMobileScreen} initialParams={{ profile }} />
      <Stack.Screen name="InventoryMobile" component={SafeInventoryMobileScreen} initialParams={{ profile }} />
      <Stack.Screen name="Reports" component={SafeReportsScreen} initialParams={{ profile }} />
      <Stack.Screen name="DirectCustomer" component={SafeDirectCustomerScreen} initialParams={{ profile }} />
    </Stack.Navigator>
  );
}

export default function ManagerTabNavigator({ route }) {
  const profile = route?.params?.profile || {};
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
        name="ManagerOverview"
        component={ManagerOpsStack}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Overview',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="grid-outline" size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="ManagerKDS"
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
        name="ManagerLiveOrders"
        component={ManagerOrdersStack}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Live Orders',
          tabBarBadge: activeCount > 0 ? activeCount : undefined,
          tabBarBadgeStyle: badgeStyle,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="receipt-outline" size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="ManagerStaff"
        component={SafeStaffManagementScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: 'Staff Roster',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="people-outline" size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="ManagerAccount"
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
