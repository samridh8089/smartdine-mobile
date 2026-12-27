import { useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const UI_LANG_STORAGE_KEY = 'cleverops_ui_lang';

export const UI_COPY = {
  readyForOrders: { en: 'Ready for orders', hi: 'Orders ke liye ready' },
  allCaughtUp: { en: 'All caught up', hi: 'Sab complete' },
  kitchenClear: { en: 'Kitchen clear', hi: 'Kitchen khali hai' },
  allPickedUp: { en: 'All picked up', hi: 'Sab pickup ho gaya' },
  ordersAppearHere: { en: 'Orders appear here', hi: 'Orders yahan dikhenge' },
  allClear: { en: 'All clear', hi: 'Sab clear hai' },
  allClearToday: { en: 'All clear today', hi: 'Aaj sab clear hai' },
  allSettled: { en: 'All settled', hi: 'Sab settle hai' },
  tableClear: { en: 'Table clear', hi: 'Table khali hai' },
  awaitingReview: { en: 'Awaiting review', hi: 'Review ka intezaar' },
  noRidersAvailable: { en: 'No riders available', hi: 'Koi rider available nahi' },
  deliveredOrdersHere: { en: 'Delivered orders appear here', hi: 'Delivered orders yahan dikhenge' },
  dispatchesHere: { en: 'Dispatches appear here', hi: 'Dispatches yahan dikhenge' },
  guestRatingsHere: { en: 'Guest ratings appear here', hi: 'Guest ratings yahan dikhengi' },
  customerNumbersHere: { en: 'Customer numbers appear here', hi: 'Customer numbers yahan dikhenge' },
  nothingFound: { en: 'Nothing found', hi: 'Kuch nahi mila' },
  activityHere: { en: 'Activity appears here', hi: 'Activity yahan dikhegi' },
  noRecipeOrOff: { en: 'No recipe or dish toggled off', hi: 'Recipe nahi ya dish band hai' },
  servingAllTables: { en: 'Serving all tables', hi: 'Saare tables' },
  // Account Screen labels
  langSection: { en: 'LANGUAGE', hi: 'BHASHA (LANGUAGE)' },
  branchSection: { en: 'ACTIVE BRANCH / OUTLET', hi: 'CHALU BRANCH' },
  billingSection: { en: 'SUBSCRIPTION & BILLING', hi: 'PLAN AUR BILL' },
  toolsSection: { en: 'OPERATIONAL TOOLS', hi: 'KAAM KE TOOLS' },
  subPlans: { en: 'Subscription & Plans', hi: 'Plan aur Subscription' },
  paymentHistory: { en: 'Payment History', hi: 'Payment Itihas' },
  tableAssignments: { en: 'Table Assignments', hi: 'Table Baantein' },
  staffMgmt: { en: 'Staff Management', hi: 'Staff aur Team' },
  tableBookings: { en: 'Table Bookings', hi: 'Table Bookings' },
  inventoryRecipes: { en: 'Inventory & Recipes', hi: 'Stock aur Recipes' },
};

const listeners = new Set();
let cachedLang = 'en';

export async function loadStoredUiLanguage() {
  try {
    const val = await AsyncStorage.getItem(UI_LANG_STORAGE_KEY);
    cachedLang = val === 'hi' ? 'hi' : 'en';
  } catch {
    // keep cached value
  }
  return cachedLang;
}

export async function setUiLanguage(next) {
  const lang = next === 'hi' ? 'hi' : 'en';
  cachedLang = lang;
  listeners.forEach((fn) => fn(lang));
  try {
    await AsyncStorage.setItem(UI_LANG_STORAGE_KEY, lang);
  } catch {
    // ignore storage errors
  }
}

export function useUiLanguage() {
  const [lang, setLang] = useState(cachedLang);

  const t = useCallback((key) => {
    const entry = UI_COPY[key];
    return entry ? entry[lang] || entry.en : key;
  }, [lang]);

  const changeLanguage = useCallback((next) => {
    setUiLanguage(next);
  }, []);

  useEffect(() => {
    let active = true;
    const listener = (next) => {
      if (active) setLang(next);
    };
    listeners.add(listener);
    loadStoredUiLanguage().then((val) => {
      if (active) setLang(val);
    });
    return () => {
      active = false;
      listeners.delete(listener);
    };
  }, []);

  return { lang, setLanguage: changeLanguage, t };
}
