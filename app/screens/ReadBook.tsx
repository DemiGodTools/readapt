/**
 * @file ReadBook.tsx
 * @description Flagship Modular PDF Reader Screen Orchestrator (Stage 2)
 */

import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Animated,
  Share,
  BackHandler,
  DeviceEventEmitter,
  Modal,
  Easing,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Source } from "react-native-pdf";
import * as Haptics from "expo-haptics";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import AsyncStorage from "@react-native-async-storage/async-storage";

import pallete from "../../lib/Colors";
import { checkAndOpenSeriesGateIfBlocked } from "../../lib/seriesAccessGuard";
import {
  getCachedRelatedBooks,
  resolveRelatedStandaloneBooks,
} from "../../lib/relatedContent";
import {
  getCachedOwningSeriesForChapter,
  resolveOwningSeriesForChapter,
  type ResolvedOwnerSeries,
} from "../../lib/seriesLookup";
import useAuth from "../../hooks/useAuth";
import { useToast } from "../../hooks/useToast";
import { useUser } from "../../hooks/useUser";
import { LikeManager } from "../../lib/likeManager";
import { api } from "../../lib/api";
import { safeNavigate } from "../../lib/safeNav";
import {
  getChapterStats,
  resolveCommentsCount,
  updateChapterStats,
} from "../../lib/chapterStats";
import CommentsDrawer, { prefetchComments } from "../../components/props/Comments";
import { useDownloads } from "../../hooks/useDownloads";
import LevelCompletionModal from "../../components/props/LevelCompletionModal";
import { useReadingTracker } from "../../hooks/useReadingTracker";
import { checkIsDownloaded } from "../../lib/downloadManager";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { useGlobalAudioActions } from "../../hooks/useGlobalAudio";
import ChapterQnaModal from "../../components/reader-shared/ChapterQnaModal";
import {
  buildFrameworkLevelsSummary,
  flushPendingQuestionAttempts,
  hydrateChapterAnswersFromUser,
} from "../../lib/questionUtils";
import ChapterDetailsPanel from "../../components/props/ChapterDetailsPanel";
import { IS_EARLY_ACCESS_FREE, canUserAccessChapter, getEntitlementState } from "../../lib/entitlements";
import { saveChapterResultLocal } from "../../lib/chapterResultCache";
import { PdfCacheManager } from "../../lib/pdfCacheManager";

import { usePdfDocumentLoader, getCachedBookMeta } from "../../hooks/reader/usePdfDocumentLoader";
import { useReaderAnnotations } from "../../hooks/reader/useReaderAnnotations";
import { useReaderEntitlements } from "../../hooks/reader/useReaderEntitlements";
import { useReaderProgress } from "../../hooks/reader/useReaderProgress";
import { useReaderBookmarks } from "../../hooks/reader/useReaderBookmarks";

import { PdfViewerStage } from "../../components/reader/PdfViewerStage";
import { AnnotationToolbars } from "../../components/reader/AnnotationToolbars";
import { TocDrawer } from "../../components/reader/TocDrawer";
import { SubscriptionExpiredModal } from "../../components/reader/SubscriptionExpiredModal";
import { ReaderControlOverlays } from "../../components/reader/ReaderControlOverlays";
import { ReaderMetaSection } from "../../components/reader/ReaderMetaSection";
import BackNav from "../../components/nav/BackNav";

import {
  A4_ASPECT_RATIO,
  CanvasTheme,
  CARD_HEIGHT,
  CARD_SCALE,
  CONTAINER_PADDING_TOP,
  MORPH_DISTANCE,
  PDF_FRAME_MARGIN_TOP,
  PLAYER_CONTAINER_PADDING,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  SCROLLVIEW_MARGIN_TOP,
} from "../../types/Reader";

type Props = {
  route: {
    params: {
      bookId: string;
      page?: number;
      initialPage?: number;
      startPage?: number;
      initialBookData?: any;
      seriesId?: string;
      seriesType?: string;
      isFramework?: boolean;
      showQnaRequirementToast?: boolean;
    };
  };
  navigation: any;
};

const THEME_CYCLE: CanvasTheme[] = ["light", "dim", "dark"];

const BookReaderScreen = ({ route, navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const scrollRef = useRef<any>(null);
  const scrollY = useRef(new Animated.Value(MORPH_DISTANCE)).current;
  const currentScrollYRef = useRef(MORPH_DISTANCE);
  const snapTargetRef = useRef<0 | typeof MORPH_DISTANCE | null>(null);
  const snapFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didInitScrollRef = useRef(false);
  const userHasDraggedRef = useRef(false);
  const pdfRef = useRef<any>(null);

  const activeChapterId = String(route.params?.bookId || "").trim();
  const initialBookParam = route.params?.initialBookData || null;

  const incomingPage = useMemo(() => {
    const raw =
      route.params?.initialPage ??
      route.params?.page ??
      route.params?.startPage ??
      1;
    return Math.max(1, parseInt(String(raw), 10) || 1);
  }, [route.params?.initialPage, route.params?.page, route.params?.startPage]);

  const { accessToken } = useAuth();
  const { showToast } = useToast();
  const { user, updateUser } = useUser();
  const { downloadChapter, downloadStatuses } = useDownloads();
  const { removeAllTracks } = useGlobalAudioActions();
  const { isConnected } = useNetworkStatus();

  const resolvedUserId = String(user?._id || user?.userId || "guest");

  // UI & Modal state
  const [isLocked, setIsLocked] = useState(true);
  const isLockedRef = useRef(true);
  isLockedRef.current = isLocked;

  const [showPdfControls, setShowPdfControls] = useState(true);
  const [showComments, setShowComments] = useState(false);
  const [showDetailsPanel, setShowDetailsPanel] = useState(false);
  const [isTocOpen, setIsTocOpen] = useState(false);
  const [canvasTheme, setCanvasTheme] = useState<CanvasTheme>(() =>
    PdfCacheManager.getCachedThemeSync()
  );
  const dimOpacityShared = useSharedValue(PdfCacheManager.getCachedDimOpacitySync());
  const [isScreenCaptured, setIsScreenCaptured] = useState(false);
  const [isPdfPageReady, setIsPdfPageReady] = useState(false);

  // Download UI state
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [isDownloadedRecently, setIsDownloadedRecently] = useState(false);

  // Like UI state
  const [isLiked, setIsLiked] = useState(() =>
    LikeManager.isLiked(activeChapterId, Boolean(initialBookParam?.isLiked))
  );

  // Q&A state
  const [showQnaComments, setShowQnaComments] = useState(false);
  const [showQnaPanel, setShowQnaPanel] = useState(false);
  const [solvedIds, setSolvedIds] = useState<Set<string>>(new Set());
  const [showCompletionModal, setShowCompletionModal] = useState(false);
  const [completionReviewOnly, setCompletionReviewOnly] = useState(false);
  const [userAnswersMap, setUserAnswersMap] = useState<
    Record<string, { selectedIndex: number; isCorrect: boolean }>
  >({});

  // Related content state
  const [relatedStandaloneBooks, setRelatedStandaloneBooks] = useState<any[]>(
    () => getCachedRelatedBooks(activeChapterId) || []
  );
  const [isRelatedLoading, setIsRelatedLoading] = useState(false);
  const [ownerSeriesLookup, setOwnerSeriesLookup] = useState<{
    chapterId: string;
    series: ResolvedOwnerSeries | null;
    done: boolean;
  }>(() => {
    const cached = getCachedOwningSeriesForChapter(activeChapterId);
    return {
      chapterId: String(activeChapterId || ""),
      series: cached,
      done: Boolean(cached),
    };
  });

  // Q&A Requirement Sticky Toast
  const [showQnaNoticeToast, setShowQnaNoticeToast] = useState(
    Boolean(route.params?.showQnaRequirementToast)
  );
  const qnaToastY = useSharedValue(80);
  const qnaToastAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: qnaToastY.value }],
  }));

  useEffect(() => {
    if (showQnaNoticeToast) {
      qnaToastY.value = withTiming(0, { duration: 260 });
    }
  }, [showQnaNoticeToast, qnaToastY]);

  const handleDismissQnaToast = useCallback(() => {
    qnaToastY.value = withTiming(80, { duration: 200 }, () => {
      runOnJS(setShowQnaNoticeToast)(false);
    });
  }, [qnaToastY]);

  // Confirmation modal (for annotation clear)
  const [customModal, setCustomModal] = useState<{
    visible: boolean;
    title: string;
    description: string;
    confirmText: string;
    cancelText?: string;
    onConfirm: () => void;
  }>({
    visible: false,
    title: "",
    description: "",
    confirmText: "",
    onConfirm: () => {},
  });

  // Sync download progress from global downloadStatuses
  const currentBookDownloadStatus = activeChapterId
    ? downloadStatuses[activeChapterId]
    : undefined;
  useEffect(() => {
    if (!currentBookDownloadStatus) return;
    if (currentBookDownloadStatus.status === "downloading") {
      setIsDownloading(true);
      setDownloadProgress(currentBookDownloadStatus.percent / 100);
    } else if (currentBookDownloadStatus.status === "completed") {
      setIsDownloading(false);
      setIsDownloadedRecently(true);
      setDownloadProgress(1);
    } else if (currentBookDownloadStatus.status === "failed") {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  }, [currentBookDownloadStatus]);

  // Restore 3-mode theme & dim intensity preferences without white flash
  useEffect(() => {
    PdfCacheManager.loadCachedTheme()
      .then((saved) => {
        setCanvasTheme(saved);
      })
      .catch(() => {});
    PdfCacheManager.loadCachedDimOpacity()
      .then((op) => {
        dimOpacityShared.value = op;
      })
      .catch(() => {});
  }, [dimOpacityShared]);

  const handleCommitDimOpacity = useCallback((val: number) => {
    PdfCacheManager.setCachedDimOpacity(val);
  }, []);

  useEffect(() => {
    removeAllTracks();
  }, [removeAllTracks]);

  const fullHeight = windowHeight + insets.top + insets.bottom;
  // Crop dead top/bottom letterbox space in small card mode while keeping the PDFView at constant fullHeight
  const a4PageHeight = Math.min(fullHeight, Math.round(windowWidth * A4_ASPECT_RATIO));
  const deadBandHeight = Math.max(0, (fullHeight - a4PageHeight) / 2);
  const cardHeight = a4PageHeight * CARD_SCALE;
  const targetCenterY =
    CONTAINER_PADDING_TOP +
    SCROLLVIEW_MARGIN_TOP +
    PLAYER_CONTAINER_PADDING +
    PDF_FRAME_MARGIN_TOP +
    cardHeight / 2;

  const progressSyncBridgeRef = useRef<{
    save: () => Promise<void>;
    setTotalPages: (n: number) => void;
  }>({
    save: async () => {},
    setTotalPages: () => {},
  });

  // 1. Document Loader Hook (HTTP 206 streaming on Android API 26+, bounded LRU cache, TTFP telemetry)
  const {
    book,
    setBook,
    pdfPath,
    setPdfPath,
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
    reloadChapter,
  } = usePdfDocumentLoader({
    activeChapterId,
    initialBookParam,
    isConnected: Boolean(isConnected),
    userId: resolvedUserId,
    userLikes: user?.likes,
    accessToken,
    onSyncLiked: setIsLiked,
    onSyncTotalPages: (total) => progressSyncBridgeRef.current.setTotalPages(total),
  });

  const relatedBookRef = useRef<any>(book);

  const seriesGateTriggeredRef = useRef(false);
  useEffect(() => {
    seriesGateTriggeredRef.current = false;
  }, [activeChapterId]);

  useEffect(() => {
    if (!book || seriesGateTriggeredRef.current) return;
    if (checkAndOpenSeriesGateIfBlocked(book, user?.joinedSeries)) {
      seriesGateTriggeredRef.current = true;
      if (navigation.canGoBack()) {
        navigation.goBack();
      }
    }
  }, [book, user?.joinedSeries, navigation]);
  relatedBookRef.current = book;

  // 2. Entitlements & DRM Hook
  const {
    isAccessBlocked,
    showBlockPopup,
    countdown,
    expiredPlanLabel,
    expiredDateTimeStr,
    currentEntitlement,
    handleSecureEject,
    handleUpgradeFromPopup,
    resetAccessSession,
  } = useReaderEntitlements({
    user,
    book,
    initialBookParam,
    navigation,
    showToast,
    onBeforeBlockEject: () => {
      void progressSyncBridgeRef.current.save();
      setIsAnnotating(false);
      setShowSizeSlider(false);
      setShowComments(false);
      setShowQnaComments(false);
      setShowQnaPanel(false);
      setIsTocOpen(false);
      setShowDetailsPanel(false);
    },
  });

  // 3. Reading Time Tracker (throttled on page swipe)
  const { onUserActivity, onPageChange } = useReadingTracker({
    isActive: !isAccessBlocked,
    isAudio: false,
  });

  // 4. Page Progress Hook
  const {
    currentPage,
    currentPageRef,
    totalPages,
    setTotalPages,
    totalPagesRef,
    resumeBanner,
    dismissResumeBanner,
    executeSaveProgress,
    onPageChangedHandler,
    onPdfLoadComplete: baseOnPdfLoadComplete,
    goToPage,
    resetProgressForChapter,
  } = useReaderProgress({
    activeChapterId,
    incomingPage,
    book,
    questions,
    userId: resolvedUserId,
    isAccessBlocked,
    pdfRef,
    onPageChangeTracker: onPageChange,
    navigation,
  });

  const onPdfLoadComplete = useCallback(
    (numPages: number) => {
      setIsPdfPageReady(true);
      baseOnPdfLoadComplete(numPages);
      reportFirstPageRendered(numPages);
    },
    [baseOnPdfLoadComplete, reportFirstPageRendered]
  );

  progressSyncBridgeRef.current = {
    save: () => executeSaveProgress(currentPageRef.current, totalPagesRef.current, true),
    setTotalPages,
  };

  // 5. Bookmarks Hook
  const {
    bookmarks,
    isCurrentPageBookmarked,
    toggleBookmark,
    removeBookmark,
  } = useReaderBookmarks(resolvedUserId, activeChapterId, currentPage);

  // 6. Floating Page Annotations Hook (per-page storage, auto-save, Undo + Redo, live Bezier)
  const {
    isAnnotating,
    setIsAnnotating,
    enterAnnotationMode,
    selectedTool,
    setSelectedTool,
    selectedColor,
    setSelectedColor,
    currentToolSize,
    currentToolOpacity,
    showSizeSlider,
    setShowSizeSlider,
    currentPageStrokes,
    canUndo,
    canRedo,
    isSavedRecently,
    activeSvgPathRef,
    onDrawBegin,
    onDrawMove,
    onDrawEnd,
    handleSizeChange,
    saveAnnotations,
    handleUndo,
    handleRedo,
    handleClear,
    handleExitAnnotationMode,
    resetForNewChapter,
  } = useReaderAnnotations({
    activeChapterId,
    currentPage,
    isLocked,
    userId: resolvedUserId,
    fullHeight,
    onRequestConfirmClear: (confirmAction) => {
      setCustomModal({
        visible: true,
        title: "Clear Annotations",
        description: "Are you sure you want to clear annotations from this page?",
        confirmText: "Clear Page",
        onConfirm: () => {
          confirmAction();
          setCustomModal((prev) => ({ ...prev, visible: false }));
        },
      });
    },
  });

  // Prefetch comments when chapter ID resolves
  useEffect(() => {
    const targetId = String(book?._id || activeChapterId || "").trim();
    if (targetId) {
      void prefetchComments(targetId, false, accessToken, user?.email);
    }
  }, [book?._id, activeChapterId, accessToken, user?.email]);

  // Chapter session reset & initialization
  useEffect(() => {
    if (!activeChapterId) return;
    const targetBook =
      getCachedBookMeta(activeChapterId) || initialBookParam || book;
    if (!resetAccessSession(targetBook)) return;

    resetProgressForChapter(incomingPage, activeChapterId);
    resetForNewChapter();

    setShowQnaPanel(false);
    setSolvedIds(new Set());
    setUserAnswersMap({});
    AsyncStorage.multiGet([
      `@chapter_solved_qna_${activeChapterId}`,
      `@chapter_qna_answers_${activeChapterId}`,
    ])
      .then(([solvedRaw, answersRaw]) => {
        if (solvedRaw?.[1]) {
          try {
            const arr = JSON.parse(solvedRaw[1]);
            if (Array.isArray(arr) && arr.length > 0) {
              setSolvedIds(new Set(arr.map(String)));
            }
          } catch {}
        }
        if (answersRaw?.[1]) {
          try {
            const answersObj = JSON.parse(answersRaw[1]);
            if (answersObj && typeof answersObj === "object") {
              setUserAnswersMap(answersObj);
            }
          } catch {}
        }
      })
      .catch(() => {});

    if (snapFallbackTimerRef.current) {
      clearTimeout(snapFallbackTimerRef.current);
      snapFallbackTimerRef.current = null;
    }
    snapTargetRef.current = null;
    setIsLocked(true);
    setShowDetailsPanel(false);
    setIsTocOpen(false);
    const cachedOwner = getCachedOwningSeriesForChapter(activeChapterId);
    setOwnerSeriesLookup({
      chapterId: String(activeChapterId || ""),
      series: cachedOwner,
      done: Boolean(cachedOwner),
    });
    didInitScrollRef.current = false;
    userHasDraggedRef.current = false;
    currentScrollYRef.current = MORPH_DISTANCE;
    scrollY.setValue(MORPH_DISTANCE);
    const rafId = requestAnimationFrame(() => {
      if (!userHasDraggedRef.current && isLockedRef.current) {
        scrollRef.current?.scrollTo({ y: MORPH_DISTANCE, animated: false });
        scrollY.setValue(MORPH_DISTANCE);
      }
    });
    const alignTimerId = setTimeout(() => {
      if (!userHasDraggedRef.current && isLockedRef.current) {
        scrollRef.current?.scrollTo({ y: MORPH_DISTANCE, animated: false });
        scrollY.setValue(MORPH_DISTANCE);
      }
    }, 80);

    const cleanupSession = startSessionLoad();
    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(alignTimerId);
      cleanupSession?.();
    };
  }, [activeChapterId]);

  useEffect(() => {
    if (isConnected) {
      void flushPendingQuestionAttempts();
    }
  }, [isConnected]);

  useEffect(() => {
    if (!activeChapterId || !questions?.length || !user?.questionsAttempted?.length) return;
    setUserAnswersMap((prev) => {
      const { mergedMap, mergedSolvedIds, changed } = hydrateChapterAnswersFromUser(
        questions,
        user.questionsAttempted,
        prev
      );
      if (!changed) return prev;
      setSolvedIds(new Set(mergedSolvedIds));
      AsyncStorage.multiSet([
        [`@chapter_qna_answers_${activeChapterId}`, JSON.stringify(mergedMap)],
        [`@chapter_solved_qna_${activeChapterId}`, JSON.stringify(mergedSolvedIds)],
      ]).catch(() => {});
      return mergedMap;
    });
  }, [activeChapterId, questions, user?.questionsAttempted]);

  // Related standalone content loader.
  // Also resolves owning series via /api/series index when chapter.series is null in DB.
  const relatedBookId = String(book?._id || activeChapterId || "");
  const knownOwnerSeries =
    ownerSeriesLookup.chapterId === relatedBookId ? ownerSeriesLookup.series : null;
  const extractValidSeriesRef = (raw: any): any => {
    if (!raw) return null;
    if (typeof raw === "string") {
      const clean = raw.trim();
      return clean && clean !== "null" && clean !== "undefined" && clean !== "[object Object]"
        ? clean
        : null;
    }
    if (typeof raw === "object") {
      const id = String(raw._id || raw.id || "").trim();
      return id && id !== "null" && id !== "undefined" ? raw : null;
    }
    return null;
  };
  const effectiveSeries =
    extractValidSeriesRef(seriesData) ||
    extractValidSeriesRef(book?.series) ||
    extractValidSeriesRef(knownOwnerSeries) ||
    extractValidSeriesRef(route.params?.seriesId) ||
    null;
  const isRelatedSeriesBook = Boolean(effectiveSeries);

  useEffect(() => {
    if (!relatedBookId || seriesData || book?.series || route.params?.seriesId) {
      return;
    }
    const cached = getCachedOwningSeriesForChapter(relatedBookId);
    if (cached) {
      setOwnerSeriesLookup({ chapterId: relatedBookId, series: cached, done: true });
      return;
    }
    if (!isConnected) {
      setOwnerSeriesLookup({ chapterId: relatedBookId, series: null, done: true });
      return;
    }
    let active = true;
    resolveOwningSeriesForChapter(relatedBookId).then((found) => {
      if (!active) return;
      setOwnerSeriesLookup({ chapterId: relatedBookId, series: found, done: true });
    });
    return () => {
      active = false;
    };
  }, [relatedBookId, seriesData, book?.series, route.params?.seriesId, isConnected]);

  const hasResolvedChapterMeta = Boolean(
    book &&
      (Object.prototype.hasOwnProperty.call(book, "series") ||
        (typeof (book as any)?.category === "object" && (book as any)?.category !== null) ||
        Boolean(loadError)) &&
      ownerSeriesLookup.chapterId === relatedBookId &&
      ownerSeriesLookup.done
  );
  const hasRelatedBook = Boolean(book?._id);
  const relatedCategoryId = String(
    (book as any)?.category?._id || (book as any)?.category || ""
  );

  useEffect(() => {
    if (!relatedBookId || isRelatedSeriesBook) {
      setRelatedStandaloneBooks([]);
      setIsRelatedLoading(false);
      return;
    }

    const cached = getCachedRelatedBooks(relatedBookId);
    if (cached && cached.length > 0) {
      setRelatedStandaloneBooks(cached);
      setIsRelatedLoading(false);
    }

    if (!hasRelatedBook || !hasResolvedChapterMeta) {
      if (!cached || cached.length === 0) {
        setIsRelatedLoading(true);
      }
      return;
    }

    let isMounted = true;
    if (!cached || cached.length === 0) {
      setIsRelatedLoading(true);
    }

    resolveRelatedStandaloneBooks({
      book: relatedBookRef.current,
      accessToken,
      isConnected,
      onUpdate: (fresh) => {
        if (isMounted && fresh.length > 0) {
          setRelatedStandaloneBooks(fresh);
          setIsRelatedLoading(false);
        }
      },
    })
      .then((items) => {
        if (!isMounted) return;
        if (items.length > 0) setRelatedStandaloneBooks(items);
        setIsRelatedLoading(false);
      })
      .catch(() => {
        if (isMounted) setIsRelatedLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [
    relatedBookId,
    hasRelatedBook,
    isRelatedSeriesBook,
    hasResolvedChapterMeta,
    relatedCategoryId,
    accessToken,
    isConnected,
  ]);

  // Like status sync
  useEffect(() => {
    let active = true;
    const checkLikedStatus = async () => {
      if (!activeChapterId) return;
      const cachedEntry = LikeManager.get(activeChapterId);
      if (cachedEntry !== undefined && LikeManager.hasPendingMutation(activeChapterId)) {
        if (active) setIsLiked(cachedEntry.liked);
        return;
      }

      if (user?.likes && Array.isArray(user.likes)) {
        const isFound = user.likes.some((item: any) => {
          const id = typeof item === "string" ? item : item?._id;
          return String(id) === String(activeChapterId);
        });
        if (active) {
          setIsLiked(Boolean(isFound));
          const knownLikes =
            getChapterStats(activeChapterId)?.likes ??
            (typeof book?.likes === "number" && book.likes > 0
              ? book.likes
              : undefined);
          if (typeof knownLikes === "number") {
            LikeManager.seedFromServer(
              activeChapterId,
              Boolean(isFound),
              knownLikes,
              false
            );
          }
          await AsyncStorage.setItem(
            `liked_${activeChapterId}`,
            String(Boolean(isFound))
          ).catch(() => {});
        }
        return;
      }

      if (cachedEntry !== undefined) {
        if (active) setIsLiked(cachedEntry.liked);
        return;
      }

      const localLiked = await AsyncStorage.getItem(`liked_${activeChapterId}`);
      if (localLiked !== null && active) {
        setIsLiked(localLiked === "true");
      }
    };
    void checkLikedStatus();
    return () => {
      active = false;
    };
  }, [user?.likes, activeChapterId, book?.likes]);

  // PDF Source: supports both local verified file:// and native Android HTTP 206 streaming URLs
  // Never attach Authorization headers on remote PDF streams: signed CDN URLs use ?exp=&sig=
  // and /api/media/ allows mobile non-document requests. Any custom header disables native
  // HTTP 206 streaming inside react-native-pdf and forces a slow full-file download.
  const pdfSource: Source | null = useMemo(() => {
    if (!pdfPath || book?.type === "audio" || isAccessBlocked) return null;
    const isRemote =
      pdfPath.startsWith("http://") || pdfPath.startsWith("https://");
    if (isRemote) {
      return {
        uri: pdfPath,
        stream: true,
        cache: false,
      };
    }
    return {
      uri: pdfPath,
      cache: false,
    };
  }, [pdfPath, book?.type, isAccessBlocked]);

  useEffect(() => {
    setIsPdfPageReady(false);
  }, [activeChapterId, pdfSource?.uri]);

  // PDF Viewer callbacks
  const onPdfPageSingleTap = useCallback(() => {
    onUserActivity();
    if (!isAnnotating && !isTocOpen && !showDetailsPanel) {
      setShowPdfControls((prev) => !prev);
    }
  }, [isAnnotating, isTocOpen, showDetailsPanel, onUserActivity]);

  const onPdfScaleChanged = useCallback(
    (currentScale: number) => {
      onUserActivity();
      if (!isAnnotating) {
        const shouldShow = currentScale <= 1.05;
        setShowPdfControls((prev) => (prev === shouldShow ? prev : shouldShow));
      }
    },
    [isAnnotating, onUserActivity]
  );

  // Pure 100% Native-Driver Scroll Morph:
  // NO listener inside Animated.event (0 JS frames during drag!), NO runOnJS per frame!
  // State (isLocked) only updates at gesture end / snap completion.
  const finalizeSnap = useCallback(
    (target: 0 | typeof MORPH_DISTANCE) => {
      if (snapFallbackTimerRef.current) {
        clearTimeout(snapFallbackTimerRef.current);
        snapFallbackTimerRef.current = null;
      }
      snapTargetRef.current = null;
      currentScrollYRef.current = target;
      // Always force-sync both Animated.Value and ScrollView so Android never traps the user
      // in fullscreen when collapsing from scrollEnabled={false}
      scrollY.setValue(target);
      scrollRef.current?.scrollTo({ y: target, animated: false });
      if (target === 0) {
        setIsLocked(false);
      } else {
        setIsLocked(true);
        if (isAnnotating) {
          setIsAnnotating(false);
          setShowSizeSlider(false);
        }
      }
    },
    [scrollY, isAnnotating, setIsAnnotating, setShowSizeSlider]
  );

  const handleScroll = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { y: scrollY } } }],
        { useNativeDriver: true }
      ),
    [scrollY]
  );

  const snapTo = useCallback(
    (target: 0 | typeof MORPH_DISTANCE) => {
      if (snapFallbackTimerRef.current) {
        clearTimeout(snapFallbackTimerRef.current);
        snapFallbackTimerRef.current = null;
      }
      snapTargetRef.current = target;
      scrollRef.current?.scrollTo({ y: target, animated: true });
      snapFallbackTimerRef.current = setTimeout(() => {
        if (snapTargetRef.current === target) {
          finalizeSnap(target);
        }
      }, 300);
    },
    [finalizeSnap]
  );

  const snapToNearestState = useCallback(
    (y: number, velocityY: number = 0) => {
      if (y <= 2) {
        finalizeSnap(0);
        return;
      }
      // Below the morph zone (user scrolled down to read Title / Related Content):
      // NEVER snap back to MORPH_DISTANCE!
      if (y >= MORPH_DISTANCE) {
        if (snapFallbackTimerRef.current) {
          clearTimeout(snapFallbackTimerRef.current);
          snapFallbackTimerRef.current = null;
        }
        snapTargetRef.current = null;
        currentScrollYRef.current = y;
        if (!isLockedRef.current) {
          setIsLocked(true);
        }
        return;
      }
      if (y >= MORPH_DISTANCE - 2) {
        finalizeSnap(MORPH_DISTANCE);
        return;
      }
      if (velocityY < -0.25) {
        snapTo(0);
      } else if (velocityY > 0.25) {
        snapTo(MORPH_DISTANCE);
      } else {
        snapTo(y < MORPH_DISTANCE * 0.5 ? 0 : MORPH_DISTANCE);
      }
    },
    [finalizeSnap, snapTo]
  );

  const handleScrollBeginDrag = useCallback(() => {
    userHasDraggedRef.current = true;
    if (snapFallbackTimerRef.current) {
      clearTimeout(snapFallbackTimerRef.current);
      snapFallbackTimerRef.current = null;
    }
    snapTargetRef.current = null;
  }, []);

  const handleScrollEndDrag = useCallback(
    (e: any) => {
      const y = e.nativeEvent.contentOffset.y;
      const vy = e.nativeEvent.velocity?.y ?? 0;
      currentScrollYRef.current = y;
      snapToNearestState(y, vy);
    },
    [snapToNearestState]
  );

  const handleMomentumScrollEnd = useCallback(
    (e: any) => {
      const y = e.nativeEvent.contentOffset.y;
      currentScrollYRef.current = y;
      if (snapTargetRef.current !== null) {
        const t = snapTargetRef.current;
        if (t === 0 && y <= 4) {
          finalizeSnap(0);
        } else if (t === MORPH_DISTANCE && y >= MORPH_DISTANCE - 4) {
          if (y > MORPH_DISTANCE + 4) {
            if (snapFallbackTimerRef.current) {
              clearTimeout(snapFallbackTimerRef.current);
              snapFallbackTimerRef.current = null;
            }
            snapTargetRef.current = null;
            currentScrollYRef.current = y;
            if (!isLockedRef.current) setIsLocked(true);
          } else {
            finalizeSnap(MORPH_DISTANCE);
          }
        } else {
          scrollRef.current?.scrollTo({ y: t, animated: true });
        }
        return;
      }
      snapToNearestState(y, 0);
    },
    [finalizeSnap, snapToNearestState]
  );

  const handleExpandToRead = useCallback(() => {
    snapTo(0);
  }, [snapTo]);

  const handleCollapseReader = useCallback(() => {
    snapTo(MORPH_DISTANCE);
  }, [snapTo]);

  const alignInitialCollapsedScroll = useCallback(
    (contentHeight?: number) => {
      if (userHasDraggedRef.current || !isLockedRef.current) return;
      scrollRef.current?.scrollTo({ y: MORPH_DISTANCE, animated: false });
      scrollY.setValue(MORPH_DISTANCE);
      currentScrollYRef.current = MORPH_DISTANCE;
      if (typeof contentHeight === "number" && contentHeight > MORPH_DISTANCE + 40) {
        didInitScrollRef.current = true;
      }
    },
    [scrollY]
  );

  const handleScrollLayout = useCallback(() => {
    if (!userHasDraggedRef.current && isLockedRef.current) {
      alignInitialCollapsedScroll();
    }
  }, [alignInitialCollapsedScroll]);

  const handleScrollContentSizeChange = useCallback(
    (_w: number, h: number) => {
      if (!userHasDraggedRef.current && isLockedRef.current && h > MORPH_DISTANCE) {
        alignInitialCollapsedScroll(h);
      }
    },
    [alignInitialCollapsedScroll]
  );

  useEffect(() => {
    return () => {
      if (snapFallbackTimerRef.current) {
        clearTimeout(snapFallbackTimerRef.current);
      }
    };
  }, []);

  // Hardware Back Handler
  const handleBackAction = useCallback(() => {
    if (showBlockPopup) {
      handleSecureEject();
      return true;
    }
    if (customModal.visible) {
      setCustomModal((prev) => ({ ...prev, visible: false }));
      return true;
    }
    if (showSizeSlider) {
      setShowSizeSlider(false);
      return true;
    }
    if (showDetailsPanel) {
      setShowDetailsPanel(false);
      return true;
    }
    if (isTocOpen) {
      setIsTocOpen(false);
      return true;
    }
    if (isAnnotating) {
      handleExitAnnotationMode();
      return true;
    }
    if (showComments) {
      setShowComments(false);
      return true;
    }
    if (showQnaComments) {
      setShowQnaComments(false);
      return true;
    }
    if (showQnaPanel) {
      setShowQnaPanel(false);
      return true;
    }
    if (!isLocked) {
      handleCollapseReader();
      return true;
    }
    if (!isAccessBlocked) void executeSaveProgress();
    if (navigation.canGoBack()) {
      navigation.goBack();
      return true;
    }
    return false;
  }, [
    showBlockPopup,
    handleSecureEject,
    customModal.visible,
    showSizeSlider,
    setShowSizeSlider,
    showDetailsPanel,
    isTocOpen,
    isAnnotating,
    handleExitAnnotationMode,
    showComments,
    showQnaComments,
    showQnaPanel,
    isLocked,
    handleCollapseReader,
    isAccessBlocked,
    executeSaveProgress,
    navigation,
  ]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      handleBackAction
    );
    return () => subscription.remove();
  }, [handleBackAction]);

  // Actions: 3-Mode Theme Cycle ("light" -> "dim" -> "dark"), Like, Share, Download, QnA
  const cycleCanvasTheme = useCallback(() => {
    setCanvasTheme((prev) => {
      const idx = THEME_CYCLE.indexOf(prev);
      const nextTheme = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
      PdfCacheManager.setCachedTheme(nextTheme);
      return nextTheme;
    });
  }, []);

  const handleToggleCurrentBookmark = useCallback(() => {
    toggleBookmark(currentPageRef.current);
  }, [toggleBookmark, currentPageRef]);

  const handlePressAnnotate = useCallback(() => {
    const ent = getEntitlementState(user, Date.now());
    if (!ent.canAnnotate) {
      showToast({
        title: ent.isExpired
          ? `Your ${ent.rawPlanName} plan expired. Renew to use annotations.`
          : "Upgrade to Basic, Standard, or Pro to use annotations.",
      });
    } else {
      enterAnnotationMode();
    }
  }, [user, showToast, enterAnnotationMode]);

  const handleOpenToc = useCallback(() => setIsTocOpen(true), []);
  const handleCloseToc = useCallback(() => setIsTocOpen(false), []);
  const handleOpenComments = useCallback(() => setShowComments(true), []);
  const handleOpenDetails = useCallback(() => setShowDetailsPanel(true), []);
  const handleToggleSizeSlider = useCallback(
    () => setShowSizeSlider((prev) => !prev),
    [setShowSizeSlider]
  );
  const handleAcceptResume = useCallback(() => {
    if (!isPdfPageReady) return;
    goToPage(resumeBanner.page);
    dismissResumeBanner();
  }, [isPdfPageReady, goToPage, resumeBanner.page, dismissResumeBanner]);

  const handleLike = useCallback(async () => {
    if (!book) return;
    if (!isConnected) {
      showToast({ title: "Please connect to the Internet." });
      return;
    }
    if (!accessToken && !user?._id) {
      showToast({ title: "Please log in to like this book." });
      return;
    }

    const targetChapterId = String(book?._id || activeChapterId || "").trim();
    if (!targetChapterId) return;

    const currentLiked = LikeManager.isLiked(targetChapterId, isLiked);
    const fallbackCount = LikeManager.getCount(targetChapterId, Number(book.likes) || 0);
    const { nextLiked, nextCount: optimisticLikes } =
      LikeManager.applyOptimisticTap(
        targetChapterId,
        currentLiked,
        fallbackCount,
        async (desiredLiked) => {
          const res = await api.post("/chapter/like", {
            chapterId: targetChapterId,
            desiredLiked,
          });
          if (res?.data?.success) {
            return {
              liked: Boolean(res.data.liked),
              likes:
                typeof res.data.likes === "number"
                  ? res.data.likes
                  : Math.max(
                      0,
                      fallbackCount +
                        (Boolean(res.data.liked) === currentLiked
                          ? 0
                          : res.data.liked
                            ? 1
                            : -1)
                    ),
            };
          }
          return null;
        },
        async (result) => {
          setIsLiked(result.liked);
          setBook((prev) =>
            prev ? { ...prev, likes: result.likes, isLiked: result.liked } : prev
          );

          if (user) {
            const currentLikes = Array.isArray(user.likes)
              ? [...user.likes]
              : [];
            const filtered = currentLikes.filter((l: any) => {
              const id =
                typeof l === "string" ? l : String(l?._id || l?.$oid || "");
              return id !== targetChapterId;
            });
            const updatedLikes = result.liked
              ? [...filtered, targetChapterId]
              : filtered;
            updateUser({ likes: updatedLikes as any });
          }

          await AsyncStorage.setItem(
            `liked_${targetChapterId}`,
            String(result.liked)
          ).catch(() => {});

          if (result.success) {
            try {
              const cached = await AsyncStorage.getItem(
                `cached_ch_${targetChapterId}`
              );
              if (cached) {
                const parsed = JSON.parse(cached);
                parsed.likes = result.likes;
                parsed.isLiked = result.liked;
                await AsyncStorage.setItem(
                  `cached_ch_${targetChapterId}`,
                  JSON.stringify(parsed)
                );
              }
            } catch {}
          } else if (!result.offlineBlocked) {
            showToast({ title: "Could not update like. Please try again." });
          }
        }
      );

    setIsLiked(nextLiked);
    setBook((prev) =>
      prev ? { ...prev, likes: optimisticLikes, isLiked: nextLiked } : prev
    );

    if (user) {
      const currentLikes = Array.isArray(user.likes) ? [...user.likes] : [];
      const filtered = currentLikes.filter((l: any) => {
        const id =
          typeof l === "string" ? l : String(l?._id || l?.$oid || "");
        return id !== targetChapterId;
      });
      const nextLikes = nextLiked ? [...filtered, targetChapterId] : filtered;
      updateUser({ likes: nextLikes as any });
    }
  }, [
    book,
    isConnected,
    accessToken,
    activeChapterId,
    isLiked,
    user,
    updateUser,
    setBook,
    showToast,
  ]);

  const handleShare = useCallback(async () => {
    const title = book?.title ? `"${book.title}"` : "this chapter";
    await Share.share({
      message: `Read ${title} on Readapt: https://play.google.com/store/apps/details?id=com.readapt.app`,
    });
  }, [book?.title]);

  const handleDownload = useCallback(async () => {
    if (isDownloading) return;
    if (!isConnected) {
      showToast({ title: "Please connect to the Internet." });
      return;
    }
    if (!book || !user) return;
    if (!book?.isDownloadable) {
      showToast({ title: "This Chapter is not downloadable" });
      return;
    }

    const ent = getEntitlementState(user, Date.now());
    if (!ent.canDownload) {
      showToast({
        title: ent.isExpired
          ? `Your ${ent.rawPlanName} plan expired. Renew to download chapters.`
          : "Upgrade to Standard or Pro plan to download chapters.",
      });
      return;
    }

    const isAlreadyDownloaded = await checkIsDownloaded(
      book._id,
      resolvedUserId
    );
    if (isAlreadyDownloaded) {
      showToast({ title: "This Chapter is already Downloaded" });
      return;
    }

    try {
      setIsDownloading(true);
      setDownloadProgress(0);

      const targetMedia =
        (pdfPath && pdfPath.startsWith("file://") ? pdfPath : "") ||
        book.media ||
        pdfPath ||
        "";

      const bookToDownload: any = {
        ...book,
        _id: String(activeChapterId || book._id),
        media: targetMedia,
        questions:
          Array.isArray(questions) && questions.length > 0
            ? questions
            : book.questions || [],
        likes: typeof book.likes === "number" ? book.likes : 0,
        comments: typeof book.comments === "number" ? book.comments : 0,
      };

      const uri = await downloadChapter(bookToDownload);
      if (uri) {
        setPdfPath(uri);
        setIsDownloading(false);
        setIsDownloadedRecently(true);
        showToast({ title: "Chapter downloaded" });
        setTimeout(() => {
          setIsDownloadedRecently(false);
          setDownloadProgress(0);
        }, 1500);
      } else {
        setIsDownloading(false);
        setDownloadProgress(0);
        showToast({ title: "Failed to download chapter" });
      }
    } catch {
      setIsDownloading(false);
      setDownloadProgress(0);
      showToast({ title: "Failed to download chapter" });
    }
  }, [
    isDownloading,
    isConnected,
    book,
    user,
    resolvedUserId,
    pdfPath,
    activeChapterId,
    questions,
    downloadChapter,
    setPdfPath,
    showToast,
  ]);

  const handleOpenQnaModal = useCallback(async () => {
    setShowQnaPanel(true);
    if ((!questions || questions.length === 0) && activeChapterId && !isQnaLoading) {
      const resolved = await resolveQuestionsFallback(activeChapterId);
      setQuestions(resolved);
    }
  }, [questions, activeChapterId, isQnaLoading, resolveQuestionsFallback, setQuestions]);

  const markChapterQnaCompleted = useCallback(
    async (chapterId?: string) => {
      if (!chapterId) return;
      try {
        const storageKey = `@completed_qna_chapters_${resolvedUserId}`;
        const raw = await AsyncStorage.getItem(storageKey);
        const list: string[] = raw ? JSON.parse(raw) : [];
        if (!list.includes(String(chapterId))) {
          list.push(String(chapterId));
          await AsyncStorage.setItem(storageKey, JSON.stringify(list));
          DeviceEventEmitter.emit("CHAPTER_QNA_COMPLETED", { chapterId });
        }
      } catch {}
    },
    [resolvedUserId]
  );

  // Series & Framework calculations
  const isSeriesContent = Boolean(effectiveSeries);
  const showStandaloneRelated =
    !isSeriesContent && (relatedStandaloneBooks.length > 0 || isRelatedLoading);

  const resolvedSeriesBook = useMemo(() => {
    if (!book) return null;
    return { ...book, series: effectiveSeries };
  }, [book, effectiveSeries]);

  const isFrameworkSeries = Boolean(
    route.params?.isFramework ||
      route.params?.seriesType === "framework" ||
      initialBookParam?.seriesType === "framework" ||
      seriesData?.type === "framework" ||
      (resolvedSeriesBook as any)?.series?.type === "framework" ||
      knownOwnerSeries?.type === "framework" ||
      (resolvedSeriesBook as any)?.seriesType === "framework"
  );

  const frameworkChapterList = useMemo(() => {
    const raw =
      Array.isArray((seriesData as any)?.items) && (seriesData as any).items.length > 0
        ? (seriesData as any).items
        : seriesData?.chapters || [];
    return raw
      .filter((c: any) => {
        const model =
          typeof c?.contentModel === "string" ? c.contentModel.trim().toLowerCase() : "";
        return model !== "question";
      })
      .sort((a: any, b: any) => (Number(a?.order) || 0) - (Number(b?.order) || 0));
  }, [seriesData?.chapters, (seriesData as any)?.items]);

  const currentChapterIdx = useMemo(() => {
    if (frameworkChapterList.length === 0) return 0;
    const currentId = String(book?._id || activeChapterId);
    const idx = frameworkChapterList.findIndex((item: any) => {
      const raw = item?.content;
      const cId =
        typeof raw === "object" ? String(raw?._id || raw?.id) : String(raw);
      return cId && cId === currentId;
    });
    return idx >= 0 ? idx : 0;
  }, [frameworkChapterList, book?._id, activeChapterId]);

  const currentLevelNum = currentChapterIdx + 1;
  const nextChapterItem = frameworkChapterList[currentChapterIdx + 1];
  const nextLevelData: any =
    typeof nextChapterItem?.content === "object" ? nextChapterItem.content : null;
  const nextLevelTitle = nextLevelData?.title || `Level ${currentLevelNum + 1}`;
  const hasNextLevel = Boolean(nextChapterItem);
  const isAllLevelsCompleted = Boolean(
    isFrameworkSeries &&
      frameworkChapterList.length > 0 &&
      currentChapterIdx === frameworkChapterList.length - 1
  );

  const levelsSummary = useMemo(
    () =>
      buildFrameworkLevelsSummary(
        frameworkChapterList,
        currentChapterIdx,
        questions,
        userAnswersMap,
        user?.questionsAttempted
      ),
    [frameworkChapterList, currentChapterIdx, questions, userAnswersMap, user?.questionsAttempted]
  );

  const handleOpenNextLevel = useCallback(() => {
    if (!nextChapterItem) return;
    const nextRaw = nextChapterItem?.content;
    const nextData: any =
      nextRaw && typeof nextRaw === "object" ? nextRaw : null;
    const rawId =
      nextData?._id || nextData?.id || (typeof nextRaw === "string" ? nextRaw : "");
    if (!rawId) return;
    const nextId = String(rawId);

    const accessCheck = canUserAccessChapter(user, nextData?.for ?? 0, Date.now());
    if (!IS_EARLY_ACCESS_FREE && !accessCheck.allowed) {
      showToast({
        title:
          accessCheck.reason ||
          "Upgrade your subscription to access this content.",
      });
      return;
    }

    const mediaType = nextData?.type || "pdf";
    const targetRoute = mediaType === "audio" ? "AudioRdr" : "ReadBook";
    safeNavigate(
      navigation,
      targetRoute,
      {
        bookId: nextId,
        initialBookData: nextData,
        isFramework: true,
        seriesType: "framework",
        seriesId: seriesData?._id || route.params?.seriesId,
      },
      { replaceIfInReader: true }
    );
  }, [nextChapterItem, user, showToast, navigation, seriesData?._id, route.params?.seriesId]);

  const handleOpenRelatedOrNext = useCallback(
    (targetBook: any) => {
      const nextId = targetBook?._id;
      if (!nextId) return;
      const accessCheck = canUserAccessChapter(
        user,
        targetBook?.for ?? 0,
        Date.now()
      );
      if (!IS_EARLY_ACCESS_FREE && !accessCheck.allowed) {
        showToast({
          title:
            accessCheck.reason ||
            "Upgrade your subscription to access this content.",
        });
        return;
      }
      void executeSaveProgress();
      const targetRoute = targetBook?.type === "audio" ? "AudioRdr" : "ReadBook";
      safeNavigate(
        navigation,
        targetRoute,
        {
          bookId: String(nextId),
          initialBookData: targetBook,
          isFramework: false,
          seriesType: undefined,
          seriesId: undefined,
        },
        { replaceIfInReader: true }
      );
    },
    [user, showToast, executeSaveProgress, navigation]
  );

  // Derived 3-mode visual & animation values:
  // "light": no PDF tint, light outside bg (#f4f4f6)
  // "dim": adjustable dark eye-comfort PDF tint, outside bg stays light (#f4f4f6)
  // "dark": adjustable dark eye-comfort PDF tint + pure black outside bg (#000000)
  const isFullDark = canvasTheme === "dark";
  const currentBgColor = isFullDark ? "#000000" : "#f4f4f6";
  const currentBorderColor = isFullDark
    ? "rgba(255,255,255,0.08)"
    : "rgba(0,0,0,0.12)";

  const progress = scrollY.interpolate({
    inputRange: [0, MORPH_DISTANCE],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const overlayControlsOpacity = progress.interpolate({
    inputRange: [0, 0.4],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  const scale = scrollY.interpolate({
    inputRange: [0, MORPH_DISTANCE],
    outputRange: [1, CARD_SCALE],
    extrapolate: "clamp",
  });
  const translateYTo = targetCenterY - fullHeight / 2;
  const translateY = scrollY.interpolate({
    inputRange: [-100, 0, MORPH_DISTANCE, MORPH_DISTANCE + 1000],
    outputRange: [0, 0, translateYTo, translateYTo - 1000],
    extrapolateLeft: "clamp",
    extrapolateRight: "extend",
  });
  // Sticky chapter title smoothly glides into BackNav once the in-page title/action bar scroll under it
  const stickyTitleStart = MORPH_DISTANCE + cardHeight + 28;
  const stickyTitleEnd = stickyTitleStart + 64;
  const stickyTitleOpacity = scrollY.interpolate({
    inputRange: [stickyTitleStart, stickyTitleEnd],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const stickyTitleTranslateY = scrollY.interpolate({
    inputRange: [stickyTitleStart, stickyTitleEnd],
    outputRange: [10, 0],
    extrapolate: "clamp",
  });

  // Capture mount/remount target page (preserves current page if source URI upgrades mid-session)
  const lastChapterForMountPageRef = useRef(activeChapterId);
  const pdfInitialPage = useMemo(() => {
    if (lastChapterForMountPageRef.current !== activeChapterId) {
      lastChapterForMountPageRef.current = activeChapterId;
      return incomingPage;
    }
    return Math.max(1, currentPageRef.current || incomingPage);
  }, [activeChapterId, pdfSource?.uri, incomingPage, currentPageRef]);

  const totalCountResolved =
    totalPages > 0
      ? totalPages
      : activeChapterId
        ? PdfCacheManager.getRealPageCount(activeChapterId)
        : 0;
  const pageCountLabel =
    totalCountResolved > 0
      ? `${currentPage} / ${totalCountResolved}`
      : `Page ${currentPage}`;

  return (
    <View style={styles.container}>
      {isAccessBlocked && (
        <SubscriptionExpiredModal
          visible={showBlockPopup}
          expiredPlanLabel={expiredPlanLabel}
          expiredDateTimeStr={expiredDateTimeStr}
          countdown={countdown}
          onUpgrade={handleUpgradeFromPopup}
          onGoHome={handleSecureEject}
        />
      )}

      {!isAccessBlocked && (
        <>
          <PdfViewerStage
            pdfRef={pdfRef}
            pdfSource={pdfSource}
            incomingPage={pdfInitialPage}
            fullHeight={fullHeight}
            deadBandHeight={deadBandHeight}
            isLocked={isLocked}
            canvasTheme={canvasTheme}
            dimOpacityShared={dimOpacityShared}
            deviceRamMb={deviceRamMb}
            lowMemoryMode={lowMemoryMode}
            isScreenCaptured={isScreenCaptured}
            hideExpandBadge={showComments || showDetailsPanel || isTocOpen}
            disableOuterTouches={showComments || showDetailsPanel || isTocOpen}
            currentBgColor={currentBgColor}
            currentBorderColor={currentBorderColor}
            translateY={translateY}
            scale={scale}
            expandOverlayOpacity={progress}
            loadError={loadError}
            downloadPercent={downloadPercent}
            downloadStatusText={downloadStatusText}
            coverUri={book?.cover || initialBookParam?.cover || null}
            onRetryLoad={retryLoad}
            onDownloadOffline={handleDownload}
            onExpandToRead={handleExpandToRead}
            onCollapseReader={handleCollapseReader}
            onPageChanged={onPageChangedHandler}
            onLoadComplete={onPdfLoadComplete}
            onPageSingleTap={onPdfPageSingleTap}
            onScaleChanged={onPdfScaleChanged}
            onError={handlePdfError}
            onDeviceRam={setDeviceRamMb}
            onScreenCaptureChange={setIsScreenCaptured}
            onLowMemory={handleLowMemoryWarning}
            isAnnotating={isAnnotating}
            onDrawBegin={onDrawBegin}
            onDrawMove={onDrawMove}
            onDrawEnd={onDrawEnd}
            currentPageStrokes={currentPageStrokes}
            activeSvgPathRef={activeSvgPathRef}
            selectedColor={selectedColor}
            currentToolSize={currentToolSize}
            currentToolOpacity={currentToolOpacity}
          />

          <Animated.ScrollView
            ref={scrollRef}
            contentOffset={{ x: 0, y: MORPH_DISTANCE }}
            onLayout={handleScrollLayout}
            onContentSizeChange={handleScrollContentSizeChange}
            scrollEnabled={isLocked}
            overScrollMode="never"
            bounces={false}
            decelerationRate="fast"
            onScroll={handleScroll}
            onScrollBeginDrag={handleScrollBeginDrag}
            onScrollEndDrag={handleScrollEndDrag}
            onMomentumScrollEnd={handleMomentumScrollEnd}
            style={styles.scrollView}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
          >
            <View style={[styles.falseHeight, { width: windowWidth }]} />

            <ReaderMetaSection
              activeChapterId={activeChapterId}
              book={book}
              resolvedSeriesBook={resolvedSeriesBook}
              seriesData={seriesData}
              routeSeriesId={route.params?.seriesId}
              cardHeight={cardHeight}
              currentBgColor={currentBgColor}
              currentBorderColor={currentBorderColor}
              isLiked={isLiked}
              onLike={handleLike}
              onOpenComments={handleOpenComments}
              onShare={handleShare}
              onDownload={handleDownload}
              isDownloading={isDownloading}
              downloadProgress={downloadProgress}
              isDownloadedRecently={isDownloadedRecently}
              onOpenDetails={handleOpenDetails}
              onOpenQna={handleOpenQnaModal}
              questions={questions}
              isFrameworkSeries={isFrameworkSeries}
              isSeriesContent={isSeriesContent}
              showStandaloneRelated={showStandaloneRelated}
              isRelatedLoading={isRelatedLoading}
              relatedStandaloneBooks={relatedStandaloneBooks}
              userAnswersMap={userAnswersMap}
              onOpenNextLevel={handleOpenNextLevel}
              onOpenRelatedOrNext={handleOpenRelatedOrNext}
            />
          </Animated.ScrollView>

          <ReaderControlOverlays
            showFullscreenControls={
              !isLocked &&
              showPdfControls &&
              !isAnnotating &&
              !isTocOpen &&
              !showDetailsPanel
            }
            overlayControlsOpacity={overlayControlsOpacity}
            canvasTheme={canvasTheme}
            dimOpacityShared={dimOpacityShared}
            onCommitDimOpacity={handleCommitDimOpacity}
            onCycleTheme={cycleCanvasTheme}
            onCollapseReader={handleCollapseReader}
            currentPage={currentPage}
            totalPages={totalCountResolved}
            pageCountLabel={pageCountLabel}
            onJumpToPage={goToPage}
            isBookmarked={isCurrentPageBookmarked}
            onToggleBookmark={handleToggleCurrentBookmark}
            canAnnotate={currentEntitlement.canAnnotate}
            onPressAnnotate={handlePressAnnotate}
            onOpenToc={handleOpenToc}
            resumeBanner={
              isPdfPageReady
                ? resumeBanner
                : { visible: false, page: resumeBanner.page }
            }
            onAcceptResume={handleAcceptResume}
            onDismissResume={dismissResumeBanner}
            showQnaNoticeToast={showQnaNoticeToast}
            qnaToastAnimStyle={qnaToastAnimStyle}
            onDismissQnaToast={handleDismissQnaToast}
          />

          <AnnotationToolbars
            visible={!isLocked && isAnnotating}
            selectedTool={selectedTool}
            onSelectTool={setSelectedTool}
            selectedColor={selectedColor}
            onSelectColor={setSelectedColor}
            currentToolSize={currentToolSize}
            onChangeSize={handleSizeChange}
            showSizeSlider={showSizeSlider}
            onToggleSizeSlider={handleToggleSizeSlider}
            canUndo={canUndo}
            canRedo={canRedo}
            isSavedRecently={isSavedRecently}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onClear={handleClear}
            onSave={saveAnnotations}
            onExit={handleExitAnnotationMode}
          />

          {customModal.visible && (
            <Modal
              visible={customModal.visible}
              transparent={true}
              animationType="fade"
              statusBarTranslucent={true}
              onRequestClose={() =>
                setCustomModal((prev) => ({ ...prev, visible: false }))
              }
            >
              <TouchableOpacity
                style={styles.customModalOverlay}
                activeOpacity={1}
                onPress={() =>
                  setCustomModal((prev) => ({ ...prev, visible: false }))
                }
              >
                <TouchableOpacity
                  activeOpacity={1}
                  style={styles.customModalContainer}
                  onPress={() => {}}
                >
                  <Text style={styles.customModalTitle}>{customModal.title}</Text>
                  <Text style={styles.customModalDesc}>
                    {customModal.description}
                  </Text>

                  <View style={styles.customModalButtons}>
                    <TouchableOpacity
                      style={styles.modalCancelBtn}
                      onPress={() =>
                        setCustomModal((prev) => ({ ...prev, visible: false }))
                      }
                      activeOpacity={0.8}
                    >
                      <Text style={styles.modalCancelText}>
                        {customModal.cancelText || "Cancel"}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.modalConfirmBtn}
                      onPress={customModal.onConfirm}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.modalConfirmText}>
                        {customModal.confirmText}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
              </TouchableOpacity>
            </Modal>
          )}

          {isTocOpen && (
            <TocDrawer
              isOpen={isTocOpen}
              onClose={handleCloseToc}
              toc={book?.toc}
              bookmarks={bookmarks}
              onRemoveBookmark={removeBookmark}
              onSelectPage={goToPage}
            />
          )}

          {showDetailsPanel && (
            <ChapterDetailsPanel
              isOpen={showDetailsPanel}
              onClose={() => setShowDetailsPanel(false)}
              book={book}
              totalPages={totalCountResolved}
            />
          )}

          {showQnaPanel && (
            <ChapterQnaModal
              visible={showQnaPanel}
              onClose={() => setShowQnaPanel(false)}
              onRequestClose={() => {
                setShowQnaPanel(false);
                return true;
              }}
              questions={questions}
              isQnaLoading={isQnaLoading}
              solvedIds={solvedIds}
              userAnswersMap={userAnswersMap}
              onAttempted={(qId, isCorrect, selectedIndex) => {
                setUserAnswersMap((prev) => {
                  const updatedMap = {
                    ...prev,
                    [qId]: {
                      selectedIndex:
                        selectedIndex !== undefined ? selectedIndex : 0,
                      isCorrect,
                    },
                  };
                  AsyncStorage.setItem(
                    `@chapter_qna_answers_${activeChapterId}`,
                    JSON.stringify(updatedMap)
                  ).catch(() => {});
                  return updatedMap;
                });
                setSolvedIds((prev) => {
                  const next = new Set(prev);
                  next.add(qId);
                  AsyncStorage.setItem(
                    `@chapter_solved_qna_${activeChapterId}`,
                    JSON.stringify(Array.from(next))
                  ).catch(() => {});
                  const allCompleted =
                    Array.isArray(questions) &&
                    questions.length > 0 &&
                    questions.every((q) => q?._id && next.has(String(q._id)));
                  if (allCompleted) {
                    void markChapterQnaCompleted(activeChapterId);
                  }
                  return next;
                });
              }}
              onOpenCompletionModal={(reviewOnly) => {
                const targetId = String(book?._id || activeChapterId || "").trim();
                if (targetId && Array.isArray(questions) && questions.length > 0) {
                  let correct = 0;
                  questions.forEach((q: any, idx: number) => {
                    const qId = String(q?._id ?? idx);
                    if (userAnswersMap[qId]?.isCorrect === true) correct++;
                  });
                  void saveChapterResultLocal(
                    resolvedUserId,
                    targetId,
                    questions.length,
                    correct
                  );
                }
                setCompletionReviewOnly(Boolean(reviewOnly));
                setShowCompletionModal(true);
              }}
              resolvedChapterId={String(book?._id || activeChapterId || "").trim()}
              book={book}
              reloadChapter={reloadChapter}
              showQnaComments={showQnaComments}
              onOpenQnaComments={() => setShowQnaComments(true)}
              onCloseQnaComments={() => setShowQnaComments(false)}
              onQnaCommentCountChange={(nextTotal) => {
                const targetId = String(book?._id || activeChapterId || "").trim();
                updateChapterStats(targetId, { qnaCommentsCount: nextTotal });
                setBook((prev) =>
                  prev
                    ? ({
                        ...prev,
                        qnaCommentsCount: nextTotal,
                      } as any)
                    : prev
                );
              }}
            />
          )}

          {showCompletionModal && (
            <LevelCompletionModal
              visible={showCompletionModal}
              reviewOnly={completionReviewOnly}
              onClose={() => {
                setShowCompletionModal(false);
                if (!completionReviewOnly) {
                  setShowQnaPanel(false);
                }
              }}
              onNextLevel={() => {
                setShowCompletionModal(false);
                setShowQnaPanel(false);
                setTimeout(() => {
                  handleOpenNextLevel();
                }, 160);
              }}
              contentType={
                isFrameworkSeries
                  ? "framework"
                  : isSeriesContent
                    ? "series"
                    : "standalone"
              }
              levelNumber={currentLevelNum}
              levelTitle={book?.title || `Level ${currentLevelNum}`}
              nextLevelNumber={currentLevelNum + 1}
              nextLevelTitle={nextLevelTitle}
              hasNextLevel={hasNextLevel}
              questions={questions || []}
              userAnswers={userAnswersMap}
              isAllLevelsCompleted={isAllLevelsCompleted}
              totalLevels={frameworkChapterList.length}
              levelsSummary={levelsSummary}
            />
          )}

          {showComments && (
            <CommentsDrawer
              visible={showComments}
              reload={reloadChapter}
              onClose={() => setShowComments(false)}
              chapterId={String(book?._id || activeChapterId || "").trim()}
              initialComments={
                Array.isArray(book?.comments) ? (book?.comments as any) : []
              }
              initialTotalCount={resolveCommentsCount(
                book,
                getChapterStats(activeChapterId)?.commentsCount ?? 0
              )}
              onCommentCountChange={(nextTotal) => {
                const targetId = String(book?._id || activeChapterId || "").trim();
                updateChapterStats(targetId, { commentsCount: nextTotal });
                setBook((prev) =>
                  prev
                    ? ({
                        ...prev,
                        commentsCount: nextTotal,
                      } as any)
                    : prev
                );
              }}
              isQuestion={false}
            />
          )}

          <BackNav
            onBackPress={handleBackAction}
            onSubscriptionPress={() => navigation?.navigate("Subscription")}
            title={book?.title || initialBookParam?.title || ""}
            titleOpacity={stickyTitleOpacity}
            titleTranslateY={stickyTitleTranslateY}
            containerOpacity={progress}
            pointerEvents={isLocked ? "auto" : "none"}
          />
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: pallete.bgmain,
    paddingTop: CONTAINER_PADDING_TOP,
  },
  scrollView: {
    marginTop: SCROLLVIEW_MARGIN_TOP,
  },
  falseHeight: {
    width: SCREEN_WIDTH,
    height: MORPH_DISTANCE,
  },
  customModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
  },
  customModalContainer: {
    width: "100%",
    backgroundColor: "#181820",
    borderRadius: 18,
    padding: 22,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    shadowColor: "#000",
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 16,
  },
  customModalTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 8,
  },
  customModalDesc: {
    fontSize: 13.5,
    color: "#9ca3af",
    lineHeight: 19,
    marginBottom: 22,
  },
  customModalButtons: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
  },
  modalCancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.07)",
  },
  modalCancelText: {
    color: "#e5e7eb",
    fontSize: 13,
    fontWeight: "600",
  },
  modalConfirmBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: "#eb4040",
  },
  modalConfirmText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "600",
  },
});

export default BookReaderScreen;
