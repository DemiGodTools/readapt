import axios from "axios";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ROOT_API_BASE, LOCAL_API_BASE } from "./api";
import { CountdownConfig, syncRemoteConfig } from "./remoteConfig";

const STORAGE_KEY_COUNTDOWN = "@readapt_countdown_cache_v1";
const FALLBACK_COOLDOWN_MS = 5 * 60 * 1000; // 5 min throttle when falling back to HTTP

export interface ResolvedCountdownState {
  config: CountdownConfig;
  serverTimeOffsetMs: number;
}

let lastHttpFallbackAt = 0;

/**
 * Fetches countdown config without hammering the database:
 * 1. Primary: Firebase Remote Config (Google CDN, 5-min native cache, offline-safe)
 * 2. Fallback: Public /api/system/countdown (60s CDN cache, 5-min client throttle)
 * 3. Offline cache: AsyncStorage last-known config + server clock offset
 */
export async function loadCountdownConfig(
  forceRefresh = false
): Promise<ResolvedCountdownState | null> {
  // 1. Primary: Firebase Remote Config
  const rc = await syncRemoteConfig(forceRefresh);
  if (rc?.countdown) {
    const state: ResolvedCountdownState = {
      config: rc.countdown,
      serverTimeOffsetMs: 0,
    };
    try {
      await AsyncStorage.setItem(STORAGE_KEY_COUNTDOWN, JSON.stringify(state));
    } catch {}
    return state;
  }

  // 2. Cached state if within HTTP fallback throttle
  const cached = await readCachedCountdown();
  const now = Date.now();
  if (!forceRefresh && !__DEV__ && cached && now - lastHttpFallbackAt < FALLBACK_COOLDOWN_MS) {
    return cached;
  }

  // 3. Fallback: Public cached backend endpoint
  try {
    lastHttpFallbackAt = now;
    let res: any = null;
    try {
      res = await axios.get(`${ROOT_API_BASE}/system/countdown`, { timeout: 4000 });
    } catch (primaryErr) {
      if (__DEV__ && LOCAL_API_BASE) {
        try {
          res = await axios.get(`${LOCAL_API_BASE}/system/countdown`, { timeout: 4000 });
        } catch {}
      }
      if (!res) throw primaryErr;
    }

    if (res?.data?.countdown) {
      const serverNowMs = res.data.serverNow ? Date.parse(res.data.serverNow) : NaN;
      const offset = Number.isFinite(serverNowMs) ? serverNowMs - Date.now() : 0;
      const state: ResolvedCountdownState = {
        config: {
          enabled: Boolean(res.data.countdown.enabled),
          label: res.data.countdown.label || "Launching in",
          targetAt: res.data.countdown.targetAt || null,
          infoText: res.data.countdown.infoText || "",
        },
        serverTimeOffsetMs: offset,
      };
      try {
        await AsyncStorage.setItem(STORAGE_KEY_COUNTDOWN, JSON.stringify(state));
      } catch {}
      return state;
    }
  } catch {
    // Offline or error: return cached state if available
  }

  return cached;
}

export async function readCachedCountdown(): Promise<ResolvedCountdownState | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY_COUNTDOWN);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.config) return null;
    return {
      config: parsed.config as CountdownConfig,
      serverTimeOffsetMs: Number(parsed.serverTimeOffsetMs || 0),
    };
  } catch {
    return null;
  }
}

export interface RemainingParts {
  isActive: boolean;
  formatted: string;
  remainingMs: number;
}

export function computeRemaining(
  config: CountdownConfig | null | undefined,
  serverTimeOffsetMs = 0,
  nowMs = Date.now()
): RemainingParts {
  if (!config?.enabled || !config?.targetAt) {
    return { isActive: false, formatted: "", remainingMs: 0 };
  }

  const targetMs = Date.parse(config.targetAt);
  if (!Number.isFinite(targetMs)) {
    return { isActive: false, formatted: "", remainingMs: 0 };
  }

  const effectiveNow = nowMs + serverTimeOffsetMs;
  const remainingMs = targetMs - effectiveNow;
  if (remainingMs <= 0) {
    return { isActive: false, formatted: "", remainingMs: 0 };
  }

  const totalSec = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");

  const formatted =
    days > 0
      ? `${pad(days)}d : ${pad(hours)}h : ${pad(mins)}m : ${pad(secs)}s`
      : `${pad(hours)}h : ${pad(mins)}m : ${pad(secs)}s`;

  return { isActive: true, formatted, remainingMs };
}
