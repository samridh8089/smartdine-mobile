import React, { useRef, useState, useEffect, useMemo } from 'react';
import {
  View,
  StyleSheet,
  ActivityIndicator,
  BackHandler,
  Alert,
  Platform,
  StatusBar,
  SafeAreaView,
  Share,
  Linking,
} from 'react-native';
import { WebView } from 'react-native-webview';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { stopAlarm, stopAllAlarms } from '../lib/alarmManager';

const DASHBOARD_URL = 'https://www.cleverops.in/dashboard';
const WEBVIEW_SOURCE = { uri: DASHBOARD_URL };

export default function OwnerWebScreen({ navigation, route }) {
  const profile = route?.params?.profile || {};
  const webViewRef = useRef(null);
  const canGoBackRef = useRef(false);
  const [sessionJson, setSessionJson] = useState(route?.params?.sessionJson || null);
  const [isInitialLoading, setIsInitialLoading] = useState(true);

  // 1. Fetch active Supabase session if not passed via navigation params
  useEffect(() => {
    if (!sessionJson) {
      async function loadSession() {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session) {
            setSessionJson(JSON.stringify(session));
          }
        } catch (err) {
          console.log('[OwnerWebScreen] session fetch warning:', err?.message);
        }
      }
      loadSession();
    }
  }, [sessionJson]);

  // 2. Hardware Back Button handler on Android (reads ref directly to avoid re-renders)
  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const onBackPress = () => {
      if (canGoBackRef.current && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      Alert.alert(
        'Exit CleverOps',
        'Are you sure you want to exit the app?',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Exit', onPress: () => BackHandler.exitApp() },
        ],
        { cancelable: true }
      );
      return true;
    };

    const backHandler = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => {
      backHandler.remove();
      stopAllAlarms();
    };
  }, []);

  // Clean sign-out and return to Login without splash flicker
  const handleSignOutAndReset = async () => {
    try {
      stopAllAlarms();
      await AsyncStorage.removeItem('@smartdine_auth_profile').catch(() => {});
      await supabase.auth.signOut().catch(() => {});
      navigation.reset({ index: 0, routes: [{ name: 'Login', params: { skipSplash: true } }] });
    } catch (_) {}
  };

  // 3. Pre-inject session token strictly on trusted CleverOps HTTPS origin before page loads
  const injectedAuthScript = useMemo(() => `
    (function() {
      try {
        var isTrustedOrigin = window.location.protocol === 'https:' &&
          (window.location.hostname === 'www.cleverops.in' || window.location.hostname === 'cleverops.in');
        if (!isTrustedOrigin) return;
        ${sessionJson ? `
          var sessionObj = ${sessionJson};
          if (sessionObj && sessionObj.access_token) {
            localStorage.setItem('smartdine_auth_token_v2', JSON.stringify(sessionObj));
          }
        ` : ''}
        // Bridge for sign out
        window.__CLEVEROPS_MOBILE_APP__ = true;
      } catch(e) {}
    })();
    true;
  `, [sessionJson]);

  // 4. Handle messages from web app (sign out, file downloads, native shares)
  const handleMessage = async (event) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data?.type === 'SIGN_OUT') {
        await handleSignOutAndReset();
      } else if (data?.type === 'STOP_ALARM') {
        if (data.alarmType) {
          stopAlarm(String(data.alarmType));
        } else {
          stopAllAlarms();
        }
      } else if (data?.type === 'PRINT_THERMAL') {
        try {
          const escposBase64 = String(data.escposBase64 || '').trim();
          if (escposBase64) {
            const rawbtUri = `rawbt:base64,${escposBase64}`;
            const canRawbt = await Linking.canOpenURL(rawbtUri).catch(() => false);
            if (canRawbt) {
              await Linking.openURL(rawbtUri);
              return;
            }
          }

          const htmlContent = String(data.html || '');
          const plainText = String(data.plainText || '');
          const safeName = String(data.filename || `${data.kind || 'print'}_${Date.now()}.html`).replace(/[^a-zA-Z0-9._-]/g, '_');
          if (htmlContent && (await Sharing.isAvailableAsync().catch(() => false))) {
            const fileUri = `${FileSystem.cacheDirectory}${safeName}`;
            await FileSystem.writeAsStringAsync(fileUri, htmlContent, {
              encoding: FileSystem.EncodingType.UTF8,
            });
            await Sharing.shareAsync(fileUri, {
              mimeType: 'text/html',
              dialogTitle: data.title || safeName,
            });
            return;
          }

          if (plainText) {
            await Share.share({
              title: data.title || 'CleverOps Print',
              message: plainText,
            });
            return;
          }

          Alert.alert(
            'Printer Notice',
            'Install RawBT Print Service for 1-tap thermal printing, or share/open in Chrome to print.'
          );
        } catch (printErr) {
          console.log('[OwnerWebScreen] thermal print error:', printErr?.message);
          Alert.alert('Print Error', printErr?.message || 'Could not open print or share dialog.');
        }
      } else if (data?.type === 'SHARE_FILE' || data?.type === 'DOWNLOAD_FILE') {
        try {
          const rawStr = String(data.base64 || '');
          const mimeFromDataUrl = rawStr.match(/^data:([^;]+);base64,/i)?.[1] || '';
          const rawBase64 = rawStr.replace(/^data:[^;]+;base64,/i, '');
          const rawFilename = String(data.filename || `cleverops_${Date.now()}.pdf`);
          const filename = rawFilename.replace(/[^a-zA-Z0-9._-]/g, '_');
          const ext = (filename.split('.').pop() || '').toLowerCase();
          const mimeType = data.mimeType || mimeFromDataUrl || (
            ext === 'png' ? 'image/png' :
            (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg' :
            ext === 'pdf' ? 'application/pdf' :
            'application/octet-stream'
          );
          const uti = ext === 'pdf' ? 'com.adobe.pdf' : ext === 'png' ? 'public.png' : (ext === 'jpg' || ext === 'jpeg') ? 'public.jpeg' : undefined;
          const fileUri = `${FileSystem.cacheDirectory}${filename}`;

          if (rawBase64) {
            await FileSystem.writeAsStringAsync(fileUri, rawBase64, {
              encoding: FileSystem.EncodingType.Base64,
            });

            if (await Sharing.isAvailableAsync()) {
              await Sharing.shareAsync(fileUri, {
                mimeType,
                dialogTitle: data.title || filename,
                ...(uti ? { UTI: uti } : {}),
              });
            } else {
              let shareUrl = fileUri;
              try {
                if (typeof FileSystem.getContentUriAsync === 'function') {
                  shareUrl = await FileSystem.getContentUriAsync(fileUri);
                }
              } catch (_) {}

              await Share.share({
                url: shareUrl,
                title: data.title || filename,
                message: data.message || filename,
              });
            }
          }
        } catch (fileErr) {
          console.log('[OwnerWebScreen] file share error:', fileErr?.message);
          Alert.alert('Export Error', fileErr?.message || 'Could not open file share dialog.');
        }
      }
    } catch (_) {}
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />
      <WebView
        ref={webViewRef}
        source={WEBVIEW_SOURCE}
        injectedJavaScriptBeforeContentLoaded={injectedAuthScript}
        onShouldStartLoadWithRequest={(request) => {
          if (
            request.url.startsWith('whatsapp://') ||
            request.url.startsWith('https://wa.me') ||
            request.url.startsWith('mailto:') ||
            request.url.startsWith('tel:')
          ) {
            Linking.openURL(request.url).catch(() => {});
            return false;
          }
          if (request.url.includes('/api/attendance/salary-slip/pdf')) {
            Linking.openURL(request.url).catch(() => {});
            return false;
          }
          if (request.url.startsWith('intent://')) {
            try {
              const parts = request.url.split('#Intent;');
              const rawPath = parts[0].replace(/^intent:\/\//, '');
              const meta = parts[1] || '';
              const schemeMatch = meta.match(/(?:^|;)scheme=([^;]+)/);
              const fallbackMatch = meta.match(/(?:^|;)S\.browser_fallback_url=([^;]+)/);
              const pkgMatch = meta.match(/(?:^|;)package=([^;]+)/);
              const targetScheme = schemeMatch ? decodeURIComponent(schemeMatch[1]) : 'https';
              const targetUrl = rawPath ? `${targetScheme}://${rawPath}` : `${targetScheme}://`;
              const fallbackUrl = fallbackMatch
                ? decodeURIComponent(fallbackMatch[1])
                : (pkgMatch ? `https://play.google.com/store/apps/details?id=${pkgMatch[1]}` : '');
              Linking.openURL(targetUrl)
                .catch(() => (rawPath && targetScheme !== 'https' ? Linking.openURL(`${targetScheme}://`) : Promise.reject()))
                .catch(() => (fallbackUrl ? Linking.openURL(fallbackUrl) : Promise.reject()))
                .catch(() => {});
            } catch (_) {}
            return false;
          }
          if (request.isTopFrame === false) {
            return true;
          }
          if (/^https?:\/\//i.test(request.url)) {
            try {
              const parsed = new URL(request.url);
              const host = (parsed.hostname || '').toLowerCase();
              const isAllowedHost =
                parsed.protocol === 'https:' &&
                (host === 'www.cleverops.in' ||
                 host === 'cleverops.in' ||
                 host === 'checkout.razorpay.com' ||
                 host === 'api.razorpay.com');
              if (!isAllowedHost) {
                Linking.openURL(request.url).catch(() => {});
                return false;
              }
            } catch (_) {
              return false;
            }
          }
          return true;
        }}
        onNavigationStateChange={(navState) => {
          canGoBackRef.current = !!navState.canGoBack;
          // If web app redirects to /login, route cleanly to native Login
          if (navState.url && navState.url.includes('/login') && !navState.loading) {
            handleSignOutAndReset();
          }
        }}
        onLoadEnd={() => setIsInitialLoading(false)}
        onMessage={handleMessage}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        sharedCookiesEnabled={true}
        thirdPartyCookiesEnabled={true}
        allowsBackForwardNavigationGestures={true}
        pullToRefreshEnabled={false}
        androidLayerType="hardware"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        overScrollMode="never"
        bounces={false}
        style={styles.webView}
      />
      {isInitialLoading && (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="large" color="#059669" />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#ffffff',
    paddingTop: Platform.OS === 'android' ? Math.max(StatusBar.currentHeight || 0, 38) + 6 : 0,
  },
  webView: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 10,
  },
});
