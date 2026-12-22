import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  Animated,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import BambooPandaHeader, { PandaPointingPaw } from '../components/BambooPandaHeader';

export default function RiderLoginScreen({ navigation }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);
  const [focusField, setFocusField] = useState('idle');
  const [signedIn, setSignedIn] = useState(false);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(20)).current;

  useEffect(() => {
    checkExistingSession();
  }, []);

  function animateIn() {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 450, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 450, useNativeDriver: true }),
    ]).start();
  }

  async function checkExistingSession() {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user?.id) {
        setCheckingSession(false);
        animateIn();
        return;
      }

      // Always revalidate active profile from Supabase on session restore
      await fetchRiderProfile(session.user.id);
      return;
    } catch (err) {
      console.log('[RiderLogin] session check error:', err?.message);
    }
    setCheckingSession(false);
    animateIn();
  }

  async function fetchRiderProfile(userId) {
    try {
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('*, restaurants(name, settings)')
        .eq('id', userId)
        .maybeSingle();

      const staffMeta = profile?.restaurants?.settings?.staff_metadata?.[userId];
      const effectiveRole = String(staffMeta?.role || profile?.role || '').toLowerCase().trim();
      const isDeactivated = profile?.is_active === false || staffMeta?.is_active === false;
      const isAllowedRiderRole =
        ['rider', 'delivery', 'owner', 'manager', 'supervisor'].includes(effectiveRole) ||
        staffMeta?.department === 'delivery';

      if (error || !profile || !profile.restaurant_id || isDeactivated || !isAllowedRiderRole) {
        await AsyncStorage.removeItem('@cleverops_rider_profile').catch(() => {});
        await supabase.auth.signOut().catch(() => {});
        const msg = isDeactivated
          ? 'Your rider account has been deactivated. Contact your restaurant manager.'
          : 'Your account is not linked to an active restaurant rider profile.';
        setErrorMsg(msg);
        Alert.alert('Access Denied', msg);
        setCheckingSession(false);
        animateIn();
        return;
      }

      const emailLocalName = profile.email ? String(profile.email).split('@')[0] : '';
      const riderProfile = {
        id: userId,
        full_name: staffMeta?.full_name || profile.full_name || emailLocalName || 'Rider',
        role: effectiveRole || 'rider',
        restaurant_id: profile.restaurant_id,
        restaurant_name: profile.restaurants?.name || 'Restaurant',
        phone: profile.phone || '',
        is_active: true,
      };

      await AsyncStorage.setItem('@cleverops_rider_profile', JSON.stringify(riderProfile));
      navigation.replace('RiderHome', { profile: riderProfile });
    } catch (err) {
      console.log('[RiderLogin] fetch error:', err?.message);
      setCheckingSession(false);
      animateIn();
    }
  }

  async function handleLogin() {
    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password;

    if (!cleanEmail) {
      setErrorMsg('Please enter your rider email address.');
      Alert.alert('Missing Email', 'Please enter your rider email address.');
      return;
    }
    if (!cleanPassword) {
      setErrorMsg('Please enter your password.');
      Alert.alert('Missing Password', 'Please enter your password.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: cleanPassword,
      });

      if (error) {
        const msg = error.message?.includes('Invalid login credentials')
          ? 'Incorrect email or password. Please verify your credentials and try again.'
          : error.message || 'Login failed. Please check your credentials.';
        setErrorMsg(msg);
        Alert.alert('Login Failed', msg);
        return;
      }

      if (data?.user) {
        setSignedIn(true);
        setFocusField('idle');
        await fetchRiderProfile(data.user.id);
      } else {
        setErrorMsg('Authentication error. Please try again.');
        Alert.alert('Login Failed', 'Authentication error. Please try again.');
      }
    } catch (err) {
      const netMsg = err?.message || 'Network error occurred. Please check your internet.';
      setErrorMsg(netMsg);
      Alert.alert('Connection Error', netMsg);
    } finally {
      setLoading(false);
    }
  }

  if (checkingSession) {
    return (
      <View style={styles.splashContainer}>
        <StatusBar barStyle="light-content" backgroundColor="#047857" />
        <View style={styles.splashIconBox}>
          <MaterialCommunityIcons name="motorbike" size={48} color="#ffffff" />
        </View>
        <Text style={styles.splashTitle}>CleverOps Rider</Text>
        <Text style={styles.splashSubtitle}>Delivery Partner Portal</Text>
        <ActivityIndicator size="large" color="#ffffff" style={{ marginTop: 24 }} />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#d1fae5" />
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: '#f8fafc' }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <BambooPandaHeader
            title="CleverOps Rider"
            subtitle="Hyperlocal Food Delivery Partner"
            focusField={focusField}
            showPassword={showPassword}
            signedIn={signedIn}
            hasError={Boolean(errorMsg)}
            emailLength={email.length}
            passwordLength={password.length}
          />

          <Animated.View
            style={[
              styles.contentWrapper,
              { opacity: fadeAnim, transform: [{ translateY: slideAnim }] },
            ]}
          >
            {/* Error Message */}
            {errorMsg ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle" size={18} color="#ef4444" style={{ marginRight: 8 }} />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            {/* Input Card */}
            <View style={[styles.card, { position: 'relative' }]}>
              <PandaPointingPaw
                visible={!signedIn && !errorMsg && focusField !== 'password' && (!email.trim() || !password)}
                target={!email.trim() ? 'email' : 'password'}
                emailTop={10}
                passwordTop={94}
              />
              <Text style={styles.inputLabel}>RIDER EMAIL / ID</Text>
              <View style={styles.inputRow}>
                <Ionicons name="mail-outline" size={18} color="#64748b" style={styles.inputIcon} />
                <TextInput
                  style={styles.textInput}
                  placeholder="deepak.soni1281@gmail.com"
                  placeholderTextColor="#94a3b8"
                  value={email}
                  onFocus={() => setFocusField('email')}
                  onBlur={() => setFocusField((prev) => (prev === 'email' ? 'idle' : prev))}
                  onChangeText={(t) => { setEmail(t); setErrorMsg(null); setSignedIn(false); }}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
              </View>

              <Text style={[styles.inputLabel, { marginTop: 16 }]}>PASSWORD</Text>
              <View style={styles.inputRow}>
                <Ionicons name="lock-closed-outline" size={18} color="#64748b" style={styles.inputIcon} />
                <TextInput
                  style={styles.textInput}
                  placeholder="••••••••"
                  placeholderTextColor="#94a3b8"
                  value={password}
                  onFocus={() => setFocusField('password')}
                  onBlur={() => setFocusField((prev) => (prev === 'password' ? 'idle' : prev))}
                  onChangeText={(t) => { setPassword(t); setErrorMsg(null); setSignedIn(false); }}
                  secureTextEntry={!showPassword}
                />
                <TouchableOpacity
                  onPress={() => { setShowPassword((p) => !p); setFocusField('password'); }}
                  style={{ padding: 6 }}
                >
                  <Ionicons
                    name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                    size={18}
                    color="#64748b"
                  />
                </TouchableOpacity>
              </View>

              {/* Login Button */}
              <TouchableOpacity
                style={[styles.loginBtn, loading && { opacity: 0.7 }]}
                disabled={loading}
                onPress={handleLogin}
              >
                {loading ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <>
                    <Text style={styles.loginBtnText}>Sign In as Delivery Partner</Text>
                    <Ionicons name="arrow-forward" size={18} color="#ffffff" style={{ marginLeft: 8 }} />
                  </>
                )}
              </TouchableOpacity>
            </View>

            {/* Footer */}
            <View style={styles.footer}>
              <Text style={styles.footerText}>
                Assigned to: The Bistro Cafe - Flagship Fleet
              </Text>
              <Text style={styles.footerVersion}>CleverOps Rider v1.0.0 • Hyperlocal Edition</Text>
            </View>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#d1fae5',
  },
  splashContainer: {
    flex: 1,
    backgroundColor: '#047857',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  splashIconBox: {
    width: 90,
    height: 90,
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  splashTitle: {
    fontSize: 26,
    fontWeight: '900',
    color: '#ffffff',
    letterSpacing: -0.5,
  },
  splashSubtitle: {
    fontSize: 14,
    color: '#a7f3d0',
    marginTop: 4,
    fontWeight: '600',
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 24,
    backgroundColor: '#f8fafc',
  },
  contentWrapper: {
    width: '92%',
    maxWidth: 420,
    alignSelf: 'center',
    marginTop: -12,
    zIndex: 20,
  },
  brandContainer: {
    alignItems: 'center',
    marginBottom: 28,
  },
  logoBadge: {
    width: 76,
    height: 76,
    borderRadius: 22,
    backgroundColor: '#ecfdf5',
    borderWidth: 1.5,
    borderColor: '#a7f3d0',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  brandTitle: {
    fontSize: 24,
    fontWeight: '900',
    color: '#0f172a',
    letterSpacing: -0.5,
  },
  brandSubtitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#059669',
    marginTop: 2,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    padding: 12,
    borderRadius: 12,
    marginBottom: 18,
  },
  errorText: {
    fontSize: 12,
    color: '#b91c1c',
    fontWeight: '600',
    flex: 1,
  },
  card: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 20,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#cbd5e1',
    borderRadius: 12,
    backgroundColor: '#f8fafc',
    paddingHorizontal: 12,
    height: 48,
  },
  inputIcon: {
    marginRight: 8,
  },
  textInput: {
    flex: 1,
    fontSize: 14,
    color: '#0f172a',
    fontWeight: '600',
  },
  loginBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#059669',
    borderRadius: 14,
    height: 50,
    marginTop: 24,
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 3,
  },
  loginBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#ffffff',
  },
  footer: {
    alignItems: 'center',
    marginTop: 32,
  },
  footerText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748b',
  },
  footerVersion: {
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 4,
  },
});
