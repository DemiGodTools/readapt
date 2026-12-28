import AsyncStorage from "@react-native-async-storage/async-storage";

export const MAX_DAILY_USERNAME_CHANGES = 2;

export type DailyUsernameUsage = {
  used: number;
  remaining: number;
};

type StoredEntry = {
  date: string;
  count: number;
};

const STORAGE_PREFIX = "@username_daily_changes_v1:";

// Synchronous in-memory cache keyed by normalized userKey for instant UI reads
const memoryCache = new Map<string, StoredEntry>();

const normalizeUserKey = (userKey: string): string =>
  String(userKey || "").trim().toLowerCase();

const getStorageKey = (userKey: string): string =>
  `${STORAGE_PREFIX}${normalizeUserKey(userKey)}`;

/**
 * Local device calendar date (YYYY-MM-DD).
 * Intentionally avoids toISOString() so rollover happens at local midnight, not UTC.
 */
const getTodayLocalDateKey = (): string => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const toUsage = (entry?: StoredEntry | null): DailyUsernameUsage => {
  const today = getTodayLocalDateKey();
  const used = entry && entry.date === today ? Math.max(0, entry.count) : 0;
  return {
    used,
    remaining: Math.max(0, MAX_DAILY_USERNAME_CHANGES - used),
  };
};

export const getDailyUsernameUsageSync = (userKey: string): DailyUsernameUsage => {
  const normalized = normalizeUserKey(userKey);
  if (!normalized) {
    return { used: 0, remaining: MAX_DAILY_USERNAME_CHANGES };
  }
  return toUsage(memoryCache.get(normalized));
};

export const loadDailyUsernameUsage = async (
  userKey: string
): Promise<DailyUsernameUsage> => {
  const normalized = normalizeUserKey(userKey);
  if (!normalized) {
    return { used: 0, remaining: MAX_DAILY_USERNAME_CHANGES };
  }

  try {
    const raw = await AsyncStorage.getItem(getStorageKey(normalized));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredEntry>;
      if (parsed && typeof parsed.date === "string" && typeof parsed.count === "number") {
        const entry: StoredEntry = { date: parsed.date, count: parsed.count };
        memoryCache.set(normalized, entry);
        return toUsage(entry);
      }
    }
  } catch {}

  const empty: StoredEntry = { date: getTodayLocalDateKey(), count: 0 };
  memoryCache.set(normalized, empty);
  return toUsage(empty);
};

export const incrementDailyUsernameUsage = async (
  userKey: string
): Promise<DailyUsernameUsage> => {
  const normalized = normalizeUserKey(userKey);
  if (!normalized) {
    return { used: 0, remaining: MAX_DAILY_USERNAME_CHANGES };
  }

  const today = getTodayLocalDateKey();
  const current = await loadDailyUsernameUsage(normalized);
  const nextCount = current.used + 1;
  const nextEntry: StoredEntry = { date: today, count: nextCount };

  memoryCache.set(normalized, nextEntry);
  try {
    await AsyncStorage.setItem(getStorageKey(normalized), JSON.stringify(nextEntry));
  } catch {}

  return toUsage(nextEntry);
};
