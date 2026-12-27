import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "./api";

const FEED_SWR_MS = 15_000;

let cachedFeedPayload: any = null;
let lastFeedFetchedAt = 0;
let inFlightFeedPromise: Promise<any> | null = null;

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
    const headers: Record<string, string> = {};
    if (accessToken && typeof accessToken === "string" && accessToken.trim()) {
      headers.Authorization = `Bearer ${accessToken.trim()}`;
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
