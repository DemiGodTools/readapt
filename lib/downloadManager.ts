import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceEventEmitter } from 'react-native';
import { IChapter } from '../types/Chapter';

export interface DownloadedChapter extends IChapter {
  localUri: string;
  dateAdded: string;
  fileSize?: string;
  userId?: string;
}

export const formatFileSize = (bytes: number): string => {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  const kb = bytes / 1024;
  return `${Math.round(kb)} KB`;
};

// ⚡ In-memory RAM cache + in-flight read deduplication to eliminate repeated AsyncStorage JSON.parse
const ramDownloadsCache = new Map<string, DownloadedChapter[]>();
const inFlightDownloadsReads = new Map<string, Promise<DownloadedChapter[]>>();
let cachedActiveUserId: string | null = null;

export const resetDownloadsMemoryCache = () => {
  ramDownloadsCache.clear();
  cachedActiveUserId = null;
};

// Resolve current logged in user's ID for storage isolation
export const getActiveUserId = async (): Promise<string> => {
  if (cachedActiveUserId) return cachedActiveUserId;
  try {
    const raw = await AsyncStorage.getItem('cached_user_profile');
    if (raw) {
      const u = JSON.parse(raw);
      const resolved = u?._id ? String(u._id) : u?.id ? String(u.id) : u?.email ? String(u.email).toLowerCase().trim() : '';
      if (resolved) {
        cachedActiveUserId = resolved;
        return resolved;
      }
    }
  } catch {}
  return 'guest';
};

export const getDownloadsKey = async (overrideUserId?: string): Promise<string> => {
  const uid = overrideUserId || (await getActiveUserId());
  return `@downloaded_chapters_${uid}`;
};

// Get all downloaded chapters saved for the active user (O(1) RAM hit after first read)
export const getDownloadedChapters = async (targetUserId?: string): Promise<DownloadedChapter[]> => {
  try {
    const key = await getDownloadsKey(targetUserId);
    const cached = ramDownloadsCache.get(key);
    if (cached) return cached;

    const existingFlight = inFlightDownloadsReads.get(key);
    if (existingFlight) return existingFlight;

    const readPromise = (async () => {
      try {
        const jsonValue = await AsyncStorage.getItem(key);
        const parsed: DownloadedChapter[] = jsonValue != null ? JSON.parse(jsonValue) : [];
        const safeList = Array.isArray(parsed) ? parsed : [];
        ramDownloadsCache.set(key, safeList);
        return safeList;
      } finally {
        inFlightDownloadsReads.delete(key);
      }
    })();

    inFlightDownloadsReads.set(key, readPromise);
    return await readPromise;
  } catch (e) {
    console.error('Error reading downloads', e);
    return [];
  }
};

export const checkIsDownloaded = async (chapterId: string, targetUserId?: string): Promise<boolean> => {
  if (!chapterId || chapterId === "undefined" || chapterId === "null") return false;
  try {
    const downloaded = await getDownloadedChapters(targetUserId);
    return downloaded.some((item) => String(item._id || (item as any).id) === String(chapterId));
  } catch (e) {
    console.error('Error reading downloads', e);
    return false;
  }
};

// Synchronous RAM lookups for instant 0ms mount on already-loaded user sessions
export const getActiveUserIdSync = (): string | null => cachedActiveUserId;

export const getSingleDownloadedSync = (
  chapterId: string,
  targetUserId?: string
): DownloadedChapter | undefined => {
  if (!chapterId || chapterId === "undefined" || chapterId === "null") return undefined;
  const uid = targetUserId || cachedActiveUserId;
  if (uid) {
    const list = ramDownloadsCache.get(`@downloaded_chapters_${uid}`);
    const match = list?.find((item) => String(item._id || (item as any).id) === String(chapterId));
    if (match) return match;
  }
  for (const list of ramDownloadsCache.values()) {
    const match = list.find((item) => String(item._id || (item as any).id) === String(chapterId));
    if (match) return match;
  }
  return undefined;
};

// Get single downloaded chapter for active user
export const getSingleDownloaded = async (chapterId: string, targetUserId?: string): Promise<DownloadedChapter | undefined> => {
  if (!chapterId || chapterId === "undefined" || chapterId === "null") return undefined;
  try {
    const downloads = await getDownloadedChapters(targetUserId);
    return downloads.find((item) => String(item._id || (item as any).id) === String(chapterId));
  } catch (e) {
    console.error('Error reading downloads', e);
    return undefined;
  }
};

/**
 * Atomically updates both the in-memory RAM cache and AsyncStorage for a downloaded chapter.
 * Keeps `downloadManager` and `useDownloads` in strict sync.
 */
export const upsertDownloadedChapterInStore = async (
  newEntry: DownloadedChapter,
  targetUserId?: string
): Promise<DownloadedChapter[]> => {
  const activeUid = targetUserId || (await getActiveUserId());
  const key = await getDownloadsKey(activeUid);
  const currentDownloads = await getDownloadedChapters(activeUid);
  const entryId = String(newEntry._id || (newEntry as any).id);
  const updated = [
    newEntry,
    ...currentDownloads.filter((item) => String(item._id || (item as any).id) !== entryId),
  ];
  ramDownloadsCache.set(key, updated);
  await AsyncStorage.setItem(key, JSON.stringify(updated));
  DeviceEventEmitter.emit('DOWNLOADS_CHANGED');
  return updated;
};

/**
 * Removes a chapter from both the in-memory RAM cache and AsyncStorage.
 */
export const removeDownloadedChapterFromStore = async (
  id: string,
  targetUserId?: string
): Promise<DownloadedChapter[]> => {
  const activeUid = targetUserId || (await getActiveUserId());
  const key = await getDownloadsKey(activeUid);
  const downloads = await getDownloadedChapters(activeUid);
  const updated = downloads.filter((item) => String(item._id || (item as any).id) !== String(id));
  ramDownloadsCache.set(key, updated);
  await AsyncStorage.setItem(key, JSON.stringify(updated));
  DeviceEventEmitter.emit('DOWNLOADS_CHANGED');
  return updated;
};

// Download chapter media and save metadata scoped to active user
export const downloadChapter = async (
  chapter: IChapter,
  onProgress?: (progress: number) => void
) => {
  try {
    const activeUid = await getActiveUserId();

    // 1. Create a local file path
    const chId = String(chapter._id || (chapter as any).id || Date.now());
    let fileExtension = chapter.media ? chapter.media.split('?')[0].split('.').pop() || '' : '';
    if (!fileExtension || fileExtension.length > 5 || fileExtension.includes('/')) {
      fileExtension = chapter.type === 'audio' ? 'mp3' : 'pdf';
    }
    const documentDir = FileSystem.documentDirectory || '';
    const localUri = `${documentDir}${chId}.${fileExtension}`;

    // 2. Setup download resumable to track progress
    const downloadResumable = FileSystem.createDownloadResumable(
      chapter.media,
      localUri,
      {},
      (downloadProgress) => {
        const progress =
          downloadProgress.totalBytesWritten /
          downloadProgress.totalBytesExpectedToWrite;
        if (onProgress) onProgress(progress);
      }
    );

    const result = await downloadResumable.downloadAsync();
    if (!result?.uri) throw new Error('Download failed');

    const info = await FileSystem.getInfoAsync(result.uri);
    const sizeBytes = info.exists && 'size' in info ? Number(info.size || 0) : 0;

    // 3. Save metadata to user-scoped AsyncStorage + RAM cache
    const newEntry: DownloadedChapter = {
      ...chapter,
      localUri: result.uri,
      dateAdded: new Date().toISOString(),
      fileSize: formatFileSize(sizeBytes),
      userId: activeUid,
    };

    await upsertDownloadedChapterInStore(newEntry, activeUid);

    return result.uri;
  } catch (error) {
    console.error('Download error:', error);
    throw error;
  }
};

// Delete a chapter file and remove from user-scoped storage
export const deleteDownloadedChapter = async (id: string, targetUserId?: string) => {
  try {
    const activeUid = targetUserId || (await getActiveUserId());
    const downloads = await getDownloadedChapters(activeUid);
    const itemToDelete = downloads.find((item) => String(item._id) === String(id));

    if (itemToDelete?.localUri) {
      await FileSystem.deleteAsync(itemToDelete.localUri, { idempotent: true });
    }

    await removeDownloadedChapterFromStore(id, activeUid);
  } catch (e) {
    console.error('Failed to delete chapter', e);
  }
};

// Update existing downloaded chapter metadata (e.g. fresh likes, comments count, questions)
export const updateDownloadedChapterMetadata = async (
  chapterId: string,
  patch: Partial<DownloadedChapter>,
  targetUserId?: string
) => {
  try {
    const activeUid = targetUserId || (await getActiveUserId());
    const key = await getDownloadsKey(activeUid);
    const downloads = await getDownloadedChapters(activeUid);
    let hasChanges = false;
    const updated = downloads.map((item) => {
      if (item._id === chapterId) {
        hasChanges = true;
        return {
          ...item,
          ...patch,
          // ensure localUri is never lost
          localUri: item.localUri,
        };
      }
      return item;
    });

    if (hasChanges) {
      ramDownloadsCache.set(key, updated);
      await AsyncStorage.setItem(key, JSON.stringify(updated));
    }
  } catch (e) {
    console.error('Failed to update downloaded chapter metadata', e);
  }
};
