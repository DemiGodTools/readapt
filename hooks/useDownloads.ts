import { useState, useEffect, useCallback } from 'react';
import { DeviceEventEmitter } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import * as FileSystem from 'expo-file-system/legacy';
import { IChapter } from '../types/Chapter';
import { api } from '../lib/api';
import {
  DownloadedChapter,
  formatFileSize,
  getActiveUserId,
  getDownloadedChapters,
  getDownloadsKey,
  removeDownloadedChapterFromStore,
  upsertDownloadedChapterInStore,
} from '../lib/downloadManager';
import { PdfCacheManager, verifyPdfFileIntegrity } from '../lib/pdfCacheManager';
import { verifyAudioFileIntegrity } from './AudioCacheManager';

export type { DownloadedChapter };

export interface DownloadStatus {
  id: string;
  percent: number;
  progressText: string;
  status: 'downloading' | 'completed' | 'failed';
}

export interface ActiveDownloadItem {
  id: string;
  chapter: IChapter;
  percent: number; // 0 to 100
  bytesWritten: number;
  totalBytes: number;
  status: 'downloading' | 'completed' | 'failed';
}

// Global active downloads state shared across all components
const activeDownloadsMap = new Map<string, ActiveDownloadItem>();
const activeDownloadListeners = new Set<() => void>();

const notifyActiveDownloadListeners = () => {
  activeDownloadListeners.forEach((fn) => {
    try {
      fn();
    } catch (_) {}
  });
};

export { getActiveUserId, getDownloadsKey as getUserDownloadsKey };

export const useDownloads = () => {
  const [downloads, setDownloads] = useState<DownloadedChapter[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [activeDownloads, setActiveDownloads] = useState<ActiveDownloadItem[]>(() =>
    Array.from(activeDownloadsMap.values())
  );

  // Sync active downloads from the singleton store
  useEffect(() => {
    const syncActive = () => {
      setActiveDownloads(Array.from(activeDownloadsMap.values()));
    };
    activeDownloadListeners.add(syncActive);
    syncActive();
    return () => {
      activeDownloadListeners.delete(syncActive);
    };
  }, []);

  // Load saved downloads from unified downloadManager store
  const loadDownloads = useCallback(async () => {
    try {
      setIsLoading(true);
      const data = await getDownloadedChapters();
      setDownloads(data);
    } catch (error) {
      console.error('Error reading downloads:', error);
      setDownloads([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDownloads();

    const subAuth = DeviceEventEmitter.addListener('AUTH_STATE_CHANGED', () => {
      loadDownloads();
    });
    const subDownloads = DeviceEventEmitter.addListener('DOWNLOADS_CHANGED', () => {
      loadDownloads();
    });

    return () => {
      subAuth.remove();
      subDownloads.remove();
    };
  }, [loadDownloads]);

  // Download chapter with real-time resumable progress and unified store sync
  const downloadChapter = async (chapter: IChapter): Promise<string | null> => {
    const chapterId = String(chapter._id);

    if (activeDownloadsMap.has(chapterId)) {
      const existing = activeDownloadsMap.get(chapterId);
      if (existing?.status === 'downloading') {
        return null;
      }
    }

    try {
      const activeUid = await getActiveUserId();

      const activeItem: ActiveDownloadItem = {
        id: chapterId,
        chapter,
        percent: 0,
        bytesWritten: 0,
        totalBytes: 0,
        status: 'downloading',
      };
      activeDownloadsMap.set(chapterId, activeItem);
      notifyActiveDownloadListeners();

      const targetDir = FileSystem.documentDirectory;
      if (!targetDir) {
        throw new Error('Document directory is unavailable');
      }

      const isAudio = String(chapter.type || '').toLowerCase().includes('audio');
      let fileExtension =
        (chapter.media || (chapter as any).content?.media || '')
          .split('?')[0]
          .split('.')
          .pop()
          ?.toLowerCase() || '';
      if (!fileExtension || fileExtension.length > 5 || fileExtension.includes('/')) {
        fileExtension = isAudio ? 'mp3' : 'pdf';
      }

      const localPath = `${targetDir}${chapterId}.${fileExtension}`;
      const rawMedia = String(chapter.media || (chapter as any).content?.media || '').trim();
      const isSourceLocal = rawMedia.startsWith('file://');

      // Check bounded PDF cache first so we don't re-download an already cached PDF
      let cachedLocalUri = '';
      if (!isSourceLocal && !isAudio) {
        const cached = await PdfCacheManager.getCachedPdf(chapterId);
        if (cached?.uri) {
          cachedLocalUri = cached.uri;
        }
      }

      const candidateSource = isSourceLocal ? rawMedia : cachedLocalUri;
      if (candidateSource && candidateSource !== localPath) {
        const validLocal = isAudio
          ? await FileSystem.getInfoAsync(candidateSource).then((i) => i.exists && (i.size ?? 0) > 512)
          : await verifyPdfFileIntegrity(candidateSource).then((r) => r.valid);

        if (validLocal) {
          // If the source is a legacy fastpdf_* in documentDirectory, move it to prevent duplicate files;
          // otherwise copy from cacheDirectory to persistent documentDirectory.
          if (candidateSource.includes('/fastpdf_')) {
            await FileSystem.moveAsync({ from: candidateSource, to: localPath }).catch(async () => {
              await FileSystem.copyAsync({ from: candidateSource, to: localPath }).catch(() => {});
            });
          } else {
            await FileSystem.copyAsync({ from: candidateSource, to: localPath }).catch(() => {});
          }
        }
      }

      // Check whether valid file is now on disk at localPath
      const existingCheck = isAudio
        ? await FileSystem.getInfoAsync(localPath).then((i) => ({
            valid: i.exists && (i.size ?? 0) > 512,
            uri: i.uri,
            size: 'size' in i ? Number(i.size || 0) : 0,
          }))
        : await verifyPdfFileIntegrity(localPath);

      if (existingCheck.valid) {
        const newEntry: DownloadedChapter = {
          ...chapter,
          localUri: existingCheck.uri,
          dateAdded: new Date().toISOString(),
          fileSize: formatFileSize(existingCheck.size),
          userId: activeUid,
        };

        const updated = await upsertDownloadedChapterInStore(newEntry, activeUid);
        setDownloads(updated);

        activeItem.percent = 100;
        activeItem.status = 'completed';
        notifyActiveDownloadListeners();
        DeviceEventEmitter.emit('DOWNLOAD_COMPLETED', { chapter, uri: existingCheck.uri });

        setTimeout(() => {
          activeDownloadsMap.delete(chapterId);
          notifyActiveDownloadListeners();
        }, 1200);

        return existingCheck.uri;
      }

      // Resolve remote download URL if needed
      let downloadUrl = rawMedia;
      if (!downloadUrl || !downloadUrl.startsWith('http')) {
        try {
          const res = await api.get(`/chapter/${chapterId}`, { timeout: 7000 });
          if (res.data?.data?.media) {
            downloadUrl = res.data.data.media;
          } else if (res.data?.media) {
            downloadUrl = res.data.media;
          }
        } catch {}
      }

      if (!downloadUrl || !downloadUrl.startsWith('http')) {
        throw new Error('Valid download media URL not found');
      }

      const tmpPath = `${localPath}.tmp`;
      await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});

      let finalDownloadedUri: string | null = null;
      try {
        const downloadResumable = FileSystem.createDownloadResumable(
          downloadUrl,
          tmpPath,
          {},
          (downloadProgress) => {
            const written = downloadProgress.totalBytesWritten;
            const total = downloadProgress.totalBytesExpectedToWrite;
            const pct =
              total > 0
                ? Math.min(100, Math.round((written / total) * 100))
                : written > 0
                ? 50
                : 0;

            const item = activeDownloadsMap.get(chapterId);
            if (item) {
              item.percent = pct;
              item.bytesWritten = written;
              item.totalBytes = total > 0 ? total : written;
              notifyActiveDownloadListeners();
            }
          }
        );

        const result = await downloadResumable.downloadAsync();
        finalDownloadedUri = result?.uri || null;
      } catch (resumableError) {
        console.warn('createDownloadResumable failed, trying downloadAsync fallback:', resumableError);
        const fallbackRes = await FileSystem.downloadAsync(downloadUrl, tmpPath);
        finalDownloadedUri = fallbackRes?.uri || null;
      }

      if (!finalDownloadedUri) {
        await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
        throw new Error('Download completed but URI is missing');
      }

      const integrity = isAudio
        ? await verifyAudioFileIntegrity(finalDownloadedUri).then((r) => ({
            valid: r.valid,
            uri: finalDownloadedUri!,
            size: r.sizeBytes,
          }))
        : await verifyPdfFileIntegrity(finalDownloadedUri);

      if (!integrity.valid) {
        await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
        throw new Error('Downloaded file is incomplete or corrupted');
      }

      await FileSystem.deleteAsync(localPath, { idempotent: true }).catch(() => {});
      await FileSystem.moveAsync({ from: finalDownloadedUri, to: localPath });
      const finalInfo = await FileSystem.getInfoAsync(localPath);
      const committedUri = finalInfo.exists ? finalInfo.uri : localPath;

      const newEntry: DownloadedChapter = {
        ...chapter,
        localUri: committedUri,
        dateAdded: new Date().toISOString(),
        fileSize: formatFileSize(integrity.size),
        userId: activeUid,
      };

      const updated = await upsertDownloadedChapterInStore(newEntry, activeUid);
      setDownloads(updated);

      activeItem.percent = 100;
      activeItem.status = 'completed';
      notifyActiveDownloadListeners();
      DeviceEventEmitter.emit('DOWNLOAD_COMPLETED', { chapter, uri: committedUri });

      setTimeout(() => {
        activeDownloadsMap.delete(chapterId);
        notifyActiveDownloadListeners();
      }, 1200);

      return committedUri;
    } catch (error: any) {
      console.error('Download error:', error);
      const item = activeDownloadsMap.get(chapterId);
      if (item) {
        item.status = 'failed';
        notifyActiveDownloadListeners();
        setTimeout(() => {
          activeDownloadsMap.delete(chapterId);
          notifyActiveDownloadListeners();
        }, 3000);
      }
      return null;
    }
  };

  // Delete chapter from disk and unified RAM/AsyncStorage store
  const deleteChapter = async (id: string): Promise<void> => {
    try {
      const activeUid = await getActiveUserId();
      const all = await getDownloadedChapters(activeUid);
      const itemToDelete = all.find((item) => String(item._id) === String(id));
      if (itemToDelete?.localUri) {
        await FileSystem.deleteAsync(itemToDelete.localUri, { idempotent: true }).catch(() => {});
        const path = itemToDelete.localUri.replace(/^file:\/\//, '');
        const exists = await ReactNativeBlobUtil.fs.exists(path).catch(() => false);
        if (exists) {
          await ReactNativeBlobUtil.fs.unlink(path).catch(() => {});
        }
      }

      const updated = await removeDownloadedChapterFromStore(id, activeUid);
      setDownloads(updated);
    } catch (error) {
      console.error('Failed to delete chapter:', error);
    }
  };

  const downloadStatuses: Record<string, DownloadStatus> = {};
  activeDownloads.forEach((ad) => {
    downloadStatuses[ad.id] = {
      id: ad.id,
      percent: ad.percent,
      progressText: `${ad.percent}%`,
      status: ad.status,
    };
  });

  return {
    downloads,
    isLoading,
    activeDownloads,
    downloadStatuses,
    downloadChapter,
    deleteChapter,
    refreshDownloads: loadDownloads,
  };
};
