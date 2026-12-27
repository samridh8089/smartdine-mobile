import { createClient } from '@supabase/supabase-js';
import { CONFIG } from '../config/index.js';
import { secureAuthStorage } from '../storage/secureAuthStorage.js';

export const supabase = createClient(
  CONFIG.SUPABASE_URL,
  CONFIG.SUPABASE_ANON_KEY,
  {
    auth: {
      storage: secureAuthStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  }
);

/**
 * Shared helper to create a monitored Realtime channel with status callback.
 */
export function createMonitoredChannel(channelName, table, filter, onData, onStatusChange) {
  if (typeof supabase.getChannels === 'function') {
    const existing = supabase.getChannels().find(
      (c) => c?.topic === `realtime:${channelName}` || c?.topic === channelName
    );
    if (existing) {
      try {
        supabase.removeChannel(existing);
      } catch (_) {}
    }
  }

  const channel = supabase.channel(channelName);

  if (table && onData && !channel.joinedOnce) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table, filter },
      onData
    );
  }

  channel.subscribe((status) => {
    if (onStatusChange) {
      onStatusChange(status === 'SUBSCRIBED', status);
    }
  });

  return channel;
}

/**
 * Safe cleanup helper for Supabase channel unsubscriptions.
 */
export function removeChannelSafely(channel) {
  if (!channel) return;
  try {
    supabase.removeChannel(channel);
  } catch (e) {
    console.log('[Supabase] Channel remove warning:', e?.message);
  }
}
