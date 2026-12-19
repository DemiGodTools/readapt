import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import notifee, { AuthorizationStatus } from "@notifee/react-native";

const HAPTICS_STORAGE_KEY = "@haptics_enabled_v1";
const NOTIFICATIONS_STORAGE_KEY = "@notifications_enabled_v1";

let hapticsEnabledCache: boolean | null = null;
let notificationsEnabledCache: boolean | null = null;
let osPermCache: { granted: boolean; canAskAgain: boolean } | null = null;
let initPromise: Promise<void> | null = null;

export const initPreferences = async (): Promise<void> => {
  if (hapticsEnabledCache !== null && notificationsEnabledCache !== null) {
    return;
  }
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const pairs = await AsyncStorage.multiGet([
        HAPTICS_STORAGE_KEY,
        NOTIFICATIONS_STORAGE_KEY,
      ]);
      const hRaw = pairs[0]?.[1];
      const nRaw = pairs[1]?.[1];
      hapticsEnabledCache = hRaw === null ? true : hRaw === "1";
      notificationsEnabledCache = nRaw === null ? true : nRaw === "1";
    } catch {
      if (hapticsEnabledCache === null) hapticsEnabledCache = true;
      if (notificationsEnabledCache === null) notificationsEnabledCache = true;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
};

export const getHapticsEnabledSync = (): boolean => {
  return hapticsEnabledCache !== false;
};

export const getHapticsEnabled = async (): Promise<boolean> => {
  await initPreferences();
  return hapticsEnabledCache !== false;
};

export const setHapticsEnabled = async (enabled: boolean): Promise<void> => {
  hapticsEnabledCache = enabled;
  try {
    await AsyncStorage.setItem(HAPTICS_STORAGE_KEY, enabled ? "1" : "0");
  } catch {}
};

export const getNotificationsEnabledSync = (): boolean => {
  return notificationsEnabledCache !== false;
};

export const getNotificationsEnabled = async (): Promise<boolean> => {
  await initPreferences();
  return notificationsEnabledCache !== false;
};

export const getSystemNotificationPermissionSync = (): {
  granted: boolean;
  canAskAgain: boolean;
} | null => osPermCache;

export const getSystemNotificationPermission = async (): Promise<{
  granted: boolean;
  canAskAgain: boolean;
}> => {
  try {
    const expoPerm = await Notifications.getPermissionsAsync();
    let granted = expoPerm.status === "granted";
    const canAskAgain = expoPerm.canAskAgain !== false;

    try {
      const settings = await notifee.getNotificationSettings();
      if (
        settings.authorizationStatus === AuthorizationStatus.AUTHORIZED ||
        settings.authorizationStatus === AuthorizationStatus.PROVISIONAL
      ) {
        granted = true;
      } else if (settings.authorizationStatus === AuthorizationStatus.DENIED) {
        granted = false;
      }
    } catch {}

    osPermCache = { granted, canAskAgain };
    return osPermCache;
  } catch {
    return osPermCache ?? { granted: false, canAskAgain: true };
  }
};

export const setNotificationsEnabled = async (
  enabled: boolean
): Promise<{ enabled: boolean; blockedByOS: boolean }> => {
  if (!enabled) {
    notificationsEnabledCache = false;
    try {
      await AsyncStorage.setItem(NOTIFICATIONS_STORAGE_KEY, "0");
      await Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
      await notifee.cancelAllNotifications().catch(() => {});
    } catch {}
    return { enabled: false, blockedByOS: false };
  }

  let perm = await getSystemNotificationPermission();
  if (!perm.granted && perm.canAskAgain) {
    try {
      const req = await Notifications.requestPermissionsAsync();
      perm.granted = req.status === "granted";
      perm.canAskAgain = req.canAskAgain !== false;
    } catch {}
  }

  if (!perm.granted) {
    osPermCache = { granted: false, canAskAgain: perm.canAskAgain };
    notificationsEnabledCache = false;
    try {
      await AsyncStorage.setItem(NOTIFICATIONS_STORAGE_KEY, "0");
    } catch {}
    return { enabled: false, blockedByOS: true };
  }

  osPermCache = { granted: true, canAskAgain: true };
  notificationsEnabledCache = true;
  try {
    await AsyncStorage.setItem(NOTIFICATIONS_STORAGE_KEY, "1");
  } catch {}
  return { enabled: true, blockedByOS: false };
};
