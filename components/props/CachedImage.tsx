import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Image as ExpoImage, type ImageContentFit } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import * as Network from "expo-network";
import { getThumbFallbackUrl } from "../../lib/imageUrl";

/**
 * CachedImage
 * ---------------------------------------------------------------------------
 * The single image component for every remote picture in the app.
 *
 * Why not React Native's <Image>?
 *   - It keeps decoded bitmaps in memory only, so a cold start re-downloads
 *     everything the user already saw yesterday.
 *   - It decodes at the source resolution, so a 4000px screenshot costs the
 *     same RAM whether it paints into a 40px avatar or a full-width hero.
 *
 * expo-image uses SDWebImage (iOS) / Glide (Android):
 *   - `cachePolicy="memory-disk"` keeps bytes on disk across app launches,
 *     so repeat views are instant and work offline.
 *   - `allowDownscaling` decodes straight to the view size (flat RAM).
 *   - `recyclingKey` stops wrong-image flashes in re-cycled lists.
 *   - `transition` gives a soft fade on first paint instead of a hard pop.
 *
 * Every instance also renders an instant, network-free placeholder (gradient +
 * initial) underneath the image, so a slow or failed network never shows an
 * empty grey box. No remote placeholder services are involved.
 */

export const IMAGE_CACHE_POLICY = "memory-disk" as const;

export type ImagePriority = "low" | "normal" | "high";

export const isRenderableUrl = (value?: string | null): value is string => {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed !== "null" && trimmed !== "undefined";
};

/**
 * Produces a stable disk-cache key that ignores rotating CDN `?exp=...&sig=...`
 * and `?Authorization=...` query params and unifies `/api/media/<key>`,
 * `cdn.373767.xyz/<key>`, and `b2cdn.373767.xyz/file/<bucket>/<key>`.
 */
export const getStableImageCacheKey = (value?: string | null): string => {
  if (!isRenderableUrl(value)) return "";
  const trimmed = value.trim();
  const withoutQuery = trimmed.split("?")[0];
  if (withoutQuery.includes("/api/media/")) {
    const key = withoutQuery.split("/api/media/")[1]?.replace(/^\/+/, "");
    if (key) return `media:${decodeURIComponentSafe(key)}`;
  }
  if (
    withoutQuery.startsWith("https://b2cdn.373767.xyz/file/") ||
    withoutQuery.startsWith("http://b2cdn.373767.xyz/file/")
  ) {
    const withoutBucket = withoutQuery.replace(/^https?:\/\/b2cdn\.373767\.xyz\/file\/[^/]+\/+/, "");
    if (withoutBucket) return `media:${decodeURIComponentSafe(withoutBucket)}`;
  }
  if (withoutQuery.startsWith("https://cdn.373767.xyz/") || withoutQuery.startsWith("http://cdn.373767.xyz/")) {
    const key = withoutQuery.replace(/^https?:\/\/cdn\.373767\.xyz\/+/, "");
    if (key) return `media:${decodeURIComponentSafe(key)}`;
  }
  return (trimmed.includes("exp=") && trimmed.includes("sig=")) || /[?&]authorization=/i.test(trimmed)
    ? withoutQuery
    : trimmed;
};

const decodeURIComponentSafe = (val: string): string => {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
};

const FALLBACK_GRADIENTS: Array<[string, string]> = [
  ["#123a38", "#111026"],
  ["#1d1642", "#0d1b2a"],
  ["#15333c", "#101026"],
  ["#2a1745", "#0e1424"],
  ["#133342", "#141026"],
];

const gradientFor = (seed: string): [string, string] => {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_GRADIENTS[hash % FALLBACK_GRADIENTS.length];
};

/* -------------------------------------------------------------------------
 * Shared lightweight network state (1 native listener for all images)
 * ---------------------------------------------------------------------- */
let sharedNetworkConnected = true;
let networkListenerInitialized = false;
const networkRecoverListeners = new Set<() => void>();

const ensureNetworkListener = () => {
  if (networkListenerInitialized) return;
  networkListenerInitialized = true;
  try {
    const update = (next: boolean) => {
      const wasOffline = !sharedNetworkConnected;
      sharedNetworkConnected = next;
      if (wasOffline && next) {
        networkRecoverListeners.forEach((fn) => fn());
      }
    };
    Network.getNetworkStateAsync()
      .then((state) => {
        update(state.isConnected !== false && state.isInternetReachable !== false);
      })
      .catch(() => {});
    Network.addNetworkStateListener((state) => {
      update(state.isConnected !== false && state.isInternetReachable !== false);
    });
  } catch {}
};

/* -------------------------------------------------------------------------
 * Prefetching
 * ---------------------------------------------------------------------- */
const warmed = new Set<string>();
const MAX_WARM_ENTRIES = 400;

/**
 * Warms the native image cache in batches of 4: enough to stay ahead of the
 * user without saturating the JS thread or the radio.
 *
 * IMPORTANT: expo-image v3 `prefetch()` only accepts raw URL strings (no custom
 * `cacheKey`). Skipping URLs whose `stableKey !== url` prevents mismatched cache
 * writes that would otherwise force `<CachedImage>` to download the same image twice.
 */
export const prefetchImages = async (
  urls: Array<string | undefined | null>
): Promise<void> => {
  ensureNetworkListener();
  if (!sharedNetworkConnected) return;

  const uniquePending = new Map<string, string>();
  for (const url of urls) {
    if (!isRenderableUrl(url)) continue;
    const trimmed = url.trim();
    const key = getStableImageCacheKey(trimmed);
    // Avoid double-downloading when rotating/canonicalized URL keys differ from raw URL
    if (key !== trimmed) continue;
    if (!warmed.has(key) && !uniquePending.has(key)) {
      uniquePending.set(key, trimmed);
    }
  }
  if (uniquePending.size === 0) return;

  const entries = Array.from(uniquePending.entries());
  for (let i = 0; i < entries.length; i += 4) {
    const batch = entries.slice(i, i + 4);
    await Promise.allSettled(
      batch.map(async ([stableKey, url]) => {
        try {
          const cachedPath = await ExpoImage.getCachePathAsync(stableKey).catch(() => null);
          if (cachedPath) {
            if (warmed.size >= MAX_WARM_ENTRIES) warmed.clear();
            warmed.add(stableKey);
            return;
          }
          const ok = await ExpoImage.prefetch(url, IMAGE_CACHE_POLICY);
          if (ok) {
            if (warmed.size >= MAX_WARM_ENTRIES) warmed.clear();
            warmed.add(stableKey);
          }
        } catch {
          // Best effort — do not mark as warmed so future attempts can retry.
        }
      })
    );
  }
};

/* -------------------------------------------------------------------------
 * Component
 * ---------------------------------------------------------------------- */
type CachedImageProps = {
  uri?: string | null;
  /** Used for the placeholder gradient + initial letter. */
  label?: string;
  style?: StyleProp<ViewStyle>;
  contentFit?: ImageContentFit;
  priority?: ImagePriority;
  /** Fade-in duration on first paint. Defaults to 0 for instant cached renders. */
  transition?: number;
  /** Size of the placeholder initial. Defaults are tuned for covers. */
  letterSize?: number;
  /** Set false for decorative images that should never show an initial. */
  showInitial?: boolean;
  /** Custom placeholder content rendered behind the image. */
  placeholder?: React.ReactNode;
  headers?: Record<string, string>;
  /** Blur the bitmap at decode time (used for blurred cover backdrops). */
  blurRadius?: number;
  onLoad?: () => void;
  onError?: () => void;
  /** Overlays rendered above the image (gradients, badges...). */
  children?: React.ReactNode;
};

const CachedImage = ({
  uri,
  label = "",
  style,
  contentFit = "cover",
  priority = "normal",
  transition = 0,
  letterSize = 40,
  showInitial = true,
  placeholder,
  headers,
  blurRadius,
  onLoad,
  onError,
  children,
}: CachedImageProps) => {
  ensureNetworkListener();
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [useFallbackOriginal, setUseFallbackOriginal] = useState(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [from, to] = gradientFor(label || "readapt");
  const initial = label.trim().charAt(0).toUpperCase();

  const thumbFallbackUri = useMemo(() => getThumbFallbackUrl(uri), [uri]);
  const effectiveUri =
    useFallbackOriginal && thumbFallbackUri ? thumbFallbackUri : uri;

  const baseStableKey = getStableImageCacheKey(uri);
  const stableKey = getStableImageCacheKey(effectiveUri);
  const prevBaseStableKeyRef = useRef<string>(baseStableKey);
  const prevRawUriRef = useRef<string>(uri || "");
  const failedRef = useRef<boolean>(failed);
  failedRef.current = failed;
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const source = useMemo(() => {
    if (!isRenderableUrl(effectiveUri)) return undefined;
    const trimmed = effectiveUri.trim();
    if (headers) {
      return stableKey
        ? { uri: trimmed, headers, cacheKey: stableKey }
        : { uri: trimmed, headers };
    }
    return stableKey ? { uri: trimmed, cacheKey: stableKey } : { uri: trimmed };
  }, [effectiveUri, headers, stableKey]);

  const handleLoad = useCallback(() => {
    setLoaded(true);
    onLoadRef.current?.();
  }, []);

  const handleError = useCallback(() => {
    // Seamless fallback: if a deterministic `-sm.webp` thumbnail is missing in B2
    // (legacy object), immediately load the original `<baseName>.webp`.
    if (!useFallbackOriginal && thumbFallbackUri) {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      setUseFallbackOriginal(true);
      setFailed(false);
      setLoaded(false);
      setRetryCount(0);
      return;
    }

    // Do not start retry storms while offline
    if (!sharedNetworkConnected) {
      setFailed(true);
      onErrorRef.current?.();
      return;
    }

    setRetryCount((prev) => {
      if (prev < 3) {
        const delays = [800, 2000, 4500];
        const delay = delays[prev] ?? 3000;
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        retryTimerRef.current = setTimeout(() => {
          if (!sharedNetworkConnected) {
            setFailed(true);
            return;
          }
          setFailed(false);
          setRetryCount((c) => c + 1);
        }, delay);
        return prev;
      }
      setFailed(true);
      onErrorRef.current?.();
      return prev;
    });
  }, [useFallbackOriginal, thumbFallbackUri]);

  // A new source deserves a fresh attempt. Ignore rotating CDN signature refreshes ONLY when
  // the image is already loaded — if it previously failed, a refreshed signed URL must retry!
  useEffect(() => {
    const nextRawUri = uri || "";
    const sameBase = prevBaseStableKeyRef.current === baseStableKey;
    const sameRawUri = prevRawUriRef.current === nextRawUri;

    if (sameBase && (loaded || (sameRawUri && failedRef.current))) {
      return;
    }

    prevBaseStableKeyRef.current = baseStableKey;
    prevRawUriRef.current = nextRawUri;
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setUseFallbackOriginal(false);
    setFailed(false);
    setLoaded(false);
    setRetryCount(0);
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [baseStableKey, uri]);

  // Recover failed images when network comes back online OR app returns to foreground
  useEffect(() => {
    if (!failed || !isRenderableUrl(effectiveUri)) return;
    const retryNow = () => {
      if (!sharedNetworkConnected) return;
      setFailed(false);
      setLoaded(false);
      setRetryCount((c) => c + 1);
    };
    networkRecoverListeners.add(retryNow);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        retryNow();
      }
    });
    return () => {
      networkRecoverListeners.delete(retryNow);
      sub.remove();
    };
  }, [failed, effectiveUri]);

  const showImage = isRenderableUrl(effectiveUri) && !failed;
  const showPlaceholder = !showImage || !loaded;

  return (
    <View style={[styles.wrapper, style]}>
      {showPlaceholder &&
        (placeholder ?? (
          <LinearGradient
            colors={[from, to]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFillObject}
            pointerEvents="none"
          />
        ))}

      {showPlaceholder && showInitial && initial ? (
        <View style={styles.center} pointerEvents="none">
          <Text style={[styles.initial, { fontSize: letterSize }]}>{initial}</Text>
        </View>
      ) : null}

      {showImage && source ? (
        <ExpoImage
          key={retryCount > 0 ? `${stableKey || uri}-r${retryCount}` : stableKey || uri}
          source={source}
          style={StyleSheet.absoluteFillObject}
          contentFit={contentFit}
          cachePolicy={IMAGE_CACHE_POLICY}
          transition={transition}
          priority={priority}
          recyclingKey={stableKey || uri}
          allowDownscaling
          blurRadius={blurRadius}
          onLoad={handleLoad}
          onError={handleError}
        />
      ) : null}

      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    overflow: "hidden",
  },
  center: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },
  initial: {
    fontWeight: "800",
    color: "rgba(255, 255, 255, 0.13)",
    letterSpacing: 2,
  },
});

export default memo(CachedImage);
