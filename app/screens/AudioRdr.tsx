import React, {
  useEffect,
  useRef,
  useState,
  useMemo,
  useCallback,
  memo,
} from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Dimensions,
  StatusBar,
  Share,
  ActivityIndicator,
  DeviceEventEmitter,
  TouchableOpacity,
  BackHandler,
  InteractionManager,
} from "react-native";
import Svg, {
  Path,
  Line,
  Circle,
  Polyline,
} from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import useAuth from "../../hooks/useAuth";
import { IS_EARLY_ACCESS_FREE, canUserAccessChapter } from "../../lib/entitlements";
import { checkAndOpenSeriesGateIfBlocked } from "../../lib/seriesAccessGuard";
import { prefetchAudioLyrics } from "../../hooks/audio/useAudioLyrics";
import ContentCard from "../../components/props/ContentCard";
import CachedImage from "../../components/props/CachedImage";
import { IChapter } from "../../types/Chapter";
import {
  buildFrameworkLevelsSummary,
  extractValidQuestions,
  flushPendingQuestionAttempts,
  getExpectedQnaCount,
  hydrateChapterAnswersFromUser,
} from "../../lib/questionUtils";
import {
  useGlobalAudioActions,
  useAudioIsPlaying,
  useAudioIsBuffering,
  useAudioDuration,
  useAudioCurrentTrack,
  useAudioCurrentTrackId,
  useAudioError,
  useAudioIsSeeking,
  useAudioBufferedAheadSec,
  getTrackId,
  parseAnyDurationToSec,
  getPrefetchedStreamUrl,
} from "../../hooks/useGlobalAudio";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withSequence,
  runOnJS,
  interpolate,
  Easing,
} from "react-native-reanimated";
import NextChapter from "../../components/props/NextChapter";
import FrameworkLevelProgress from "../../components/props/FrameworkLevelProgress";
import LevelCompletionModal from "../../components/props/LevelCompletionModal";
import { api } from "../../lib/api";
import {
  getCachedRelatedBooks,
  resolveRelatedStandaloneBooks,
} from "../../lib/relatedContent";
import {
  getCachedOwningSeriesForChapter,
  resolveOwningSeriesForChapter,
  type ResolvedOwnerSeries,
} from "../../lib/seriesLookup";
import RelatedContentSkelly from "../../components/props/RelatedContentSkelly";
import { getRecentReads, saveRecentReads, getChapterProgressLocal } from "../../lib/userStorage";
import { saveChapterResultLocal } from "../../lib/chapterResultCache";
import { useToast } from "../../hooks/useToast";
import { useUser } from "../../hooks/useUser";
import { LikeManager } from "../../lib/likeManager";
import { safeNavigate } from "../../lib/safeNav";
import {
  getChapterStats,
  resolveCommentsCount,
  resolveQnaCommentsCount,
  updateChapterStats,
} from "../../lib/chapterStats";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useDownloads } from "../../hooks/useDownloads";
import CommentsDrawer, { prefetchComments } from "../../components/props/Comments";
import Offline from "../../components/state/Offline";
import { useReadingTracker } from "../../hooks/useReadingTracker";
import { useNetworkStatus } from "../../hooks/useNetwork";
import {
  checkIsDownloaded,
  getSingleDownloaded,
  getSingleDownloadedSync,
  updateDownloadedChapterMetadata,
} from "../../lib/downloadManager";
import { ISeries } from "../../types/Series";
import SmoothAudioSlider, {
  triggerTactileHaptic,
} from "../../components/props/SmoothAudioSlider";
import PlaybackButtons from "../../components/audio/PlaybackButtons";
import ChapterDetailsPanel from "../../components/audio/ChapterDetailsPanel";
import FullscreenAudioOverlay from "../../components/audio/FullscreenAudioOverlay";
import ChapterActionBar from "../../components/reader-shared/ChapterActionBar";
import ChapterQnaModal from "../../components/reader-shared/ChapterQnaModal";

const colors = {
  bgMain: "#090314",
  bgCard: "rgba(20, 20, 20, 0.6)",
  accent: "#01796F",
  ctlPillBg: "#F4F6F6",
  ctlPillIcon: "#0D1313",
  ctlSkipBg: "#1E2626",
  ctlSkipIcon: "#E2E8E8",
  textGray: "#9ca3af",
  textWhite: "#ffffff",
  surfaceVariant: "rgba(255, 255, 255, 0.08)",
};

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

const isSignedAudioUrlExpired = (url?: string | null): boolean => {
  if (!url || typeof url !== "string") return false;
  const match = url.match(/[?&]exp=(\d+)/);
  if (!match) return false;
  const expMs = Number(match[1]);
  if (!Number.isFinite(expMs)) return false;
  return Date.now() + 120_000 >= expMs;
};

const { height: SCREEN_HEIGHT } = Dimensions.get("window");

type Props = {
  route: { params: { bookId: string } };
  navigation: any;
};

// ==========================================
// MAIN COMPONENT: AudioPlayerScreen
// ==========================================
const AudioPlayerScreen = ({ route }: Props) => {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { accessToken } = useAuth();
  const chapterId = route?.params?.bookId;

const {
    playTrack,
    pause,
    seekTo,
    preloadTrack,
    updateTrackMetadata,
    removeAllTracks,
    setAudioQueue,
  } = useGlobalAudioActions();
  const currentTrack = useAudioCurrentTrack();
  const currentTrackId = useAudioCurrentTrackId();
  const isAudioSeeking = useAudioIsSeeking(chapterId);
  const isAudioBuffering = useAudioIsBuffering(chapterId);
  const bufferedAheadSec = useAudioBufferedAheadSec(chapterId);

  // Instant Hydration on frame 0
  const isAlreadyActiveTrack = Boolean(chapterId && currentTrackId === chapterId);

  const initialData = (route?.params as any)?.initialBookData;
  const [showQnaNoticeToast, setShowQnaNoticeToast] = useState(
    Boolean((route?.params as any)?.showQnaRequirementToast)
  );

  const qnaToastY = useSharedValue(80);
  const qnaToastAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: qnaToastY.value }],
  }));

  useEffect(() => {
    if (showQnaNoticeToast) {
      qnaToastY.value = withTiming(0, { duration: 260 });
    }
  }, [showQnaNoticeToast]);

  const handleDismissQnaToast = useCallback(() => {
    qnaToastY.value = withTiming(80, { duration: 200 }, () => {
      runOnJS(setShowQnaNoticeToast)(false);
    });
  }, []);

  

  const [book, setBook] = useState<IChapter | null>(() => {
    if (chapterId) {
      const syncDl = getSingleDownloadedSync(chapterId);
      const cachedStats = getChapterStats(chapterId);
      const statsPatch = cachedStats
        ? {
            ...(cachedStats.commentsCount !== undefined
              ? { commentsCount: cachedStats.commentsCount }
              : {}),
            ...(cachedStats.qnaCommentsCount !== undefined
              ? { qnaCommentsCount: cachedStats.qnaCommentsCount }
              : {}),
            ...(cachedStats.likes !== undefined
              ? { likes: cachedStats.likes, isLiked: Boolean(cachedStats.liked) }
              : {}),
          }
        : {};
      if (syncDl) {
        return {
          ...(initialData && String(initialData._id) === String(chapterId) ? initialData : {}),
          ...(syncDl as any),
          ...statsPatch,
          media: syncDl.localUri || syncDl.media,
        } as IChapter;
      }
      if (initialData && String(initialData._id) === String(chapterId)) {
        return { ...initialData, ...statsPatch } as IChapter;
      }
      if (isAlreadyActiveTrack && currentTrack) {
        return { ...currentTrack, ...statsPatch } as IChapter;
      }
    }
    return null;
  });

  const [isLoading, setIsLoading] = useState(
    () => !isAlreadyActiveTrack && !getSingleDownloadedSync(chapterId)
  );
  const [isScreenSettled, setIsScreenSettled] = useState(false);

  useEffect(() => {
    setIsScreenSettled(false);
    const task = InteractionManager.runAfterInteractions(() => {
      setIsScreenSettled(true);
    });
    return () => {
      task.cancel();
    };
  }, [chapterId]);
  const [showFullscreen, setShowFullscreen] = useState(false);
  const [isFullscreenMounted, setIsFullscreenMounted] = useState(false);
  const [showLyrics, setShowLyrics] = useState(false);
  const [hasOpenedLyrics, setHasOpenedLyrics] = useState(false);
  const [showToc, setShowToc] = useState(false);
  const [showDetailsPanel, setShowDetailsPanel] = useState(false);
  const [showSpeedSheet, setShowSpeedSheet] = useState(false);
  const [showQnaModal, setShowQnaModal] = useState(false);
  const [showQnaComments, setShowQnaComments] = useState(false);
  const [isQnaLoading, setIsQnaLoading] = useState(false);
  const [seriesData, setSeriesData] = useState<ISeries | null>(null);
  const [relatedStandaloneBooks, setRelatedStandaloneBooks] = useState<any[]>(
    () => getCachedRelatedBooks(chapterId) || []
  );
  const [isRelatedLoading, setIsRelatedLoading] = useState(false);
  const [resolvedChapterId, setResolvedChapterId] = useState<string>("");
  const [ownerSeriesLookup, setOwnerSeriesLookup] = useState<{
    chapterId: string;
    series: ResolvedOwnerSeries | null;
    done: boolean;
  }>(() => {
    const cached = getCachedOwningSeriesForChapter(chapterId);
    return {
      chapterId: String(chapterId || ""),
      series: cached,
      done: Boolean(cached),
    };
  });
  const relatedBookRef = useRef<any>(book);
  relatedBookRef.current = book;

  useEffect(() => {
    if (chapterId) {
      if (!book || String(book._id) !== String(chapterId)) {
        lastAutoStartedBookIdRef.current = null;
        const syncDl = getSingleDownloadedSync(chapterId);
        if (syncDl) {
          setBook({
            ...(initialData && String(initialData._id) === String(chapterId) ? initialData : {}),
            ...(syncDl as any),
            media: syncDl.localUri || syncDl.media,
          } as IChapter);
          setIsLoading(false);
        } else if (initialData && String(initialData._id) === String(chapterId)) {
          setBook(initialData as IChapter);
          if (
            !(initialData as any).streamUrl &&
            !initialData.media &&
            !(initialData as any).content?.streamUrl &&
            !(initialData as any).content?.media
          ) {
            setIsLoading(true);
          }
        } else if (currentTrack && getTrackId(currentTrack) === String(chapterId)) {
          setBook(currentTrack as IChapter);
        } else {
          setBook(null); // Clear previous book data immediately to prevent stale audio playing
          setIsLoading(true);
        }
      }
    }
  }, [chapterId, initialData]);

  const [questions, setQuestions] = useState<any[] | null>(null);
  const [solvedIds, setSolvedIds] = useState<Set<string>>(new Set());
  const { user, updateUser } = useUser();

  const seriesGateTriggeredRef = useRef(false);
  useEffect(() => {
    seriesGateTriggeredRef.current = false;
  }, [chapterId]);

  useEffect(() => {
    if (!book || seriesGateTriggeredRef.current) return;
    if (checkAndOpenSeriesGateIfBlocked(book, user?.joinedSeries)) {
      seriesGateTriggeredRef.current = true;
      removeAllTracks();
      if (navigation.canGoBack()) {
        navigation.goBack();
      }
    }
  }, [book, user?.joinedSeries, navigation, removeAllTracks]);
  const markChapterQnaCompleted = useCallback(async (cId?: string) => {
    if (!cId) return;
    try {
      const storageKey = `@completed_qna_chapters_${(user as any)?._id || (user as any)?.userId || "guest"}`;
      const raw = await AsyncStorage.getItem(storageKey);
      const list: string[] = raw ? JSON.parse(raw) : [];
      if (!list.includes(String(cId))) {
        list.push(String(cId));
        await AsyncStorage.setItem(storageKey, JSON.stringify(list));
        DeviceEventEmitter.emit("CHAPTER_QNA_COMPLETED", { chapterId: cId });
      }
    } catch {}
  }, [user]);
  const { isConnected } = useNetworkStatus();
  const [showCompletionModal, setShowCompletionModal] = useState(false);
  const [completionReviewOnly, setCompletionReviewOnly] = useState(false);
  const [userAnswersMap, setUserAnswersMap] = useState<Record<string, { selectedIndex: number; isCorrect: boolean }>>({});

  useEffect(() => {
    setQuestions(null);
    setSolvedIds(new Set());
    setUserAnswersMap({});
    if (!chapterId) return;
    AsyncStorage.multiGet([
      `@chapter_solved_qna_${chapterId}`,
      `@chapter_qna_answers_${chapterId}`,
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
            const mapObj = JSON.parse(answersRaw[1]);
            if (mapObj && typeof mapObj === "object") {
              setUserAnswersMap(mapObj);
            }
          } catch {}
        }
      })
      .catch(() => {});
  }, [chapterId]);

  useEffect(() => {
    if (isConnected) {
      void flushPendingQuestionAttempts();
    }
  }, [isConnected]);

  useEffect(() => {
    if (!chapterId || !questions?.length || !user?.questionsAttempted?.length) return;
    setUserAnswersMap((prev) => {
      const { mergedMap, mergedSolvedIds, changed } = hydrateChapterAnswersFromUser(
        questions,
        user.questionsAttempted,
        prev
      );
      if (!changed) return prev;
      setSolvedIds(new Set(mergedSolvedIds));
      AsyncStorage.multiSet([
        [`@chapter_qna_answers_${chapterId}`, JSON.stringify(mergedMap)],
        [`@chapter_solved_qna_${chapterId}`, JSON.stringify(mergedSolvedIds)],
      ]).catch(() => {});
      return mergedMap;
    });
  }, [chapterId, questions, user?.questionsAttempted]);
  const [showComments, setShowComments] = useState(false);

  useEffect(() => {
    if (!isScreenSettled) return;
    const targetId = String((book as any)?._id || chapterId || "").trim();
    if (targetId) {
      void prefetchComments(targetId, false, accessToken, user?.email);
    }
    if (book && isConnected) {
      void prefetchAudioLyrics(book);
    }
  }, [isScreenSettled, (book as any)?._id, (book as any)?.lyrics, (book as any)?.transcript, chapterId, accessToken, user?.email, isConnected]);
  const mainScrollRef = useRef<ScrollView>(null);
  const isChapterFetchInFlightRef = useRef(false);
  const chapterQuestionsResolvedForRef = useRef<string | null>(null);
  const lastAutoStartedBookIdRef = useRef<string | null>(
    isAlreadyActiveTrack ? chapterId : null
  );

  const lockMainScroll = useCallback((locked: boolean) => {
    mainScrollRef.current?.setNativeProps({ scrollEnabled: !locked });
  }, []);

  const activeBookId = getTrackId(book);
  const isCurrentBookTrack = Boolean(activeBookId && currentTrackId === activeBookId);
  const isPlaying = useAudioIsPlaying(activeBookId);
  const liveTrackDuration = useAudioDuration(activeBookId);
  const audioError = useAudioError(activeBookId);

  // Listening time tracking (streak is calculated in background & celebrated on exit/home)
  useReadingTracker({
    isActive: Boolean(book),
    isAudio: true,
    isPlayingAudio: isPlaying,
  });
  const fallbackDuration =
    parseAnyDurationToSec((book as any)?.duration) ||
    parseAnyDurationToSec((book as any)?.total);
  const durationSec = liveTrackDuration > 0 ? liveTrackDuration : fallbackDuration;
  const canSeek = Boolean(book);
  const currentTimeRef = useRef(0);

  const downloadToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completionModalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextLevelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (downloadToastTimerRef.current) clearTimeout(downloadToastTimerRef.current);
      if (completionModalTimerRef.current) clearTimeout(completionModalTimerRef.current);
      if (nextLevelTimerRef.current) clearTimeout(nextLevelTimerRef.current);
    };
  }, []);

  const fullscreenAnim = useSharedValue(0);

  // Header stays mounted so toggling FullscreenAudioOverlay never resizes/jumps AudioRdr layout.

  useEffect(() => {
    if (showFullscreen) {
      setIsFullscreenMounted(true);
      const raf1 = requestAnimationFrame(() => {
        fullscreenAnim.value = withTiming(1, {
          duration: 185,
          easing: Easing.out(Easing.quad),
        });
      });
      return () => cancelAnimationFrame(raf1);
    } else if (isFullscreenMounted) {
      fullscreenAnim.value = withTiming(
        0,
        {
          duration: 160,
          easing: Easing.in(Easing.quad),
        },
        (finished) => {
          if (finished) {
            runOnJS(setIsFullscreenMounted)(false);
          }
        }
      );
    }
  }, [showFullscreen, isFullscreenMounted, fullscreenAnim]);

  const fullscreenAnimStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: interpolate(fullscreenAnim.value, [0, 1], [64, 0]),
      },
    ],
    opacity: fullscreenAnim.value,
  }));

  // Download Progress states
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [isDownloadedRecently, setIsDownloadedRecently] = useState(false);

  // 3D Card Flip Animation (0 = Cover, 180 = Lyrics)
  const flipAnim = useSharedValue(0);

  const flipToLyrics = useCallback(() => {
    triggerTactileHaptic("light");
    setHasOpenedLyrics(true);
    setShowLyrics(true);
    flipAnim.value = withTiming(180, { duration: 380 });
  }, [flipAnim]);

  const flipToCover = useCallback(() => {
    triggerTactileHaptic("light");
    setShowLyrics(false);
    flipAnim.value = withTiming(0, { duration: 380 });
  }, [flipAnim]);

  const toggleLyricsFlip = useCallback(() => {
    if (showLyrics) {
      flipToCover();
    } else {
      flipToLyrics();
    }
  }, [showLyrics, flipToCover, flipToLyrics]);

  const handleBackAction = useCallback(() => {
    if (showSpeedSheet) {
      setShowSpeedSheet(false);
      return true;
    }
    if (showToc) {
      setShowToc(false);
      return true;
    }
    if (showQnaComments) {
      setShowQnaComments(false);
      return true;
    }
    if (showComments) {
      setShowComments(false);
      return true;
    }
    if (showQnaModal) {
      setShowQnaModal(false);
      return true;
    }
    if (showDetailsPanel) {
      setShowDetailsPanel(false);
      return true;
    }
    if (showFullscreen) {
      if (showLyrics) {
        flipToCover();
      } else {
        setShowFullscreen(false);
      }
      return true;
    }
    if (navigation.canGoBack()) {
      navigation.goBack();
      return true;
    }
    return false;
  }, [
    showSpeedSheet,
    showToc,
    showQnaComments,
    showComments,
    showQnaModal,
    showDetailsPanel,
    showFullscreen,
    showLyrics,
    flipToCover,
    navigation,
  ]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", handleBackAction);
    return () => sub.remove();
  }, [handleBackAction]);

  const [isLiked, setIsLiked] = useState(() =>
    LikeManager.isLiked(chapterId, Boolean(initialData?.isLiked))
  );

  useEffect(() => {
    if (!chapterId) return;
    const cachedEntry = LikeManager.get(chapterId);
    if (cachedEntry !== undefined && LikeManager.hasPendingMutation(chapterId)) {
      setIsLiked(cachedEntry.liked);
      return;
    }
    if (user && user.likes && chapterId) {
      const isAlreadyLiked = user.likes.some((item: any) => {
        const id = typeof item === "string" ? item : item?._id;
        return String(id) === String(chapterId);
      });
      setIsLiked(Boolean(isAlreadyLiked));
      // Only seed LikeManager if we actually have a real server/cached count (never poison with fake 0)
      const knownLikes =
        getChapterStats(chapterId)?.likes ??
        (typeof book?.likes === "number" && book.likes > 0 ? book.likes : undefined);
      if (typeof knownLikes === "number") {
        LikeManager.seedFromServer(chapterId, Boolean(isAlreadyLiked), knownLikes, false);
      }
    } else if (cachedEntry !== undefined) {
      setIsLiked(cachedEntry.liked);
    }
  }, [user, chapterId]);

  // Fetch Questions with Instant Offline Hydration & Network Fallback
  const fetchQuestions = useCallback(async () => {
    if (!chapterId) return;

    // 1. Instant RAM / Offline cache check (strictly validate populated objects, ignore raw ObjectId strings)
    const validInitQs = extractValidQuestions(initialData?.questions);
    const validBookQs = extractValidQuestions(book?.questions);
    const initialQs =
      validInitQs.length > 0
        ? validInitQs
        : validBookQs.length > 0
          ? validBookQs
          : null;

    if (initialQs) {
      setQuestions(initialQs);
      setIsQnaLoading(false);
      return;
    }

    setIsQnaLoading(true);
    try {
      const downloaded = await getSingleDownloaded(chapterId);
      const validDlQs = extractValidQuestions(downloaded?.questions);
      if (validDlQs.length > 0) {
        setQuestions(validDlQs);
        setIsQnaLoading(false);
        return;
      }

      const cachedQuestionsRaw = await AsyncStorage.getItem(`@chapter_questions_${chapterId}`).catch(() => null);
      if (cachedQuestionsRaw) {
        try {
          const parsed = JSON.parse(cachedQuestionsRaw);
          const validCachedQs = extractValidQuestions(parsed);
          if (validCachedQs.length > 0) {
            setQuestions(validCachedQs);
            setIsQnaLoading(false);
            return;
          }
        } catch (_) {}
      }

      // 2. Network fetch if online — skip duplicate request if fetchChapter is in-flight or already resolved questions
      if (isConnected) {
        if (
          isChapterFetchInFlightRef.current ||
          chapterQuestionsResolvedForRef.current === String(chapterId)
        ) {
          return;
        }
        const res = await api.get(`/question/by-chapter/${chapterId}`, { timeout: 12000 }).catch(() => null);
        const rawFresh =
          Array.isArray(res?.data?.data)
            ? res.data.data
            : Array.isArray(res?.data?.questions)
              ? res.data.questions
              : null;
        const freshQs = rawFresh ? extractValidQuestions(rawFresh) : null;

        if (freshQs) {
          setQuestions(freshQs);
          if (freshQs.length > 0) {
            AsyncStorage.setItem(`@chapter_questions_${chapterId}`, JSON.stringify(freshQs)).catch(() => {});
            if (downloaded) {
              updateDownloadedChapterMetadata(chapterId, { questions: freshQs }).catch(() => {});
            }
          }
          return;
        }
      }

      // If no questions found anywhere, set empty array so empty state shows cleanly
      setQuestions([]);
    } catch (_) {
      setQuestions([]);
    } finally {
      setIsQnaLoading(false);
    }
  }, [chapterId, isConnected]);

  useEffect(() => {
    if (!isScreenSettled) return;
    fetchQuestions();
  }, [isScreenSettled, fetchQuestions]);

  // Note: Next-chapter full-file preloading is intentionally omitted during active
  // streaming so ExoPlayer's SimpleCache & seek Range requests get full bandwidth.

  const { showToast } = useToast();
  const { downloadChapter, downloadStatuses } = useDownloads();

  const currentBookDownloadStatus = book?._id ? downloadStatuses[book._id] : undefined;
  useEffect(() => {
    if (currentBookDownloadStatus) {
      if (currentBookDownloadStatus.status === 'downloading') {
        setIsDownloading(true);
        setDownloadProgress(currentBookDownloadStatus.percent / 100);
      } else if (currentBookDownloadStatus.status === 'completed') {
        setIsDownloading(false);
        setIsDownloadedRecently(true);
        setDownloadProgress(1);
      }
    }
  }, [currentBookDownloadStatus]);

  // Fast-path: when initialBookData lacks a direct streamUrl/media (and isn't locally downloaded),
  // fire GET /chapter/:id/stream (~150ms) in parallel with the full /chapter/:id fetch so audio
  // starts immediately without waiting for series/questions/lyrics populates.
  // Instant Hydration on fast-path: use prefetched streamUrl from SeriesOverview when available
  useEffect(() => {
    if (!chapterId || !isConnected || isAlreadyActiveTrack) return;
    if (getSingleDownloadedSync(chapterId)) return;

    const matchingInit =
      initialData && String(initialData._id) === String(chapterId) ? initialData : null;
    const initPlayable = String(
      matchingInit?.streamUrl ||
        matchingInit?.media ||
        matchingInit?.content?.streamUrl ||
        matchingInit?.content?.media ||
        ""
    ).trim();
    const isInitStale =
      !initPlayable ||
      initPlayable.startsWith("file://") ||
      isSignedAudioUrlExpired(initPlayable);
    if (!isInitStale) return;

    const prefetchedUrl = getPrefetchedStreamUrl(chapterId);
    if (prefetchedUrl) {
      setBook((prev) => {
        const cleanPrev = prev && String(prev._id) === String(chapterId) ? prev : null;
        if (cleanPrev && (cleanPrev as any).streamUrl && !isSignedAudioUrlExpired((cleanPrev as any).streamUrl)) {
          return cleanPrev;
        }
        return {
          ...(cleanPrev || (matchingInit ? matchingInit : {})),
          _id: String(chapterId),
          media: (cleanPrev as any)?.media?.startsWith("file://")
            ? (cleanPrev as any).media
            : prefetchedUrl,
          streamUrl: prefetchedUrl,
        } as IChapter;
      });
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    api
      .get(`/chapter/${chapterId}/stream`, { timeout: 5000, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        const fastUrl = String(res?.data?.streamUrl || res?.data?.media || "").trim();
        const fastDuration = Number(res?.data?.duration) || 0;
        const fastTitle = String(res?.data?.title || "").trim();
        if (!fastUrl) return;
        setBook((prev) => {
          const cleanPrev = prev && String(prev._id) === String(chapterId) ? prev : null;
          if (cleanPrev && (cleanPrev as any).streamUrl) return cleanPrev;
          return {
            ...(cleanPrev || (matchingInit ? matchingInit : {})),
            _id: String(chapterId),
            ...(fastTitle && !cleanPrev?.title ? { title: fastTitle } : {}),
            ...(fastDuration > 0 && !(cleanPrev as any)?.duration
              ? { duration: fastDuration }
              : {}),
            media: (cleanPrev as any)?.media?.startsWith("file://")
              ? (cleanPrev as any).media
              : fastUrl,
            streamUrl: fastUrl,
          } as IChapter;
        });
        setIsLoading(false);
      })
      .catch(() => {});

    return () => {
      controller.abort();
    };
  }, [chapterId, isConnected, isAlreadyActiveTrack, initialData]);

  const fetchChapter = useCallback(async (signal?: AbortSignal) => {
    if (!chapterId) return;
    isChapterFetchInFlightRef.current = true;
    if (!isAlreadyActiveTrack) {
      setIsLoading(true);
    }
    try {
      const downloaded = await getSingleDownloaded(chapterId);
      if (signal?.aborted) return;
      if (downloaded) {
        const cachedStats = getChapterStats(chapterId);
        setBook((prev) => {
          const cleanPrev = prev && String(prev._id) === String(chapterId) ? prev : null;
          const bestLikes =
            cachedStats?.likes ??
            (typeof cleanPrev?.likes === "number" ? cleanPrev.likes : undefined) ??
            downloaded.likes ??
            0;
          const prevComments =
            typeof (cleanPrev as any)?.commentsCount === "number"
              ? (cleanPrev as any).commentsCount
              : typeof (cleanPrev as any)?.comments === "number"
              ? (cleanPrev as any).comments
              : Array.isArray((cleanPrev as any)?.comments)
              ? (cleanPrev as any).comments.length
              : undefined;
          const bestComments =
            cachedStats?.commentsCount ??
            prevComments ??
            (downloaded as any).commentsCount ??
            downloaded.comments ??
            0;
          return {
            ...(cleanPrev || {}),
            ...(downloaded as any),
            media: downloaded.localUri || downloaded.media,
            likes: bestLikes,
            comments: bestComments,
            commentsCount: bestComments,
          };
        });
        if (Array.isArray(downloaded.questions) && downloaded.questions.length > 0) {
          setQuestions((prev) => (prev && prev.length > 0 ? prev : downloaded.questions!));
        }
        setIsLoading(false);
      }

      let resolvedBook: IChapter | null = null;
      if (isConnected) {
        const chapter = await api.get(`/chapter/${chapterId}`, { timeout: 15000, signal }).catch(() => null);
        if (signal?.aborted) return;
        if (chapter?.data?.data) {
          resolvedBook = chapter.data.data;
        } else if (chapter?.data) {
          resolvedBook = chapter.data;
        }
      } else {
        const isDownloaded = await checkIsDownloaded(chapterId);
        if (!isDownloaded) {
          showToast({
            title: "You seem to be offline. Please connect to Internet",
          });
        }
      }

      if (!resolvedBook && downloaded) {
        resolvedBook = downloaded as any;
      }

      if (resolvedBook) {
        // If downloaded locally, ALWAYS maintain localUri as media to prevent network buffering
        if (downloaded?.localUri) {
          resolvedBook.media = downloaded.localUri;
          if ((!resolvedBook.questions || resolvedBook.questions.length === 0) && downloaded.questions) {
            resolvedBook.questions = downloaded.questions;
          }
        }

        const hasPendingLike = chapterId ? LikeManager.hasPendingMutation(chapterId) : false;
        const cachedLikeEntry = chapterId ? LikeManager.get(chapterId) : undefined;
        const serverLikesCount =
          typeof resolvedBook!.likes === "number"
            ? Math.max(0, resolvedBook!.likes)
            : (downloaded?.likes ?? 0);
        const serverIsLiked = Boolean((resolvedBook as any)!.isLiked);
        const serverCommentsCount = resolveCommentsCount(
          resolvedBook,
          downloaded?.comments ?? 0
        );
        const serverQnaCount = resolveQnaCommentsCount(resolvedBook, 0);

        const finalLikes =
          hasPendingLike && cachedLikeEntry !== undefined
            ? cachedLikeEntry.count
            : serverLikesCount;
        const finalIsLiked =
          hasPendingLike && cachedLikeEntry !== undefined
            ? cachedLikeEntry.liked
            : serverIsLiked;

        if (chapterId && !hasPendingLike) {
          LikeManager.seedFromServer(chapterId, finalIsLiked, finalLikes, false);
        }
        updateChapterStats(chapterId, {
          likes: finalLikes,
          liked: finalIsLiked,
          commentsCount: serverCommentsCount,
          qnaCommentsCount: serverQnaCount,
        });

        setBook((prev) => {
          const cleanPrev = prev && String(prev._id) === String(chapterId) ? prev : null;
          // Never overwrite a known valid series reference with server's series: null,
          // and never keep an empty/poisoned `{}` series object.
          const preservedSeries =
            extractValidSeriesRef(resolvedBook!.series) ||
            extractValidSeriesRef(cleanPrev?.series) ||
            extractValidSeriesRef((route?.params as any)?.seriesId) ||
            null;
          const preservedStreamUrl =
            (resolvedBook as any)!.streamUrl || (cleanPrev as any)?.streamUrl || "";
          return {
            ...(cleanPrev || {}),
            ...resolvedBook,
            ...(preservedSeries ? { series: preservedSeries } : {}),
            ...(preservedStreamUrl ? { streamUrl: preservedStreamUrl } : {}),
            media: downloaded?.localUri || resolvedBook!.media,
            likes: finalLikes,
            isLiked: finalIsLiked,
            comments: serverCommentsCount,
            commentsCount: serverCommentsCount,
            qnaCommentsCount: serverQnaCount,
          } as any;
        });
        const validResolvedQs = extractValidQuestions(resolvedBook.questions);
        if (validResolvedQs.length > 0) {
          setQuestions(validResolvedQs);
          setIsQnaLoading(false);
          chapterQuestionsResolvedForRef.current = String(chapterId);
        } else if (Array.isArray(resolvedBook.questions)) {
          chapterQuestionsResolvedForRef.current = String(chapterId);
        }
        setResolvedChapterId(String(chapterId));
        setIsLiked(finalIsLiked);

        if (downloaded && (resolvedBook.likes !== undefined || resolvedBook.comments !== undefined)) {
          updateDownloadedChapterMetadata(chapterId, {
            likes: resolvedBook.likes,
            comments: resolvedBook.comments,
            ...(Array.isArray(resolvedBook.questions) && resolvedBook.questions.length > 0 ? { questions: resolvedBook.questions } : {}),
          }).catch(() => {});
        }

        if (isAlreadyActiveTrack || getTrackId(currentTrack) === getTrackId(resolvedBook)) {
          (updateTrackMetadata as any)?.(resolvedBook);
        }

        if (resolvedBook.series) {
          const seriesObj = typeof resolvedBook.series === "object" ? (resolvedBook.series as any) : null;
          if (seriesObj && Array.isArray(seriesObj.chapters) && seriesObj.chapters.length > 0) {
            setSeriesData(seriesObj);
          } else {
            const rawSId = seriesObj ? seriesObj._id : resolvedBook.series;
            const cleanSId = String(rawSId || "").trim();
            if (
              cleanSId &&
              cleanSId !== "undefined" &&
              cleanSId !== "null" &&
              cleanSId !== "[object Object]" &&
              cleanSId.length >= 10
            ) {
              api
                .get(`/series/${cleanSId}`, { timeout: 15000, signal })
                .then((sRes) => {
                  if (signal?.aborted) return;
                  if (sRes?.data?.data) {
                    setSeriesData(sRes.data.data);
                    (updateTrackMetadata as any)?.({ series: sRes.data.data });
                  }
                })
                .catch(() => {});
            }
          }
        }
      }
    } catch (error) {
      if (signal?.aborted) return;
      try {
        const downloaded = await getSingleDownloaded(chapterId);
        if (downloaded && !signal?.aborted) setBook(downloaded as any);
      } catch (_) {}
    } finally {
      if (!signal?.aborted) {
        isChapterFetchInFlightRef.current = false;
        setIsLoading(false);
      }
    }
  }, [chapterId, accessToken, isConnected, showToast, isAlreadyActiveTrack]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchChapter(controller.signal);
    return () => {
      controller.abort();
    };
  }, [fetchChapter]);

  const updateRecentReads = useCallback(
    async (customPageVal?: number, immediate = false) => {
      if (!book || !book._id) return;
      const targetBookId = String(book._id);
      const rawCurrent = Math.max(0, Math.floor(currentTimeRef.current));
      const currentPageValue =
        customPageVal !== undefined ? customPageVal : rawCurrent;

      const realTotalDuration = Math.max(
        0,
        Math.floor(durationSec > 0 ? durationSec : fallbackDuration)
      );
      try {
        const recentReads = await getRecentReads(user?._id || user?.userId);
        const existingItem = (recentReads || []).find(
          (item) => String(item.content?._id || (item.content as any)?.id || item.content) === targetBookId
        );
        const existingReadtill = existingItem ? parseInt(String(existingItem.readtill || "0"), 10) || 0 : 0;
        const existingTotal = existingItem ? parseInt(String(existingItem.total || "0"), 10) || 0 : 0;

        // Never overwrite valid saved progress with 0 if player exited before loading/playing
        if (customPageVal === undefined && currentPageValue <= 0 && existingReadtill > 0) {
          return;
        }

        const safeTotal = realTotalDuration > 0 ? realTotalDuration : existingTotal;
        const rawMedia = String(book.media || "").trim();
        const existingRemoteMedia = String((existingItem?.content as any)?.media || "").trim();
        const initRemoteMedia = String(initialData?.media || "").trim();
        const safeMedia = !rawMedia.startsWith("file://")
          ? rawMedia
          : existingRemoteMedia && !existingRemoteMedia.startsWith("file://")
          ? existingRemoteMedia
          : initRemoteMedia && !initRemoteMedia.startsWith("file://")
          ? initRemoteMedia
          : "";

        const newRecentReads = (recentReads || []).filter(
          (item) => String(item.content?._id || (item.content as any)?.id || item.content) !== targetBookId
        );
       // Lean metadata only — strip heavy lyrics/transcript/questions to avoid 15s disk micro-freezes
        newRecentReads.unshift({
          content: {
            _id: targetBookId,
            title: book.title || "",
            author: book.author || "",
            cover: book.cover || "",
            type: (book as any).type || "audio",
            duration: (book as any).duration || safeTotal,
            media: safeMedia,
            likes: typeof book.likes === "number" ? book.likes : 0,
            comments:
              typeof book.comments === "number"
                ? book.comments
                : Array.isArray(book.comments)
                ? (book.comments as any).length
                : 0,
            category:
              (book.category as any)?.name ||
              (book.category as any)?._id ||
              book.category ||
              "",
            series: (() => {
              const validSeries = extractValidSeriesRef((book as any).series);
              if (!validSeries) return undefined;
              return typeof validSeries === "object"
                ? {
                    _id: validSeries._id || validSeries.id,
                    title: validSeries.title,
                    type: validSeries.type,
                  }
                : validSeries;
            })(),
          } as any,
          readtill: String(currentPageValue),
          total: String(safeTotal),
          readAt: new Date().toISOString(),
        });
        await saveRecentReads(user?._id || user?.userId, newRecentReads, { immediateSync: immediate });
        lastSavedPlayRef.current = currentPageValue;
      } catch (_) {}
    },
    [book, durationSec, fallbackDuration, initialData?.media, user?._id, user?.userId]
  );

  const seekTimeParam = (route?.params as any)?.seekTime;
  const lastSavedPlayRef = useRef<number | null>(null);
  const lastHandledSeekKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!book || !book._id) return;
    const targetBookId = String(book._id);
    const incomingSeekNum =
      typeof seekTimeParam === "number"
        ? seekTimeParam
        : parseFloat(String(seekTimeParam || "0"));
    const hasExplicitSeek = !isNaN(incomingSeekNum) && incomingSeekNum > 0;
    const seekKey = `${targetBookId}:${hasExplicitSeek ? Math.floor(incomingSeekNum) : "auto"}`;

    if (
      lastAutoStartedBookIdRef.current === targetBookId &&
      (!hasExplicitSeek || lastHandledSeekKeyRef.current === seekKey)
    ) {
      return;
    }
    let isCancelled = false;

    const startOrResumeAudio = async () => {
      const resolvedMedia =
        (book as any).streamUrl ||
        book.media ||
        (book as any).content?.streamUrl ||
        (book as any).content?.media;
      if (!resolvedMedia) {
        if (isLoading) return;
        showToast({ title: "Audio is not available for this chapter." });
        return;
      }
      lastAutoStartedBookIdRef.current = targetBookId;
      lastHandledSeekKeyRef.current = seekKey;

      const rawContent = (book as any)?.content;
      const resolvedStreamUrl =
        (book as any).streamUrl || rawContent?.streamUrl || resolvedMedia;
      const targetBook: IChapter = {
        ...(typeof rawContent === "object" ? rawContent : {}),
        ...book,
        _id: targetBookId,
        media: resolvedMedia,
        ...(resolvedStreamUrl ? { streamUrl: resolvedStreamUrl } : {}),
        title: book.title || rawContent?.title || (book as any).name || "",
        author: book.author || rawContent?.author || (book as any).creator || (book as any).series?.author || "",
        cover: book.cover || rawContent?.cover || (book as any).image || (book as any).series?.cover || "",
        series: book.series || rawContent?.series || seriesData || undefined,
      } as IChapter;

      // If this exact track is already active: only skip restart if no explicit seekTime was passed
      if (currentTrack && getTrackId(currentTrack) === targetBookId) {
        if (hasExplicitSeek) {
          const seekTarget = Math.floor(incomingSeekNum);
          lastSavedPlayRef.current = seekTarget;
          void playTrack(targetBook, seekTarget);
        }
        return;
      }

      let resumeSec = 0;
      // 1. Check seekTime from params (e.g. from Continue Reading or Downloads)
      if (hasExplicitSeek) {
        resumeSec = Math.floor(incomingSeekNum);
        lastSavedPlayRef.current = resumeSec;
      } else {
        // 2. Check local RAM / AsyncStorage recent reads (0ms, never blocks on network)
        const localResumeSec = await getChapterProgressLocal(
          targetBookId,
          user?._id || user?.userId
        );
        if (localResumeSec > 0) {
          resumeSec = localResumeSec;
          lastSavedPlayRef.current = localResumeSec;
        }
      }

      if (isCancelled) return;
      void playTrack(targetBook, resumeSec);
      if (resumeSec > 0 || durationSec > 0 || fallbackDuration > 0) {
        void updateRecentReads(resumeSec);
      }
    };

    startOrResumeAudio();
    return () => {
      isCancelled = true;
    };
  }, [book?._id, (book as any)?.streamUrl, book?.media, seekTimeParam, isLoading]);

  // Periodic progress saving is handled centrally by useGlobalAudio.ts (10s + pause + background),
  // and full metadata/recentReads flush runs on screen exit (beforeRemove).

  const seekToSec = useCallback(
    (sec: number) => {
      if (!canSeek) return;
      const maxDur = durationSec > 0 ? durationSec : Number.MAX_SAFE_INTEGER;
      const clamped = Math.max(0, Math.min(sec, maxDur));
      seekTo(clamped);
    },
    [canSeek, durationSec, seekTo]
  );

  const skipBy = useCallback(
    (deltaSec: number) => {
      seekToSec(currentTimeRef.current + deltaSec);
    },
    [seekToSec]
  );

  const resetInfo = () => {
    setIsLiked(false);
    setIsLoading(true);
    setQuestions(null);
    setSolvedIds(new Set());
    setUserAnswersMap({});
    setResolvedChapterId("");
    setOwnerSeriesLookup({ chapterId: "", series: null, done: false });
    setIsDownloadedRecently(false);
    setHasOpenedLyrics(false);
    setShowLyrics(false);
    flipAnim.value = 0;
    chapterQuestionsResolvedForRef.current = null;
    currentTimeRef.current = 0;
    lastAutoStartedBookIdRef.current = null;
    lastHandledSeekKeyRef.current = null;
  };

  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", () => {
      void updateRecentReads(undefined, true);
    });
    return unsubscribe;
  }, [navigation, updateRecentReads]);

  // Deferred loading of related content for standalone audio books.
  // Also resolves owning series via /api/series index when chapter.series is null in DB.
  const relatedBookId = String((book as any)?._id || chapterId || "");
  const knownOwnerSeries =
    ownerSeriesLookup.chapterId === relatedBookId ? ownerSeriesLookup.series : null;
  const effectiveSeries =
    extractValidSeriesRef(seriesData) ||
    extractValidSeriesRef((book as any)?.series) ||
    extractValidSeriesRef(knownOwnerSeries) ||
    extractValidSeriesRef((route?.params as any)?.seriesId) ||
    null;
  const isRelatedSeriesBook = Boolean(effectiveSeries);

  useEffect(() => {
    if (!relatedBookId || seriesData || (book as any)?.series || (route?.params as any)?.seriesId) {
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
  }, [relatedBookId, seriesData, (book as any)?.series, (route?.params as any)?.seriesId, isConnected]);

  const hasResolvedChapterMeta = Boolean(
    relatedBookId &&
      (resolvedChapterId === relatedBookId ||
        Object.prototype.hasOwnProperty.call(book || {}, "series") ||
        (typeof (book as any)?.category === "object" && (book as any)?.category !== null)) &&
      ownerSeriesLookup.chapterId === relatedBookId &&
      ownerSeriesLookup.done
  );
  const hasRelatedBook = Boolean((book as any)?._id);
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


  const isSeriesContent = Boolean(effectiveSeries);
  const showStandaloneRelated =
    !isSeriesContent && (relatedStandaloneBooks.length > 0 || isRelatedLoading);

  const isFrameworkSeries = Boolean(
    (route?.params as any)?.isFramework ||
    (route?.params as any)?.seriesType === "framework" ||
    initialData?.seriesType === "framework" ||
    seriesData?.type === "framework" ||
    (book as any)?.series?.type === "framework" ||
    knownOwnerSeries?.type === "framework" ||
    (book as any)?.seriesType === "framework"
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
    const currentId = String((book as any)?._id || chapterId);
    const idx = frameworkChapterList.findIndex((item: any) => {
      const raw = item?.content;
      const cId = typeof raw === "object" ? String(raw?._id || raw?.id) : String(raw);
      return cId && cId === currentId;
    });
    return idx >= 0 ? idx : 0;
  }, [frameworkChapterList, (book as any)?._id, chapterId]);

  // Keep global audio queue synced with the current series chapter list for auto-advance
  useEffect(() => {
    if (frameworkChapterList.length === 0) return;
    const audioQueueChapters = frameworkChapterList
      .map((entry: any) => {
        const raw = entry?.content;
        if (!raw || typeof raw !== "object") return null;
        const type = String(raw.type || "audio").toLowerCase();
        if (type === "pdf") return null;
        return { ...raw, series: raw.series || seriesData || undefined } as IChapter;
      })
      .filter((c: IChapter | null): c is IChapter => Boolean(c && c._id));
    if (audioQueueChapters.length === 0) return;
    const activeId = String((book as any)?._id || chapterId);
    const activeIdx = audioQueueChapters.findIndex((c: IChapter) => String(c._id) === activeId);
    setAudioQueue(audioQueueChapters, activeIdx >= 0 ? activeIdx : 0);
  }, [frameworkChapterList, seriesData, (book as any)?._id, chapterId, setAudioQueue]);

  const currentLevelNum = currentChapterIdx + 1;
  const nextChapterItem = frameworkChapterList[currentChapterIdx + 1];
  const nextLevelRaw = nextChapterItem?.content;
  const nextLevelData: any = typeof nextLevelRaw === "object" ? nextLevelRaw : null;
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
    const nextData: any = nextRaw && typeof nextRaw === "object" ? nextRaw : null;
    const rawId = nextData?._id || nextData?.id || (typeof nextRaw === "string" ? nextRaw : "");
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

    const enrichedNext = {
      ...(nextData || {}),
      _id: nextId,
      series:
        typeof nextData?.series === "object" && nextData?.series
          ? nextData.series
          : effectiveSeries,
    };

    const mediaType = nextData?.type || "audio";
    if (mediaType === "pdf") {
      safeNavigate(
        navigation,
        "ReadBook",
        {
          bookId: nextId,
          initialBookData: enrichedNext,
          isFramework: true,
          seriesType: "framework",
          seriesId: seriesData?._id || (route?.params as any)?.seriesId,
        },
        { replaceIfInReader: true }
      );
    } else {
      updateRecentReads();
      (navigation as any).setParams({
        bookId: nextId,
        seekTime: undefined,
        initialBookData: enrichedNext,
      });
      resetInfo();
      setBook(enrichedNext);
      const playableUrl = enrichedNext.streamUrl || enrichedNext.media || "";
      if (playableUrl && !isSignedAudioUrlExpired(playableUrl)) {
        lastAutoStartedBookIdRef.current = nextId;
        lastHandledSeekKeyRef.current = `${nextId}:auto`;
        void playTrack({ ...enrichedNext, media: playableUrl }, 0);
      } else {
        pause();
      }
    }
  }, [
    nextChapterItem,
    user,
    showToast,
    effectiveSeries,
    navigation,
    seriesData?._id,
    route?.params,
    updateRecentReads,
    playTrack,
    pause,
  ]);

  const like = async () => {
    triggerTactileHaptic("medium");
    if (!isConnected) {
      showToast({ title: "Please connect to the Internet." });
      return;
    }
    if (!accessToken && !user?._id) {
      showToast({ title: "Please log in to like this book." });
      return;
    }
    const currentLiked = LikeManager.isLiked(chapterId, isLiked);
    const fallbackCount = LikeManager.getCount(
      chapterId,
      typeof book?.likes === "number" ? book.likes : 0
    );
    const { nextLiked: nextState, nextCount: resolvedLikes } =
      LikeManager.applyOptimisticTap(
        chapterId,
        currentLiked,
        fallbackCount,
        async (desiredLiked) => {
          const res = await api.post(
            "/chapter/like",
            { chapterId, desiredLiked }
          );
          if (res?.data?.success) {
            return {
              liked: Boolean(res.data.liked),
              likes:
                typeof res.data.likes === "number"
                  ? res.data.likes
                  : Math.max(0, fallbackCount + (Boolean(res.data.liked) === currentLiked ? 0 : res.data.liked ? 1 : -1)),
            };
          }
          return null;
        },
        async (result) => {
          setIsLiked(result.liked);
          setBook((prev) =>
            prev ? { ...prev, likes: result.likes, isLiked: result.liked } : prev
          );
          if (user && chapterId) {
            const currentLikesList = Array.isArray(user.likes) ? [...user.likes] : [];
            const filtered = currentLikesList.filter((l: any) => {
              const id = typeof l === "string" ? l : String(l?._id || l?.$oid || "");
              return id !== String(chapterId);
            });
            const updatedLikes = result.liked ? [...filtered, chapterId] : filtered;
            updateUser({ likes: updatedLikes as any });
          }
          await AsyncStorage.setItem(`liked_${chapterId}`, String(result.liked)).catch(() => {});
          if (result.success) {
            try {
              const cached = await AsyncStorage.getItem(`cached_ch_${chapterId}`);
              if (cached) {
                const parsed = JSON.parse(cached);
                parsed.likes = result.likes;
                parsed.isLiked = result.liked;
                await AsyncStorage.setItem(`cached_ch_${chapterId}`, JSON.stringify(parsed));
              }
            } catch {}
          } else if (!result.offlineBlocked) {
            showToast({ title: "Could not update like. Please try again." });
          }
        }
      );

    setIsLiked(nextState);
    setBook((prev) => (prev ? { ...prev, likes: resolvedLikes, isLiked: nextState } : prev));

    if (user && chapterId) {
      const currentLikesList = Array.isArray(user.likes) ? [...user.likes] : [];
      const filtered = currentLikesList.filter((l: any) => {
        const id = typeof l === "string" ? l : String(l?._id || l?.$oid || "");
        return id !== String(chapterId);
      });
      const nextLikes = nextState ? [...filtered, chapterId] : filtered;
      updateUser({ likes: nextLikes as any });
    }
  };

 const share = useCallback(async () => {
    triggerTactileHaptic("light");
    const title = book?.title ? `"${book.title}"` : "this audiobook";
    const author = book?.author ? ` by ${book.author}` : "";
    try {
      await Share.share({
        message: `Listen to ${title}${author} on Readapt: https://play.google.com/store/apps`,
      });
    } catch (_) {}
  }, [book?.title, book?.author]);

  const handleCloseSpeedSheet = useCallback(() => setShowSpeedSheet(false), []);
  const handleCloseToc = useCallback(() => setShowToc(false), []);
  const handleCloseDetails = useCallback(() => setShowDetailsPanel(false), []);
  // Real download progress tracking (matching PDF viewer)
  const download = async () => {
    if (isDownloading) return;
    triggerTactileHaptic("light");
    if (!book || !user) return;
    if (!book?.isDownloadable) {
      showToast({ title: "This Chapter is not downloadable" });
      return;
    }
    if (!IS_EARLY_ACCESS_FREE && user?.subscription?.plan < 2) {
      showToast({
        title: "Please upgrade your plan to download this chapter",
      });
      return;
    }
    const isAlreadyDownloaded = await checkIsDownloaded(book._id);
    if (isAlreadyDownloaded) {
      showToast({ title: "This Chapter is already Downloaded" });
      return;
    }
    if (!isConnected) {
      showToast({ title: "Please connect to the Internet." });
      return;
    }

    try {
      setIsDownloading(true);
      setDownloadProgress(0);
      const bookToDownload: IChapter = {
        ...book,
        likes: typeof book.likes === "number" ? book.likes : likesCount,
        comments: typeof book.comments === "number" ? book.comments : commentsCount,
        questions: (questions && questions.length > 0) ? questions : (book.questions || []),
      };
      const uri = await downloadChapter(bookToDownload);
      if (uri) {
        setIsDownloading(false);
        setIsDownloadedRecently(true);
        showToast({ title: "Audio downloaded" });
        if (downloadToastTimerRef.current) clearTimeout(downloadToastTimerRef.current);
        downloadToastTimerRef.current = setTimeout(() => {
          setIsDownloadedRecently(false);
          setDownloadProgress(0);
        }, 1500);
      } else {
        setIsDownloading(false);
        setDownloadProgress(0);
        showToast({ title: "Failed to download audio" });
      }
    } catch (e) {
      setIsDownloading(false);
      setDownloadProgress(0);
      showToast({ title: "Failed to download audio" });
    }
  };

  const likesCount = useMemo(() => {
    const confirmed = getChapterStats(chapterId)?.likes;
    if (book && typeof book.likes === "number") return Math.max(0, book.likes);
    if (book && Array.isArray(book.likes)) return (book.likes as any).length;
    return confirmed ?? 0;
  }, [book?.likes, chapterId]);

  const commentsCount = useMemo(() => {
    const resolved = resolveCommentsCount(book, getChapterStats(chapterId)?.commentsCount ?? 0);
    return resolved;
  }, [book, chapterId]);

  if (!book && !isConnected) {
    return (
      <View
        style={[
          styles.container,
          { paddingTop: 100, alignItems: "center", justifyContent: "center" },
        ]}
      >
        <Offline />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      {/* Q&A COMPLETION REQUIREMENT STICKY TOAST (Dismissible Only Via ✕ Button) */}
      {showQnaNoticeToast && (
        <Reanimated.View
          style={[
            styles.qnaRequirementBanner,
            { bottom: insets.bottom + 16 },
            qnaToastAnimStyle,
          ]}
        >
          <View style={styles.qnaBannerIconWrap}>
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
              <Circle cx="12" cy="12" r="10" stroke="#2dd4bf" strokeWidth={2} />
              <Line x1="12" y1="16" x2="12" y2="12" stroke="#2dd4bf" strokeWidth={2} strokeLinecap="round" />
              <Circle cx="12" cy="8" r="1" fill="#2dd4bf" />
            </Svg>
          </View>
          <Text style={styles.qnaBannerText}>
            Note: This chapter will only be marked as completed once you finish all the questions and answers (Q&A) at the end.
          </Text>
          <TouchableOpacity
            style={styles.qnaBannerCloseBtn}
            onPress={handleDismissQnaToast}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
              <Path d="M18 6L6 18M6 6L18 18" stroke="#94a3b8" strokeWidth={2} strokeLinecap="round" />
            </Svg>
          </TouchableOpacity>
        </Reanimated.View>
      )}

      <ScrollView
        ref={mainScrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={styles.playerContainer}>
          {/* AUDIO COVER CONTAINER */}
          <View style={styles.audioImg}>
            <Pressable
              onPress={() => {
                triggerTactileHaptic("light");
                setShowFullscreen(true);
              }}
              style={styles.coverGestureTarget}
            >
              {book?.cover ? (
                <CachedImage
                  uri={book.cover}
                  label={book?.title || ""}
                  style={styles.coverImage}
                  contentFit="cover"
                  transition={0}
                  priority="high"
                />
              ) : (
                <View style={[styles.coverImage, styles.coverPlaceholder]}>
                  {isLoading && <ActivityIndicator color={colors.accent} />}
                </View>
              )}
            </Pressable>

            {/* TOP BAR: CLEAN FULLSCREEN TRIGGER */}
            <View style={styles.coverTopBar} pointerEvents="box-none">
              <View />
              <Pressable
                style={styles.coverFloatingBtn}
                onPress={() => {
                  triggerTactileHaptic("light");
                  setShowFullscreen(true);
                }}
              >
                <Svg
                  width={18}
                  height={18}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#fff"
                  strokeWidth="2"
                >
                  <Polyline points="15 3 21 3 21 9" />
                  <Polyline points="9 21 3 21 3 15" />
                  <Line x1="21" y1="3" x2="14" y2="10" />
                  <Line x1="3" y1="21" x2="10" y2="14" />
                </Svg>
              </Pressable>
            </View>

          {/* CONTROLS OVERLAY: INDEPENDENT SIBLING */}
            <View
              style={styles.mediaControlsOverlay}
              pointerEvents="box-none"
            >
              <View style={styles.timelineContainer}>
                <SmoothAudioSlider
                  currentTime={isCurrentBookTrack ? currentTimeRef.current : 0}
                  duration={durationSec}
                  onSeek={seekToSec}
                  disabled={!canSeek}
                  active={!showFullscreen}
                  toc={book?.toc}
                  seeking={isAudioSeeking}
                  isBuffering={isAudioBuffering}
                  bufferedSeconds={bufferedAheadSec}
                  onScrubbingChange={lockMainScroll}
                />
              </View>

              <PlaybackButtons
                skipBy={skipBy}
                source={book}
                canSeek={canSeek}
                initialPositionSec={lastSavedPlayRef.current ?? 0}
              />
              {Boolean(audioError) && (
                <Text
                  style={{
                    color: "#fca5a5",
                    fontSize: 11,
                    fontWeight: "600",
                    textAlign: "center",
                    marginTop: 8,
                  }}
                  numberOfLines={1}
                >
                  {audioError}
                </Text>
              )}
            </View>
          </View>

          <View style={styles.bookDetails}>
            <Text style={styles.bookTitle}>{book?.title || "Loading..."}</Text>
            <View style={styles.row}>
              <Text style={styles.bookAuthor}>
                by {book?.author || "Unknown"}
              </Text>
              <View style={styles.divider} />
              <Text style={styles.statItem}>{likesCount} likes</Text>
              <View style={styles.divider} />
              <Text style={styles.statItem}>{commentsCount} comments</Text>
            </View>

            {/* ACTION ROW: LIKE, COMMENT, SHARE, DOWNLOAD, QNA, DETAIL ICON */}
            <ChapterActionBar
              isLiked={isLiked}
              onLike={like}
              onOpenComments={() => {
                triggerTactileHaptic("light");
                setShowComments(true);
              }}
              onShare={share}
              onDownload={download}
              isDownloading={isDownloading}
              downloadProgress={downloadProgress}
              isDownloadedRecently={isDownloadedRecently}
              onOpenDetails={() => {
                triggerTactileHaptic("light");
                setShowDetailsPanel(true);
              }}
              onOpenQna={() => {
                triggerTactileHaptic("light");
                setShowQnaModal(true);
                if ((!questions || questions.length === 0) && !isQnaLoading) {
                  void fetchQuestions();
                }
              }}
              qnaBadgeCount={
                questions && questions.length > 0
                  ? questions.length
                  : getExpectedQnaCount(book || initialData)
              }
            />
          </View>
        </View>

        {!isScreenSettled && relatedStandaloneBooks.length === 0 && !isSeriesContent ? null : isFrameworkSeries ? (
          <FrameworkLevelProgress
            currentChapter={book}
            seriesData={seriesData}
            seriesId={
              typeof effectiveSeries === "object"
                ? effectiveSeries?._id
                : typeof effectiveSeries === "string"
                ? effectiveSeries
                : (route?.params as any)?.seriesId || undefined
            }
            questions={questions || undefined}
            userAnswersMap={userAnswersMap}
            onOpenQna={() => {
              setShowQnaModal(true);
              if ((!questions || questions.length === 0) && !isQnaLoading) {
                void fetchQuestions();
              }
            }}
            onOpenNextLevel={handleOpenNextLevel}
          />
        ) : isSeriesContent ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Next Chapters</Text>
            </View>
            {book && (
              <NextChapter
                book={{
                  ...(book as any),
                  series: effectiveSeries,
                }}
                onOpen={(nextBook: any) => {
                  updateRecentReads();
                  const rawNextId = nextBook?._id || nextBook?.id;
                  if (!rawNextId) return;
                  const nextId = String(rawNextId);
                  const accessCheck = canUserAccessChapter(
                    user,
                    nextBook?.for ?? 0,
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
                  const enrichedNextBook = {
                    ...nextBook,
                    _id: nextId,
                    // Preserve populated series context when queue item carries only an ID
                    series:
                      typeof nextBook?.series === "object" && nextBook?.series
                        ? nextBook.series
                        : (book as any)?.series || nextBook?.series,
                  };
                  if (nextBook?.type === "pdf") {
                    safeNavigate(
                      navigation,
                      "ReadBook",
                      {
                        bookId: nextId,
                        initialBookData: enrichedNextBook,
                      },
                      { replaceIfInReader: true }
                    );
                  } else {
                    navigation.setParams({
                      bookId: nextId,
                      seekTime: undefined,
                      initialBookData: enrichedNextBook,
                    } as any);
                    resetInfo();
                    setBook(enrichedNextBook);
                    // Only call playTrack immediately if a fresh playable URL is already present;
                    // otherwise pause the previous track immediately so old audio never plays under the new chapter.
                    const playableUrl = enrichedNextBook.streamUrl || enrichedNextBook.media || "";
                    if (playableUrl && !isSignedAudioUrlExpired(playableUrl)) {
                      lastAutoStartedBookIdRef.current = nextId;
                      lastHandledSeekKeyRef.current = `${nextId}:auto`;
                      void playTrack({ ...enrichedNextBook, media: playableUrl }, 0);
                    } else {
                      pause();
                    }
                  }
                }}
                viewer="audio"
              />
            )}
          </View>
        ) : showStandaloneRelated ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Related Content</Text>
            </View>
            <View style={styles.relatedGrid}>
              {isRelatedLoading && relatedStandaloneBooks.length === 0 ? (
                <RelatedContentSkelly count={2} />
              ) : (
                relatedStandaloneBooks.map((relBook, idx) => (
                <TouchableOpacity
                  key={relBook._id || idx}
                  style={styles.relatedGridCardWrapper}
                  activeOpacity={0.88}
                  onPress={() => {
                    const accessCheck = canUserAccessChapter(
                      user,
                      relBook?.for ?? 0,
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
                    const relRawId = relBook?._id || relBook?.id;
                    if (!relRawId) return;
                    const nextId = String(relRawId);
                    void updateRecentReads();
                    const isAudio = relBook?.type === "audio";
                    if (isAudio) {
                      navigation.setParams({
                        bookId: nextId,
                        seekTime: undefined,
                        initialBookData: relBook,
                        isFramework: false,
                        seriesType: undefined,
                        seriesId: undefined,
                      } as any);
                      resetInfo();
                      setBook(relBook);
                      const playableUrl = relBook.streamUrl || relBook.media || "";
                      if (playableUrl && !isSignedAudioUrlExpired(playableUrl)) {
                        lastAutoStartedBookIdRef.current = nextId;
                        lastHandledSeekKeyRef.current = `${nextId}:auto`;
                        void playTrack(
                          {
                            ...relBook,
                            _id: nextId,
                            media: playableUrl,
                            ...(relBook.streamUrl ? { streamUrl: relBook.streamUrl } : {}),
                          },
                          0
                        );
                      } else {
                        pause();
                      }
                    } else {
                      safeNavigate(navigation, "ReadBook", {
                        bookId: nextId,
                        initialBookData: relBook,
                      }, { replaceIfInReader: true });
                    }
                  }}
                >
                  <View pointerEvents="none">
                    <ContentCard
                      book={relBook}
                      index={-1}
                      seriesType={"standalone" as any}
                    />
                  </View>
                </TouchableOpacity>
                ))
              )}
            </View>
          </View>
        ) : null}
      </ScrollView>

      <FullscreenAudioOverlay
        isFullscreenMounted={isFullscreenMounted}
        showFullscreen={showFullscreen}
        fullscreenAnim={fullscreenAnim}
        fullscreenAnimStyle={fullscreenAnimStyle}
        flipAnim={flipAnim}
        showLyrics={showLyrics}
        hasOpenedLyrics={hasOpenedLyrics}
        onFlipToCover={flipToCover}
        onCloseFullscreen={() => setShowFullscreen(false)}
        onToggleLyricsFlip={toggleLyricsFlip}
        showToc={showToc}
        onOpenToc={() => setShowToc(true)}
        onCloseToc={handleCloseToc}
        showSpeedSheet={showSpeedSheet}
        onOpenSpeedSheet={() => setShowSpeedSheet(true)}
        onCloseSpeedSheet={handleCloseSpeedSheet}
        book={book}
        isLoading={isLoading}
        isCurrentBookTrack={isCurrentBookTrack}
        currentTimeRef={currentTimeRef}
        durationSec={durationSec}
        canSeek={canSeek}
        seekToSec={seekToSec}
        skipBy={skipBy}
      />

      <ChapterQnaModal
        visible={showQnaModal}
        onClose={() => setShowQnaModal(false)}
        onRequestClose={handleBackAction}
        questions={questions}
        isQnaLoading={isQnaLoading}
        solvedIds={solvedIds}
        userAnswersMap={userAnswersMap}
        onAttempted={(qId, isCorrect, selectedIndex) => {
          setUserAnswersMap((prev) => {
            const updatedMap = {
              ...prev,
              [qId]: {
                selectedIndex: selectedIndex !== undefined ? selectedIndex : 0,
                isCorrect,
              },
            };
            AsyncStorage.setItem(
              `@chapter_qna_answers_${chapterId}`,
              JSON.stringify(updatedMap)
            ).catch(() => {});
            return updatedMap;
          });
          setSolvedIds((prev) => {
            const next = new Set(prev);
            next.add(qId);
            AsyncStorage.setItem(
              `@chapter_solved_qna_${chapterId}`,
              JSON.stringify(Array.from(next))
            ).catch(() => {});
            const allCompleted =
              Array.isArray(questions) &&
              questions.length > 0 &&
              questions.every((q) => q?._id && next.has(String(q._id)));
            if (allCompleted) {
              markChapterQnaCompleted(chapterId);
            }
            return next;
          });
        }}
        onOpenCompletionModal={(reviewOnly) => {
          const targetId = String((book as any)?._id || chapterId || "").trim();
          if (targetId && Array.isArray(questions) && questions.length > 0) {
            let correct = 0;
            questions.forEach((q: any, idx: number) => {
              const qId = String(q?._id ?? idx);
              if (userAnswersMap[qId]?.isCorrect === true) correct++;
            });
            void saveChapterResultLocal(
              (user as any)?._id || (user as any)?.userId,
              targetId,
              questions.length,
              correct
            );
          }
          setCompletionReviewOnly(Boolean(reviewOnly));
          setShowCompletionModal(true);
        }}
        resolvedChapterId={String(
          (book as any)?._id || chapterId || (currentTrack ? getTrackId(currentTrack) : "") || ""
        ).trim()}
        book={book}
        reloadChapter={fetchChapter}
        showQnaComments={showQnaComments}
        onOpenQnaComments={() => setShowQnaComments(true)}
        onCloseQnaComments={() => setShowQnaComments(false)}
        onQnaCommentCountChange={(nextTotal) => {
          const targetId = String((book as any)?._id || chapterId || "").trim();
          updateChapterStats(targetId, { qnaCommentsCount: nextTotal });
          setBook((prev: any) =>
            prev ? { ...prev, qnaCommentsCount: nextTotal } : prev
          );
        }}
      />

      <LevelCompletionModal
        visible={showCompletionModal}
        reviewOnly={completionReviewOnly}
        onClose={() => {
          setShowCompletionModal(false);
          if (!completionReviewOnly) {
            setShowQnaModal(false);
          }
        }}
        onNextLevel={() => {
          setShowCompletionModal(false);
          setShowQnaModal(false);
          if (nextLevelTimerRef.current) clearTimeout(nextLevelTimerRef.current);
          nextLevelTimerRef.current = setTimeout(() => {
            handleOpenNextLevel();
          }, 160);
        }}
        contentType={
          isFrameworkSeries
            ? "framework"
            : (book as any)?.series || seriesData
            ? "series"
            : "standalone"
        }
        levelNumber={currentLevelNum}
        levelTitle={(book as any)?.title || `Level ${currentLevelNum}`}
        nextLevelNumber={currentLevelNum + 1}
        nextLevelTitle={nextLevelTitle}
        hasNextLevel={hasNextLevel}
        questions={questions || []}
        userAnswers={userAnswersMap}
        isAllLevelsCompleted={isAllLevelsCompleted}
        totalLevels={frameworkChapterList.length}
        levelsSummary={levelsSummary}
      />

      {/* CHAPTER DETAILS PANEL (DRAGGABLE SHEET) */}
      <ChapterDetailsPanel
        isOpen={showDetailsPanel}
        onClose={handleCloseDetails}
        book={book}
        durationSec={durationSec}
      />

      <CommentsDrawer
        visible={showComments}
        reload={fetchChapter}
        onClose={() => setShowComments(false)}
        chapterId={String((book as any)?._id || chapterId || (currentTrack ? getTrackId(currentTrack) : "") || "").trim()}
        initialComments={
          Array.isArray(book?.comments) ? (book?.comments as any) : []
        }
        initialTotalCount={commentsCount}
        onCommentCountChange={(nextTotal) => {
          const targetId = String((book as any)?._id || chapterId || "").trim();
          updateChapterStats(targetId, { commentsCount: nextTotal });
          setBook((prev: any) =>
            prev ? { ...prev, commentsCount: nextTotal } : prev
          );
        }}
        isQuestion={false}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgMain, paddingTop: 95 },
  scrollContent: { paddingBottom: 60 },
  playerContainer: { padding: 16, paddingHorizontal: 24, gap: 16 },
  audioImg: {
    width: "100%",
    aspectRatio: 1,
    backgroundColor: "#12121c",
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    position: "relative",
  },
  coverGestureTarget: { width: "100%", height: "100%" },
  fs3DCardStage: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  fs3DCardInner: { width: "100%", height: "100%" },
  card3DGlare: { backgroundColor: "rgba(255, 255, 255, 0.16)" },
  coverImage: { width: "100%", height: "100%", resizeMode: "cover" },
  coverPlaceholder: {
    backgroundColor: "#181424",
    alignItems: "center",
    justifyContent: "center",
  },
  coverTopBar: {
    position: "absolute",
    top: 14,
    left: 14,
    right: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    zIndex: 15,
  },
  coverFloatingBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(5, 5, 10, 0.65)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  mediaControlsOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: "flex-end",
    padding: 20,
    paddingTop: 28,
    backgroundColor: "rgba(9, 12, 14, 0.65)",
    zIndex: 14,
  },
  timelineContainer: { width: "100%", marginBottom: 16 },
  playbackButtonsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    height: 64,
  },
  circleSkipBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.ctlSkipBg,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  mainPlayBtn: {
    width: 158,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.ctlPillBg,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  mainPlayInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
  },
  playRippleCircle: {
    position: "absolute",
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "rgba(13, 19, 19, 0.2)",
  },
  playBtnText: {
    fontWeight: "700",
    fontSize: 16,
    color: colors.ctlPillIcon,
  },
  bookDetails: { marginTop: 4 },
  bookTitle: {
    fontFamily: "Playfair Display",
    fontSize: 22,
    fontWeight: "600",
    color: colors.textWhite,
    marginBottom: 2,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 14 },
  bookAuthor: { fontSize: 13, color: colors.textGray },
  divider: {
    width: 3,
    height: 3,
    backgroundColor: colors.textGray,
    borderRadius: 50,
    opacity: 0.4,
  },
  statItem: { fontSize: 12, fontWeight: "600", color: colors.accent },
  controlStatsBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    marginBottom: 20,
  },
  leftControlsGroup: { flexDirection: "row", alignItems: "center", gap: 18 },
  rightActionsGroup: { flexDirection: "row", alignItems: "center", gap: 14 },
  detailActionBtn: { padding: 4 },
  controlItem: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.06)",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  circularProgressWrapper: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  qnaCountBadge: {
    position: "absolute",
    top: -6,
    right: -10,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    backgroundColor: "#eb4040",
    alignItems: "center",
    justifyContent: "center",
  },
  qnaCountBadgeText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "700",
  },
  section: { marginBottom: 40 },
  sectionHeader: { paddingHorizontal: 24, marginBottom: 16 },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "600",
    textTransform: "uppercase",
    color: "#e5e7eb",
  },
  relatedGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    gap: 12,
  },
  relatedGridCardWrapper: {
    width: "48%",
    marginBottom: 8,
  },

  // FULLSCREEN OVERLAY & FLIP STAGE
  fullscreenOverlayWrapper: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#050614",
    zIndex: 9999,
    elevation: 9999,
  },
  floatingSyncContainer: {
    position: "absolute",
    bottom: 14,
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 50,
    elevation: 50,
  },
  floatingSyncBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F4F6F6",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 24,
    gap: 7,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.45,
    shadowRadius: 10,
    elevation: 10,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.2)",
  },
  floatingSyncText: {
    color: "#0D1313",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  fullscreenOverlay: {
    flex: 1,
    backgroundColor: "#000",
    paddingTop: 80,
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  fsCloseTrigger: {
    position: "absolute",
    top: 50,
    left: 24,
    backgroundColor: colors.surfaceVariant,
    borderRadius: 50,
    padding: 10,
    zIndex: 9999,
  },
  fsTocTrigger: {
    position: "absolute",
    top: 50,
    right: 24,
    backgroundColor: "rgba(5,5,5,0.9)",
    borderRadius: 50,
    padding: 10,
    zIndex: 9999,
  },
  fullscreenCardStage: {
    width: "100%",
    maxWidth: 320,
    aspectRatio: 1,
    marginTop: 50,
    alignSelf: "center",
    position: "relative",
  },
  flipCardFace: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  fullscreenImage: {
    width: "100%",
    height: "100%",
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#100c1c",
  },
  fsCoverImg: { width: "100%", height: "100%", resizeMode: "cover" },

  // LYRICS CARD (FLIPPED BACK)
  lyricsCardBack: {
    backgroundColor: "#100c1c",
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    padding: 18,
    overflow: "hidden",
  },
  lyricsCardHeader: {
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    paddingBottom: 8,
    marginBottom: 8,
  },
  lyricsCardTitle: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.2,
    color: colors.accent,
    textAlign: "center",
  },
  lyricsScroll: { flex: 1 },
  lyricsScrollContent: { paddingHorizontal: 4 },
  lyricsLine: {
    fontSize: 18,
    fontWeight: "600",
    color: "rgba(255,255,255,0.30)",
    lineHeight: 28,
    marginVertical: 10,
    textAlign: "center",
    paddingHorizontal: 8,
  },
  lyricsLineActive: {
    color: "#ffffff",
    fontWeight: "800",
    fontSize: 22,
    lineHeight: 32,
    textShadowColor: "rgba(255, 255, 255, 0.4)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  emptyLyricsContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 45,
    paddingHorizontal: 16,
    gap: 8,
  },
  emptyLyricsTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#ffffff",
  },
  emptyLyricsSub: {
    fontSize: 12,
    color: colors.textGray,
    textAlign: "center",
    lineHeight: 18,
  },

  fullscreenControls: {
    width: "100%",
    marginTop: "auto",
    paddingBottom: 10,
    zIndex: 10,
    elevation: 10,
  },
  fsUtilitiesRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    marginTop: 20,
  },
  speedBtn: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    minWidth: 44,
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  speedBtnText: {
    color: colors.textGray,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  lyricsBtn: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  lyricsBtnActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },

  // TOC DRAWER (PDF VIEWER STYLE)
  tocBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.65)",
    zIndex: 9999,
    elevation: 9999,
  },
  tocSideSheet: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(15,15,18,0.98)",
    paddingHorizontal: 20,
    borderLeftWidth: 1,
    borderLeftColor: "rgba(255,255,255,0.12)",
    zIndex: 10000,
    elevation: 10000,
  },
  tocDragIndicator: {
    width: 4,
    height: 40,
    backgroundColor: "rgba(255,255,255,0.2)",
    borderRadius: 2,
    position: "absolute",
    left: 8,
    top: "45%",
  },
  tocHeader: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 1,
    color: colors.accent,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    marginBottom: 16,
  },
  tocScrollView: { flex: 1 },
  tocChipsList: { gap: 10 },
  tocChipCard: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    borderRadius: 12,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  chipChapterName: {
    fontSize: 13,
    fontWeight: "500",
    color: "#e5e7eb",
    flex: 1,
    marginRight: 8,
  },
  chipDurationIndex: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.accent,
    backgroundColor: "rgba(1,121,111,0.15)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },

  // DETAILS PANEL STYLES (extracted to ChapterDetailsPanel.tsx)
  dragHandle: {
    width: 40,
    height: 5,
    backgroundColor: "rgba(255, 255, 255, 0.25)",
    borderRadius: 10,
    alignSelf: "center",
    position: "absolute",
    top: 10,
  },
  panelHeading: {
    fontSize: 18,
    fontWeight: "700",
    color: "#ffffff",
    textAlign: "center",
    marginTop: 6,
    marginBottom: 8,
  },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginBottom: 16,
  },
  authorLabel: { fontSize: 12, color: colors.textGray },
  authorNameVal: { fontSize: 13, fontWeight: "600", color: colors.accent },
  panelSRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255, 255, 255, 0.08)",
    paddingBottom: 14,
  },
  pItem: { flexDirection: "column", alignItems: "center", gap: 4 },
  pVal: { fontSize: 14, fontWeight: "700", color: "#ffffff" },
  pLabel: {
    fontSize: 10,
    color: colors.textGray,
    textTransform: "uppercase",
  },
  pDivider: {
    width: 1,
    height: 20,
    backgroundColor: "rgba(255, 255, 255, 0.1)",
  },
  descScroll: { maxHeight: 150 },
  descTitle: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.accent,
    textTransform: "uppercase",
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  panelDescription: {
    fontSize: 13,
    lineHeight: 20,
    color: "#d1d5db",
  },

  // SPEED SHEET STYLES WITH NATIVE MD3 SLIDER
  speedBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.65)",
    zIndex: 9999,
    elevation: 9999,
  },
  speedSheetCard: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(18, 18, 24, 0.98)",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 24,
    paddingTop: 24,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.12)",
    zIndex: 10000,
    elevation: 10000,
  },
  speedHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 6,
    marginBottom: 20,
  },
  speedSheetTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#ffffff",
  },
  speedBadge: {
    backgroundColor: "rgba(1, 121, 111, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(1, 121, 111, 0.35)",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  speedBadgeText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.accent,
  },

  // MD3 Slider Styles
  md3Container: {
    alignSelf: "center",
    marginBottom: 20,
  },
  md3TrackWrap: {
    height: 36,
    justifyContent: "center",
    position: "relative",
  },
  md3InactiveTrack: {
    height: 12,
    borderRadius: 6,
    backgroundColor: "rgba(255, 255, 255, 0.14)",
  },
  md3ActiveTrack: {
    position: "absolute",
    left: 0,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.accent,
  },
  md3StopperDot: {
    position: "absolute",
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255, 255, 255, 0.3)",
    top: 16,
  },
  md3StopperDotPassed: {
    backgroundColor: "#ffffff",
  },
  md3Thumb: {
    position: "absolute",
    left: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#ffffff",
    borderWidth: 3,
    borderColor: colors.accent,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 5,
  },
  md3LabelsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 8,
  },
  md3LabelText: {
    fontSize: 11,
    color: colors.textGray,
    fontWeight: "600",
  },
  md3LabelTextActive: {
    color: colors.accent,
    fontWeight: "700",
  },

  speedOptionsGrid: {
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    marginBottom: 20,
  },
  speedOptionPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  speedOptionPillActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  speedOptionText: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.textGray,
  },
  speedOptionTextActive: {
    color: "#ffffff",
    fontWeight: "700",
  },
  speedDoneBtn: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  speedDoneBtnText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "700",
  },

  // QNA MODAL STYLES (PDF VIEWER STYLE)
  qnaHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  segmentedProgressContainer: {
    paddingHorizontal: 20,
    marginBottom: 16,
  },
  progressTextRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  progressTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.textWhite,
  },
  progressCount: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.accent,
  },
  segmentsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginBottom: 10,
  },
  segmentPill: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  progressLegendsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  legendDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  legendText: {
    fontSize: 11,
    color: colors.textGray,
  },
  emptyQnaState: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    gap: 10,
  },
  emptyQnaTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textWhite,
  },
  emptyQnaSub: {
    fontSize: 13,
    color: colors.textGray,
    textAlign: "center",
  },
  qnaRequirementBanner: {
    position: "absolute",
    left: 16,
    right: 16,
    backgroundColor: "#161d2d",
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.35)",
    borderLeftWidth: 4,
    borderLeftColor: "#2dd4bf",
    zIndex: 99999,
    elevation: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
  },
  qnaBannerIconWrap: {
    marginRight: 10,
  },
  qnaBannerText: {
    flex: 1,
    color: "#ffffff",
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: "500",
  },
  qnaBannerCloseBtn: {
    padding: 4,
    marginLeft: 8,
  },
});

export default AudioPlayerScreen;