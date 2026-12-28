import * as FileSystem from "expo-file-system/legacy";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getSingleDownloaded } from "../lib/downloadManager";

const CACHE_DIR = `${FileSystem.cacheDirectory || ""}audio_cache/`;
const CACHE_METADATA_KEY = "@readapt_audio_cache_metadata_v1";
const MAX_CACHE_SIZE_BYTES = 120 * 1024 * 1024; // 120MB Limit (budget-device safe)
const INDEX_SAVE_DEBOUNCE_MS = 5000;

interface CachedItem {
  trackId: string;
  url: string;
  localPath: string;
  sizeBytes: number;
  lastUsedAt: number;
  isComplete: boolean;
}

const activeDownloads = new Map<
  string,
  { trackId: string; resumable: FileSystem.DownloadResumable; localPath: string }
>();
const cacheIndex: Map<string, CachedItem> = new Map();
let isInitialized = false;
let saveIndexTimer: ReturnType<typeof setTimeout> | null = null;

const ensureCacheDir = async () => {
  try {
    const dirInfo = await FileSystem.getInfoAsync(CACHE_DIR);
    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true });
    }
  } catch (_) {}
};

const normalizeCacheUrl = (url: string): string => {
  if (!url) return "";
  const clean = url.trim();
  const withoutQuery = clean.split("?")[0];
  // Unify `/api/media/<key>`, `https://cdn.373767.xyz/<key>`, and `https://b2cdn.373767.xyz/file/<bucket>/<key>`
  if (withoutQuery.includes("/api/media/")) {
    const key = withoutQuery.split("/api/media/")[1]?.replace(/^\/+/, "");
    if (key) {
      try {
        return `media:${decodeURIComponent(key)}`;
      } catch {
        return `media:${key}`;
      }
    }
  }
  if (
    withoutQuery.startsWith("https://b2cdn.373767.xyz/file/") ||
    withoutQuery.startsWith("http://b2cdn.373767.xyz/file/")
  ) {
    const key = withoutQuery.replace(/^https?:\/\/b2cdn\.373767\.xyz\/file\/[^/]+\/+/, "");
    if (key) {
      try {
        return `media:${decodeURIComponent(key)}`;
      } catch {
        return `media:${key}`;
      }
    }
  }
  if (
    withoutQuery.startsWith("https://cdn.373767.xyz/") ||
    withoutQuery.startsWith("http://cdn.373767.xyz/")
  ) {
    const key = withoutQuery.replace(/^https?:\/\/cdn\.373767\.xyz\/+/, "");
    if (key) {
      try {
        return `media:${decodeURIComponent(key)}`;
      } catch {
        return `media:${key}`;
      }
    }
  }
  if ((clean.includes("exp=") && clean.includes("sig=")) || /[?&]authorization=/i.test(clean)) {
    return withoutQuery;
  }
  return clean;
};

const getUrlHash = (str: string): string => {
  const norm = normalizeCacheUrl(str);
  let h = 0;
  for (let i = 0; i < norm.length; i++) {
    h = (Math.imul(31, h) + norm.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
};

const sanitizeFileName = (id: string, url: string): string => {
  const safeId = (id || "track").replace(/[^a-zA-Z0-9_-]/g, "_");
  const urlHash = getUrlHash(url || "");
  const cleanPath = (url || "").split("?")[0].toLowerCase();
  const ext = cleanPath.endsWith(".m4a")
    ? ".m4a"
    : cleanPath.endsWith(".aac")
    ? ".aac"
    : cleanPath.endsWith(".opus")
    ? ".opus"
    : cleanPath.endsWith(".ogg")
    ? ".ogg"
    : cleanPath.endsWith(".wav")
    ? ".wav"
    : ".mp3";
  return `${safeId}_${urlHash}${ext}`;
};

const isInvalidContentType = (headers?: Record<string, any>): boolean => {
  if (!headers || typeof headers !== "object") return false;
  const ct = String(
    headers["content-type"] || headers["Content-Type"] || ""
  ).toLowerCase();
  if (!ct) return false;
  return (
    ct.includes("text/html") ||
    ct.includes("text/plain") ||
    ct.includes("application/json") ||
    ct.includes("application/xml")
  );
};

export const verifyAudioFileIntegrity = async (
  uri: string
): Promise<{ valid: boolean; sizeBytes: number }> => {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    const sizeBytes = info.exists && "size" in info ? Number(info.size || 0) : 0;
    if (!info.exists || sizeBytes <= 4096) {
      return { valid: false, sizeBytes };
    }
    // Check first 64 bytes to reject cached HTML/JSON error pages
    const b64Head = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
      length: 48,
      position: 0,
    }).catch(() => "");
    if (b64Head && typeof globalThis.atob === "function") {
      try {
        const headText = globalThis.atob(b64Head).trimStart().toLowerCase();
        if (
          headText.startsWith("<!doctype") ||
          headText.startsWith("<html") ||
          headText.startsWith("<xml") ||
          headText.startsWith("{\"error") ||
          headText.startsWith("{\"success\":false")
        ) {
          return { valid: false, sizeBytes };
        }
      } catch (_) {}
    }
    return { valid: true, sizeBytes };
  } catch {
    return { valid: false, sizeBytes: 0 };
  }
};

const loadIndex = async () => {
  if (isInitialized) return;
  isInitialized = true;
  await ensureCacheDir();
  try {
    const raw = await AsyncStorage.getItem(CACHE_METADATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((item: CachedItem) => {
          if (item && typeof item === "object" && item.trackId) {
            cacheIndex.set(item.trackId, item);
          }
        });
      }
    }
  } catch (_) {}
};

const flushSaveIndex = async () => {
  if (saveIndexTimer) {
    clearTimeout(saveIndexTimer);
    saveIndexTimer = null;
  }
  try {
    await AsyncStorage.setItem(
      CACHE_METADATA_KEY,
      JSON.stringify(Array.from(cacheIndex.values()))
    );
  } catch (_) {}
};

const scheduleSaveIndex = () => {
  if (saveIndexTimer) return;
  saveIndexTimer = setTimeout(() => {
    saveIndexTimer = null;
    void flushSaveIndex();
  }, INDEX_SAVE_DEBOUNCE_MS);
};

export const AudioCacheManager = {
  async getCachedTrackUri(
    trackId: string,
    remoteUrl: string
  ): Promise<{ uri: string; isComplete: boolean } | null> {
    if (!remoteUrl) return null;
    try {
      const dl = await getSingleDownloaded(trackId);
      if (dl?.localUri) {
        const isAudio =
          dl.type === "audio" ||
          dl.localUri.endsWith(".mp3") ||
          dl.localUri.endsWith(".m4a") ||
          dl.localUri.endsWith(".aac");
        if (isAudio) {
          const dlInfo = await FileSystem.getInfoAsync(dl.localUri);
          if (dlInfo.exists && (dlInfo.size ?? 0) > 4096) {
            return { uri: dl.localUri, isComplete: true };
          }
        }
      }

      await loadIndex();
      const normalizedRemote = normalizeCacheUrl(remoteUrl);
      const item = cacheIndex.get(trackId);
      if (item) {
        if (normalizeCacheUrl(item.url) === normalizedRemote && item.isComplete) {
          const check = await verifyAudioFileIntegrity(item.localPath);
          if (check.valid) {
            item.lastUsedAt = Date.now();
            scheduleSaveIndex();
            return { uri: item.localPath, isComplete: true };
          }
        }
        // Stale URL or corrupted/missing file on disk: clean up both disk & index
        await FileSystem.deleteAsync(item.localPath, { idempotent: true }).catch(() => {});
        cacheIndex.delete(trackId);
        scheduleSaveIndex();
      }
    } catch (_) {}
    return null;
  },

  async evictTrack(trackId: string): Promise<void> {
    try {
      await loadIndex();
      const item = cacheIndex.get(trackId);
      if (item) {
        await FileSystem.deleteAsync(item.localPath, { idempotent: true }).catch(() => {});
        cacheIndex.delete(trackId);
        await flushSaveIndex();
      }
    } catch (_) {}
  },

  async cacheTrackInBackground(trackId: string, remoteUrl: string): Promise<boolean> {
    if (!remoteUrl || !remoteUrl.startsWith("http")) return false;
    const lowerClean = remoteUrl.split("?")[0].toLowerCase();
    if (lowerClean.endsWith(".m3u8") || lowerClean.endsWith(".mpd")) return false;

    const normalizedRemote = normalizeCacheUrl(remoteUrl);
    const downloadKey = `${trackId}_${getUrlHash(normalizedRemote)}`;
    if (activeDownloads.has(downloadKey)) return false;
    await loadIndex();
    const existing = cacheIndex.get(trackId);
    if (existing?.isComplete && normalizeCacheUrl(existing.url) === normalizedRemote) {
      const check = await verifyAudioFileIntegrity(existing.localPath);
      if (check.valid) return true;
      await FileSystem.deleteAsync(existing.localPath, { idempotent: true }).catch(() => {});
      cacheIndex.delete(trackId);
    }

    const finalPath = `${CACHE_DIR}${sanitizeFileName(trackId, remoteUrl)}`;
    const tmpPath = `${finalPath}.tmp`;
    try {
      await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
      const downloadResumable = FileSystem.createDownloadResumable(
        remoteUrl,
        tmpPath,
        {},
        () => {}
      );
      activeDownloads.set(downloadKey, { trackId, resumable: downloadResumable, localPath: tmpPath });
      const result = await downloadResumable.downloadAsync();
      activeDownloads.delete(downloadKey);

      const status = (result as any)?.status;
      const headers = (result as any)?.headers;
      const isHttpOk = status === undefined || (status >= 200 && status < 300);
      if (result?.uri && isHttpOk && !isInvalidContentType(headers)) {
        const integrity = await verifyAudioFileIntegrity(result.uri);
        const expectedLenHeader = headers?.["content-length"] || headers?.["Content-Length"];
        const expectedBytes = expectedLenHeader ? Number(expectedLenHeader) : 0;
        const isSizeValid =
          integrity.valid &&
          (!expectedBytes || integrity.sizeBytes >= expectedBytes * 0.98);

        if (isSizeValid) {
          await FileSystem.deleteAsync(finalPath, { idempotent: true }).catch(() => {});
          await FileSystem.moveAsync({ from: result.uri, to: finalPath });
          cacheIndex.set(trackId, {
            trackId,
            url: normalizedRemote,
            localPath: finalPath,
            sizeBytes: integrity.sizeBytes,
            lastUsedAt: Date.now(),
            isComplete: true,
          });
          await flushSaveIndex();
          void this.pruneCacheIfNeeded();
          return true;
        }
      }
      await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
    } catch (_) {
      activeDownloads.delete(downloadKey);
      await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
    }
    return false;
  },

  async cancelAllBackgroundDownloads(keepTrackId?: string): Promise<void> {
    const entries = Array.from(activeDownloads.entries());
    for (const [key, entry] of entries) {
      if (keepTrackId && entry.trackId === keepTrackId) continue;
      activeDownloads.delete(key);
      try {
        await entry.resumable.cancelAsync();
      } catch (_) {}
      try {
        await FileSystem.deleteAsync(entry.localPath, { idempotent: true });
      } catch (_) {}
    }
  },

  warmTrackMetadata(trackId: string, remoteUrl: string): void {
    if (!trackId || !remoteUrl || !remoteUrl.startsWith("http")) return;
    void this.getCachedTrackUri(trackId, remoteUrl).then((hit) => {
      if (!hit && activeDownloads.size === 0) {
        void this.cacheTrackInBackground(trackId, remoteUrl);
      }
    });
  },

  async pruneCacheIfNeeded(): Promise<void> {
    try {
      const items = Array.from(cacheIndex.values());
      let totalBytes = items.reduce((acc, it) => acc + (it.sizeBytes || 0), 0);
      if (totalBytes <= MAX_CACHE_SIZE_BYTES) return;
      items.sort((a, b) => a.lastUsedAt - b.lastUsedAt);

      for (const item of items) {
        if (totalBytes <= MAX_CACHE_SIZE_BYTES * 0.75) break;
        try {
          await FileSystem.deleteAsync(item.localPath, { idempotent: true });
          cacheIndex.delete(item.trackId);
          totalBytes -= item.sizeBytes || 0;
        } catch (_) {}
      }
      await flushSaveIndex();
    } catch (_) {}
  },
};