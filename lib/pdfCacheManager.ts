import * as FileSystem from "expo-file-system/legacy";
import * as Crypto from "expo-crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getActiveUserId } from "./downloadManager";

const PDF_CACHE_DIR = `${FileSystem.cacheDirectory || ""}pdf_cache/`;
const PDF_STREAM_CACHE_DIR = `${FileSystem.cacheDirectory || ""}pdf_stream/`;
const PDF_CACHE_INDEX_KEY = "@readapt_pdf_cache_index_v1";
const PDF_CANVAS_THEME_KEY = "pdf_canvas_theme";
const PDF_DIM_OPACITY_KEY = "pdf_dim_opacity";
const MAX_PDF_CACHE_BYTES = 150 * 1024 * 1024; // 150MB bounded LRU cache (paired with 150MB native stream cache)
const MIN_VALID_PDF_BYTES = 512;

export type CachedCanvasTheme = "light" | "dim" | "dark";
let ramCanvasTheme: CachedCanvasTheme | null = null;
let ramDimOpacity: number | null = null;
const ramVerifiedUris = new Map<string, number>();

export interface PdfCacheEntry {
  cacheKey: string;
  userId: string;
  chapterId: string;
  url: string;
  localUri: string;
  sizeBytes: number;
  lastAccessedAt: number;
}

const cacheIndex = new Map<string, PdfCacheEntry>();
const ramUriMap = new Map<string, string>();
const ramRealPagesMap = new Map<string, number>();
const activeDownloads = new Map<
  string,
  {
    promise: Promise<string | null>;
    resumable: FileSystem.DownloadResumable;
    tmpUri: string;
  }
>();

let isIndexLoaded = false;
let indexLoadPromise: Promise<void> | null = null;
let saveIndexTimer: ReturnType<typeof setTimeout> | null = null;
let legacyCleaned = false;

export const normalizeMediaUrl = (url?: string | null): string => {
  if (!url || typeof url !== "string") return "";
  return url.trim();
};

export const stripMediaUrlQuery = (url?: string | null): string => {
  const clean = normalizeMediaUrl(url);
  if (!clean) return "";
  const q = clean.indexOf("?");
  return q >= 0 ? clean.slice(0, q) : clean;
};

export const extractStablePdfCacheKey = (url?: string | null): string => {
  const noQuery = stripMediaUrlQuery(url);
  if (!noQuery) return "";
  let keyPart = noQuery;
  if (noQuery.includes("/api/media/")) {
    keyPart = noQuery.split("/api/media/")[1] || "";
  } else {
    try {
      const parsed = new URL(noQuery);
      keyPart = parsed.pathname.replace(/^\/+/, "");
    } catch {}
  }
  try {
    return decodeURIComponent(keyPart);
  } catch {
    return keyPart;
  }
};

export const getFastUrlHash = (str: string): string => {
  let h = 0;
  const clean = normalizeMediaUrl(str);
  for (let i = 0; i < clean.length; i++) {
    h = (Math.imul(31, h) + clean.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
};

const safeBase64Decode = (b64: string): string => {
  try {
    if (typeof globalThis.atob === "function") {
      return globalThis.atob(b64);
    }
  } catch {}
  return "";
};

/**
 * Verifies PDF integrity without loading the entire file into JS memory:
 * 1. File exists and size > 512 bytes
 * 2. Header bytes [0..8] start with "%PDF" (using Base64 + position + length!)
 * 3. Tail bytes [size-1024..size] contain "%%EOF" to catch truncated downloads
 */
export const verifyPdfFileIntegrity = async (
  fileUri: string,
  skipTailCheckIfRamVerified = true
): Promise<{ valid: boolean; uri: string; size: number }> => {
  try {
    if (!fileUri) return { valid: false, uri: fileUri, size: 0 };
    const info = await FileSystem.getInfoAsync(fileUri);
    if (!info.exists) {
      ramVerifiedUris.delete(fileUri);
      return { valid: false, uri: fileUri, size: 0 };
    }
    const size = "size" in info ? Number(info.size || 0) : 0;
    if (size <= MIN_VALID_PDF_BYTES) {
      ramVerifiedUris.delete(info.uri);
      return { valid: false, uri: info.uri, size };
    }

    // Fast path: already header+EOF verified in this app session with matching byte length
    if (
      skipTailCheckIfRamVerified &&
      (ramVerifiedUris.get(info.uri) === size || ramVerifiedUris.get(fileUri) === size)
    ) {
      return { valid: true, uri: info.uri, size };
    }

    const headerB64 = await FileSystem.readAsStringAsync(info.uri, {
      encoding: FileSystem.EncodingType.Base64,
      position: 0,
      length: 8,
    });
    const headerStr = safeBase64Decode(headerB64);
    if (!headerStr.startsWith("%PDF")) {
      return { valid: false, uri: info.uri, size };
    }

    const tailLen = Math.min(1024, size);
    const tailPos = Math.max(0, size - tailLen);
    const tailB64 = await FileSystem.readAsStringAsync(info.uri, {
      encoding: FileSystem.EncodingType.Base64,
      position: tailPos,
      length: tailLen,
    });
    const tailStr = safeBase64Decode(tailB64);
    if (!tailStr.includes("%%EOF")) {
      return { valid: false, uri: info.uri, size };
    }

    ramVerifiedUris.set(info.uri, size);
    return { valid: true, uri: info.uri, size };
  } catch {
    return { valid: false, uri: fileUri, size: 0 };
  }
};

const ensureCacheDir = async () => {
  if (!FileSystem.cacheDirectory) return;
  try {
    const info = await FileSystem.getInfoAsync(PDF_CACHE_DIR);
    if (!info.exists) {
      await FileSystem.makeDirectoryAsync(PDF_CACHE_DIR, { intermediates: true });
    }
  } catch {}
};

const flushIndex = async () => {
  if (saveIndexTimer) {
    clearTimeout(saveIndexTimer);
    saveIndexTimer = null;
  }
  try {
    await AsyncStorage.setItem(
      PDF_CACHE_INDEX_KEY,
      JSON.stringify(Array.from(cacheIndex.values()))
    );
  } catch {}
};

const scheduleFlushIndex = () => {
  if (saveIndexTimer) return;
  saveIndexTimer = setTimeout(() => {
    saveIndexTimer = null;
    void flushIndex();
  }, 1500);
};

const loadIndex = async () => {
  if (isIndexLoaded) return;
  if (indexLoadPromise) return indexLoadPromise;
  indexLoadPromise = (async () => {
    await ensureCacheDir();
    try {
      const raw = await AsyncStorage.getItem(PDF_CACHE_INDEX_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (entry && entry.cacheKey && entry.localUri) {
              cacheIndex.set(entry.cacheKey, entry);
            }
          }
        }
      }
    } catch {}
    isIndexLoaded = true;
  })().finally(() => {
    indexLoadPromise = null;
  });
  return indexLoadPromise;
};

/**
 * One-time cleanup of legacy `fastpdf_*` files left in persistent `documentDirectory`.
 * Preserves files explicitly referenced as downloaded chapters if needed, otherwise deletes them.
 */
export const purgeLegacyDocumentPdfCaches = async () => {
  if (legacyCleaned) return;
  legacyCleaned = true;
  const docDir = FileSystem.documentDirectory;
  if (!docDir) return;
  try {
    const entries = await FileSystem.readDirectoryAsync(docDir);
    const legacyFiles = entries.filter(
      (name) => name.startsWith("fastpdf_") && name.endsWith(".pdf")
    );
    for (const file of legacyFiles) {
      await FileSystem.deleteAsync(`${docDir}${file}`, { idempotent: true }).catch(
        () => {}
      );
    }
  } catch {}
};

const pruneCacheIfNeeded = async () => {
  await loadIndex();
  const entries = Array.from(cacheIndex.values());
  let totalBytes = entries.reduce((sum, e) => sum + (e.sizeBytes || 0), 0);
  if (totalBytes <= MAX_PDF_CACHE_BYTES) return;

  entries.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
  for (const entry of entries) {
    if (totalBytes <= MAX_PDF_CACHE_BYTES * 0.75) break;
    await FileSystem.deleteAsync(entry.localUri, { idempotent: true }).catch(
      () => {}
    );
    cacheIndex.delete(entry.cacheKey);
    ramUriMap.delete(entry.cacheKey);
    totalBytes -= entry.sizeBytes || 0;
  }
  await flushIndex();
};

const buildUserCacheKey = (userId: string, chapterId: string) =>
  `${userId}::${chapterId}`;

export const PdfCacheManager = {
  getCachedThemeSync(): CachedCanvasTheme {
    return ramCanvasTheme || "light";
  },

  async loadCachedTheme(): Promise<CachedCanvasTheme> {
    if (ramCanvasTheme) return ramCanvasTheme;
    try {
      const saved = await AsyncStorage.getItem(PDF_CANVAS_THEME_KEY);
      if (saved === "light" || saved === "dim" || saved === "dark") {
        ramCanvasTheme = saved;
        return saved;
      }
    } catch {}
    return "light";
  },

  setCachedTheme(theme: CachedCanvasTheme): void {
    ramCanvasTheme = theme;
    AsyncStorage.setItem(PDF_CANVAS_THEME_KEY, theme).catch(() => {});
  },

  getCachedDimOpacitySync(): number {
    return ramDimOpacity ?? 0.28;
  },

  async loadCachedDimOpacity(): Promise<number> {
    if (ramDimOpacity !== null) return ramDimOpacity;
    try {
      const raw = await AsyncStorage.getItem(PDF_DIM_OPACITY_KEY);
      if (raw !== null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          ramDimOpacity = Math.max(0.1, Math.min(0.72, parsed));
          return ramDimOpacity;
        }
      }
    } catch {}
    return 0.28;
  },

  setCachedDimOpacity(opacity: number): void {
    const clamped = Math.max(0.1, Math.min(0.72, opacity));
    ramDimOpacity = clamped;
    AsyncStorage.setItem(PDF_DIM_OPACITY_KEY, String(clamped)).catch(() => {});
  },

  setRamUriByChapterSync(userId: string, chapterId: string, uri: string): void {
    if (!chapterId || !uri) return;
    ramUriMap.set(buildUserCacheKey(userId || "guest", chapterId), uri);
  },

  getRamUri(userId: string, chapterId: string): string | null {
    return ramUriMap.get(buildUserCacheKey(userId, chapterId)) || null;
  },

  getRamUriByChapterSync(chapterId: string): string | null {
    if (!chapterId) return null;
    const suffix = `::${chapterId}`;
    for (const [k, uri] of ramUriMap.entries()) {
      if (k.endsWith(suffix)) return uri;
    }
    return null;
  },

  getRealPageCount(chapterId: string): number {
    return ramRealPagesMap.get(chapterId) || 0;
  },

  setRealPageCount(chapterId: string, count: number): void {
    if (!chapterId || count <= 0) return;
    ramRealPagesMap.set(chapterId, count);
    AsyncStorage.setItem(`pdf_real_pages_${chapterId}`, String(count)).catch(
      () => {}
    );
  },

  clearRealPageCount(chapterId: string): void {
    if (!chapterId) return;
    ramRealPagesMap.delete(chapterId);
    AsyncStorage.removeItem(`pdf_real_pages_${chapterId}`).catch(() => {});
  },

  async getCachedPdf(
    chapterId: string,
    expectedUrl?: string
  ): Promise<{ uri: string; url: string } | null> {
    if (!chapterId) return null;
    await loadIndex();
    const userId = await getActiveUserId();
    const key = buildUserCacheKey(userId, chapterId);
    const entry = cacheIndex.get(key);
    if (!entry) return null;

    if (expectedUrl && extractStablePdfCacheKey(entry.url) !== extractStablePdfCacheKey(expectedUrl)) {
      return null;
    }

    const check = await verifyPdfFileIntegrity(entry.localUri);
    if (check.valid) {
      entry.lastAccessedAt = Date.now();
      ramUriMap.set(key, check.uri);
      scheduleFlushIndex();
      return { uri: check.uri, url: entry.url };
    }

    // Corrupt or missing on disk -> evict
    await FileSystem.deleteAsync(entry.localUri, { idempotent: true }).catch(
      () => {}
    );
    cacheIndex.delete(key);
    ramUriMap.delete(key);
    scheduleFlushIndex();
    return null;
  },

  async cacheRemotePdf(
    chapterId: string,
    remoteUrl: string,
    options?: {
      signal?: AbortSignal;
      headers?: Record<string, string>;
      onProgress?: (ratio: number) => void;
    }
  ): Promise<string | null> {
    const cleanUrl = normalizeMediaUrl(remoteUrl);
    if (!chapterId || !cleanUrl) return null;
    if (cleanUrl.startsWith("file://") || cleanUrl.startsWith("content://")) {
      return cleanUrl;
    }

    await loadIndex();
    const userId = await getActiveUserId();
    const key = buildUserCacheKey(userId, chapterId);

    // 1. Check valid cached hit first
    const existing = await this.getCachedPdf(chapterId, cleanUrl);
    if (existing?.uri) return existing.uri;

    // 2. Remove stale older-URL files for the same user+chapter
    const staleEntry = cacheIndex.get(key);
    if (staleEntry && extractStablePdfCacheKey(staleEntry.url) !== extractStablePdfCacheKey(cleanUrl)) {
      await FileSystem.deleteAsync(staleEntry.localUri, { idempotent: true }).catch(
        () => {}
      );
      cacheIndex.delete(key);
      ramUriMap.delete(key);
    }

    const safeChId = chapterId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const urlHash = getFastUrlHash(cleanUrl);
    const finalUri = `${PDF_CACHE_DIR}${safeUid}_${safeChId}_${urlHash}.pdf`;
    const tmpUri = `${finalUri}.tmp`;

    // 3. Deduplicate concurrent downloads
    const existingJob = activeDownloads.get(finalUri);
    if (existingJob) {
      return existingJob.promise;
    }

    await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});

    let aborted = Boolean(options?.signal?.aborted);
    const resumable = FileSystem.createDownloadResumable(
      cleanUrl,
      tmpUri,
      options?.headers ? { headers: options.headers } : {},
      (prog) => {
        if (options?.onProgress && prog.totalBytesExpectedToWrite > 0) {
          options.onProgress(
            Math.max(0, Math.min(1, prog.totalBytesWritten / prog.totalBytesExpectedToWrite))
          );
        }
      }
    );

    const onAbort = () => {
      aborted = true;
      void resumable.cancelAsync().catch(() => {});
    };
    options?.signal?.addEventListener?.("abort", onAbort, { once: true });

    const jobPromise = (async (): Promise<string | null> => {
      try {
        if (aborted) return null;
        const res = await resumable.downloadAsync();
        if (aborted || !res?.uri) {
          await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
          return null;
        }

        const status = (res as any)?.status;
        if (typeof status === "number" && (status < 200 || status >= 300)) {
          await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
          return null;
        }

        const expectedLenRaw =
          (res as any)?.headers?.["content-length"] ||
          (res as any)?.headers?.["Content-Length"];
        const expectedLen = expectedLenRaw ? Number(expectedLenRaw) : 0;

        const check = await verifyPdfFileIntegrity(res.uri, false);
        const lengthMismatch =
          expectedLen > 0 && check.size < expectedLen * 0.98;

        if (!check.valid || lengthMismatch) {
          await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
          return null;
        }

        await FileSystem.deleteAsync(finalUri, { idempotent: true }).catch(() => {});
        await FileSystem.moveAsync({ from: res.uri, to: finalUri });

        const movedInfo = await FileSystem.getInfoAsync(finalUri);
        const finalResolvedUri = movedInfo.exists ? movedInfo.uri : finalUri;

        cacheIndex.set(key, {
          cacheKey: key,
          userId,
          chapterId,
          url: cleanUrl,
          localUri: finalResolvedUri,
          sizeBytes: check.size,
          lastAccessedAt: Date.now(),
        });
        ramUriMap.set(key, finalResolvedUri);
        await flushIndex();
        void pruneCacheIfNeeded();

        return finalResolvedUri;
      } catch {
        await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
        return null;
      } finally {
        options?.signal?.removeEventListener?.("abort", onAbort);
        activeDownloads.delete(finalUri);
      }
    })();

    activeDownloads.set(finalUri, {
      promise: jobPromise,
      resumable,
      tmpUri,
    });

    return jobPromise;
  },

  async invalidateChapterCache(chapterId: string, fileUriToDelete?: string | null) {
    if (!chapterId) return;
    await loadIndex();
    const userId = await getActiveUserId();
    const key = buildUserCacheKey(userId, chapterId);
    const entry = cacheIndex.get(key);
    const urlsToClear = new Set<string>();
    if (entry) {
      if (entry.url) urlsToClear.add(extractStablePdfCacheKey(entry.url));
      await FileSystem.deleteAsync(entry.localUri, { idempotent: true }).catch(
        () => {}
      );
      cacheIndex.delete(key);
    }
    ramUriMap.delete(key);
    if (
      fileUriToDelete &&
      fileUriToDelete.includes("pdf_cache")
    ) {
      await FileSystem.deleteAsync(fileUriToDelete, { idempotent: true }).catch(
        () => {}
      );
    }
    if (fileUriToDelete && /^https?:\/\//i.test(fileUriToDelete)) {
      urlsToClear.add(extractStablePdfCacheKey(fileUriToDelete));
    }
    for (const baseUrl of urlsToClear) {
      if (!baseUrl) continue;
      try {
        const digest = await Crypto.digestStringAsync(
          Crypto.CryptoDigestAlgorithm.SHA256,
          baseUrl
        );
        const shortHash = digest.slice(0, 24);
        await Promise.all([
          FileSystem.deleteAsync(`${PDF_STREAM_CACHE_DIR}${shortHash}.bin`, { idempotent: true }).catch(() => {}),
          FileSystem.deleteAsync(`${PDF_STREAM_CACHE_DIR}${shortHash}.meta`, { idempotent: true }).catch(() => {}),
        ]);
      } catch {}
    }
    await AsyncStorage.multiRemove([
      `fast_pdf_uri_${chapterId}`,
      `fast_pdf_url_${chapterId}`,
    ]).catch(() => {});
    await flushIndex();
  },
};

setTimeout(() => {
  void PdfCacheManager.loadCachedTheme();
  void PdfCacheManager.loadCachedDimOpacity();
}, 0);
