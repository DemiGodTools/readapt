import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { api } from "./api";

const FEED_SWR_MS = 15_000;

let cachedFeedPayload: any = null;
let lastFeedFetchedAt = 0;
let inFlightFeedPromise: Promise<any> | null = null;

async function resolveAuthToken(explicitToken?: string | null): Promise<string | null> {
  if (explicitToken && typeof explicitToken === "string" && explicitToken.trim()) {
    return explicitToken.trim();
  }
  try {
    const secure = await SecureStore.getItemAsync("accessToken");
    if (secure) {
      try {
        const parsed = JSON.parse(secure);
        const t = parsed?.token || (typeof parsed === "string" ? parsed : null);
        if (t && String(t).trim()) return String(t).trim();
      } catch {
        if (secure.trim()) return secure.trim();
      }
    }
    const stored = await AsyncStorage.getItem("accessToken");
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        const t = parsed?.token || (typeof parsed === "string" ? parsed : null);
        if (t && String(t).trim()) return String(t).trim();
      } catch {
        if (stored.trim()) return stored.trim();
      }
    }
  } catch {}
  return null;
}

export function invalidateFeedCache(): void {
  lastFeedFetchedAt = 0;
}

export function getInMemoryFeed(): { payload: any; fetchedAt: number } {
  return { payload: cachedFeedPayload, fetchedAt: lastFeedFetchedAt };
}

/**
 * Shared single-flight /feed fetcher across Home, AllSeries, and fallbacks.
 * Prevents duplicate concurrent /feed requests when multiple screens mount or focus.
 */
export async function fetchFeedShared(options?: {
  accessToken?: string | null;
  force?: boolean;
  timeoutMs?: number;
  maxAgeMs?: number;
}): Promise<any> {
  const {
    accessToken,
    force = false,
    timeoutMs = 15_000,
    maxAgeMs = FEED_SWR_MS,
  } = options || {};

  if (!force && cachedFeedPayload && Date.now() - lastFeedFetchedAt < maxAgeMs) {
    return cachedFeedPayload;
  }

  if (inFlightFeedPromise) {
    return inFlightFeedPromise;
  }

  inFlightFeedPromise = (async () => {
    const headers: Record<string, string> = { "x-skip-retry": "1" };
    const token = await resolveAuthToken(accessToken);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await api.get("/feed", {
      headers,
      timeout: timeoutMs,
    });
    const payload = res?.data?.data ?? res?.data;
    if (payload) {
      cachedFeedPayload = payload;
      lastFeedFetchedAt = Date.now();
      AsyncStorage.setItem("cached_feed_data", JSON.stringify(payload)).catch(() => {});
    }
    return payload;
  })().finally(() => {
    inFlightFeedPromise = null;
  });

  return inFlightFeedPromise;
}
