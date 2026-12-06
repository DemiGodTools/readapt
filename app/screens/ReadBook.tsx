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
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Source } from "react-native-pdf";
import * as Haptics from "expo-haptics";
import {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import AsyncStorage from "@react-native-async-storage/async-storage";

import pallete from "../../lib/Colors";
import {
  getCachedRelatedBooks,
  resolveRelatedStandaloneBooks,
} from "../../lib/relatedContent";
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
import ChapterDetailsPanel from "../../components/props/ChapterDetailsPanel";
import { canUserAccessChapter, getEntitlementState } from "../../lib/entitlements";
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

import {
  CanvasTheme,
  CARD_HEIGHT,
  CARD_SCALE,
  CONTAINER_PADDING_TOP,
  INITIAL_CONTENT_OFFSET,
  MORPH_DISTANCE,
  PageViewMatrix,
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
  const scrollRef = useRef<any>(null);
  const scrollY = useRef(new Animated.Value(MORPH_DISTANCE)).current;
  const currentScrollYRef = useRef(MORPH_DISTANCE);
  const scrollDirectionRef = useRef<"up" | "down" | null>(null);
  const isSnappingRef = useRef(false);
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
  const [canvasTheme, setCanvasTheme] = useState<CanvasTheme>("light");
  const [pageMatrix, setPageMatrix] = useState<PageViewMatrix | null>(null);
  const [isScreenCaptured, setIsScreenCaptured] = useState(false);

  // Download UI state
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [isDownloadedRecently, setIsDownloadedRecently] = useState(false);

  // Like UI state
  const [isLiked, setIsLiked] = useState(() =>
    LikeManager.isLiked(activeChapterId, Boolean(initialBookParam?.isLiked))
  );
  const heartScale = useRef(new Animated.Value(1)).current;
  const particleAnim = useRef(new Animated.Value(0)).current;

  // Q&A state
  const [showQnaComments, setShowQnaComments] = useState(false);
  const [showQnaPanel, setShowQnaPanel] = useState(false);
  const [solvedIds, setSolvedIds] = useState<Set<string>>(new Set());
  const [showCompletionModal, setShowCompletionModal] = useState(false);
  const [userAnswersMap, setUserAnswersMap] = useState<
    Record<string, { selectedIndex: number; isCorrect: boolean }>
  >({});

  // Related content state
  const [relatedStandaloneBooks, setRelatedStandaloneBooks] = useState<any[]>([]);
  const [isRelatedLoading, setIsRelatedLoading] = useState(false);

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

  // Restore 3-mode theme preference ("light" | "dim" | "dark")
  useEffect(() => {
    AsyncStorage.getItem("pdf_canvas_theme")
      .then((saved) => {
        if (saved === "light" || saved === "dim" || saved === "dark") {
          setCanvasTheme(saved);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    removeAllTracks();
  }, [removeAllTracks]);

  const fullHeight = SCREEN_HEIGHT + insets.top + insets.bottom;
  const cardHeight = fullHeight * CARD_SCALE;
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
    deviceRamMb,
    setDeviceRamMb,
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

  // 6. Page-Anchored Annotations Hook (per-page storage, auto-save, Undo + Redo, Draw/Pan toggle)
  const {
    isAnnotating,
    setIsAnnotating,
    enterAnnotationMode,
    annotInteractionMode,
    setAnnotInteractionMode,
    selectedTool,
    setSelectedTool,
    selectedColor,
    setSelectedColor,
    currentToolSize,
    currentToolOpacity,
    showSizeSlider,
    setShowSizeSlider,
    currentPageStrokes,
    activeRect,
    canUndo,
    canRedo,
    isSavedRecently,
    activeSvgPathRef,
    panHandlers,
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
    pageMatrix,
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
    setPageMatrix(null);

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

    setIsLocked(true);
    setShowDetailsPanel(false);
    setIsTocOpen(false);
    currentScrollYRef.current = MORPH_DISTANCE;
    scrollY.setValue(MORPH_DISTANCE);

    const cleanupSession = startSessionLoad();
    return () => {
      cleanupSession?.();
    };
  }, [activeChapterId]);

  // Related standalone content loader
  const relatedBookId = String(book?._id || activeChapterId || "");
  const isRelatedSeriesBook = Boolean(book?.series);
  const hasRelatedBook = Boolean(book?._id);
  const relatedCategoryId = String(
    (book as any)?.category?._id || (book as any)?.category || ""
  );

  useEffect(() => {
    if (!relatedBookId || !hasRelatedBook || isRelatedSeriesBook) {
      setRelatedStandaloneBooks([]);
      setIsRelatedLoading(false);
      return;
    }

    let isMounted = true;
    const cached = getCachedRelatedBooks(relatedBookId);
    if (cached && cached.length > 0) {
      setRelatedStandaloneBooks(cached);
      setIsRelatedLoading(false);
    } else {
      setRelatedStandaloneBooks([]);
      setIsRelatedLoading(true);
    }

    const timer = setTimeout(() => {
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
    }, 60);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [
    relatedBookId,
    hasRelatedBook,
    isRelatedSeriesBook,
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
  const pdfSource: Source | null = useMemo(() => {
    if (!pdfPath || book?.type === "audio" || isAccessBlocked) return null;
    const isRemote =
      pdfPath.startsWith("http://") || pdfPath.startsWith("https://");
    if (isRemote) {
      return {
        uri: pdfPath,
        stream: true,
        cache: false,
        headers: accessToken
          ? { Authorization: `Bearer ${accessToken}` }
          : undefined,
      };
    }
    return {
      uri: pdfPath,
      cache: false,
    };
  }, [pdfPath, book?.type, isAccessBlocked, accessToken]);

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

  // Pure Native-Driver Scroll Morph
  const handleScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: true,
        listener: (e: any) => {
          const y = e.nativeEvent.contentOffset.y;
          const prevY = currentScrollYRef.current;
          if (Math.abs(y - prevY) > 0.5) {
            scrollDirectionRef.current = y > prevY ? "down" : "up";
          }
          currentScrollYRef.current = y;

          if (isSnappingRef.current) {
            if (y <= 2 || y >= MORPH_DISTANCE - 2) {
              isSnappingRef.current = false;
            }
            return;
          }

          if (y >= MORPH_DISTANCE - 10 && !isLockedRef.current) {
            setIsLocked(true);
            if (isAnnotating) {
              setIsAnnotating(false);
              setShowSizeSlider(false);
            }
          } else if (y < 20 && isLockedRef.current) {
            setIsLocked(false);
          }
        },
      }),
    [scrollY, isAnnotating, setIsAnnotating, setShowSizeSlider]
  );

  const snapTo = useCallback(
    (target: number) => {
      if (isSnappingRef.current) return;
      isSnappingRef.current = true;
      scrollDirectionRef.current = target === MORPH_DISTANCE ? "down" : "up";
      if (target === 0) {
        setIsLocked(false);
      } else if (target === MORPH_DISTANCE) {
        setIsLocked(true);
        if (isAnnotating) {
          setIsAnnotating(false);
          setShowSizeSlider(false);
        }
      }
      scrollRef.current?.scrollTo({ y: target, animated: true });
    },
    [isAnnotating, setIsAnnotating, setShowSizeSlider]
  );

  const handleScrollBeginDrag = useCallback(() => {
    isSnappingRef.current = false;
  }, []);

  const snapToNearestState = useCallback(
    (y: number) => {
      if (y <= 0 || y >= MORPH_DISTANCE) {
        isSnappingRef.current = false;
        return;
      }
      if (scrollDirectionRef.current === "up") snapTo(0);
      else snapTo(MORPH_DISTANCE);
    },
    [snapTo]
  );

  const handleScrollEndDrag = useCallback(
    (e: any) => snapToNearestState(e.nativeEvent.contentOffset.y),
    [snapToNearestState]
  );

  const handleMomentumScrollEnd = useCallback(
    (e: any) => {
      if (isSnappingRef.current) {
        isSnappingRef.current = false;
        return;
      }
      snapToNearestState(e.nativeEvent.contentOffset.y);
    },
    [snapToNearestState]
  );

  const handleExpandToRead = useCallback(() => {
    isSnappingRef.current = true;
    scrollDirectionRef.current = "up";
    setIsLocked(false);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, []);

  const handleCollapseReader = useCallback(() => {
    isSnappingRef.current = true;
    scrollDirectionRef.current = "down";
    setIsLocked(true);
    scrollRef.current?.scrollTo({ y: MORPH_DISTANCE, animated: true });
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
    void Haptics.selectionAsync().catch(() => {});
    setCanvasTheme((prev) => {
      const idx = THEME_CYCLE.indexOf(prev);
      const nextTheme = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
      AsyncStorage.setItem("pdf_canvas_theme", nextTheme).catch(() => {});
      return nextTheme;
    });
  }, []);

  const handleLike = useCallback(async () => {
    if (!book) return;
    if (!isConnected) {
      showToast({ title: "Please connect to the Internet." });
      return;
    }
    if (!accessToken) {
      showToast({ title: "Please log in to like this book." });
      return;
    }

    const fallbackCount = Number(book.likes) || 0;
    const { nextLiked, nextCount: optimisticLikes } =
      LikeManager.applyOptimisticTap(
        activeChapterId,
        isLiked,
        fallbackCount,
        async (desiredLiked) => {
          const res = await api.post("/chapter/like", {
            chapterId: activeChapterId,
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
                        (Boolean(res.data.liked) === isLiked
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
              return id !== activeChapterId;
            });
            const updatedLikes = result.liked
              ? [...filtered, activeChapterId]
              : filtered;
            updateUser({ likes: updatedLikes as any });
          }

          await AsyncStorage.setItem(
            `liked_${activeChapterId}`,
            String(result.liked)
          ).catch(() => {});

          if (result.success) {
            try {
              const cached = await AsyncStorage.getItem(
                `cached_ch_${activeChapterId}`
              );
              if (cached) {
                const parsed = JSON.parse(cached);
                parsed.likes = result.likes;
                parsed.isLiked = result.liked;
                await AsyncStorage.setItem(
                  `cached_ch_${activeChapterId}`,
                  JSON.stringify(parsed)
                );
              }
            } catch {}
          } else {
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
        return id !== activeChapterId;
      });
      const nextLikes = nextLiked ? [...filtered, activeChapterId] : filtered;
      updateUser({ likes: nextLikes as any });
    }

    heartScale.setValue(0.7);
    particleAnim.setValue(0);
    Animated.parallel([
      Animated.spring(heartScale, {
        toValue: 1.3,
        friction: 5,
        tension: 120,
        useNativeDriver: true,
      }),
      Animated.timing(particleAnim, {
        toValue: 1,
        duration: 520,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      heartScale.setValue(1);
      particleAnim.setValue(0);
    });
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
    heartScale,
    particleAnim,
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
  const isSeriesContent = Boolean(
    book?.series || seriesData || route.params?.seriesId
  );
  const showStandaloneRelated =
    !isSeriesContent && (relatedStandaloneBooks.length > 0 || isRelatedLoading);

  const resolvedSeriesBook = useMemo(() => {
    if (!book) return null;
    return { ...book, series: seriesData || book.series };
  }, [book, seriesData]);

  const isFrameworkSeries = Boolean(
    route.params?.isFramework ||
      route.params?.seriesType === "framework" ||
      initialBookParam?.seriesType === "framework" ||
      seriesData?.type === "framework" ||
      (resolvedSeriesBook as any)?.series?.type === "framework" ||
      (resolvedSeriesBook as any)?.seriesType === "framework"
  );

  const frameworkChapterList = useMemo(
    () => seriesData?.chapters?.filter((c: any) => c.contentModel === "Chapter") || [],
    [seriesData?.chapters]
  );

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

  const levelsSummary = useMemo(() => {
    if (!frameworkChapterList.length) return [];
    return frameworkChapterList.map((item: any, idx: number) => {
      const c = typeof item?.content === "object" ? item.content : null;
      const isCurrent = idx === currentChapterIdx;
      let qCount = 0;
      let correct = 0;
      if (isCurrent && questions && questions.length > 0) {
        qCount = questions.length;
        correct = questions.reduce((acc: number, q: any) => {
          const userAns = userAnswersMap[q?._id || ""];
          return userAns?.isCorrect ? acc + 1 : acc;
        }, 0);
      } else {
        const prevQCount = Array.isArray(c?.questions) ? c.questions.length : 5;
        qCount = prevQCount;
        correct = prevQCount;
      }
      const accRate = qCount > 0 ? Math.round((correct / qCount) * 100) : 100;
      return {
        levelNumber: idx + 1,
        title: String(c?.title || `Level ${idx + 1}`),
        totalQuestions: qCount,
        correctCount: correct,
        accuracy: accRate,
      };
    });
  }, [frameworkChapterList, currentChapterIdx, questions, userAnswersMap]);

  const handleOpenNextLevel = useCallback(() => {
    if (!nextChapterItem) return;
    const nextRaw = nextChapterItem?.content;
    const nextData: any =
      nextRaw && typeof nextRaw === "object" ? nextRaw : null;
    const rawId =
      nextData?._id || nextData?.id || (typeof nextRaw === "string" ? nextRaw : "");
    if (!rawId) return;
    const nextId = String(rawId);

    const mediaType = nextData?.type || "pdf";
    if (mediaType === "audio") {
      safeNavigate(
        navigation,
        "AudioRdr",
        {
          bookId: nextId,
          initialBookData: nextData,
          isFramework: true,
          seriesType: "framework",
          seriesId: seriesData?._id || route.params?.seriesId,
        },
        { replaceIfInReader: true }
      );
    } else {
      navigation.replace("ReadBook", {
        bookId: nextId,
        initialBookData: nextData,
        isFramework: true,
        seriesType: "framework",
        seriesId: seriesData?._id || route.params?.seriesId,
      });
    }
  }, [nextChapterItem, navigation, seriesData?._id, route.params?.seriesId]);

  const handleOpenRelatedOrNext = useCallback(
    (targetBook: any) => {
      const nextId = targetBook?._id;
      if (!nextId) return;
      const accessCheck = canUserAccessChapter(
        user,
        targetBook?.for ?? 0,
        Date.now()
      );
      if (!accessCheck.allowed) {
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
        { bookId: String(nextId), initialBookData: targetBook },
        { replaceIfInReader: true }
      );
    },
    [user, showToast, executeSaveProgress, navigation]
  );

  // Derived 3-mode visual & animation values:
  // "light": no PDF tint, light outside bg (#f4f4f6)
  // "dim": dark eye-comfort PDF tint, outside bg stays light (#f4f4f6)
  // "dark": dark eye-comfort PDF tint + dark black outside bg (#090a10)
  const isFullDark = canvasTheme === "dark";
  const currentBgColor = isFullDark ? "#090a10" : "#f4f4f6";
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
    <View
      style={[
        styles.container,
        { backgroundColor: !isLocked ? currentBgColor : pallete.bgmain },
      ]}
    >
      <SubscriptionExpiredModal
        visible={showBlockPopup}
        expiredPlanLabel={expiredPlanLabel}
        expiredDateTimeStr={expiredDateTimeStr}
        countdown={countdown}
        onUpgrade={handleUpgradeFromPopup}
        onGoHome={handleSecureEject}
      />

      {!isAccessBlocked && (
        <>
          <PdfViewerStage
            pdfRef={pdfRef}
            pdfSource={pdfSource}
            incomingPage={incomingPage}
            fullHeight={fullHeight}
            isLocked={isLocked}
            canvasTheme={canvasTheme}
            deviceRamMb={deviceRamMb}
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
            onRetryLoad={retryLoad}
            onExpandToRead={handleExpandToRead}
            onCollapseReader={handleCollapseReader}
            onPageChanged={onPageChangedHandler}
            onLoadComplete={onPdfLoadComplete}
            onPageSingleTap={onPdfPageSingleTap}
            onScaleChanged={onPdfScaleChanged}
            onError={handlePdfError}
            onViewMatrixChange={setPageMatrix}
            onDeviceRam={setDeviceRamMb}
            onScreenCaptureChange={setIsScreenCaptured}
            onLowMemory={handleLowMemoryWarning}
            isAnnotating={isAnnotating}
            annotInteractionMode={annotInteractionMode}
            panHandlers={panHandlers}
            currentPageStrokes={currentPageStrokes}
            activePageRect={activeRect}
            activeSvgPathRef={activeSvgPathRef}
            selectedColor={selectedColor}
            currentToolSize={currentToolSize}
            currentToolOpacity={currentToolOpacity}
          />

          <Animated.ScrollView
            ref={scrollRef}
            contentOffset={INITIAL_CONTENT_OFFSET}
            onScroll={handleScroll}
            onScrollBeginDrag={handleScrollBeginDrag}
            onScrollEndDrag={handleScrollEndDrag}
            onMomentumScrollEnd={handleMomentumScrollEnd}
            style={styles.scrollView}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.falseHeight} />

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
              heartScale={heartScale}
              particleAnim={particleAnim}
              onLike={handleLike}
              onOpenComments={() => setShowComments(true)}
              onShare={handleShare}
              onDownload={handleDownload}
              isDownloading={isDownloading}
              downloadProgress={downloadProgress}
              isDownloadedRecently={isDownloadedRecently}
              onOpenDetails={() => setShowDetailsPanel(true)}
              onOpenQna={handleOpenQnaModal}
              questions={questions}
              isFrameworkSeries={isFrameworkSeries}
              isSeriesContent={isSeriesContent}
              showStandaloneRelated={showStandaloneRelated}
              isRelatedLoading={isRelatedLoading}
              relatedStandaloneBooks={relatedStandaloneBooks}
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
            onCycleTheme={cycleCanvasTheme}
            onCollapseReader={handleCollapseReader}
            currentPage={currentPage}
            totalPages={totalCountResolved}
            pageCountLabel={pageCountLabel}
            onJumpToPage={goToPage}
            isBookmarked={isCurrentPageBookmarked}
            onToggleBookmark={() => toggleBookmark(currentPage)}
            canAnnotate={currentEntitlement.canAnnotate}
            onPressAnnotate={() => {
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
            }}
            onOpenToc={() => setIsTocOpen(true)}
            resumeBanner={resumeBanner}
            onAcceptResume={() => {
              goToPage(resumeBanner.page);
              dismissResumeBanner();
            }}
            onDismissResume={dismissResumeBanner}
            showQnaNoticeToast={showQnaNoticeToast}
            qnaToastAnimStyle={qnaToastAnimStyle}
            onDismissQnaToast={handleDismissQnaToast}
          />

          <AnnotationToolbars
            visible={!isLocked && isAnnotating}
            annotInteractionMode={annotInteractionMode}
            onToggleInteractionMode={() =>
              setAnnotInteractionMode((m) => (m === "draw" ? "pan" : "draw"))
            }
            selectedTool={selectedTool}
            onSelectTool={setSelectedTool}
            selectedColor={selectedColor}
            onSelectColor={setSelectedColor}
            currentToolSize={currentToolSize}
            onChangeSize={handleSizeChange}
            showSizeSlider={showSizeSlider}
            onToggleSizeSlider={() => setShowSizeSlider((prev) => !prev)}
            canUndo={canUndo}
            canRedo={canRedo}
            isSavedRecently={isSavedRecently}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onClear={handleClear}
            onSave={saveAnnotations}
            onExit={handleExitAnnotationMode}
          />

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

          <TocDrawer
            isOpen={isTocOpen}
            onClose={() => setIsTocOpen(false)}
            toc={book?.toc}
            bookmarks={bookmarks}
            onRemoveBookmark={removeBookmark}
            onSelectPage={goToPage}
          />

          <ChapterDetailsPanel
            isOpen={showDetailsPanel}
            onClose={() => setShowDetailsPanel(false)}
            book={book}
            totalPages={totalCountResolved}
          />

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
                  setTimeout(() => {
                    setShowCompletionModal(true);
                  }, 350);
                }
                return next;
              });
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
                      qnaComments: nextTotal,
                    } as any)
                  : prev
              );
            }}
          />

          <LevelCompletionModal
            visible={showCompletionModal}
            onClose={() => {
              setShowCompletionModal(false);
              setShowQnaPanel(false);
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
                      comments: nextTotal,
                    } as any)
                  : prev
              );
            }}
            isQuestion={false}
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
