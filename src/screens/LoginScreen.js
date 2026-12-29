import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, TextInput, TouchableOpacity,
  ActivityIndicator, KeyboardAvoidingView, Platform,
  Animated, StatusBar, ScrollView, TouchableWithoutFeedback, Keyboard, Alert, Image, Modal, Vibration, Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/theme';
import { registerForPushNotificationsAsync } from '../lib/notifications';
import BambooPandaHeader, { PandaPointingPaw } from '../components/BambooPandaHeader';
import * as Updates from 'expo-updates';

export default function LoginScreen({ navigation, route }) {
  const skipSplash = route?.params?.skipSplash === true;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(!skipSplash);
  const [errorMsg, setErrorMsg] = useState('');
  const [focusField, setFocusField] = useState('idle');
  const [signedIn, setSignedIn] = useState(false);

  // Forgot password modal state
  const [forgotModalVisible, setForgotModalVisible] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);

  // Unverified staff state & resend
  const [unverifiedEmail, setUnverifiedEmail] = useState('');
  const [resendingVerification, setResendingVerification] = useState(false);

  const fadeAnim = useState(new Animated.Value(1))[0];
  const slideAnim = useState(new Animated.Value(0))[0];

  const handleResendVerificationEmail = async () => {
    const target = (unverifiedEmail || email).trim().toLowerCase();
    if (!target || !target.includes('@')) {
      Alert.alert('Invalid Email', 'Please enter a valid email address.');
      return;
    }
    setResendingVerification(true);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: target,
      });
      if (error) throw error;
      Alert.alert(
        'Verification Email Sent',
        `A new verification link has been sent to ${target}. Please check your inbox and verify your email to log in.`
      );
    } catch (e) {
      Alert.alert('Resend Failed', e?.message || 'Could not resend verification email.');
    } finally {
      setResendingVerification(false);
    }
  };

  useEffect(() => {
    checkExistingSession();
  }, []);

  function animateIn() {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 500, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 500, useNativeDriver: true }),
    ]).start();
  }

  async function checkExistingSession() {
    try {
      // 1. Check active Supabase session first (<15ms local AsyncStorage lookup)
      const { data: { session } } = await supabase.auth.getSession();

      if (!session?.user?.id) {
        // No active session — purge stale cached profile so we don't route to an unauthenticated screen
        await AsyncStorage.removeItem('@smartdine_auth_profile').catch(() => {});
        setCheckingSession(false);
        animateIn();
        return;
      }

      // 2. Always verify live server profile active status before routing cached session
      await fetchProfileAndNavigate(session.user.id, session);
      return;
    } catch (e) {
      console.log('[LoginScreen] session check error:', e?.message);
      // Offline-only fallback if cached active profile matches authenticated user
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const cachedProfileRaw = await AsyncStorage.getItem('@smartdine_auth_profile');
        if (session?.user?.id && cachedProfileRaw) {
          const cachedProfile = JSON.parse(cachedProfileRaw);
          if (
            cachedProfile?.id === session.user.id &&
            cachedProfile?.role &&
            cachedProfile?.is_active !== false
          ) {
            navigateByRole(cachedProfile.role, cachedProfile, session);
            return;
          }
        }
      } catch (_) {}
    }
    setCheckingSession(false);
    animateIn();
  }

  async function fetchProfileAndNavigate(userId, session = null) {
    try {
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('*, restaurants(name, settings)')
        .eq('id', userId)
        .maybeSingle();

      if (error || !profile || !profile.role) {
        console.log('[LoginScreen] Missing or unverified profile role:', error?.message);
        setCheckingSession(false);
        setErrorMsg('Your account role could not be verified. Please contact your administrator.');
        animateIn();
        return;
      }

      // Staff active check - only deactivate if explicitly marked false
      const isOwnerOrSuper = profile.role === 'owner' || profile.role === 'super_admin';
      const staffMeta = profile.restaurants?.settings?.staff_metadata || {};
      const metaActive = staffMeta[userId]?.is_active;

      // Only block if explicitly deactivated (false, not undefined)
      if (!isOwnerOrSuper && (profile.is_active === false || metaActive === false)) {
        await AsyncStorage.removeItem('@smartdine_auth_profile').catch(() => {});
        await supabase.auth.signOut().catch(() => {});
        setCheckingSession(false);
        const deactMsg = 'Your staff account has been deactivated. Please contact your manager or administrator.';
        setErrorMsg(deactMsg);
        Alert.alert('Account Deactivated', deactMsg);
        animateIn();
        return;
      }

      if (profile.restaurants?.name && !profile.restaurant_name) {
        profile.restaurant_name = profile.restaurants.name;
      }

      // Resolve role and department from restaurant staff_metadata (canonical source for staff operational roles)
      if (staffMeta[userId]?.role) {
        profile.role = staffMeta[userId].role;
      } else if (staffMeta[userId]?.department === 'delivery') {
        profile.role = 'rider';
      }
      if (staffMeta[userId]?.full_name) {
        profile.full_name = staffMeta[userId].full_name;
      }
      if (!profile.department && staffMeta[userId]?.department) {
        profile.department = staffMeta[userId].department;
      }

      setTimeout(() => {
        registerForPushNotificationsAsync(userId).catch(() => {});
      }, 500);

      navigateByRole(profile.role, profile, session);
    } catch (e) {
      console.log('[LoginScreen] profile fetch error:', e?.message);
      setCheckingSession(false);
      const err = 'Your account role could not be verified. Please contact your administrator.';
      setErrorMsg(err);
      Alert.alert('Access Denied', err);
      animateIn();
    }
  }

  function navigateByRole(role, profile, session = null) {
    if (profile?.id && role) {
      AsyncStorage.setItem('@smartdine_auth_profile', JSON.stringify(profile)).catch(() => {});
    }
    const normalizedRole = (role || '').toLowerCase().trim();
    switch (normalizedRole) {
      case 'kitchen':
      case 'kds':
      case 'kitchen_staff':
      case 'head_chef':
      case 'chef':
      case 'kitchen_helper':
        navigation.replace('KitchenApp', { profile });
        break;
      case 'waiter':
      case 'captain':
        navigation.replace('WaiterApp', { profile });
        break;
      case 'cashier':
        navigation.replace('CashierApp', { profile });
        break;
      case 'rider':
      case 'delivery':
      case 'delivery_boy':
        navigation.replace('RiderApp', { profile });
        break;
      case 'supervisor':
        navigation.replace('SupervisorApp', { profile });
        break;
      case 'manager':
        navigation.replace('OwnerWebApp', { profile, sessionJson: session ? JSON.stringify(session) : undefined });
        break;
      case 'super_admin':
        navigation.replace('SuperAdmin', { profile });
        break;
      case 'owner':
        navigation.replace('OwnerWebApp', { profile, sessionJson: session ? JSON.stringify(session) : undefined });
        break;
      default:
        setCheckingSession(false);
        setErrorMsg('Your account role could not be verified. Please contact your administrator.');
        Alert.alert('Role Unassigned', 'Your account role could not be verified. Please contact your administrator.');
        animateIn();
        break;
    }
  }

  async function handleLogin() {
    Keyboard.dismiss();
    setErrorMsg('');

    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password;

    if (!cleanEmail) {
      setErrorMsg('Please enter your email address.');
      Alert.alert('Missing Email', 'Please enter your email address.');
      return;
    }
    if (!cleanPassword) {
      setErrorMsg('Please enter your password.');
      Alert.alert('Missing Password', 'Please enter your password.');
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: cleanPassword,
      });

      if (error) {
        const readableMsg = (error.message && (error.message.includes('Invalid login credentials') || error.message.includes('invalid_grant')))
          ? 'Incorrect email or password. Please verify your credentials and try again.'
          : (error.message || 'Invalid email or password. Please try again.');
        setErrorMsg(readableMsg);
        Alert.alert('Login Failed', readableMsg);
        return;
      }

      if (data?.user) {
        setSignedIn(true);
        setFocusField('idle');
        await fetchProfileAndNavigate(data.user.id, data.session);
      } else {
        const failMsg = 'Login failed. Please try again.';
        setErrorMsg(failMsg);
        Alert.alert('Login Failed', failMsg);
      }
    } catch (e) {
      const netMsg = e?.message || 'Network error. Check your internet connection.';
      setErrorMsg(netMsg);
      Alert.alert('Login Error', netMsg);
    } finally {
      setLoading(false);
    }
  }

  async function handleSendResetPassword() {
    const clean = forgotEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      Alert.alert('Invalid Email', 'Please enter a valid email address.');
      return;
    }
    setForgotLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(clean, {
        redirectTo: 'https://www.cleverops.in/auth/callback?next=/reset-password'
      });
      if (error) throw error;
      Alert.alert(
        'Reset Instructions Sent',
        `If an account is associated with ${clean}, password reset instructions have been sent to your email.`
      );
      setForgotModalVisible(false);
      setForgotEmail('');
    } catch (e) {
      Alert.alert('Password Reset Failed', e?.message || 'Failed to send password reset email.');
    } finally {
      setForgotLoading(false);
    }
  }

  if (checkingSession) {
    return (
      <View style={styles.splashContainer}>
        <StatusBar barStyle="dark-content" backgroundColor="#f8fafc" />
        <View style={styles.splashLogoCircle}>
          <Image source={require('../../assets/logo.png')} style={{ width: 56, height: 56, resizeMode: 'contain' }} />
        </View>
        <Text style={styles.splashTitle}>CleverOps</Text>
        <Text style={styles.splashSubtitle}>Smart Restaurant Operations</Text>
        <ActivityIndicator color="#059669" size="large" style={{ marginTop: 24 }} />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#d1fae5" />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, backgroundColor: '#f8fafc' }}
      >
        <TouchableWithoutFeedback onPress={() => { Keyboard.dismiss(); setFocusField('idle'); }}>
          <ScrollView
            contentContainerStyle={styles.scrollInner}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
          >
            {/* Bamboo Panda Brand Header */}
            <BambooPandaHeader
              focusField={focusField}
              showPassword={showPassword}
              signedIn={signedIn}
              hasError={Boolean(errorMsg)}
              emailLength={email.length}
              passwordLength={password.length}
            />

            {/* Login Card */}
            <Animated.View
              style={[
                styles.card,
                {
                  opacity: fadeAnim,
                  transform: [{ translateY: slideAnim }],
                },
              ]}
            >
              <Text style={styles.cardTitle}>Sign In</Text>

              {/* Error Message */}
              {!!errorMsg && (
                <View style={styles.errorBox}>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                    <Ionicons name="alert-circle-outline" size={18} color="#dc2626" style={{ marginRight: 8, marginTop: 2 }} />
                    <Text style={[styles.errorText, { flex: 1 }]}>{errorMsg}</Text>
                  </View>
                  {!!unverifiedEmail && (
                    <TouchableOpacity
                      style={{
                        marginTop: 10,
                        backgroundColor: '#dc2626',
                        paddingVertical: 8,
                        paddingHorizontal: 14,
                        borderRadius: 8,
                        alignItems: 'center',
                        flexDirection: 'row',
                        justifyContent: 'center',
                        gap: 6
                      }}
                      onPress={handleResendVerificationEmail}
                      disabled={resendingVerification}
                    >
                      {resendingVerification ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                      ) : (
                        <>
                          <Ionicons name="mail-outline" size={15} color="#ffffff" />
                          <Text style={{ color: '#ffffff', fontSize: 12, fontWeight: '700' }}>Resend Verification Email</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {/* Email & Password Fields with Reaching Panda Paw */}
              <View style={{ position: 'relative' }}>
                <PandaPointingPaw
                  visible={!signedIn && !errorMsg && focusField !== 'password' && (!email.trim() || !password)}
                  target={!email.trim() ? 'email' : 'password'}
                  emailTop={-8}
                  passwordTop={78}
                />

                {/* Email Field */}
                <View style={styles.inputContainer}>
                  <Text style={styles.inputLabel}>EMAIL ADDRESS</Text>
                  <View style={styles.inputWrapper}>
                    <Ionicons name="mail-outline" size={20} color="#94a3b8" style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      placeholder="staff@restaurant.com"
                      placeholderTextColor="#94a3b8"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      value={email}
                      onFocus={() => setFocusField('email')}
                      onBlur={() => setFocusField((prev) => (prev === 'email' ? 'idle' : prev))}
                      onChangeText={(t) => { setEmail(t); setErrorMsg(''); setUnverifiedEmail(''); setSignedIn(false); }}
                      returnKeyType="next"
                      editable={!loading}
                    />
                  </View>
                </View>

                {/* Password Field */}
                <View style={styles.inputContainer}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <Text style={styles.inputLabel}>PASSWORD</Text>
                    <TouchableOpacity onPress={() => { setForgotEmail(email); setForgotModalVisible(true); }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: COLORS.primary }}>Forgot Password?</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={[styles.inputWrapper, !!errorMsg && { borderColor: '#ef4444', borderWidth: 1.5 }]}>
                    <Ionicons name="lock-closed-outline" size={20} color={errorMsg ? '#ef4444' : '#94a3b8'} style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      placeholder="••••••••"
                      placeholderTextColor="#94a3b8"
                      secureTextEntry={!showPassword}
                      value={password}
                      onFocus={() => setFocusField('password')}
                      onBlur={() => setFocusField((prev) => (prev === 'password' ? 'idle' : prev))}
                      onChangeText={(t) => { setPassword(t); setErrorMsg(''); setUnverifiedEmail(''); setSignedIn(false); }}
                      returnKeyType="done"
                      onSubmitEditing={handleLogin}
                      editable={!loading}
                    />
                    <TouchableOpacity onPress={() => { setShowPassword(!showPassword); setFocusField('password'); }} style={styles.eyeBtn}>
                      <Ionicons
                        name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={18}
                        color="#94a3b8"
                      />
                    </TouchableOpacity>
                  </View>
                </View>
              </View>

              {/* Prominent Error Banner above Sign In Button for immediate tactile feedback */}
              {!!errorMsg && (
                <View style={{
                  backgroundColor: '#fef2f2',
                  borderWidth: 1.5,
                  borderColor: '#ef4444',
                  borderRadius: 12,
                  paddingVertical: 10,
                  paddingHorizontal: 12,
                  marginBottom: 14,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  shadowColor: '#ef4444',
                  shadowOffset: { width: 0, height: 2 },
                  shadowOpacity: 0.15,
                  shadowRadius: 4,
                  elevation: 2,
                }}>
                  <Ionicons name="alert-circle" size={20} color="#dc2626" />
                  <Text style={{ flex: 1, color: '#b91c1c', fontSize: 13, fontWeight: '700', lineHeight: 18 }}>
                    {errorMsg}
                  </Text>
                </View>
              )}

              {/* Sign In Button */}
              <TouchableOpacity
                style={[styles.loginBtn, loading && { opacity: 0.7 }]}
                onPress={handleLogin}
                disabled={loading}
                activeOpacity={0.8}
              >
                {loading ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <>
                    <Text style={styles.loginBtnText}>Sign In</Text>
                    <Ionicons name="arrow-forward" size={18} color="#ffffff" style={{ marginLeft: 8 }} />
                  </>
                )}
              </TouchableOpacity>

              {/* Create Restaurant Account (Owner Signup) */}
              <TouchableOpacity
                style={styles.signupBtn}
                onPress={() => {
                  navigation.navigate('OwnerSignup');
                }}
                activeOpacity={0.8}
              >
                <Ionicons name="storefront-outline" size={20} color="#059669" style={{ marginRight: 8 }} />
                <Text style={styles.signupBtnText}>Create Restaurant Account</Text>
              </TouchableOpacity>
              {/* Dedicated Support Contact Card */}
              <View style={{ backgroundColor: '#ffffff', borderRadius: 16, padding: 14, marginTop: 16, borderWidth: 1, borderColor: '#cbd5e1', width: '100%', shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 6, elevation: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                  <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
                    <Ionicons name="headset-outline" size={16} color="#2563eb" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>CleverOps 24x7 Support</Text>
                    <Text style={{ fontSize: 11, color: '#64748b', fontWeight: '500' }}>Deepak Kumar Soni · Technical Help</Text>
                  </View>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 6, borderTopWidth: 1, borderTopColor: '#f1f5f9' }}>
                  <TouchableOpacity onPress={() => Linking.openURL('tel:+918949266064')}>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: '#2563eb' }}>89492 66064</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => Linking.openURL('tel:+917742054535')}>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: '#059669' }}>77420 54535</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Animated.View>

            <Text style={styles.footerText}>Powered by CleverOps · v2.2.0 · cleverops.in</Text>
          </ScrollView>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>

      {/* Forgot Password Modal */}
      <Modal
        visible={forgotModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setForgotModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
          <View style={{ width: '100%', maxWidth: 360, backgroundColor: '#ffffff', borderRadius: 20, padding: 24, elevation: 6 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: '#0f172a', marginBottom: 8 }}>Reset Password</Text>
            <Text style={{ fontSize: 13, color: '#64748b', marginBottom: 16 }}>
              Enter your registered email address to receive password reset instructions.
            </Text>
            <View style={[styles.inputWrapper, { marginBottom: 16 }]}>
              <Ionicons name="mail-outline" size={20} color="#94a3b8" style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                placeholder="staff@restaurant.com"
                placeholderTextColor="#94a3b8"
                keyboardType="email-address"
                autoCapitalize="none"
                value={forgotEmail}
                onChangeText={setForgotEmail}
              />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 12 }}>
              <TouchableOpacity
                onPress={() => setForgotModalVisible(false)}
                style={{ paddingVertical: 10, paddingHorizontal: 16 }}
              >
                <Text style={{ fontSize: 13, fontWeight: '600', color: '#64748b' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSendResetPassword}
                disabled={forgotLoading}
                style={{ backgroundColor: COLORS.primary, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 10 }}
              >
                {forgotLoading ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#ffffff' }}>Send Link</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  splashContainer: {
    flex: 1,
    backgroundColor: '#f8fafc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  splashLogoCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    overflow: 'hidden',
    elevation: 3,
    shadowColor: '#000000',
    shadowOpacity: 0.08,
    shadowRadius: 8,
  },
  splashLogoImage: {
    width: 60,
    height: 60,
  },
  splashTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#0f172a',
    letterSpacing: 0.5,
  },
  splashSubtitle: {
    fontSize: 13,
    color: '#64748b',
    fontWeight: '600',
    marginTop: 4,
  },
  container: {
    flex: 1,
    backgroundColor: '#d1fae5',
  },
  scrollInner: {
    flexGrow: 1,
    paddingBottom: 24,
    backgroundColor: '#f8fafc',
    alignItems: 'center',
  },
  brandHeader: {
    alignItems: 'center',
    marginBottom: 24,
  },
  logoCircle: {
    width: 72,
    height: 72,
    borderRadius: 22,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    elevation: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  logoImage: {
    width: 58,
    height: 58,
  },
  appName: {
    fontSize: 26,
    fontWeight: '700',
    color: '#0f172a',
  },
  appTagline: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 3,
  },
  card: {
    width: '92%',
    maxWidth: 420,
    marginTop: -12,
    backgroundColor: '#ffffff',
    borderRadius: 24,
    padding: 22,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    zIndex: 20,
  },
  cardTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0f172a',
    marginBottom: 16,
  },
  cardSubtitle: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 3,
    marginBottom: 20,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fef2f2',
    borderColor: '#fca5a5',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    marginBottom: 16,
  },
  errorText: {
    color: '#dc2626',
    fontSize: 13,
    fontWeight: '500',
    flex: 1,
  },
  inputContainer: {
    marginBottom: 16,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 6,
    letterSpacing: 0.3,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 50,
  },
  inputIcon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    fontSize: 15,
    color: '#0f172a',
  },
  eyeBtn: {
    padding: 6,
  },
  loginBtn: {
    backgroundColor: COLORS.primary,
    height: 52,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    elevation: 3,
    shadowColor: COLORS.primary,
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  loginBtnText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
  signupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ecfdf5',
    borderWidth: 1.5,
    borderColor: '#a7f3d0',
    height: 50,
    borderRadius: 12,
    marginTop: 12,
  },
  signupBtnText: {
    color: '#059669',
    fontSize: 15,
    fontWeight: '800',
  },
  updateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f0f9ff',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    marginTop: 16,
    borderWidth: 1,
    borderColor: '#bae6fd',
  },
  updateBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0284c7',
  },
  footerText: {
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 24,
  },
});

