import { Platform } from "react-native";
import {
  getAnalytics,
  logEvent,
  logScreenView,
  setAnalyticsCollectionEnabled,
  setUserId,
  setUserProperties,
} from "@react-native-firebase/analytics";
import {
  getCrashlytics,
  log as crashlyticsLog,
  recordError as crashlyticsRecordError,
  setCrashlyticsCollectionEnabled,
  setUserId as crashlyticsSetUserId,
} from "@react-native-firebase/crashlytics";

let collectionInitialized = false;

async function ensureCollectionEnabled() {
  if (collectionInitialized) return;
  collectionInitialized = true;
  try {
    const analyticsInstance = getAnalytics();
    await setAnalyticsCollectionEnabled(analyticsInstance, true);
  } catch (err) {
    if (__DEV__) console.warn("[Analytics] setAnalyticsCollectionEnabled failed:", err);
  }
  try {
    const crashlyticsInstance = getCrashlytics();
    await setCrashlyticsCollectionEnabled(crashlyticsInstance, true);
  } catch (err) {
    if (__DEV__) console.warn("[Crashlytics] setCrashlyticsCollectionEnabled failed:", err);
  }
}

/**
 * Safe wrapper around Firebase Analytics screen view tracking.
 * Never throws if native module is unavailable (e.g. Expo Go).
 */
export async function trackScreenView(screenName: string, screenClass?: string) {
  try {
    if (!screenName) return;
    await ensureCollectionEnabled();
    const analyticsInstance = getAnalytics();
    await logScreenView(analyticsInstance, {
      screen_name: screenName,
      screen_class: screenClass || screenName,
    });
  } catch (err) {
    if (__DEV__) console.warn("[Analytics] trackScreenView failed:", err);
  }
}

/**
 * Logs a custom event to Google Analytics / Firebase Analytics.
 */
export async function trackEvent(
  eventName: string,
  params?: Record<string, string | number | boolean>
) {
  if (!eventName) return;
  const safeName = eventName.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 40);

  // First-party relay via own domain so AdGuard / Private DNS never blocks core product metrics
  try {
    const { api } = require("./api");
    void api
      .post(
        "/analytics/event",
        {
          eventName: safeName,
          platform: Platform.OS,
          params: params || {},
        },
        {
          headers: { "x-silent-offline": "1" },
          timeout: 5000,
        }
      )
      .catch(() => {});
  } catch {}

  try {
    await ensureCollectionEnabled();
    // Firebase event names must be <= 40 chars, alphanumeric + underscore
    const analyticsInstance = getAnalytics();
    await logEvent(analyticsInstance, safeName as any, params);
  } catch (err) {
    if (__DEV__) console.warn("[Analytics] trackEvent failed:", eventName, err);
  }
}

/**
 * Identifies the logged-in user in Analytics & Crashlytics.
 */
export async function setAnalyticsUser(
  user: {
    _id?: string;
    userId?: string;
    subscription?: { plan?: number };
    profileLevel?: number;
  } | null
) {
  try {
    await ensureCollectionEnabled();
    const analyticsInstance = getAnalytics();
    const crashlyticsInstance = getCrashlytics();

    if (!user?._id) {
      await setUserId(analyticsInstance, null);
      return;
    }

    const uid = String(user._id);
    await Promise.all([
      setUserId(analyticsInstance, uid),
      setUserProperties(analyticsInstance, {
        plan_tier: String(user.subscription?.plan ?? 0),
        profile_level: String(user.profileLevel ?? 1),
      }),
      crashlyticsSetUserId(crashlyticsInstance, uid),
    ]);
  } catch (err) {
    if (__DEV__) console.warn("[Analytics] setAnalyticsUser failed:", err);
  }
}

/**
 * Logs a lightweight breadcrumb to Firebase Crashlytics.
 */
export function logAnalyticsBreadcrumb(message: string) {
  try {
    if (!message) return;
    const crashlyticsInstance = getCrashlytics();
    crashlyticsLog(crashlyticsInstance, message);
  } catch (err) {
    if (__DEV__) console.warn("[Crashlytics] log failed:", err);
  }
}

/**
 * Records a non-fatal error to Firebase Crashlytics for remote debugging.
 */
export function recordCrashlyticsError(error: unknown, context?: string) {
  try {
    const crashlyticsInstance = getCrashlytics();
    if (context) {
      crashlyticsLog(crashlyticsInstance, context);
    }
    if (error instanceof Error) {
      crashlyticsRecordError(crashlyticsInstance, error);
    } else {
      crashlyticsRecordError(crashlyticsInstance, new Error(String(error)));
    }
  } catch (err) {
    if (__DEV__) console.warn("[Crashlytics] recordError failed:", err);
  }
}
