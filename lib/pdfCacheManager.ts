import * as FileSystem from "expo-file-system/legacy";
import * as Crypto from "expo-crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getActiveUserId } from "./downloadManager";

const LEGACY_PDF_CACHE_DIR = `${FileSystem.cacheDirectory || ""}pdf_cache/`;
const PDF_CACHE_DIR = `${FileSystem.documentDirectory || FileSystem.cacheDirectory || ""}pdf_cache/`;
const PDF_STREAM_CACHE_DIR = `${FileSystem.cacheDirectory || ""}pdf_stream/`;
const PDF_CACHE_INDEX_KEY = "@readapt_pdf_cache_index_v1";
const PDF_RESUME_DATA_KEY = "@readapt_pdf_resume_v1";
const PDF_CANVAS_THEME_KEY = "pdf_canvas_theme";
const PDF_DIM_OPACITY_KEY = "pdf_dim_opacity";
const MAX_PDF_CACHE_BYTES = 150 * 1024 * 1024; // 150MB bounded LRU persistent cache
const MIN_VALID_PDF_BYTES = 512;
const DOWNLOAD_STALL_TIMEOUT_MS = 15_000; // Abort hung downloads with no bytes received for 15s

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
  verified?: boolean;
}

export interface DownloadProgressInfo {
  ratio: number; // 0..1 or -1 when indeterminate
  bytesWritten: number;
  totalBytes: number; // 0 when indeterminate
}

const resumeDataMap = new Map<string, string>();
let isResumeLoaded = false;

const loadResumeMap = async () => {
  if (isResumeLoaded) return;
  try {
    const raw = await AsyncStorage.getItem(PDF_RESUME_DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "string" && v.length > 0) {
            resumeDataMap.set(k, v);
          }
        }
      }
    }
  } catch {}
  isResumeLoaded = true;
};

const persistResumeMap = async () => {
  try {
    const obj: Record<string, string> = {};
    resumeDataMap.forEach((v, k) => {
      obj[k] = v;
    });
    await AsyncStorage.setItem(PDF_RESUME_DATA_KEY, JSON.stringify(obj));
  } catch {}
};

const cacheIndex = new Map<string, PdfCacheEntry>();
const ramUriMap = new Map<string, string>();
const ramRealPagesMap = new Map<string, number>();
const activeDownloads = new Map<
  string,
  {
    promise: Promise<string | null>;
    resumable: FileSystem.DownloadResumable;
    tmpUri: string;
    listeners: Set<(ratio: number, info?: DownloadProgressInfo) => void>;
    lastProgress: DownloadProgressInfo | null;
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
  if (!FileSystem.documentDirectory && !FileSystem.cacheDirectory) return;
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
    await Promise.all([ensureCacheDir(), loadResumeMap()]);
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

    // Fast path: already verified on write — do a single stat check instead of 2 Base64 reads on every cold start
    let validUri: string | null = null;
    let verifiedSize = entry.sizeBytes || 0;
    if (entry.verified && entry.sizeBytes > MIN_VALID_PDF_BYTES) {
      try {
        const info = await FileSystem.getInfoAsync(entry.localUri);
        const size = info.exists && "size" in info ? Number(info.size || 0) : 0;
        if (info.exists && size === entry.sizeBytes) {
          validUri = info.uri;
          verifiedSize = size;
          ramVerifiedUris.set(info.uri, size);
        }
      } catch {}
    } else {
      const check = await verifyPdfFileIntegrity(entry.localUri);
      if (check.valid) {
        validUri = check.uri;
        verifiedSize = check.size;
        entry.verified = true;
        entry.sizeBytes = check.size;
      }
    }

    if (validUri) {
      entry.lastAccessedAt = Date.now();
      entry.sizeBytes = verifiedSize;
      if (expectedUrl && entry.url !== expectedUrl) {
        entry.url = expectedUrl;
      }
      ramUriMap.set(key, validUri);

      // Migrate legacy volatile cacheDirectory/pdf_cache/ entries to persistent documentDirectory/pdf_cache/
      if (
        LEGACY_PDF_CACHE_DIR !== PDF_CACHE_DIR &&
        validUri.startsWith(LEGACY_PDF_CACHE_DIR)
      ) {
        const fileName = validUri.split("/").pop();
        if (fileName) {
          const persistentUri = `${PDF_CACHE_DIR}${fileName}`;
          void (async () => {
            try {
              await ensureCacheDir();
              await FileSystem.deleteAsync(persistentUri, { idempotent: true }).catch(() => {});
              await FileSystem.moveAsync({ from: validUri!, to: persistentUri });
              const movedInfo = await FileSystem.getInfoAsync(persistentUri);
              if (movedInfo.exists) {
                entry.localUri = movedInfo.uri;
                ramUriMap.set(key, movedInfo.uri);
                ramVerifiedUris.set(movedInfo.uri, verifiedSize);
                scheduleFlushIndex();
              }
            } catch {}
          })();
        }
      }

      scheduleFlushIndex();
      return { uri: validUri, url: entry.url };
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
      onProgress?: (ratio: number, info?: DownloadProgressInfo) => void;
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
    // Hash stable key (without signed query params like ?exp=&sig=) so rotated URLs hit the same cached file
    const stableKey = extractStablePdfCacheKey(cleanUrl) || cleanUrl;
    const urlHash = getFastUrlHash(stableKey);
    const finalUri = `${PDF_CACHE_DIR}${safeUid}_${safeChId}_${urlHash}.pdf`;
    const tmpUri = `${finalUri}.tmp`;
    const resumeKey = `${safeUid}_${safeChId}_${urlHash}`;

    // 3. Deduplicate concurrent downloads AND attach caller's progress listener so UI never freezes
    const existingJob = activeDownloads.get(finalUri);
    if (existingJob) {
      const listener = options?.onProgress;
      if (listener) {
        existingJob.listeners.add(listener);
        if (existingJob.lastProgress !== null) {
          listener(existingJob.lastProgress.ratio, existingJob.lastProgress);
        }
      }
      try {
        return await existingJob.promise;
      } finally {
        if (listener) {
          existingJob.listeners.delete(listener);
        }
      }
    }

    const listeners = new Set<(ratio: number, info?: DownloadProgressInfo) => void>();
    if (options?.onProgress) {
      listeners.add(options.onProgress);
    }

    let aborted = Boolean(options?.signal?.aborted);
    let stalled = false;
    let lastBytesWritten = 0;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;

    const clearStallTimer = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const jobRecord: {
      promise: Promise<string | null>;
      resumable: FileSystem.DownloadResumable;
      tmpUri: string;
      listeners: Set<(ratio: number, info?: DownloadProgressInfo) => void>;
      lastProgress: DownloadProgressInfo | null;
    } = {
      promise: Promise.resolve(null),
      resumable: null as unknown as FileSystem.DownloadResumable,
      tmpUri,
      listeners,
      lastProgress: null,
    };

    const emitProgress = (info: DownloadProgressInfo) => {
      jobRecord.lastProgress = info;
      listeners.forEach((fn) => {
        try {
          fn(info.ratio, info);
        } catch {}
      });
    };

    const savePauseSnapshot = async () => {
      try {
        const snapshot = jobRecord.resumable?.savable?.();
        if (snapshot?.resumeData) {
          resumeDataMap.set(resumeKey, snapshot.resumeData);
          await persistResumeMap();
        }
      } catch {}
    };

    const clearResumeSnapshot = async () => {
      if (resumeDataMap.has(resumeKey)) {
        resumeDataMap.delete(resumeKey);
        await persistResumeMap();
      }
    };

    const pauseForResume = () => {
      clearStallTimer();
      void jobRecord.resumable
        ?.pauseAsync()
        .then((paused) => {
          if (paused?.resumeData) {
            resumeDataMap.set(resumeKey, paused.resumeData);
            void persistResumeMap();
          }
        })
        .catch(() => {
          void savePauseSnapshot();
        });
    };

    const resetStallTimer = () => {
      clearStallTimer();
      if (aborted) return;
      stallTimer = setTimeout(() => {
        stalled = true;
        aborted = true;
        pauseForResume();
      }, DOWNLOAD_STALL_TIMEOUT_MS);
    };

    // Check if we have a valid partial .tmp + saved resumeData from an interrupted download
    let savedResumeData: string | undefined;
    try {
      const tmpInfo = await FileSystem.getInfoAsync(tmpUri);
      const candidateResume = resumeDataMap.get(resumeKey);
      if (tmpInfo.exists && candidateResume) {
        savedResumeData = candidateResume;
        lastBytesWritten = "size" in tmpInfo ? Number(tmpInfo.size || 0) : 0;
      } else if (tmpInfo.exists && !candidateResume) {
        await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
      }
    } catch {}

    const progressCallback = (prog: FileSystem.DownloadProgressData) => {
      if (prog.totalBytesWritten > lastBytesWritten) {
        lastBytesWritten = prog.totalBytesWritten;
        resetStallTimer();
      }
      if (prog.totalBytesExpectedToWrite > 0) {
        const ratio = Math.max(
          0,
          Math.min(1, prog.totalBytesWritten / prog.totalBytesExpectedToWrite)
        );
        emitProgress({
          ratio,
          bytesWritten: prog.totalBytesWritten,
          totalBytes: prog.totalBytesExpectedToWrite,
        });
      } else {
        // Indeterminate progress (missing Content-Length) — still report bytesWritten so UI stays alive
        emitProgress({
          ratio: -1,
          bytesWritten: prog.totalBytesWritten,
          totalBytes: 0,
        });
      }
    };

    const resumable = FileSystem.createDownloadResumable(
      cleanUrl,
      tmpUri,
      options?.headers ? { headers: options.headers } : {},
      progressCallback,
      savedResumeData
    );
    jobRecord.resumable = resumable;

    const onAbort = () => {
      aborted = true;
      pauseForResume();
    };
    options?.signal?.addEventListener?.("abort", onAbort, { once: true });

    const jobPromise = (async (): Promise<string | null> => {
      try {
        if (aborted) return null;
        resetStallTimer();
        let res: FileSystem.FileSystemDownloadResult | undefined;
        try {
          res = savedResumeData
            ? await resumable.resumeAsync()
            : await resumable.downloadAsync();
        } catch (resumeErr) {
          // If resuming failed (e.g. rotated signed URL or server dropped Range), cleanly restart once
          if (savedResumeData && !aborted && !stalled) {
            await clearResumeSnapshot();
            await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
            const freshResumable = FileSystem.createDownloadResumable(
              cleanUrl,
              tmpUri,
              options?.headers ? { headers: options.headers } : {},
              progressCallback
            );
            jobRecord.resumable = freshResumable;
            lastBytesWritten = 0;
            resetStallTimer();
            res = await freshResumable.downloadAsync();
          } else {
            throw resumeErr;
          }
        }
        clearStallTimer();

        if (aborted || stalled || !res?.uri) {
          // Keep .tmp + resumeData so slow-internet retries pick up where they left off!
          await savePauseSnapshot();
          return null;
        }

        const status = (res as any)?.status;
        if (typeof status === "number" && (status < 200 || status >= 300)) {
          await clearResumeSnapshot();
          await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
          return null;
        }

        const expectedLenRaw =
          (res as any)?.headers?.["content-length"] ||
          (res as any)?.headers?.["Content-Length"];
        const expectedLen = expectedLenRaw ? Number(expectedLenRaw) : 0;

        const check = await verifyPdfFileIntegrity(res.uri, false);
        const lengthMismatch =
          status !== 206 && expectedLen > 0 && check.size < expectedLen * 0.98;

        if (!check.valid || lengthMismatch) {
          await clearResumeSnapshot();
          await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
          return null;
        }

        await ensureCacheDir();
        await FileSystem.deleteAsync(finalUri, { idempotent: true }).catch(() => {});
        await FileSystem.moveAsync({ from: res.uri, to: finalUri });
        await clearResumeSnapshot();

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
          verified: true,
        });
        ramUriMap.set(key, finalResolvedUri);
        ramVerifiedUris.set(finalResolvedUri, check.size);
        emitProgress({
          ratio: 1,
          bytesWritten: check.size,
          totalBytes: check.size,
        });
        await flushIndex();
        void pruneCacheIfNeeded();

        return finalResolvedUri;
      } catch {
        clearStallTimer();
        // Preserve partial .tmp snapshot for resumable retry on flaky networks
        await savePauseSnapshot();
        return null;
      } finally {
        clearStallTimer();
        options?.signal?.removeEventListener?.("abort", onAbort);
        activeDownloads.delete(finalUri);
      }
    })();

    jobRecord.promise = jobPromise;
    activeDownloads.set(finalUri, jobRecord);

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
    const safeChId = chapterId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const resumePrefix = `${safeUid}_${safeChId}_`;
    let resumeChanged = false;
    for (const rk of Array.from(resumeDataMap.keys())) {
      if (rk.startsWith(resumePrefix)) {
        resumeDataMap.delete(rk);
        resumeChanged = true;
      }
    }
    if (resumeChanged) {
      void persistResumeMap();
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
