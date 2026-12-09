import * as Updates from "expo-updates";

// Check at most once every 30 minutes on foreground resume (zero spam / zero battery drain)
const OTA_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

let lastOtaCheckAt = 0;
let inflightOtaCheck: Promise<{ downloaded: boolean }> | null = null;
let hasNotifiedPendingRestart = false;

/**
 * Safely checks for and downloads an Expo EAS OTA update in the background.
 * - Skips in __DEV__, Expo Go, or when expo-updates is disabled.
 * - Never interrupts active reading or audio playback with a forced reload;
 *   downloaded updates apply automatically on the next cold start.
 */
export async function checkAndFetchOtaUpdate(
  force = false
): Promise<{ downloaded: boolean }> {
  if (__DEV__ || !Updates.isEnabled) {
    return { downloaded: false };
  }

  const now = Date.now();
  if (!force && now - lastOtaCheckAt < OTA_CHECK_COOLDOWN_MS) {
    return { downloaded: false };
  }

  if (inflightOtaCheck) {
    return inflightOtaCheck;
  }

  inflightOtaCheck = (async () => {
    try {
      lastOtaCheckAt = Date.now();
      const update = await Updates.checkForUpdateAsync();
      if (!update.isAvailable) {
        return { downloaded: false };
      }

      const fetchResult = await Updates.fetchUpdateAsync();
      if (fetchResult.isNew && !hasNotifiedPendingRestart) {
        hasNotifiedPendingRestart = true;
        return { downloaded: true };
      }
      return { downloaded: false };
    } catch {
      // Non-fatal: offline or CDN unreachable; native launch check handles next start
      return { downloaded: false };
    } finally {
      inflightOtaCheck = null;
    }
  })();

  return inflightOtaCheck;
}

export function getOtaDiagnostics() {
  return {
    isEnabled: Updates.isEnabled,
    channel: Updates.channel || "production",
    runtimeVersion: Updates.runtimeVersion || "1.0.0",
    updateId: Updates.updateId || null,
    isEmbeddedLaunch: Updates.isEmbeddedLaunch,
  };
}
