import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState } from "react-native";
import { api, getIsNetworkConnected } from "./api";

/**
 * Batched sync engine.
 *
 * The reader produces two kinds of data: reading seconds (for the daily streak)
 * and reading progress (recent reads). Sending each one as its own request made
 * the app call the server every 10 seconds and drain battery + data.
 *
 * This module collects both into a local buffer and pushes one POST /sync call
 * at most every 60 seconds, plus one when the app goes to the background.
 * The buffer survives an app kill because it is mirrored in AsyncStorage.
 *
 * Nothing is removed from the buffer until the server confirms the batch, and
 * the server treats a repeated `batchId` as a no-op, so a retry cannot double
 * count reading time.
 */

const PENDING_SECONDS_KEY = "@readapt_pending_sync_seconds_v1";
const PENDING_PROGRESS_KEY = "@readapt_pending_sync_progress_v1";
const LEGACY_OFFLINE_SECONDS_KEY = "readapt_offline_pending_streak_seconds";

const MAX_PROGRESS_ENTRIES = 20;

/** How often the local buffer is pushed to the server. */
export const SYNC_FLUSH_INTERVAL_MS = 60_000;

type PendingProgress = {
  chapterId: string;
  readtill: string;
  total: string;
  updatedAt: number;
};

let pendingSeconds = 0;
let pendingProgress: Record<string, PendingProgress> = {};
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
let inFlight: Promise<boolean> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

const getTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
};

const ensureHydrated = async (): Promise<void> => {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;

  hydratePromise = (async () => {
    try {
      const [secondsRaw, progressRaw, legacyRaw] = await Promise.all([
        AsyncStorage.getItem(PENDING_SECONDS_KEY),
        AsyncStorage.getItem(PENDING_PROGRESS_KEY),
        AsyncStorage.getItem(LEGACY_OFFLINE_SECONDS_KEY),
      ]);

      const storedSeconds = Number(secondsRaw) || 0;
      const legacySeconds = Number(legacyRaw) || 0;
      pendingSeconds = Math.max(0, storedSeconds + legacySeconds);

      if (progressRaw) {
        const parsed = JSON.parse(progressRaw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          pendingProgress = parsed as Record<string, PendingProgress>;
        }
      }

      if (legacySeconds > 0) {
        await AsyncStorage.removeItem(LEGACY_OFFLINE_SECONDS_KEY).catch(() => {});
      }
    } catch {
      // Corrupt buffer: start clean rather than blocking the reader
    } finally {
      hydrated = true;
    }
  })();

  return hydratePromise;
};

const persist = async (): Promise<void> => {
  try {
    await Promise.all([
      AsyncStorage.setItem(PENDING_SECONDS_KEY, String(Math.max(0, Math.round(pendingSeconds)))),
      AsyncStorage.setItem(PENDING_PROGRESS_KEY, JSON.stringify(pendingProgress)),
    ]);
  } catch {}
};

const scheduleFlush = (): void => {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushSync();
  }, SYNC_FLUSH_INTERVAL_MS);
};

/**
 * Adds reading seconds to the local buffer. Local UI is already updated by the
 * caller, so this only needs to be cheap and durable.
 */
export const queueReadingSeconds = async (seconds: number): Promise<void> => {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  await ensureHydrated();
  pendingSeconds += seconds;
  await persist();
  scheduleFlush();
};

/**
 * Records the newest known reading position for a chapter. Only the latest value
 * per chapter is kept, so page-swiping cannot create a burst of writes.
 */
export const queueChapterProgress = async (
  chapterId: string,
  readtill: string | number,
  total: string | number
): Promise<void> => {
  if (!chapterId) return;
  await ensureHydrated();

  pendingProgress[String(chapterId)] = {
    chapterId: String(chapterId),
    readtill: String(readtill || "1"),
    total: String(total || "1"),
    updatedAt: Date.now(),
  };

  await persist();
  scheduleFlush();
};

/**
 * Pushes the buffer to the server. Safe to call at any time:
 * - one request at a time (single flight)
 * - no-op while offline
 * - values are only removed after a confirmed success
 */
export const flushSync = async (): Promise<boolean> => {
  await ensureHydrated();
  if (inFlight) return inFlight;
  if (!getIsNetworkConnected()) {
    // Retry on the next tick instead of waiting for new reading activity
    scheduleFlush();
    return false;
  }

  const secondsToSend = Math.max(0, Math.round(pendingSeconds));
  const progressToSend = Object.values(pendingProgress)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, MAX_PROGRESS_ENTRIES);

  if (secondsToSend <= 0 && progressToSend.length === 0) return true;

  const batchId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  inFlight = (async () => {
    try {
      const res = await api.post(
        "/sync",
        {
          secondsAdded: secondsToSend,
          timezone: getTimeZone(),
          batchId,
          progress: progressToSend.map((entry) => ({
            chapterId: entry.chapterId,
            readtill: entry.readtill,
            total: entry.total,
            updatedAt: entry.updatedAt || Date.now(),
          })),
        },
        { timeout: 10000, headers: { "x-silent-offline": "1" } }
      );

      if (!res?.data?.success) return false;

      pendingSeconds = Math.max(0, pendingSeconds - secondsToSend);

      for (const sent of progressToSend) {
        const current = pendingProgress[sent.chapterId];
        if (current && current.updatedAt <= sent.updatedAt) {
          delete pendingProgress[sent.chapterId];
        }
      }

      await persist();

      // New data may have arrived during the request, or a batch may exceed the
      // per-request progress cap. Keep the timer alive so it is not stuck.
      if (pendingSeconds > 0 || Object.keys(pendingProgress).length > 0) {
        scheduleFlush();
      }
      return true;
    } catch {
      // Kept in the buffer; retried on the next tick or when network returns
      scheduleFlush();
      return false;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
};

/** Reads the buffered seconds (used only for diagnostics). */
export const getPendingSyncSeconds = (): number => Math.max(0, Math.round(pendingSeconds));

/** Clears in-memory and persisted sync buffers on logout to prevent cross-account data leaks. */
export const resetSyncEngine = async (): Promise<void> => {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  pendingSeconds = 0;
  pendingProgress = {};
  hydrated = false;
  hydratePromise = null;
  await Promise.all([
    AsyncStorage.removeItem(PENDING_SECONDS_KEY).catch(() => {}),
    AsyncStorage.removeItem(PENDING_PROGRESS_KEY).catch(() => {}),
    AsyncStorage.removeItem(LEGACY_OFFLINE_SECONDS_KEY).catch(() => {}),
  ]);
};

// Flush when the app goes to the background so reading time is not lost on kill.
// A short delay lets other listeners queue their final seconds first.
try {
  AppState.addEventListener("change", (state) => {
    if (state.match(/inactive|background/)) {
      setTimeout(() => {
        void flushSync();
      }, 1500);
    }
  });
} catch {}
