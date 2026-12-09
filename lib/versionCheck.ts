import axios from "axios";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { ROOT_API_BASE, LOCAL_API_BASE } from "./api";
import { syncRemoteConfig } from "./remoteConfig";

export type UpdateType = "NONE" | "OPTIONAL_UPDATE" | "FORCE_UPDATE";

export interface VersionInfo {
  forceUpdate: boolean;
  updateType: UpdateType;
  minVersion: string;
  latestVersion: string;
  storeUrl: string;
  title: string;
  message: string;
  releaseNotes?: string[];
}

export interface VersionCheckResult {
  updateType: UpdateType;
  shouldForceUpdate: boolean;
  shouldShowOptionalUpdate: boolean;
  versionInfo: VersionInfo | null;
  isEarlyBadgeLive: boolean | null;
}

export const APP_CURRENT_VERSION = Constants.expoConfig?.version || "1.0.0";

// Fallback backend API throttle: 4 hours (used only if Firebase Remote Config is unavailable)
export const VERSION_CHECK_THROTTLE_MS = 4 * 60 * 60 * 1000;

// Snooze optional update prompt for 24 hours after user taps "Maybe Later"
export const OPTIONAL_UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1000;

const STORAGE_KEY_LAST_CHECK = "@readapt_last_version_check_time";
const STORAGE_KEY_CACHED_RESULT = "@readapt_last_version_check_result";
const STORAGE_KEY_OPTIONAL_SNOOZE = "@readapt_optional_update_snooze_v1";

/**
 * Returns true if current is strictly older than target.
 * e.g. isVersionOlder("1.0.0", "1.1.0") -> true
 */
export function isVersionOlder(current: string, target: string): boolean {
  try {
    const parse = (v: string) =>
      v
        .replace(/[^0-9.]/g, "")
        .split(".")
        .map((p) => parseInt(p, 10) || 0);

    const [cMaj = 0, cMin = 0, cPat = 0] = parse(current);
    const [tMaj = 0, tMin = 0, tPat = 0] = parse(target);

    if (cMaj !== tMaj) return cMaj < tMaj;
    if (cMin !== tMin) return cMin < tMin;
    return cPat < tPat;
  } catch {
    return false;
  }
}

async function isOptionalUpdateSnoozed(latestVersion: string): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY_OPTIONAL_SNOOZE);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (parsed?.version !== latestVersion) return false;
    const snoozedAt = Number(parsed?.snoozedAt || 0);
    return Number.isFinite(snoozedAt) && Date.now() - snoozedAt < OPTIONAL_UPDATE_SNOOZE_MS;
  } catch {
    return false;
  }
}

export async function snoozeOptionalUpdate(latestVersion: string): Promise<void> {
  try {
    await AsyncStorage.setItem(
      STORAGE_KEY_OPTIONAL_SNOOZE,
      JSON.stringify({ version: latestVersion, snoozedAt: Date.now() })
    );
  } catch {
    // Non-fatal
  }
}

function evaluateVersions(
  minVersion: string,
  latestVersion: string,
  meta: {
    storeUrl: string;
    title: string;
    message: string;
    releaseNotes?: string[];
  },
  forceFlag = false
): { updateType: UpdateType; versionInfo: VersionInfo } {
  const belowMin = isVersionOlder(APP_CURRENT_VERSION, minVersion || "1.0.0");
  const belowLatest = isVersionOlder(APP_CURRENT_VERSION, latestVersion || "1.0.0");

  let updateType: UpdateType = "NONE";
  if (forceFlag || belowMin) {
    updateType = "FORCE_UPDATE";
  } else if (belowLatest) {
    updateType = "OPTIONAL_UPDATE";
  }

  return {
    updateType,
    versionInfo: {
      forceUpdate: updateType === "FORCE_UPDATE",
      updateType,
      minVersion,
      latestVersion,
      storeUrl: meta.storeUrl,
      title: meta.title,
      message: meta.message,
      releaseNotes: meta.releaseNotes,
    },
  };
}

/**
 * Checks app update state:
 * 1. Primary: Firebase Remote Config (Google CDN, offline-cached, zero server load)
 * 2. Fallback: Backend `/api/system/version` if native Remote Config isn't available
 */
export async function checkAppVersion(forceRefresh = false): Promise<VersionCheckResult> {
  // 1. Primary path: Firebase Remote Config
  const rc = await syncRemoteConfig(forceRefresh);
  if (rc) {
    const { updateType, versionInfo } = evaluateVersions(
      rc.minSupportedVersion,
      rc.latestVersion,
      {
        storeUrl: rc.storeUrl,
        title: rc.updateTitle,
        message: rc.updateMessage,
        releaseNotes: rc.releaseNotes,
      }
    );

    const snoozed =
      updateType === "OPTIONAL_UPDATE" && !forceRefresh
        ? await isOptionalUpdateSnoozed(versionInfo.latestVersion)
        : false;

    return {
      updateType,
      shouldForceUpdate: updateType === "FORCE_UPDATE",
      shouldShowOptionalUpdate: updateType === "OPTIONAL_UPDATE" && !snoozed,
      versionInfo,
      isEarlyBadgeLive: rc.isEarlyBadgeLive,
    };
  }

  // 2. Fallback path: Backend API (e.g. if native Remote Config module isn't linked yet)
  try {
    const now = Date.now();
    if (!forceRefresh && !__DEV__) {
      try {
        const lastCheckRaw = await AsyncStorage.getItem(STORAGE_KEY_LAST_CHECK);
        if (lastCheckRaw) {
          const lastCheckTime = parseInt(lastCheckRaw, 10);
          if (Number.isFinite(lastCheckTime) && now - lastCheckTime < VERSION_CHECK_THROTTLE_MS) {
            const cachedRaw = await AsyncStorage.getItem(STORAGE_KEY_CACHED_RESULT);
            if (cachedRaw) {
              const parsed = JSON.parse(cachedRaw);
              const uType: UpdateType = parsed.updateType || (parsed.shouldForceUpdate ? "FORCE_UPDATE" : "NONE");
              const snoozed =
                uType === "OPTIONAL_UPDATE"
                  ? await isOptionalUpdateSnoozed(parsed.versionInfo?.latestVersion || "")
                  : false;
              return {
                updateType: uType,
                shouldForceUpdate: uType === "FORCE_UPDATE",
                shouldShowOptionalUpdate: uType === "OPTIONAL_UPDATE" && !snoozed,
                versionInfo: parsed.versionInfo || null,
                isEarlyBadgeLive: null,
              };
            }
          }
        }
      } catch {
        // Continue to network fetch
      }
    }

    const platform = Platform.OS === "ios" ? "ios" : "android";
    const query = `platform=${platform}&currentVersion=${encodeURIComponent(APP_CURRENT_VERSION)}&_t=${now}`;

    let res: any = null;
    try {
      res = await axios.get<VersionInfo>(`${ROOT_API_BASE}/system/version?${query}`, {
        timeout: 4000,
      });
    } catch (primaryErr) {
      if (__DEV__ && LOCAL_API_BASE) {
        try {
          res = await axios.get<VersionInfo>(`${LOCAL_API_BASE}/system/version?${query}`, {
            timeout: 4000,
          });
        } catch {}
      }
      if (!res) throw primaryErr;
    }

    if (res?.data) {
      const data = res.data;
      const { updateType, versionInfo } = evaluateVersions(
        data.minVersion || "1.0.0",
        data.latestVersion || "1.0.0",
        {
          storeUrl:
            data.storeUrl || "https://play.google.com/store/apps/details?id=com.readapt.app",
          title: data.title || "Update Available",
          message:
            data.message ||
            "A new version of READAPT is available with improvements and new features.",
          releaseNotes: data.releaseNotes,
        },
        Boolean(data.forceUpdate)
      );

      try {
        await AsyncStorage.setItem(STORAGE_KEY_LAST_CHECK, String(now));
        await AsyncStorage.setItem(
          STORAGE_KEY_CACHED_RESULT,
          JSON.stringify({ updateType, shouldForceUpdate: updateType === "FORCE_UPDATE", versionInfo })
        );
      } catch {}

      const snoozed =
        updateType === "OPTIONAL_UPDATE" && !forceRefresh
          ? await isOptionalUpdateSnoozed(versionInfo.latestVersion)
          : false;

      return {
        updateType,
        shouldForceUpdate: updateType === "FORCE_UPDATE",
        shouldShowOptionalUpdate: updateType === "OPTIONAL_UPDATE" && !snoozed,
        versionInfo,
        isEarlyBadgeLive: null,
      };
    }
  } catch {
    try {
      const cachedRaw = await AsyncStorage.getItem(STORAGE_KEY_CACHED_RESULT);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        if (parsed.shouldForceUpdate) {
          return {
            updateType: "FORCE_UPDATE",
            shouldForceUpdate: true,
            shouldShowOptionalUpdate: false,
            versionInfo: parsed.versionInfo || null,
            isEarlyBadgeLive: null,
          };
        }
      }
    } catch {}
  }

  return {
    updateType: "NONE",
    shouldForceUpdate: false,
    shouldShowOptionalUpdate: false,
    versionInfo: null,
    isEarlyBadgeLive: null,
  };
}

export async function clearVersionCheckThrottle(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([
      STORAGE_KEY_LAST_CHECK,
      STORAGE_KEY_CACHED_RESULT,
      STORAGE_KEY_OPTIONAL_SNOOZE,
    ]);
  } catch {}
}
