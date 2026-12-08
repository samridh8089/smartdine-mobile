/**
 * Standalone Razorpay Payment Service for CleverOps Mobile App
 * Handles server-side order creation and backend signature verification.
 * Razorpay API secrets and HMAC verification live strictly on the server.
 */

import { CONFIG } from '../shared/config';

const RAZORPAY_PUBLIC_KEY_ID = CONFIG?.RAZORPAY_KEY_ID || process.env.EXPO_PUBLIC_RAZORPAY_KEY_ID || '';

/**
 * Creates a Razorpay Order
 */
export async function createRazorpayOrder({ amount, currency = 'INR', plan, restaurantName, restaurantId, email, billingInterval = 'monthly', isUpgrade = false, fullName, phone, password, restaurantType, city, address, slug }) {
  try {
    const apiHost = CONFIG?.API_BASE_URL || 'https://www.cleverops.in';
    const res = await fetch(`${apiHost}/api/payments/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount,
        currency,
        plan,
        restaurantName,
        restaurantId,
        email,
        billingInterval,
        isUpgrade,
        fullName,
        phone,
        password,
        restaurantType,
        city,
        address,
        slug
      })
    });

    const data = await res.json();
    if (res.ok && data.success && data.order_id) {
      console.log('[Razorpay Order Created on Server]:', data.order_id, 'Amount:', data.amount);
      return {
        success: true,
        order_id: data.order_id,
        amount: data.amount,
        currency: data.currency || 'INR',
        key: data.key || data.keyId || RAZORPAY_PUBLIC_KEY_ID,
        keyId: data.keyId || data.key || RAZORPAY_PUBLIC_KEY_ID,
        restaurantId: data.restaurantId
      };
    }

    if (data.code === 'RESTAURANT_ALREADY_EXISTS' || (data.error && data.error.includes('already owns'))) {
      return {
        success: false,
        code: 'RESTAURANT_ALREADY_EXISTS',
        error: data.error,
        existingRestaurant: data.existingRestaurant
      };
    }

    throw new Error(data.error || 'Failed to create payment order on server');
  } catch (err) {
    console.warn('[createRazorpayOrder Server Error]:', err?.message);
    throw err;
  }
}

/**
 * Completes verified onboarding via backend verification API.
 */
export async function completeVerifiedOnboarding(payload) {
  const endpoint = `${CONFIG.API_BASE_URL || 'https://www.cleverops.in'}/api/auth/onboarding-provision`;
  
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Server rejected onboarding. Payment verification failed.');
  }

  return data;
}

/**
 * Activates Subscription in Supabase upon Payment Verification for Existing Restaurants
 */
export async function activateSubscriptionInDb({
  restaurantId,
  plan,
  billingInterval = 'monthly',
  amount,
  razorpay_payment_id,
  razorpay_order_id,
  razorpay_signature
}) {
  if (!restaurantId) throw new Error('Restaurant ID is required to activate subscription.');

  // Validate signature on backend
  const endpoint = `${CONFIG.API_BASE_URL || 'https://www.cleverops.in'}/api/payments/verify`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      restaurant_id: restaurantId,
      plan_name: plan,
      billing_interval: billingInterval,
      amount,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature
    })
  });

  const data = await res.json();
  if (!res.ok || !data.verified) {
    throw new Error(data.error || 'Payment verification failed on backend.');
  }

  return data;
}
