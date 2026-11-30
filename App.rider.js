import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import RiderLoginScreen from './src/screens/RiderLoginScreen';
import RiderScreen from './src/screens/RiderScreen';

const Stack = createNativeStackNavigator();

export default function RiderApp() {
  return (
    <NavigationContainer>
      <StatusBar style="dark" />
      <Stack.Navigator
        initialRouteName="RiderLogin"
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="RiderLogin" component={RiderLoginScreen} />
        <Stack.Screen name="RiderHome" component={RiderScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
