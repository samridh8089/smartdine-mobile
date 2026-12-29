import { Alert } from 'react-native';

function parseSentryDsn(dsn) {
  try {
    if (!dsn || typeof dsn !== 'string') return null;
    const url = new URL(dsn.trim());
    const projectId = url.pathname.replace(/^\/+|\/+$/g, '');
    const publicKey = url.username;
    if (!projectId || !publicKey) return null;
    return {
      endpoint: `${url.protocol}//${url.host}/api/${projectId}/store/`,
      sentryAuth: `Sentry sentry_version=7, sentry_client=cleverops-mobile/1.0, sentry_key=${publicKey}`,
    };
  } catch {
    return null;
  }
}

export function sanitizeMobileErrorText(input) {
  return String(input || 'Unknown mobile error')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/rzp_(live|test)_[A-Za-z0-9]+/g, 'rzp_$1_[REDACTED]')
    .replace(/(^|[^\d])(?:\+91[-\s]?)?[6-9]\d{9}(?!\d)/g, '$1[REDACTED_PHONE]');
}

export function reportMobileErrorToSentry(context, error, extra = {}) {
  try {
    const isDevRuntime = typeof __DEV__ !== 'undefined' && Boolean(__DEV__);
    const allowLocalTelemetry =
      typeof process !== 'undefined' &&
      process?.env?.EXPO_PUBLIC_ENABLE_LOCAL_SENTRY === 'true';

    if (isDevRuntime && !allowLocalTelemetry) {
      return;
    }

    const safeMsg = sanitizeMobileErrorText(error?.message || String(error || 'Unknown mobile error'));
    const sentryEnv = isDevRuntime ? 'development' : 'production';

    // Use @sentry/react-native if bundled in native binary
    try {
      const Sentry = require('@sentry/react-native');
      if (Sentry && typeof Sentry.captureException === 'function') {
        Sentry.captureException(error instanceof Error ? error : new Error(safeMsg), {
          tags: { context, environment: sentryEnv },
          extra,
        });
        return;
      }
    } catch (_) {}

    const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
    const parsed = parseSentryDsn(dsn);
    if (!parsed || typeof fetch !== 'function') return;

    void fetch(parsed.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': parsed.sentryAuth,
      },
      body: JSON.stringify({
        platform: 'javascript',
        level: 'error',
        environment: sentryEnv,
        logger: context,
        message: safeMsg,
        tags: {
          boundary: 'mobile_screen',
          screen: String(context || 'unknown'),
        },
        extra,
        timestamp: Math.floor(Date.now() / 1000),
      }),
    }).catch(() => {});
  } catch {
    // Telemetry must never crash mobile runtime
  }
}

export const errorHandler = {
  logError(context, error, extra) {
    console.log(`[ErrorGuard][${context}]`, error?.message || error);
    reportMobileErrorToSentry(context, error, extra);
  },

  showUserError(title, message) {
    Alert.alert(title || 'Error', message || 'An unexpected error occurred. Please try again.');
  },

  async safeExecute(task, context = 'GeneralTask', fallbackValue = null) {
    try {
      return await task();
    } catch (e) {
      this.logError(context, e);
      return fallbackValue;
    }
  },
};
