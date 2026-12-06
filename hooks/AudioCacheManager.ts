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

const getUrlHash = (str: string): string => {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
};

const sanitizeFileName = (id: string, url: string): string => {
  const safeId = (id || "track").replace(/[^a-zA-Z0-9_-]/g, "_");
  const urlHash = getUrlHash(url || "");
  const ext = url.includes(".m4a") ? ".m4a" : url.includes(".aac") ? ".aac" : ".mp3";
  return `${safeId}_${urlHash}${ext}`;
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
      const item = cacheIndex.get(trackId);
      if (item) {
        if (item.url === remoteUrl) {
          const itemInfo = await FileSystem.getInfoAsync(item.localPath);
          if (itemInfo.exists && (itemInfo.size ?? 0) > 4096) {
            item.lastUsedAt = Date.now();
            scheduleSaveIndex();
            return { uri: item.localPath, isComplete: item.isComplete };
          }
        }
        cacheIndex.delete(trackId);
        scheduleSaveIndex();
      }

      const filePath = `${CACHE_DIR}${sanitizeFileName(trackId, remoteUrl)}`;
      const fileInfo = await FileSystem.getInfoAsync(filePath);
      if (fileInfo.exists && (fileInfo.size ?? 0) > 4096 && item?.isComplete) {
        return { uri: filePath, isComplete: true };
      }
    } catch (_) {}
    return null;
  },

  async cacheTrackInBackground(trackId: string, remoteUrl: string): Promise<void> {
    if (!remoteUrl || !remoteUrl.startsWith("http")) return;
    const downloadKey = `${trackId}_${getUrlHash(remoteUrl)}`;
    if (activeDownloads.has(downloadKey)) return;
    await loadIndex();
    const existing = cacheIndex.get(trackId);
    if (existing?.isComplete && existing.url === remoteUrl) return;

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
      const isHttpOk = status === undefined || (status >= 200 && status < 300);
      if (result?.uri && isHttpOk) {
        const fileInfo = await FileSystem.getInfoAsync(result.uri);
        const sizeBytes = fileInfo.exists ? fileInfo.size || 0 : 0;
        const expectedLenHeader = (result as any)?.headers?.["content-length"] || (result as any)?.headers?.["Content-Length"];
        const expectedBytes = expectedLenHeader ? Number(expectedLenHeader) : 0;
        const isSizeValid = sizeBytes > 4096 && (!expectedBytes || sizeBytes >= expectedBytes * 0.98);

        if (isSizeValid) {
          await FileSystem.deleteAsync(finalPath, { idempotent: true }).catch(() => {});
          await FileSystem.moveAsync({ from: result.uri, to: finalPath });
          cacheIndex.set(trackId, {
            trackId,
            url: remoteUrl,
            localPath: finalPath,
            sizeBytes,
            lastUsedAt: Date.now(),
            isComplete: true,
          });
          await flushSaveIndex();
          void this.pruneCacheIfNeeded();
          return;
        }
      }
      await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
    } catch (_) {
      activeDownloads.delete(downloadKey);
      await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
    }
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
    if (!trackId || !remoteUrl) return;
    void this.getCachedTrackUri(trackId, remoteUrl);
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