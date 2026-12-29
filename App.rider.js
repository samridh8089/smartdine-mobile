import React, { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import RiderLoginScreen from './src/screens/RiderLoginScreen';
import RiderScreen from './src/screens/RiderScreen';
import ScreenErrorBoundary, { withScreenErrorBoundary } from './src/components/ScreenErrorBoundary';

const SafeRiderLoginScreen = withScreenErrorBoundary(RiderLoginScreen, 'RiderLogin');
const SafeRiderScreen = withScreenErrorBoundary(RiderScreen, 'RiderHome');

const Stack = createNativeStackNavigator();

export default function RiderApp() {
  const isCheckingRef = useRef(false);

  useEffect(() => {
    let mounted = true;

    async function checkAndApplyOtaUpdate() {
      if (__DEV__ || isCheckingRef.current || !Updates?.isEnabled) return;
      isCheckingRef.current = true;
      try {
        const result = await Updates.checkForUpdateAsync();
        if (result?.isAvailable) {
          const fetched = await Updates.fetchUpdateAsync();
          if (mounted && fetched?.isNew) {
            await Updates.reloadAsync();
          }
        }
      } catch {
        // Offline or dev runtime fallback: keep running current cached bundle
      } finally {
        isCheckingRef.current = false;
      }
    }

    checkAndApplyOtaUpdate();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        checkAndApplyOtaUpdate();
      }
    });

    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  return (
    <ScreenErrorBoundary name="RiderRootErrorBoundary">
      <NavigationContainer>
        <StatusBar style="dark" />
        <Stack.Navigator
          initialRouteName="RiderLogin"
          screenOptions={{
            headerShown: false,
            animation: 'slide_from_right',
          }}
        >
          <Stack.Screen name="RiderLogin" component={SafeRiderLoginScreen} />
          <Stack.Screen name="RiderHome" component={SafeRiderScreen} />
        </Stack.Navigator>
      </NavigationContainer>
    </ScreenErrorBoundary>
  );
}
