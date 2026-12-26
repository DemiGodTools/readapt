// File: lib/coverPalette.ts
// Smart contrasting audio control theme extractor.
// - Uses `react-native-image-colors` on native Android Palette / iOS background threads (~5-15ms).
// - Safely guards the native require/call so older builds (before rebuild) never crash and
//   automatically activate with zero code changes once rebuilt.
// - Caches results in memory + AsyncStorage so repeat opens are instant.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { getStableImageCacheKey, isRenderableUrl } from "../components/props/CachedImage";

export interface AudioControlTheme {
  isDynamic: boolean;
  primary: string;
  thumb: string;
  trackBg: string;
  pillBg: string;
  pillIcon: string;
  rippleBg: string;
}

export const DEFAULT_AUDIO_THEME: AudioControlTheme = {
  isDynamic: false,
  primary: "#FFFFFF",
  thumb: "#FFFFFF",
  trackBg: "rgba(255, 255, 255, 0.24)",
  pillBg: "#F4F6F6",
  pillIcon: "#0D1313",
  rippleBg: "rgba(13, 19, 19, 0.2)",
};

const STORAGE_PREFIX = "@audio_cover_theme_v1:";
const themeCache = new Map<string, AudioControlTheme>();
const inFlight = new Map<string, Promise<AudioControlTheme>>();

let cachedNativeModule: {
  getColors: (uri: string, config?: Record<string, any>) => Promise<any>;
} | null | undefined = undefined;

/**
 * Lazily loads `react-native-image-colors`. Returns null if the native binary
 * hasn't been rebuilt with it yet (no crash on older dev clients/APKs).
 */
const getNativeImageColors = () => {
  if (cachedNativeModule !== undefined) return cachedNativeModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require("react-native-image-colors");
    const getColors = mod?.getColors || mod?.default?.getColors;
    cachedNativeModule = typeof getColors === "function" ? { getColors } : null;
  } catch {
    cachedNativeModule = null;
  }
  return cachedNativeModule;
};

const clamp = (val: number, min: number, max: number) =>
  Math.min(max, Math.max(min, val));

const parseHexOrRgb = (input?: string | null): [number, number, number] | null => {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw) return null;

  if (raw.startsWith("#")) {
    let hex = raw.slice(1);
    if (hex.length === 3) {
      hex = hex
        .split("")
        .map((c) => c + c)
        .join("");
    }
    if (hex.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(hex)) return null;
    const num = parseInt(hex, 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }

  const rgbMatch = raw.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (rgbMatch) {
    return [
      clamp(Number(rgbMatch[1]), 0, 255),
      clamp(Number(rgbMatch[2]), 0, 255),
      clamp(Number(rgbMatch[3]), 0, 255),
    ];
  }

  return null;
};

const rgbToHsl = (r: number, g: number, b: number): [number, number, number] => {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  return [h / 6, s, l];
};

const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
};

const toHex = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((c) => clamp(c, 0, 255).toString(16).padStart(2, "0")).join("")}`;

// WCAG 2.1 relative luminance
const getRelativeLuminance = (r: number, g: number, b: number): number => {
  const linear = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};

/**
 * Builds a high-contrast, dark-UI-safe control palette from any extracted hex/rgb color.
 * - Lifts very dark cover colors so the progress bar & Play/Pause pill never disappear.
 * - Softens over-saturated neon shades for a clean, premium look.
 * - Picks #0D1313 or #FFFFFF icon color automatically via WCAG relative luminance.
 */
export const buildAudioThemeFromColor = (
  rawColor?: string | null
): AudioControlTheme => {
  const rgb = parseHexOrRgb(rawColor);
  if (!rgb) return DEFAULT_AUDIO_THEME;

  const [h, rawS, rawL] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

  // Neutral grey/black/white covers stay on crisp default white UI
  if (rawS < 0.12) {
    return DEFAULT_AUDIO_THEME;
  }

  const s = clamp(rawS, 0.34, 0.78);
  const l = clamp(rawL, 0.56, 0.76);

  const [pr, pg, pb] = hslToRgb(h, s, l);
  const primary = toHex(pr, pg, pb);

  // Slightly brighter thumb for crisp separation against filled track
  const [tr, tg, tb] = hslToRgb(
    h,
    clamp(s * 0.9, 0.26, 0.72),
    clamp(l + 0.1, 0.68, 0.9)
  );
  const thumb = toHex(tr, tg, tb);

  const luminance = getRelativeLuminance(pr, pg, pb);
  const useDarkIcon = luminance > 0.32;

  return {
    isDynamic: true,
    primary,
    thumb,
    trackBg: `rgba(${pr}, ${pg}, ${pb}, 0.26)`,
    pillBg: primary,
    pillIcon: useDarkIcon ? "#0D1313" : "#FFFFFF",
    rippleBg: useDarkIcon ? "rgba(13, 19, 19, 0.2)" : "rgba(255, 255, 255, 0.26)",
  };
};

const pickBestSwatch = (result: any): string | null => {
  if (!result || typeof result !== "object") return null;

  const candidates =
    result.platform === "android"
      ? [result.vibrant, result.lightVibrant, result.dominant, result.average, result.muted]
      : result.platform === "ios"
      ? [result.primary, result.secondary, result.detail, result.background]
      : [result.vibrant, result.dominant, result.primary, result.secondary];

  // Prefer the first chromatic (non-grey/black/white) swatch
  for (const hex of candidates) {
    const rgb = parseHexOrRgb(hex);
    if (!rgb) continue;
    const [, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    if (s >= 0.15) return hex;
  }

  return candidates.find((c) => typeof c === "string" && c.trim().length > 0) || null;
};

const getCacheKey = (book: any): string => {
  const coverUri = book?.cover || book?.image || "";
  const stable = getStableImageCacheKey(coverUri);
  if (stable) return stable;
  const id = book?._id || book?.id || "";
  return id ? `book:${id}` : "";
};

const cacheSet = (key: string, theme: AudioControlTheme) => {
  if (!key) return;
  if (themeCache.size > 120) themeCache.clear();
  themeCache.set(key, theme);
};

/**
 * Synchronous instant lookup: checks in-memory cache and explicit backend fields.
 * Always safe to call during render.
 */
export const resolveAudioControlTheme = (book: any): AudioControlTheme => {
  if (!book) return DEFAULT_AUDIO_THEME;

  const rawColor =
    book?.accentColor ||
    book?.dominantColor ||
    book?.themeColor ||
    book?.coverColor ||
    null;

  if (rawColor && typeof rawColor === "string") {
    const key = `${book?._id || book?.id || ""}:${rawColor.trim().toLowerCase()}`;
    const cached = themeCache.get(key);
    if (cached) return cached;
    const built = buildAudioThemeFromColor(rawColor);
    cacheSet(key, built);
    return built;
  }

  const key = getCacheKey(book);
  if (key && themeCache.has(key)) {
    return themeCache.get(key) as AudioControlTheme;
  }

  return DEFAULT_AUDIO_THEME;
};

/**
 * Async non-blocking extractor:
 * 1. Memory cache / explicit backend color (0ms)
 * 2. AsyncStorage persisted theme (fast local read)
 * 3. Native `react-native-image-colors` extraction on background thread (low quality = fastest)
 * Falls back cleanly to DEFAULT_AUDIO_THEME on any error or pre-rebuild binary.
 */
export const extractAudioControlTheme = async (
  book: any
): Promise<AudioControlTheme> => {
  if (!book) return DEFAULT_AUDIO_THEME;

  const syncTheme = resolveAudioControlTheme(book);
  if (syncTheme.isDynamic) return syncTheme;

  const coverUri = book?.cover || book?.image;
  const key = getCacheKey(book);
  if (!key || !isRenderableUrl(coverUri)) return DEFAULT_AUDIO_THEME;

  const existing = inFlight.get(key);
  if (existing) return existing;

  const task = (async (): Promise<AudioControlTheme> => {
    try {
      // 1. Check persisted cache first (zero native sampling across restarts)
      const persisted = await AsyncStorage.getItem(`${STORAGE_PREFIX}${key}`);
      if (persisted) {
        const parsed = JSON.parse(persisted) as AudioControlTheme;
        if (parsed && typeof parsed.pillBg === "string" && typeof parsed.pillIcon === "string") {
          cacheSet(key, parsed);
          return parsed;
        }
      }

      // 2. Native background extraction (no-op if binary hasn't been rebuilt yet)
      const nativeMod = getNativeImageColors();
      if (!nativeMod) return DEFAULT_AUDIO_THEME;

      const result = await nativeMod.getColors(coverUri, {
        fallback: "#FFFFFF",
        cache: true,
        key,
        quality: "low",
      });

      const bestHex = pickBestSwatch(result);
      const theme = buildAudioThemeFromColor(bestHex);
      cacheSet(key, theme);

      // Persist asynchronously so next open is instant
      AsyncStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(theme)).catch(() => {});
      return theme;
    } catch {
      // Native module missing in old build or image failed — silently stay white
      return DEFAULT_AUDIO_THEME;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, task);
  return task;
};
