import { useState, useRef, useCallback, useEffect } from "react";
import { InteractionManager, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import * as FileSystem from "expo-file-system/legacy";
import { api, ROOT_API_BASE } from "../../lib/api";
import { logAnalyticsBreadcrumb, trackEvent } from "../../lib/analytics";
import { getSingleDownloaded, getSingleDownloadedSync } from "../../lib/downloadManager";
import { LikeManager } from "../../lib/likeManager";
import {
  getChapterStats,
  resolveCommentsCount,
  resolveQnaCommentsCount,
  updateChapterStats,
} from "../../lib/chapterStats";
import { getRecentReads, saveRecentReads } from "../../lib/userStorage";
import {
  DownloadProgressInfo,
  normalizeMediaUrl,
  PdfCacheManager,
  purgeLegacyDocumentPdfCaches,
  stripMediaUrlQuery,
  verifyPdfFileIntegrity,
} from "../../lib/pdfCacheManager";
import { IQuestion } from "../../types/Question";
import { ISeries } from "../../types/Series";
import { BookPopulated } from "../../types/Reader";

const extractStablePdfKey = (url?: string | null): string => {
  const noQuery = stripMediaUrlQuery(url);
  if (!noQuery) return "";
  if (noQuery.includes("/api/media/")) {
    return decodeSafe(noQuery.split("/api/media/")[1] || "");
  }
  try {
    const parsed = new URL(noQuery);
    let keyPath = parsed.pathname.replace(/^\/+/, "");
    if (keyPath.startsWith("file/")) {
      keyPath = keyPath.replace(/^file\/[^/]+\/+/, "");
    }
    return decodeSafe(keyPath);
  } catch {
    return noQuery;
  }
};

const decodeSafe = (val: string): string => {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
};

const ramBookMetaMap = new Map<string, any>();

const PDF_STREAM_CACHE_DIR = `${FileSystem.cacheDirectory || ""}pdf_stream/`;

const findOfflineStreamBinForUrl = async (
  url?: string | null
): Promise<string | null> => {
  if (!url || !FileSystem.cacheDirectory) return null;
  // Match exact hash keys (both full normalized path for legacy RangeHttpDocumentSource and stripped key)
  const candidates = new Set<string>();
  const stableKey = extractStablePdfKey(url);
  if (stableKey) candidates.add(stableKey);
  try {
    const parsed = new URL(stripMediaUrlQuery(url));
    const rawPath = decodeSafe(parsed.pathname.replace(/^\/+/, ""));
    if (rawPath) candidates.add(rawPath);
  } catch {}

  for (const key of candidates) {
    try {
      const digest = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        key
      );
      const shortHash = digest.slice(0, 24);
      const binUri = `${PDF_STREAM_CACHE_DIR}${shortHash}.bin`;
      const metaUri = `${PDF_STREAM_CACHE_DIR}${shortHash}.meta`;
      const [binInfo, metaInfo] = await Promise.all([
        FileSystem.getInfoAsync(binUri),
        FileSystem.getInfoAsync(metaUri),
      ]);
      if (
        binInfo.exists &&
        metaInfo.exists &&
        "size" in binInfo &&
        Number(binInfo.size || 0) > 512
      ) {
        return binInfo.uri;
      }
    } catch {}
  }
  return null;
};

const stripStaleCachedMediaUrls = async (chapterId: string): Promise<void> => {
  if (!chapterId) return;
  const cachedChKey = `cached_ch_${chapterId}`;
  const mem = ramBookMetaMap.get(chapterId);
  if (mem) {
    const cleaned = { ...mem };
    delete cleaned.streamUrl;
    delete cleaned.media;
    ramBookMetaMap.set(chapterId, cleaned);
  }
  try {
    const raw = await AsyncStorage.getItem(cachedChKey);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      delete parsed.streamUrl;
      delete parsed.media;
      await AsyncStorage.setItem(cachedChKey, JSON.stringify(parsed));
    }
  } catch {}
};

const isSignedUrlExpired = (url?: string | null): boolean => {
  if (!url || typeof url !== "string") return false;
  const match = url.match(/[?&]exp=(\d+)/);
  if (!match) return false;
  const expMs = Number(match[1]);
  if (!Number.isFinite(expMs)) return false;
  // Treat URL as expired 60 seconds early to avoid mid-request 403s
  return Date.now() + 60_000 >= expMs;
};

const isSameApiOrigin = (url?: string | null): boolean => {
  if (!url) return false;
  try {
    return new URL(url).origin === new URL(ROOT_API_BASE).origin;
  } catch {
    return false;
  }
};

const pickBestRemotePdfUrl = (
  streamUrl?: string | null,
  mediaUrl?: string | null
): string => {
  const cleanStream = normalizeMediaUrl(streamUrl);
  if (cleanStream && !isSignedUrlExpired(cleanStream)) {
    return cleanStream;
  }
  const cleanMedia = normalizeMediaUrl(mediaUrl);
  if (cleanMedia && !isSignedUrlExpired(cleanMedia)) {
    return cleanMedia;
  }
  return "";
};

export const getCachedBookMeta = (chapterId: string) =>
  ramBookMetaMap.get(chapterId);

export const extractValidQuestions = (rawList: any): IQuestion[] => {
  if (!Array.isArray(rawList)) return [];
  const valid: IQuestion[] = [];
  for (const rawItem of rawList) {
    const q =
      rawItem?.content && typeof rawItem.content === "object"
        ? rawItem.content
        : rawItem;
    if (!q || typeof q !== "object") continue;
    const rawId = q._id?.$oid || q._id || q.id;
    const idStr = rawId ? String(rawId).trim() : "";
    const questionText =
      typeof q.question === "string" ? q.question.trim() : "";
    const opts = Array.isArray(q.options)
      ? q.options.map((o: any) => String(o))
      : [];
    const correctNum = Number(q.correct ?? 0);
    if (idStr.length > 0 && questionText.length > 0 && opts.length >= 2) {
      valid.push({
        ...q,
        _id: idStr,
        question: questionText,
        options: opts,
        correct: Number.isFinite(correctNum) ? correctNum : 0,
        explanation: q.explanation ? String(q.explanation) : "",
      });
    }
  }
  return valid;
};

interface UsePdfDocumentLoaderParams {
  activeChapterId: string;
  initialBookParam: any;
  isConnected: boolean;
  userId?: string;
  userLikes?: any[];
  accessToken?: string | null;
  onSyncLiked?: (liked: boolean) => void;
  onSyncTotalPages?: (total: number) => void;
}

export const usePdfDocumentLoader = ({
  activeChapterId,
  initialBookParam,
  isConnected,
  userId,
  accessToken,
  onSyncLiked,
  onSyncTotalPages,
}: UsePdfDocumentLoaderParams) => {
  const [book, setBook] = useState<BookPopulated | null>(() => {
    let base: BookPopulated | null = null;
    if (activeChapterId && ramBookMetaMap.has(activeChapterId)) {
      base = ramBookMetaMap.get(activeChapterId) || null;
    } else {
      base = initialBookParam;
    }
    if (base && activeChapterId) {
      const entry = LikeManager.get(activeChapterId);
      const stats = getChapterStats(activeChapterId);
      if (entry || stats) {
        return {
          ...base,
          ...(stats?.commentsCount !== undefined
            ? { commentsCount: stats.commentsCount }
            : {}),
          ...(stats?.qnaCommentsCount !== undefined
            ? { qnaCommentsCount: stats.qnaCommentsCount }
            : {}),
          ...(entry
            ? { likes: entry.count, isLiked: entry.liked }
            : stats?.likes !== undefined
            ? { likes: stats.likes, isLiked: Boolean(stats.liked) }
            : {}),
        };
      }
    }
    return base;
  });

  const initialRamUri = (() => {
    if (!activeChapterId) return null;
    const cacheRam = PdfCacheManager.getRamUriByChapterSync(activeChapterId);
    if (cacheRam) return cacheRam;
    const dlSync = getSingleDownloadedSync(activeChapterId, userId);
    const dlUri = (dlSync as any)?.localUri || dlSync?.media;
    if (dlUri && typeof dlUri === "string" && dlUri.startsWith("file://")) {
      return dlUri;
    }
    return null;
  })();
  const [pdfPath, setPdfPath] = useState<string | null>(initialRamUri);
  const pdfPathRef = useRef<string | null>(initialRamUri);
  const setPdfPathSynced = useCallback((nextPath: string | null) => {
    pdfPathRef.current = nextPath;
    setPdfPath(nextPath);
  }, []);

  const [seriesData, setSeriesData] = useState<ISeries | null>(null);
  const [questions, setQuestions] = useState<IQuestion[] | null>(() => {
    const init = extractValidQuestions(initialBookParam?.questions);
    return init.length > 0 ? init : null;
  });
  const [isQnaLoading, setIsQnaLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [downloadPercent, setDownloadPercent] = useState<number>(0);
  const [downloadStatusText, setDownloadStatusText] = useState<string | null>(null);
  const [deviceRamMb, setDeviceRamMb] = useState<number | null>(null);
  const [lowMemoryMode, setLowMemoryMode] = useState<boolean>(false);
  const loadStartAtRef = useRef<number>(Date.now());
  const ttfpLoggedRef = useRef<boolean>(false);

  // Hybrid mode:
  // - Cached/downloaded PDFs always mount directly via file:// (instant ~150-300ms, zero FUSE IPC).
  // - Uncached PDFs on Android API 26+ stream immediately via RangeHttpDocumentSource (first 512KB -> Page 1!)
  //   with automatic fallback to full verified download on stream errors.
  const canUseNativeHttpStreaming =
    Platform.OS === "android" && Number(Platform.Version) >= 26;

  const retryCountRef = useRef<Map<string, number>>(new Map());
  const sessionAbortRef = useRef<AbortController | null>(null);
  const sessionCancelledRef = useRef<{ current: boolean }>({ current: false });

  // One-time cleanup of legacy unbounded fastpdf_* files in documentDirectory
  useEffect(() => {
    void purgeLegacyDocumentPdfCaches();
  }, []);

  const resolveQuestionsFallback = useCallback(
    async (targetChapterId: string): Promise<IQuestion[]> => {
      if (!targetChapterId) return [];
      try {
        const directRes = await api.get(
          `/question/by-chapter/${targetChapterId}`
        );
        const directQs = extractValidQuestions(
          directRes?.data?.data || directRes?.data?.questions
        );
        if (directQs.length > 0) return directQs;
      } catch {}

      try {
        const cachedRaw = await AsyncStorage.getItem(
          `@chapter_questions_${targetChapterId}`
        );
        if (cachedRaw) {
          const parsed = extractValidQuestions(JSON.parse(cachedRaw));
          if (parsed.length > 0) return parsed;
        }
      } catch {}

      return [];
    },
    []
  );

  const downloadAndMountPdf = useCallback(
    async (
      targetId: string,
      remoteUrl: string,
      isCancelledRef: { current: boolean },
      signal?: AbortSignal
    ): Promise<string | null> => {
      const headers: Record<string, string> = {};
      // Only attach auth header to our own API origin; third-party signed CDN URLs reject/bypass cache with Authorization
      if (accessToken && isSameApiOrigin(remoteUrl)) {
        headers.Authorization = `Bearer ${accessToken}`;
      }

      const uri = await PdfCacheManager.cacheRemotePdf(targetId, remoteUrl, {
        signal,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        onProgress: (ratio, info?: DownloadProgressInfo) => {
          if (!isCancelledRef.current && !signal?.aborted) {
            const pct = ratio < 0 ? -1 : Math.round(ratio * 100);
            setDownloadPercent(pct);
            if (info && info.bytesWritten > 0) {
              const mbDone = (info.bytesWritten / (1024 * 1024)).toFixed(1);
              if (info.totalBytes > 0 && pct >= 0 && pct < 100) {
                const mbTotal = (info.totalBytes / (1024 * 1024)).toFixed(1);
                setDownloadStatusText(`Preparing document... ${pct}% (${mbDone}/${mbTotal} MB)`);
              } else if (pct < 0) {
                setDownloadStatusText(`Downloading... ${mbDone} MB`);
              } else {
                setDownloadStatusText(null);
              }
            } else {
              setDownloadStatusText(null);
            }
          }
        },
      });

      if (isCancelledRef.current || signal?.aborted) {
        return null;
      }

      if (uri) {
        setLoadError(null);
        setPdfPathSynced(uri);
        return uri;
      }

      return null;
    },
    [accessToken, setPdfPathSynced]
  );

  const loadChapterAndPdfFast = useCallback(
    async (
      targetId: string,
      isCancelledRef?: { current: boolean },
      signal?: AbortSignal
    ) => {
      if (!targetId || targetId === "undefined") return;
      const cancelToken = isCancelledRef || { current: false };
      const cachedChKey = `cached_ch_${targetId}`;
      const realPagesKey = `pdf_real_pages_${targetId}`;

      let mountedLocalUri: string | null = null;
      let storedMediaUrl: string | null = null;
      let cachedHitUrl: string | null = null;
      setLoadError(null);

      try {
        if (initialBookParam?.questions) {
          const initQs = extractValidQuestions(initialBookParam.questions);
          if (initQs.length > 0 && !cancelToken.current) {
            setQuestions((prev) => (prev && prev.length > 0 ? prev : initQs));
          }
        }

        // Run disk metadata, downloaded chapter lookup, LRU cache lookup, and stream index lookup in parallel
        const [[[, cachedChRaw], [, savedRealPages]], downloaded, cachedHit, indexedStream] =
          await Promise.all([
            AsyncStorage.multiGet([cachedChKey, realPagesKey]),
            getSingleDownloaded(targetId, userId),
            PdfCacheManager.getCachedPdf(targetId),
            PdfCacheManager.getIndexedStreamBin(targetId),
          ]);

        if (savedRealPages && Number(savedRealPages) > 0) {
          const trueCount = Number(savedRealPages);
          PdfCacheManager.setRealPageCount(targetId, trueCount);
          if (!cancelToken.current) onSyncTotalPages?.(trueCount);
        }

        if (cachedChRaw) {
          const parsedCh = JSON.parse(cachedChRaw);
          const cachedQuestions = extractValidQuestions(parsedCh.questions);
          const cleanParsedCh = { ...parsedCh, questions: cachedQuestions };
          ramBookMetaMap.set(targetId, cleanParsedCh);
          if (!cancelToken.current) {
            setBook((prev) => ({ ...(prev || {}), ...cleanParsedCh }));
            if (cachedQuestions.length > 0) setQuestions(cachedQuestions);
          }
          if (parsedCh.streamUrl || parsedCh.media) {
            storedMediaUrl = pickBestRemotePdfUrl(parsedCh.streamUrl, parsedCh.media);
          }
        }

        // 1. Check user-explicitly downloaded copy first
        if (downloaded) {
          if (!cancelToken.current) {
            setBook((prev) => prev || (downloaded as unknown as BookPopulated));
            const dlQs = extractValidQuestions((downloaded as any).questions);
            if (dlQs.length > 0) {
              setQuestions((prev) => (prev && prev.length > 0 ? prev : dlQs));
            }
          }
          const dlUri = (downloaded as any).localUri || downloaded.media;
          if (dlUri && dlUri.startsWith("file://")) {
            const dlCheck = await verifyPdfFileIntegrity(dlUri);
            if (dlCheck.valid && !cancelToken.current) {
              mountedLocalUri = dlCheck.uri;
              PdfCacheManager.setRamUriByChapterSync(userId || "guest", targetId, dlCheck.uri);
              if (pdfPathRef.current !== dlCheck.uri) {
                setPdfPathSynced(dlCheck.uri);
              }
            }
          }
        }

        // 2. Bounded LRU PDF cache hit
        if (!mountedLocalUri && cachedHit?.uri && !cancelToken.current) {
          mountedLocalUri = cachedHit.uri;
          cachedHitUrl = cachedHit.url || null;
          storedMediaUrl = storedMediaUrl || cachedHit.url;
          if (pdfPathRef.current !== cachedHit.uri) {
            setPdfPathSynced(cachedHit.uri);
          }
        }

        // 2b. Fast Frame-0 hit for already-streamed local pdf_stream/<sha256>.bin (bypasses FUSE proxy & network)
        if (!mountedLocalUri && indexedStream?.isComplete && !cancelToken.current) {
          const streamCheck = await verifyPdfFileIntegrity(indexedStream.streamBinUri);
          if (streamCheck.valid && !cancelToken.current) {
            mountedLocalUri = streamCheck.uri;
            if (pdfPathRef.current !== streamCheck.uri) {
              setPdfPathSynced(streamCheck.uri);
            }
          }
        }

        // 3. Stream/download into persistent bounded cache if not yet mounted
        const initialMedia = pickBestRemotePdfUrl(
          initialBookParam?.streamUrl || initialBookParam?.content?.streamUrl,
          initialBookParam?.media || initialBookParam?.content?.media
        );
        const targetUrlToFetch = storedMediaUrl || initialMedia;

        if (!mountedLocalUri && targetUrlToFetch) {
          if (targetUrlToFetch.startsWith("file://")) {
            const localCheck = await verifyPdfFileIntegrity(targetUrlToFetch);
            if (localCheck.valid && !cancelToken.current) {
              mountedLocalUri = localCheck.uri;
              setPdfPathSynced(localCheck.uri);
            }
          } else if (isConnected) {
            if (canUseNativeHttpStreaming) {
              // Stage 2: Instant mount with native Android API 26+ HTTP 206 byte-range proxy
              mountedLocalUri = targetUrlToFetch;
              setPdfPathSynced(targetUrlToFetch);
            } else {
              void downloadAndMountPdf(
                targetId,
                targetUrlToFetch,
                cancelToken,
                signal
              ).then((uri) => {
                if (!uri && !cancelToken.current && !signal?.aborted && !pdfPathRef.current) {
                  setLoadError("Could not download PDF. Please check your connection and retry.");
                }
              });
            }
          } else {
            // Check if a previously streamed binary already exists in cache/pdf_stream/
            const offlineStreamUri = await findOfflineStreamBinForUrl(targetUrlToFetch);
            if (offlineStreamUri && !cancelToken.current) {
              mountedLocalUri = offlineStreamUri;
              setLoadError(null);
              setPdfPathSynced(offlineStreamUri);
            } else {
              setLoadError("You are offline and this chapter is not downloaded.");
            }
          }
        } else if (!mountedLocalUri && !targetUrlToFetch && isConnected) {
          // Fast-path signed URL refresh: don't wait for heavy populated /chapter/:id to start downloading bytes
          void api
            .get(`/chapter/${targetId}/stream`, { signal })
            .then((streamRes) => {
              if (cancelToken.current || signal?.aborted || pdfPathRef.current) return;
              const freshStreamUrl = pickBestRemotePdfUrl(
                streamRes?.data?.streamUrl,
                streamRes?.data?.media
              );
              if (freshStreamUrl && !freshStreamUrl.startsWith("file://")) {
                if (canUseNativeHttpStreaming) {
                  setLoadError(null);
                  setPdfPathSynced(freshStreamUrl);
                } else {
                  void downloadAndMountPdf(
                    targetId,
                    freshStreamUrl,
                    cancelToken,
                    signal
                  ).then((uri) => {
                    if (!uri && !cancelToken.current && !signal?.aborted && !pdfPathRef.current) {
                      setLoadError("Could not download PDF. Please check your connection and retry.");
                    }
                  });
                }
              }
            })
            .catch(() => {});
        }

        if (!isConnected) {
          const cachedQsRaw = await AsyncStorage.getItem(
            `@chapter_questions_${targetId}`
          ).catch(() => null);
          if (cachedQsRaw && !cancelToken.current) {
            try {
              const parsedQs = extractValidQuestions(JSON.parse(cachedQsRaw));
              if (parsedQs.length > 0) {
                setQuestions((prev) => (prev && prev.length > 0 ? prev : parsedQs));
              }
            } catch {}
          }
          return;
        }
      } catch {}

      if (!isConnected) return;

      // Phase 2: Refresh metadata. If we have NO local PDF mounted yet (e.g., opened from Liked Content
      // or a card missing streamUrl/media), run immediately instead of waiting for InteractionManager.
      const runPhase2 = async () => {
        if (cancelToken.current || signal?.aborted) return;
        try {
          setIsQnaLoading(true);
          const chapter = await api
            .get(`/chapter/${targetId}`, { signal })
            .catch(() => null);
          if (cancelToken.current || signal?.aborted) return;

          if (chapter?.data?.data) {
            const freshData: BookPopulated = chapter.data.data;
            const freshMediaUrl = pickBestRemotePdfUrl(
              (freshData as any).streamUrl,
              freshData.media
            );
            const urlChangedInDb = Boolean(
              freshMediaUrl &&
                ((storedMediaUrl &&
                  extractStablePdfKey(storedMediaUrl) !==
                    extractStablePdfKey(freshMediaUrl)) ||
                  (cachedHitUrl &&
                    extractStablePdfKey(cachedHitUrl) !==
                      extractStablePdfKey(freshMediaUrl)))
            );

            if (urlChangedInDb) {
              PdfCacheManager.clearRealPageCount(targetId);
              if (!cancelToken.current) onSyncTotalPages?.(0);
            }

            let freshQuestions = extractValidQuestions(freshData.questions);
            if (freshQuestions.length === 0) {
              freshQuestions = await resolveQuestionsFallback(targetId);
            }

            const verifiedCount = PdfCacheManager.getRealPageCount(targetId);
            const serverCommentsCount = resolveCommentsCount(freshData, 0);
            const serverQnaCount = resolveQnaCommentsCount(freshData, 0);
            const mergedBook = {
              ...freshData,
              questions: freshQuestions,
              total: verifiedCount > 0 ? verifiedCount : freshData.total,
              commentsCount: serverCommentsCount,
              qnaCommentsCount: serverQnaCount,
            };

            const hasPendingLike = LikeManager.hasPendingMutation(targetId);
            const cachedLikeEntry = LikeManager.get(targetId);
            const serverLikesCount = Math.max(0, Number(freshData.likes) || 0);
            const serverIsLiked = Boolean((freshData as any).isLiked);

            const resolvedLikes =
              hasPendingLike && cachedLikeEntry !== undefined
                ? cachedLikeEntry.count
                : serverLikesCount;
            const resolvedIsLiked =
              hasPendingLike && cachedLikeEntry !== undefined
                ? cachedLikeEntry.liked
                : serverIsLiked;

            if (!hasPendingLike) {
              LikeManager.seedFromServer(
                targetId,
                resolvedIsLiked,
                resolvedLikes,
                false
              );
            }

            updateChapterStats(targetId, {
              likes: resolvedLikes,
              liked: resolvedIsLiked,
              commentsCount: serverCommentsCount,
              qnaCommentsCount: serverQnaCount,
            });

            ramBookMetaMap.set(targetId, {
              ...mergedBook,
              likes: resolvedLikes,
              isLiked: resolvedIsLiked,
            });
            AsyncStorage.setItem(cachedChKey, JSON.stringify(mergedBook)).catch(
              () => {}
            );

            if (!cancelToken.current) {
              setBook({
                ...mergedBook,
                likes: resolvedLikes,
                isLiked: resolvedIsLiked,
                comments: serverCommentsCount as any,
              });
              onSyncLiked?.(resolvedIsLiked);
              setQuestions(freshQuestions);
              setIsQnaLoading(false);
            }

            // Use pdfPathRef.current (never stale closure!) to decide if download/stream is needed.
            // Do NOT kill & remount an active stream/load if Phase 2 merely upgraded `/api/media/<key>`
            // to the signed CDN URL for the exact same PDF key.
            const currentKey = extractStablePdfKey(pdfPathRef.current);
            const freshKey = extractStablePdfKey(freshMediaUrl);
            const isSameActiveRemoteKey = Boolean(
              pdfPathRef.current &&
                (pdfPathRef.current.startsWith("http://") ||
                  pdfPathRef.current.startsWith("https://")) &&
                currentKey &&
                freshKey &&
                currentKey === freshKey
            );
            if (
              freshMediaUrl &&
              (!pdfPathRef.current || (urlChangedInDb && !isSameActiveRemoteKey))
            ) {
              if (canUseNativeHttpStreaming) {
                setLoadError(null);
                setPdfPathSynced(freshMediaUrl);
              } else {
                const dlUri = await downloadAndMountPdf(
                  targetId,
                  freshMediaUrl,
                  cancelToken,
                  signal
                );
                if (
                  !dlUri &&
                  !cancelToken.current &&
                  !signal?.aborted &&
                  !pdfPathRef.current
                ) {
                  setLoadError("Unable to load this PDF. Tap Retry to try again.");
                }
              }
            }

            try {
              const list = await getRecentReads(userId);
              const idx = list.findIndex((r) => r?.content?._id === targetId);
              if (idx !== -1) {
                list[idx].content = {
                  ...list[idx].content,
                  ...freshData,
                  questions: freshQuestions,
                  comments: serverCommentsCount,
                  commentsCount: serverCommentsCount,
                  qnaCommentsCount: serverQnaCount,
                  category:
                    freshData.category?.name || freshData.category?._id || "",
                } as any;
                if (freshData.total) list[idx].total = String(freshData.total);
                await saveRecentReads(userId, list);
              }
            } catch {}

            if (freshData.series) {
              const seriesObj =
                typeof freshData.series === "object"
                  ? (freshData.series as any)
                  : null;
              if (
                seriesObj &&
                Array.isArray(seriesObj.chapters) &&
                seriesObj.chapters.length > 0
              ) {
                if (!cancelToken.current && !signal?.aborted) {
                  setSeriesData(seriesObj);
                }
              } else {
                const rawSId = seriesObj ? seriesObj._id : freshData.series;
                const cleanSId = String(rawSId || "").trim();
                if (
                  cleanSId &&
                  cleanSId !== "undefined" &&
                  cleanSId !== "null" &&
                  cleanSId !== "[object Object]" &&
                  cleanSId.length >= 10
                ) {
                  try {
                    const sRes = await api
                      .get(`/series/${cleanSId}`, { signal })
                      .catch(() => null);
                    if (
                      sRes?.data?.data &&
                      !cancelToken.current &&
                      !signal?.aborted
                    ) {
                      setSeriesData(sRes.data.data);
                    }
                  } catch {}
                }
              }
            }
          } else {
            const fallbackQs = await resolveQuestionsFallback(targetId);
            if (fallbackQs.length > 0 && !cancelToken.current) {
              setQuestions(fallbackQs);
            }
            if (!pdfPathRef.current && !cancelToken.current) {
              setLoadError("Chapter could not be loaded. Please try again.");
            }
          }
        } catch {
        } finally {
          if (!cancelToken.current) setIsQnaLoading(false);
        }
      };

      if (!mountedLocalUri && !pdfPathRef.current) {
        void runPhase2();
      } else {
        InteractionManager.runAfterInteractions(() => {
          void runPhase2();
        });
      }
    },
    [
      isConnected,
      initialBookParam,
      userId,
      downloadAndMountPdf,
      resolveQuestionsFallback,
      setPdfPathSynced,
      onSyncLiked,
      onSyncTotalPages,
    ]
  );

  const startSessionLoad = useCallback(() => {
    if (!activeChapterId) return;
    sessionCancelledRef.current.current = true;
    sessionAbortRef.current?.abort();

    const cancelToken = { current: false };
    const controller = new AbortController();
    sessionCancelledRef.current = cancelToken;
    sessionAbortRef.current = controller;

    let initialUri = PdfCacheManager.getRamUriByChapterSync(activeChapterId);
    if (!initialUri) {
      const dlSync = getSingleDownloadedSync(activeChapterId, userId);
      const dlUri = (dlSync as any)?.localUri || dlSync?.media;
      if (dlUri && typeof dlUri === "string" && dlUri.startsWith("file://")) {
        initialUri = dlUri;
      }
    }
    loadStartAtRef.current = Date.now();
    ttfpLoggedRef.current = false;
    setLowMemoryMode(false);
    setPdfPathSynced(initialUri);
    setDownloadPercent(0);
    setDownloadStatusText(null);
    setLoadError(null);
    setSeriesData(null);
    const initialValidQs = extractValidQuestions(initialBookParam?.questions);
    setQuestions(initialValidQs.length > 0 ? initialValidQs : null);

    void loadChapterAndPdfFast(activeChapterId, cancelToken, controller.signal);

    return () => {
      cancelToken.current = true;
      controller.abort();
    };
  }, [activeChapterId, initialBookParam, loadChapterAndPdfFast, setPdfPathSynced]);

  const retryLoad = useCallback(() => {
    if (!activeChapterId) return;
    retryCountRef.current.set(activeChapterId, 0);
    void PdfCacheManager.invalidateChapterCache(activeChapterId, pdfPathRef.current).then(
      () => {
        startSessionLoad();
      }
    );
  }, [activeChapterId, startSessionLoad]);

  const handlePdfError = useCallback(
    (err: any) => {
      console.warn("PDF render error:", err);
      const errStr = String(err || "").toLowerCase();
      if (
        errStr.includes("interrupted") ||
        errStr.includes("canceled") ||
        errStr.includes("cancelled")
      ) {
        // Intentional cancel during URL upgrade/unmount — never blank the screen
        return;
      }
      if (errStr.includes("password")) {
        setLoadError("This PDF is password-protected and cannot be opened.");
        return;
      }

      const retries = retryCountRef.current.get(activeChapterId) || 0;
      const currentUri = pdfPathRef.current;
      const wasRemoteStream = Boolean(
        currentUri && (currentUri.startsWith("http://") || currentUri.startsWith("https://"))
      );

      if (retries < 2) {
        retryCountRef.current.set(activeChapterId, retries + 1);
        setPdfPathSynced(null);

        if (wasRemoteStream && currentUri && isConnected) {
          const isExpiredUrl =
            errStr.includes("403") || errStr.includes("410") || errStr.includes("expired");
          if (isExpiredUrl) {
            // Signed CDN URL expired -> purge stale cached URLs and force a fresh /stream fetch
            const cancelToken = sessionCancelledRef.current;
            const signal = sessionAbortRef.current?.signal;
            void stripStaleCachedMediaUrls(activeChapterId)
              .then(() => api.get(`/chapter/${activeChapterId}/stream`, { signal }))
              .then((streamRes) => {
                if (cancelToken.current || signal?.aborted) return;
                const freshStreamUrl = pickBestRemotePdfUrl(
                  streamRes?.data?.streamUrl,
                  streamRes?.data?.media
                );
                if (freshStreamUrl && !freshStreamUrl.startsWith("file://")) {
                  if (canUseNativeHttpStreaming) {
                    setLoadError(null);
                    setPdfPathSynced(freshStreamUrl);
                  } else {
                    void downloadAndMountPdf(
                      activeChapterId,
                      freshStreamUrl,
                      cancelToken,
                      signal
                    ).then((uri) => {
                      if (!uri && !cancelToken.current && !signal?.aborted) {
                        setLoadError("Unable to load this PDF. Tap Retry to try again.");
                      }
                    });
                  }
                } else {
                  setLoadError("Unable to refresh document link. Tap Retry to try again.");
                }
              })
              .catch(() => {
                if (!cancelToken.current && !signal?.aborted) {
                  setLoadError("Document link expired. Tap Retry to reload.");
                }
              });
            return;
          }
          // Streaming failed -> fall back cleanly to full verified cache download
          void downloadAndMountPdf(
            activeChapterId,
            currentUri,
            sessionCancelledRef.current,
            sessionAbortRef.current?.signal
          ).then((uri) => {
            if (!uri && !sessionCancelledRef.current.current) {
              setLoadError("Unable to load this PDF. Tap Retry to try again.");
            }
          });
          return;
        }

        void PdfCacheManager.invalidateChapterCache(
          activeChapterId,
          currentUri
        ).then(() => {
          if (currentUri && !currentUri.includes("pdf_cache") && currentUri.startsWith("file://")) {
            FileSystem.deleteAsync(currentUri, { idempotent: true }).catch(() => {});
          }
          startSessionLoad();
        });
        return;
      }

      setPdfPathSynced(null);
      setLoadError("Unable to open PDF. The file may be unavailable or corrupted.");
    },
    [
      activeChapterId,
      isConnected,
      downloadAndMountPdf,
      loadChapterAndPdfFast,
      setPdfPathSynced,
      startSessionLoad,
    ]
  );

  const reportFirstPageRendered = useCallback(
    (pageCount: number) => {
      if (ttfpLoggedRef.current || !activeChapterId) return;
      ttfpLoggedRef.current = true;
      const ttfpMs = Math.max(0, Date.now() - loadStartAtRef.current);
      const currentUri = pdfPathRef.current;
      const isStreaming = Boolean(
        currentUri &&
          (currentUri.startsWith("http://") || currentUri.startsWith("https://"))
      );
      if (isStreaming && currentUri) {
        // Index streamed pdf_stream/<sha256>.bin shortly after Page 1 renders so repeat opens hit file:// directly
        setTimeout(() => {
          void findOfflineStreamBinForUrl(currentUri).then(async (binUri) => {
            if (!binUri) return;
            const check = await verifyPdfFileIntegrity(binUri);
            void PdfCacheManager.registerStreamBin(
              activeChapterId,
              currentUri,
              binUri,
              check.valid
            );
          });
        }, 4000);
      }
      void trackEvent("pdf_first_page_load", {
        chapterId: activeChapterId,
        ttfpMs,
        pageCount,
        streaming: isStreaming,
        ramMb: deviceRamMb || 0,
      });
    },
    [activeChapterId, deviceRamMb]
  );

  const handleLowMemoryWarning = useCallback(() => {
    setLowMemoryMode(true);
    logAnalyticsBreadcrumb(
      `[PDF] Low memory warning chapter=${activeChapterId} ramMb=${deviceRamMb || "unknown"}`
    );
  }, [activeChapterId, deviceRamMb]);

  return {
    book,
    setBook,
    pdfPath,
    setPdfPath: setPdfPathSynced,
    seriesData,
    questions,
    setQuestions,
    isQnaLoading,
    loadError,
    downloadPercent,
    downloadStatusText,
    deviceRamMb,
    setDeviceRamMb,
    lowMemoryMode,
    reportFirstPageRendered,
    handleLowMemoryWarning,
    startSessionLoad,
    retryLoad,
    handlePdfError,
    resolveQuestionsFallback,
    reloadChapter: () =>
      loadChapterAndPdfFast(
        activeChapterId,
        sessionCancelledRef.current,
        sessionAbortRef.current?.signal
      ),
  };
};
