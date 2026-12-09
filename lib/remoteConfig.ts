import { Platform } from "react-native";

export interface CountdownConfig {
  enabled: boolean;
  label: string;
  targetAt: string | null;
  infoText: string;
}

export interface AppRemoteConfigValues {
  earlyReaderPhase: boolean;
  isEarlyBadgeLive: boolean;
  minSupportedVersion: string;
  latestVersion: string;
  storeUrl: string;
  updateTitle: string;
  updateMessage: string;
  releaseNotes: string[];
  countdown: CountdownConfig;
  source: "firebase" | "default";
}

const DEFAULT_PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.readapt.app";

const DEFAULT_VALUES: Record<string, string | number | boolean> = {
  early_reader_phase: true,
  is_early_badge_live: false,
  min_supported_version_android: "1.0.0",
  latest_version_android: "1.0.0",
  min_supported_version_ios: "1.0.0",
  latest_version_ios: "1.0.0",
  play_store_url: DEFAULT_PLAY_STORE_URL,
  app_store_url: "",
  update_title: "Update Available",
  update_message:
    "A brand new version of READAPT is available with new modules, features, and performance improvements. Please update to continue reading.",
  update_release_notes: JSON.stringify([
    "New exclusive book series and daily reading tracks",
    "Enhanced audio playback and smoother chapter reading",
    "Performance optimizations and security improvements",
  ]),
  countdown_config: JSON.stringify({
    enabled: false,
    label: "Launching in",
    targetAt: null,
    infoText: "",
  }),
};

// In-memory coalesced fetch + short session cache so multiple screens don't re-trigger native bridge
const SESSION_SYNC_COOLDOWN_MS = 60_000;
let lastSyncAt = 0;
let inflightSync: Promise<AppRemoteConfigValues | null> | null = null;
let cachedSnapshot: AppRemoteConfigValues | null = null;

function parseReleaseNotes(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item).trim()).filter(Boolean);
    }
  } catch {
    // Ignore malformed JSON
  }
  return JSON.parse(String(DEFAULT_VALUES.update_release_notes));
}

function parseCountdown(raw: string): CountdownConfig {
  try {
    const parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed?.enabled),
      label:
        typeof parsed?.label === "string" && parsed.label.trim()
          ? parsed.label.trim()
          : "Launching in",
      targetAt:
        typeof parsed?.targetAt === "string" && parsed.targetAt.trim()
          ? parsed.targetAt.trim()
          : null,
      infoText: typeof parsed?.infoText === "string" ? parsed.infoText : "",
    };
  } catch {
    return { enabled: false, label: "Launching in", targetAt: null, infoText: "" };
  }
}

function readSnapshot(rcModule: any, rc: any, source: "firebase" | "default"): AppRemoteConfigValues {
  const isIos = Platform.OS === "ios";
  const minKey = isIos ? "min_supported_version_ios" : "min_supported_version_android";
  const latestKey = isIos ? "latest_version_ios" : "latest_version_android";
  const storeKey = isIos ? "app_store_url" : "play_store_url";

  const storeRaw = rcModule.getString(rc, storeKey);
  const storeUrl =
    storeRaw && storeRaw.trim().length > 0
      ? storeRaw.trim()
      : DEFAULT_PLAY_STORE_URL;

  return {
    earlyReaderPhase: rcModule.getBoolean(rc, "early_reader_phase"),
    isEarlyBadgeLive: rcModule.getBoolean(rc, "is_early_badge_live"),
    minSupportedVersion: rcModule.getString(rc, minKey) || "1.0.0",
    latestVersion: rcModule.getString(rc, latestKey) || "1.0.0",
    storeUrl,
    updateTitle: rcModule.getString(rc, "update_title") || String(DEFAULT_VALUES.update_title),
    updateMessage:
      rcModule.getString(rc, "update_message") || String(DEFAULT_VALUES.update_message),
    releaseNotes: parseReleaseNotes(rcModule.getString(rc, "update_release_notes")),
    countdown: parseCountdown(rcModule.getString(rc, "countdown_config")),
    source,
  };
}

/**
 * Fetches & activates Firebase Remote Config safely in the background.
 * - Uses native CDN cache (5 min in prod, 0 in dev) so app startup never stalls.
 * - Returns null if native Remote Config module isn't linked in the current binary.
 */
export async function syncRemoteConfig(forceRefresh = false): Promise<AppRemoteConfigValues | null> {
  const now = Date.now();
  if (!forceRefresh && cachedSnapshot && now - lastSyncAt < SESSION_SYNC_COOLDOWN_MS) {
    return cachedSnapshot;
  }

  if (inflightSync) {
    return inflightSync;
  }

  inflightSync = (async () => {
    try {
      const rcModule = require("@react-native-firebase/remote-config");
      const rc = rcModule.getRemoteConfig();
      rc.defaultConfig = DEFAULT_VALUES;
      rc.settings = {
        minimumFetchIntervalMillis: forceRefresh || __DEV__ ? 0 : 300_000, // 5 min prod cache
        fetchTimeoutMillis: 8_000,
      };

      await rcModule.ensureInitialized(rc);
      await rcModule.fetchAndActivate(rc);

      const snapshot = readSnapshot(rcModule, rc, "firebase");
      cachedSnapshot = snapshot;
      lastSyncAt = Date.now();
      return snapshot;
    } catch (err) {
      if (__DEV__) {
        console.warn("[RemoteConfig] Native sync unavailable, using fallback:", err);
      }
      return cachedSnapshot;
    } finally {
      inflightSync = null;
    }
  })();

  return inflightSync;
}

/**
 * Synchronous read of the last activated Remote Config snapshot (if synced).
 */
export function getCachedRemoteConfig(): AppRemoteConfigValues | null {
  return cachedSnapshot;
}

/**
 * Foreground-only real-time Firebase Remote Config listener.
 * Activates published changes immediately while app is open, and returns an unsubscribe
 * function so caller can tear it down in background (zero background battery drain).
 */
export function subscribeForegroundRemoteConfig(
  onUpdate: (values: AppRemoteConfigValues) => void
): () => void {
  try {
    const rcModule = require("@react-native-firebase/remote-config");
    const rc = rcModule.getRemoteConfig();
    rc.defaultConfig = DEFAULT_VALUES;

    const unsubscribe = rcModule.onConfigUpdate(rc, {
      next: async () => {
        try {
          await rcModule.activate(rc);
          const snapshot = readSnapshot(rcModule, rc, "firebase");
          cachedSnapshot = snapshot;
          lastSyncAt = Date.now();
          onUpdate(snapshot);
        } catch (err) {
          if (__DEV__) {
            console.warn("[RemoteConfig] Real-time activate failed:", err);
          }
        }
      },
      error: (err: any) => {
        if (__DEV__) {
          console.warn("[RemoteConfig] onConfigUpdate error:", err);
        }
      },
      complete: () => {},
    });

    return typeof unsubscribe === "function" ? unsubscribe : () => {};
  } catch {
    return () => {};
  }
}
