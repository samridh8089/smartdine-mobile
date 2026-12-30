import React, { useEffect, useRef } from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Animated, Platform, View } from 'react-native';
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

function BlinkingTabIcon({ name, size, color, activeBlink, dotColor }) {
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!activeBlink) {
      pulse.setValue(1);
      return;
    }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.25, duration: 480, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 480, useNativeDriver: true }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [activeBlink, pulse]);

  return (
    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={name} size={size} color={activeBlink ? dotColor : color} />
      {activeBlink && (
        <Animated.View
          style={{
            position: 'absolute',
            top: -3,
            left: -5,
            width: 9,
            height: 9,
            borderRadius: 5,
            backgroundColor: dotColor,
            opacity: pulse,
          }}
        />
      )}
    </View>
  );
}

export default function WaiterTabNavigator({ route }) {
  const profile = route?.params?.profile ?? {};
  // Waiters must ONLY see Food Ready count on Delivery (emerald) and Guest Call count on Calls (red) — never new orders!
  const { readyCount, pendingCallsCount } = usePendingOrdersCount(profile?.restaurant_id);
  const readyBadgeStyle = { backgroundColor: '#059669', color: '#ffffff', fontSize: 10, fontWeight: '800' };
  const callBadgeStyle = { backgroundColor: '#e11d48', color: '#ffffff', fontSize: 10, fontWeight: '800' };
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
          tabBarLabel: readyCount > 0 ? `Ready (${readyCount})` : 'Delivery',
          tabBarBadge: readyCount > 0 ? readyCount : undefined,
          tabBarBadgeStyle: readyBadgeStyle,
          tabBarIcon: ({ color }) => (
            <BlinkingTabIcon
              name="bicycle-outline"
              size={24}
              color={color}
              activeBlink={readyCount > 0}
              dotColor="#059669"
            />
          ),
        }}
      />
      <Tab.Screen
        name="Calls"
        component={SafeWaiterCallsScreen}
        initialParams={{ profile }}
        options={{
          tabBarLabel: pendingCallsCount > 0 ? `Calls (${pendingCallsCount})` : 'Calls',
          tabBarBadge: pendingCallsCount > 0 ? pendingCallsCount : undefined,
          tabBarBadgeStyle: callBadgeStyle,
          tabBarIcon: ({ color }) => (
            <BlinkingTabIcon
              name="notifications-outline"
              size={22}
              color={color}
              activeBlink={pendingCallsCount > 0}
              dotColor="#e11d48"
            />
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
