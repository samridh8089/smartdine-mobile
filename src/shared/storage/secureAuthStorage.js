import AsyncStorage from '@react-native-async-storage/async-storage';

let cachedSecureStore;
function getSecureStore() {
  if (cachedSecureStore !== undefined) return cachedSecureStore;
  try {
    // Dynamic require preserves Jest/Node/unlinked builds while using native Keychain/Keystore when installed
    const mod = require('expo-secure-store');
    if (mod && typeof mod.getItemAsync === 'function' && typeof mod.setItemAsync === 'function') {
      cachedSecureStore = mod;
      return cachedSecureStore;
    }
  } catch (_) {}
  cachedSecureStore = null;
  return null;
}

function normalizeSecureKey(key) {
  return String(key || 'token').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
}

/**
 * Supabase-compatible Auth storage adapter backed by expo-secure-store when available,
 * transparently migrating any legacy AsyncStorage auth session without forcing re-login.
 */
export const secureAuthStorage = {
  async getItem(key) {
    const cleanKey = normalizeSecureKey(key);
    const secureStore = getSecureStore();
    if (secureStore) {
      try {
        const secret = await secureStore.getItemAsync(cleanKey);
        if (secret !== null && secret !== undefined) return secret;

        const legacy = await AsyncStorage.getItem(key);
        if (legacy !== null && legacy !== undefined) {
          await secureStore.setItemAsync(cleanKey, legacy).catch(() => {});
          await AsyncStorage.removeItem(key).catch(() => {});
          return legacy;
        }
        return null;
      } catch (_) {}
    }

    try {
      return await AsyncStorage.getItem(key);
    } catch {
      return null;
    }
  },

  async setItem(key, value) {
    const cleanKey = normalizeSecureKey(key);
    const strVal = typeof value === 'string' ? value : JSON.stringify(value);
    const secureStore = getSecureStore();
    if (secureStore) {
      try {
        await secureStore.setItemAsync(cleanKey, strVal);
        await AsyncStorage.removeItem(key).catch(() => {});
        return;
      } catch (_) {}
    }

    await AsyncStorage.setItem(key, strVal);
  },

  async removeItem(key) {
    const cleanKey = normalizeSecureKey(key);
    const secureStore = getSecureStore();
    if (secureStore) {
      await secureStore.deleteItemAsync(cleanKey).catch(() => {});
    }
    await AsyncStorage.removeItem(key).catch(() => {});
  },
};
