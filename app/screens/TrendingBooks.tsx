import React, { useEffect, useState, useCallback, memo, useRef, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  useWindowDimensions,
  ActivityIndicator,
  FlatList,
  Animated,
  ScrollView,
  Platform,
  RefreshControl,
  DeviceEventEmitter,
  TouchableOpacity,
} from "react-native";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import AsyncStorage from "@react-native-async-storage/async-storage";

import * as Network from "expo-network";
import axios from "axios";

import CachedImage, { isRenderableUrl } from "../../components/props/CachedImage";
import pallete from "../../lib/Colors";
import { publicApi } from "../../lib/api";
import { fetchFeedShared, invalidateFeedCache } from "../../lib/feedClient";
import useAuth from "../../hooks/useAuth";
import { safeNavigate } from "../../lib/safeNav";
import { useUser } from "../../hooks/useUser";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { useToast } from "../../hooks/useToast";
import { checkAndOpenSeriesGateIfBlocked } from "../../lib/seriesAccessGuard";
import { LikeManager } from "../../lib/likeManager";
import { getChapterStats, resolveCommentsCount } from "../../lib/chapterStats";

// Unified Matte Dark Tokens
const GUTTER = 18;
const SURFACE_BG = pallete.bgmain;
const SURFACE_CARD = "#131722";
const SURFACE_CARD_PRESSED = "#191f2e";
const SURFACE_INSET = "#0f131d";
const SURFACE_SUBTLE = "rgba(255, 255, 255, 0.05)";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const ACCENT = "#00D2B4";

// Exact geometry constants for 0-lag FlatList virtualization
const CARD_HEIGHT = 96;
const ITEM_SEPARATOR_HEIGHT = 12;
const LIST_PADDING_TOP = 6;

const FEED_SWR_MS = 60_000;
const TRENDING_CACHE_KEY = "cached_trending_data";
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_REFRESH_SPINNER_MS = 13_500;

// --- Clean Memoized SVG Icons ---
const BackIcon = memo(() => (
  <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
    <Path
      d="M19 12H5M5 12L12 19M5 12L12 5"
      stroke="#ffffff"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const HeartIcon = memo(() => (
  <Svg
    width={14}
    height={14}
    viewBox="0 0 24 24"
    fill="none"
    stroke={ACCENT}
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
  </Svg>
));

const ChatIcon = memo(() => (
  <Svg
    width={14}
    height={14}
    viewBox="0 0 24 24"
    fill="none"
    stroke="#94a3b8"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
  </Svg>
));

const UsersIcon = memo(() => (
  <Svg
    width={14}
    height={14}
    viewBox="0 0 24 24"
    fill="none"
    stroke={ACCENT}
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
    <Path d="M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" />
    <Path d="M23 21v-2a4 4 0 0 0-3-3.87" />
    <Path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </Svg>
));

const getSeriesJoinedCount = (s: any): number => {
  const arrLen = Array.isArray(s?.joinedBy)
    ? s.joinedBy.length
    : Array.isArray(s?.usersJoined)
      ? s.usersJoined.length
      : 0;
  const numCount =
    typeof s?.joinedCount === "number" && Number.isFinite(s.joinedCount)
      ? Math.max(0, s.joinedCount)
      : typeof s?.joinedBy === "number" && Number.isFinite(s.joinedBy)
        ? Math.max(0, s.joinedBy)
        : 0;
  return Math.max(numCount, arrLen);
};

const getSeriesChapterCount = (s: any): number => {
  if (typeof s?.chapterCount === "number" && Number.isFinite(s.chapterCount)) {
    return Math.max(0, s.chapterCount);
  }
  if (Array.isArray(s?.chapters)) {
    return s.chapters.filter(
      (ch: any) => ch?.contentModel === "Chapter" || (!ch?.contentModel && ch?.content)
    ).length;
  }
  const ep = Number(s?.episodes);
  return Number.isFinite(ep) && ep > 0 ? ep : 0;
};

const getBookCategoryLabel = (item: any): string => {
  if (typeof item?.category === "object" && item.category?.name) {
    return String(item.category.name).trim();
  }
  if (typeof item?.categoryName === "string" && item.categoryName.trim()) {
    return item.categoryName.trim();
  }
  if (Array.isArray(item?.categories) && item.categories.length > 0) {
    const names = item.categories
      .map((c: any) => (typeof c === "string" ? c : c?.name))
      .filter(Boolean);
    if (names.length > 0) return names.join("  •  ");
  }
  return item?.type === "audio" ? "Audio" : "Book";
};

const normalizeCount = (val: any): number => {
  if (Array.isArray(val)) return val.length;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const formatCompactNumber = (number: number) => {
  const safe = Number.isFinite(number) && number > 0 ? number : 0;
  if (safe < 1000) return safe.toString();
  if (safe < 1_000_000) return (safe / 1000).toFixed(1) + "K";
  return (safe / 1_000_000).toFixed(1) + "M";
};

const getOptimizedThumb = (url?: string, w = 180, h = 240) => {
  if (!url)
    return "https://images.unsplash.com/photo-1544947950-fa07a98d237f?auto=format&fit=crop&w=200&q=80";
  if (url.includes("unsplash.com")) {
    return `${url.split("?")[0]}?auto=format&fit=crop&w=${w}&h=${h}&q=80`;
  }
  return url;
};

const getRankColor = (rank: number) => {
  switch (rank) {
    case 1:
      return "rgba(0, 210, 180, 0.24)";
    case 2:
      return "rgba(0, 210, 180, 0.15)";
    case 3:
      return "rgba(0, 210, 180, 0.08)";
    default:
      return SURFACE_INSET;
  }
};
const getRankTextColor = (rank: number) => (rank <= 3 ? ACCENT : "#64748b");

const ListSeparator = memo(() => <View style={styles.separator} />);

// --- Memoized Book Card ---
interface BookCardProps {
  item: any;
  rank: number;
  onPress: (id: string, type?: string, item?: any) => void;
}

const BookCard = memo(({ item, rank, onPress }: BookCardProps) => {
  const likesCount = normalizeCount(item.likes);
  const commentsCount = resolveCommentsCount(item, 0);
  const categoryLabel = getBookCategoryLabel(item);

  const handlePress = useCallback(() => {
    if (!item?._id) return;
    onPress(String(item._id), item?.type, item);
  }, [item, onPress]);

  return (
    <Pressable
      style={({ pressed }) => [
        styles.cardContainer,
        pressed && Platform.OS === "ios" && styles.cardPressed,
      ]}
      android_ripple={{ color: "rgba(0, 210, 180, 0.1)", foreground: true }}
      onPress={handlePress}
    >
      <View style={[styles.rankBlock, { backgroundColor: getRankColor(rank) }]}>
        <Text
          style={[styles.rankBlockText, { color: getRankTextColor(rank) }]}
          maxFontSizeMultiplier={1.15}
        >
          {rank}
        </Text>
      </View>

      <View style={styles.cardContent}>
        <View style={styles.bookCoverWrapper}>
          <CachedImage
            uri={
              isRenderableUrl(item.cover)
                ? getOptimizedThumb(item.cover, 120, 160)
                : null
            }
            label={item.title}
            style={styles.coverImage}
            letterSize={34}
          />
        </View>

        <View style={styles.infoContainer}>
          <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={1.15}>
            {item.title}
          </Text>
          <Text style={styles.author} numberOfLines={1} maxFontSizeMultiplier={1.15}>
            {item.author || "READAPT"}
          </Text>
          <Text style={styles.tagText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
            {categoryLabel}
          </Text>
        </View>

        <View style={styles.rightSectionStacked}>
          <View style={styles.statBadge}>
            <HeartIcon />
            <Text style={styles.statText} maxFontSizeMultiplier={1.15}>
              {formatCompactNumber(likesCount)}
            </Text>
          </View>
          <View style={styles.statBadgeMuted}>
            <ChatIcon />
            <Text style={styles.statTextMuted} maxFontSizeMultiplier={1.15}>
              {formatCompactNumber(commentsCount)}
            </Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
});

// --- Memoized Series Card ---
interface SeriesCardProps {
  item: any;
  rank: number;
  onPress: (id: string) => void;
}

const SeriesCard = memo(({ item, rank, onPress }: SeriesCardProps) => {
  const isFramework = String(item.type || "").toLowerCase() === "framework";
  const count = getSeriesChapterCount(item);
  const unitLabel = isFramework
    ? count === 1
      ? "Level"
      : "Levels"
    : count === 1
      ? "Chapter"
      : "Chapters";
  const joinedCount = getSeriesJoinedCount(item);

  const handlePress = useCallback(() => {
    if (!item?._id) return;
    onPress(String(item._id));
  }, [item?._id, onPress]);

  return (
    <Pressable
      style={({ pressed }) => [
        styles.cardContainer,
        pressed && Platform.OS === "ios" && styles.cardPressed,
      ]}
      android_ripple={{ color: "rgba(0, 210, 180, 0.1)", foreground: true }}
      onPress={handlePress}
    >
      <View style={[styles.rankBlock, { backgroundColor: getRankColor(rank) }]}>
        <Text
          style={[styles.rankBlockText, { color: getRankTextColor(rank) }]}
          maxFontSizeMultiplier={1.15}
        >
          {rank}
        </Text>
      </View>

      <View style={styles.cardContent}>
        <View style={styles.seriesCoverWrapper}>
          <CachedImage
            uri={
              isRenderableUrl(item.cover)
                ? getOptimizedThumb(item.cover, 160, 120)
                : null
            }
            label={item.title}
            style={styles.coverImage}
            letterSize={24}
          />
          {isFramework && (
            <View style={styles.frameworkBadge}>
              <Text style={styles.frameworkBadgeText} maxFontSizeMultiplier={1.1}>
                FRAMEWORK
              </Text>
            </View>
          )}
        </View>

        <View style={styles.infoContainer}>
          <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={1.15}>
            {item.title}
          </Text>
          <Text style={styles.author} numberOfLines={1} maxFontSizeMultiplier={1.15}>
            {item.author || "READAPT"}
          </Text>
          <Text style={styles.tagText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
            {count} {unitLabel}
          </Text>
        </View>

        <View style={styles.rightSectionCentered}>
          <View style={styles.joinedPill}>
            <UsersIcon />
            <Text style={styles.joinedText} maxFontSizeMultiplier={1.15}>
              {formatCompactNumber(joinedCount)} Joined
            </Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
});

const EmptyListState = memo(
  ({
    fetchError,
    onRetry,
  }: {
    fetchError: "offline" | "error" | null;
    onRetry: () => void;
  }) => (
    <View style={styles.emptyContainer}>
      <Text style={styles.emptyTitle}>
        {fetchError === "offline"
          ? "You're Offline"
          : fetchError === "error"
            ? "Couldn't Load Trending"
            : "Not Available Yet"}
      </Text>
      <Text style={styles.emptyText}>
        {fetchError === "offline"
          ? "Connect to the internet to explore trending chapters and series."
          : fetchError === "error"
            ? "Something went wrong while fetching trending content."
            : "Not enough engagements yet."}
      </Text>
      {fetchError ? (
        <TouchableOpacity
          style={styles.retryBtn}
          activeOpacity={0.82}
          onPress={onRetry}
        >
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  )
);

export default function TrendingBooks() {
  const { width } = useWindowDimensions();
  const tabWidth = (width - GUTTER * 2) / 2;
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { accessToken } = useAuth();
  const { user } = useUser();
  const { isConnected } = useNetworkStatus();
  const { showToast } = useToast();

  const [data, setData] = useState<{ books: any[]; series: any[] }>({
    books: [],
    series: [],
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<"offline" | "error" | null>(null);
  const [activeTab, setActiveTab] = useState<0 | 1>(0);

  const isMountedRef = useRef(true);
  const isConnectedRef = useRef(isConnected);
  isConnectedRef.current = isConnected;
  const hasHydratedDiskRef = useRef(false);
  const hasDataRef = useRef(false);
  const lastFetchedAtRef = useRef(0);
  const isFetchingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastNavTapRef = useRef(0);
  const activeTabRef = useRef<0 | 1>(0);
  const booksListRef = useRef<FlatList>(null);
  const seriesListRef = useRef<FlatList>(null);

  const likedIdsSet = useMemo(
    () => new Set(((user as any)?.likes || []).map((id: any) => String(id?._id || id))),
    [(user as any)?.likes]
  );
  const likedIdsSetRef = useRef(likedIdsSet);
  likedIdsSetRef.current = likedIdsSet;

  // 100% Native-Driver Tab Bar & Pager Animations
  const scrollX = useRef(new Animated.Value(0)).current;
  const pagerRef = useRef<ScrollView>(null);

  const onPagerScroll = useRef(
    Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
      useNativeDriver: true,
    })
  ).current;

  const onPagerMomentumEnd = useCallback(
    (e: any) => {
      const offsetX = e?.nativeEvent?.contentOffset?.x ?? 0;
      const nextIndex: 0 | 1 = Math.round(offsetX / Math.max(width, 1)) >= 1 ? 1 : 0;
      activeTabRef.current = nextIndex;
      setActiveTab(nextIndex);
    },
    [width]
  );

  const switchTab = useCallback(
    (index: 0 | 1) => {
      if (activeTabRef.current === index) {
        const listRef = index === 0 ? booksListRef : seriesListRef;
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
        return;
      }
      activeTabRef.current = index;
      setActiveTab(index);
      pagerRef.current?.scrollTo({ x: index * width, y: 0, animated: true });
    },
    [width]
  );

  useEffect(() => {
    pagerRef.current?.scrollTo({
      x: activeTabRef.current * width,
      y: 0,
      animated: false,
    });
  }, [width]);

  const {
    indicatorTranslateX,
    chaptersActiveOpacity,
    chaptersInactiveOpacity,
    seriesActiveOpacity,
    seriesInactiveOpacity,
  } = useMemo(() => {
    const safeWidth = Math.max(width, 1);
    return {
      indicatorTranslateX: scrollX.interpolate({
        inputRange: [0, safeWidth],
        outputRange: [0, tabWidth],
        extrapolate: "clamp",
      }),
      chaptersActiveOpacity: scrollX.interpolate({
        inputRange: [0, safeWidth],
        outputRange: [1, 0],
        extrapolate: "clamp",
      }),
      chaptersInactiveOpacity: scrollX.interpolate({
        inputRange: [0, safeWidth],
        outputRange: [0, 1],
        extrapolate: "clamp",
      }),
      seriesActiveOpacity: scrollX.interpolate({
        inputRange: [0, safeWidth],
        outputRange: [0, 1],
        extrapolate: "clamp",
      }),
      seriesInactiveOpacity: scrollX.interpolate({
        inputRange: [0, safeWidth],
        outputRange: [1, 0],
        extrapolate: "clamp",
      }),
    };
  }, [scrollX, width, tabWidth]);

  const stopRefreshSpinner = useCallback(() => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    if (isMountedRef.current) setRefreshing(false);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortControllerRef.current?.abort();
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, []);

  // Strict standalone book filter
  const isStrictlyStandalone = useCallback(
    (item: any, seriesChapterIdsSet: Set<string>): boolean => {
      if (!item || !item._id) return false;
      const idStr = String(item._id);
      if (seriesChapterIdsSet.has(idStr)) return false;
      if (Array.isArray(item.chapters) && item.chapters.length > 0) return false;
      if (item.contentModel && item.contentModel !== "Chapter") return false;
      if (item.series) {
        if (
          typeof item.series === "string" &&
          item.series.trim() !== "" &&
          item.series !== "null" &&
          item.series !== "undefined"
        ) {
          return false;
        }
        if (typeof item.series === "object") {
          if (item.series._id) return false;
          if (Object.keys(item.series).length > 0) return false;
        }
      }
      if (item.seriesId && String(item.seriesId).trim() !== "") return false;
      if (item.parentSeries && String(item.parentSeries).trim() !== "") return false;
      if (item.isSeriesContent || item.isSeriesChapter || item.isSeries) return false;
      if (item.type === "series") return false;
      return true;
    },
    []
  );

  const processPayload = useCallback(
    (payload: any) => {
      if (!payload || !isMountedRef.current) return;

      const rawSeries = payload.series || [];
      const validSeries = rawSeries.filter((s: any) => getSeriesJoinedCount(s) > 0);

      const topSeries = [...validSeries]
        .sort((a, b) => {
          const joinedDiff = getSeriesJoinedCount(b) - getSeriesJoinedCount(a);
          if (joinedDiff !== 0) return joinedDiff;
          return getSeriesChapterCount(b) - getSeriesChapterCount(a);
        })
        .slice(0, 15);

      let topBooks: any[] = [];
      if (payload.trending) {
        const seriesChapterIdsSet = new Set<string>();
        rawSeries.forEach((s: any) => {
          if (Array.isArray(s.chapters)) {
            s.chapters.forEach((ch: any) => {
              const chId = ch?.content?._id || ch?.content || ch?._id;
              if (chId) seriesChapterIdsSet.add(String(chId));
            });
          }
        });

        const strictStandalone = payload.trending
          .filter((item: any) => isStrictlyStandalone(item, seriesChapterIdsSet))
          .map((item: any) => {
            const idStr = String(item._id);
            const cachedStats = getChapterStats(idStr);
            const cachedLike = LikeManager.get(idStr);
            const resolvedLikes =
              cachedLike !== undefined
                ? cachedLike.count
                : typeof cachedStats?.likes === "number"
                  ? cachedStats.likes
                  : normalizeCount(item.likes);
            const resolvedComments =
              typeof cachedStats?.commentsCount === "number"
                ? cachedStats.commentsCount
                : resolveCommentsCount(item, 0);
            const resolvedLiked =
              cachedLike !== undefined
                ? cachedLike.liked
                : typeof cachedStats?.liked === "boolean"
                  ? cachedStats.liked
                  : likedIdsSetRef.current.has(idStr);

            return {
              ...item,
              likes: resolvedLikes,
              commentsCount: resolvedComments,
              comments: resolvedComments,
              isLiked: resolvedLiked,
            };
          });

        const validBooks = strictStandalone.filter((b: any) => {
          const likes = normalizeCount(b.likes);
          const comments = resolveCommentsCount(b, 0);
          return likes + comments > 0;
        });

        let booksCandidate = validBooks;
        if (booksCandidate.length < 5) {
          const remainingStandalone = strictStandalone.filter(
            (b: any) =>
              !booksCandidate.some((c: any) => String(c._id) === String(b._id))
          );
          booksCandidate = [...booksCandidate, ...remainingStandalone];
        }

        topBooks = booksCandidate
          .sort((a: any, b: any) => {
            const likeDiff = normalizeCount(b.likes) - normalizeCount(a.likes);
            if (likeDiff !== 0) return likeDiff;
            const commentDiff =
              resolveCommentsCount(b, 0) - resolveCommentsCount(a, 0);
            if (commentDiff !== 0) return commentDiff;
            const aTime = a?.updatedAt ? new Date(a.updatedAt).getTime() : 0;
            const bTime = b?.updatedAt ? new Date(b.updatedAt).getTime() : 0;
            return bTime - aTime;
          })
          .slice(0, 15);
      }

      hasDataRef.current = topBooks.length > 0 || topSeries.length > 0;
      setData({ books: topBooks, series: topSeries });
      setFetchError(null);
      setLoading(false);
    },
    [isStrictlyStandalone]
  );

  const syncLocalBookStats = useCallback(() => {
    setData((prev) => {
      if (!prev.books.length) return prev;
      let changed = false;
      const nextBooks = prev.books.map((b: any) => {
        const idStr = String(b?._id || b?.id || "");
        if (!idStr) return b;
        const cachedLike = LikeManager.get(idStr);
        const cachedStats = getChapterStats(idStr);
        const nextLikes =
          cachedLike !== undefined
            ? cachedLike.count
            : typeof cachedStats?.likes === "number"
              ? cachedStats.likes
              : normalizeCount(b.likes);
        const nextComments =
          typeof cachedStats?.commentsCount === "number"
            ? cachedStats.commentsCount
            : resolveCommentsCount(b, 0);
        const nextLiked =
          cachedLike !== undefined
            ? cachedLike.liked
            : typeof cachedStats?.liked === "boolean"
              ? cachedStats.liked
              : Boolean(b.isLiked || likedIdsSetRef.current.has(idStr));

        if (
          nextLikes !== normalizeCount(b.likes) ||
          nextComments !== resolveCommentsCount(b, 0) ||
          nextLiked !== Boolean(b.isLiked)
        ) {
          changed = true;
          return {
            ...b,
            likes: nextLikes,
            commentsCount: nextComments,
            comments: nextComments,
            isLiked: nextLiked,
          };
        }
        return b;
      });
      return changed ? { ...prev, books: nextBooks } : prev;
    });
  }, []);

  const fetchTrendingData = useCallback(
    async (force = false, isPull = false) => {
      if (isFetchingRef.current && !isPull) return;

      // Hydrate disk cache once on cold mount (prefer compact /trending cache, fallback to legacy feed cache)
      if (!hasHydratedDiskRef.current) {
        hasHydratedDiskRef.current = true;
        try {
          const rawCache =
            (await AsyncStorage.getItem(TRENDING_CACHE_KEY)) ||
            (await AsyncStorage.getItem("cached_feed_data"));
          if (rawCache && isMountedRef.current) {
            processPayload(JSON.parse(rawCache));
          }
        } catch {}
      }

      // 60s SWR cooldown for non-forced focus re-entries (protects free-tier DB)
      if (!force && Date.now() - lastFetchedAtRef.current < FEED_SWR_MS && hasDataRef.current) {
        syncLocalBookStats();
        if (isMountedRef.current) setLoading(false);
        return;
      }

      // Verify actual network state directly to avoid cold-mount initial isConnected=true race
      let online = isConnectedRef.current;
      try {
        const netState = await Network.getNetworkStateAsync();
        online = Boolean(netState.isConnected && netState.isInternetReachable !== false);
      } catch {}

      if (!online) {
        stopRefreshSpinner();
        if (isMountedRef.current) {
          setLoading(false);
          if (!hasDataRef.current) setFetchError("offline");
          if (isPull) showToast({ title: "You're offline. Showing saved data." });
        }
        return;
      }

      // Abort any overlapping fetch so concurrent requests never pile up
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      isFetchingRef.current = true;
      if (isPull) {
        setRefreshing(true);
        if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = setTimeout(() => {
          stopRefreshSpinner();
        }, MAX_REFRESH_SPINNER_MS);
      } else if (!hasDataRef.current) {
        setLoading(true);
      }

      try {
        let payload: any = null;
        try {
          // Public unauthenticated CDN-cached endpoint (/api/trending): zero User DB lookup, <15KB
          const res = await publicApi.get("/trending", {
            timeout: REQUEST_TIMEOUT_MS,
            signal: controller.signal,
          });
          payload = res?.data?.data ?? res?.data;
        } catch (trendingErr: any) {
          if (controller.signal.aborted || axios.isCancel(trendingErr)) {
            throw trendingErr;
          }
          // Backwards-compatible fallback if /api/trending is not yet deployed on backend
          if (trendingErr?.response?.status === 404) {
            payload = await fetchFeedShared({
              accessToken,
              force: true,
              timeoutMs: REQUEST_TIMEOUT_MS,
            });
          } else {
            throw trendingErr;
          }
        }

        if (controller.signal.aborted || !isMountedRef.current) return;

        if (payload) {
          lastFetchedAtRef.current = Date.now();
          processPayload(payload);
          const compactCache = {
            trending: Array.isArray(payload.trending) ? payload.trending : [],
            series: Array.isArray(payload.series) ? payload.series : [],
          };
          AsyncStorage.setItem(TRENDING_CACHE_KEY, JSON.stringify(compactCache)).catch(() => {});
        } else {
          if (!hasDataRef.current) setFetchError("error");
          if (isPull) showToast({ title: "Couldn't refresh trending. Please try again." });
        }
      } catch (error: any) {
        if (
          controller.signal.aborted ||
          axios.isCancel(error) ||
          error?.code === "ERR_CANCELED" ||
          !isMountedRef.current
        ) {
          return;
        }
        const isNetworkDrop =
          !isConnectedRef.current ||
          error?.message === "Network Error" ||
          error?.code === "ERR_NETWORK";
        console.warn("Top trending sync notice:", error?.message || "Network request failed");
        if (!hasDataRef.current) {
          setFetchError(isNetworkDrop ? "offline" : "error");
        }
        if (isPull) {
          showToast({
            title: isNetworkDrop
              ? "You're offline. Showing saved data."
              : "Couldn't refresh trending. Try again.",
          });
        }
      } finally {
        if (abortControllerRef.current === controller) {
          isFetchingRef.current = false;
          if (isMountedRef.current) setLoading(false);
          stopRefreshSpinner();
        }
      }
    },
    [accessToken, processPayload, showToast, stopRefreshSpinner, syncLocalBookStats]
  );

  useFocusEffect(
    useCallback(() => {
      syncLocalBookStats();
      void fetchTrendingData(false, false);
      // Dismiss Android SwipeRefreshLayout on screen blur so it never freezes stuck
      return () => {
        stopRefreshSpinner();
      };
    }, [fetchTrendingData, stopRefreshSpinner, syncLocalBookStats])
  );

  // Auto-recover if user was offline on mount and regains connectivity
  useEffect(() => {
    if (isConnected && fetchError === "offline" && !hasDataRef.current) {
      void fetchTrendingData(true, false);
    }
  }, [isConnected, fetchError, fetchTrendingData]);

  // Keep local liked state aligned if user profile finishes hydrating after mount
  useEffect(() => {
    syncLocalBookStats();
  }, [likedIdsSet, syncLocalBookStats]);

  // Real-time optimistic like, comment stats, and series membership sync
  useEffect(() => {
    const likeSub = DeviceEventEmitter.addListener(
      "like-updated",
      ({ chapterId, liked, count }: any) => {
        if (!chapterId) return;
        setData((prev) => {
          let changed = false;
          const newBooks = prev.books.map((b: any) => {
            if (String(b._id || b.id) === String(chapterId)) {
              changed = true;
              const currentCount = normalizeCount(b.likes);
              const nextLikes =
                typeof count === "number"
                  ? Math.max(0, count)
                  : Math.max(0, currentCount + (liked ? 1 : -1));
              return {
                ...b,
                likes: nextLikes,
                isLiked: liked,
              };
            }
            return b;
          });
          return changed ? { ...prev, books: newBooks } : prev;
        });
      }
    );

    const statsSub = DeviceEventEmitter.addListener(
      "chapter-stats-updated",
      (event: any) => {
        const chapterId = event?.chapterId;
        if (!chapterId) return;
        setData((prev) => {
          let changed = false;
          const newBooks = prev.books.map((b: any) => {
            if (String(b._id || b.id) === String(chapterId)) {
              changed = true;
              const nextComments =
                typeof event.commentsCount === "number"
                  ? Math.max(0, event.commentsCount)
                  : resolveCommentsCount(b, 0);
              const nextLikes =
                typeof event.likes === "number"
                  ? Math.max(0, event.likes)
                  : normalizeCount(b.likes);
              const nextLiked =
                typeof event.liked === "boolean" ? event.liked : Boolean(b.isLiked);
              return {
                ...b,
                likes: nextLikes,
                commentsCount: nextComments,
                comments: nextComments,
                isLiked: nextLiked,
              };
            }
            return b;
          });
          return changed ? { ...prev, books: newBooks } : prev;
        });
      }
    );

    const invalidateSeriesFeed = () => {
      lastFetchedAtRef.current = 0;
      invalidateFeedCache();
    };
    const joinSub = DeviceEventEmitter.addListener("SERIES_JOINED", invalidateSeriesFeed);
    const exitSub = DeviceEventEmitter.addListener("SERIES_EXITED", invalidateSeriesFeed);

    return () => {
      likeSub.remove();
      statsSub.remove();
      joinSub.remove();
      exitSub.remove();
    };
  }, []);

  const onRefresh = useCallback(() => {
    void fetchTrendingData(true, true);
  }, [fetchTrendingData]);

  const handleRetry = useCallback(() => {
    setFetchError(null);
    void fetchTrendingData(true, false);
  }, [fetchTrendingData]);

  const handleBookPress = useCallback(
    (bookId: string, type?: string, item?: any) => {
      const now = Date.now();
      if (now - lastNavTapRef.current < 450 || !bookId) return;
      lastNavTapRef.current = now;
      if (item && checkAndOpenSeriesGateIfBlocked(item, user?.joinedSeries)) {
        return;
      }
      safeNavigate(navigation, type === "audio" ? "AudioRdr" : "ReadBook", {
        bookId,
        ...(item ? { initialBookData: item } : {}),
      });
    },
    [navigation, user?.joinedSeries]
  );

  const handleSeriesPress = useCallback(
    (seriesId: string) => {
      const now = Date.now();
      if (now - lastNavTapRef.current < 450 || !seriesId) return;
      lastNavTapRef.current = now;
      safeNavigate(navigation, "SeriesOverview", { seriesId });
    },
    [navigation]
  );

  const renderBookItem = useCallback(
    ({ item, index }: { item: any; index: number }) => (
      <BookCard item={item} rank={index + 1} onPress={handleBookPress} />
    ),
    [handleBookPress]
  );

  const renderSeriesItem = useCallback(
    ({ item, index }: { item: any; index: number }) => (
      <SeriesCard item={item} rank={index + 1} onPress={handleSeriesPress} />
    ),
    [handleSeriesPress]
  );

  const getItemLayout = useCallback(
    (_: any, index: number) => ({
      length: CARD_HEIGHT,
      offset: LIST_PADDING_TOP + (CARD_HEIGHT + ITEM_SEPARATOR_HEIGHT) * index,
      index,
    }),
    []
  );

  const keyExtractor = useCallback(
    (item: any, index: number) => (item?._id ? `tb-${item._id}` : `idx-${index}`),
    []
  );

  const listBottomPadding = Math.max(insets.bottom + 28, 40);

  return (
    <View style={styles.container}>
      {/* HEADER */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top + 12, 34) }]}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.7 }]}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          android_ripple={{ color: "rgba(255,255,255,0.1)", borderless: true, radius: 20 }}
        >
          <BackIcon />
        </Pressable>

        <View style={styles.headerTextWrap}>
          <Text style={styles.headerTitle} maxFontSizeMultiplier={1.15}>
            Trending Now
          </Text>
          <Text style={styles.headerSubTitle} maxFontSizeMultiplier={1.15}>
            Explore the most loved content
          </Text>
        </View>

        <View style={{ width: 38 }} />
      </View>

      {/* 100% NATIVE-DRIVEN TAB BAR */}
      <View style={styles.filterContainer} accessibilityRole="tablist">
        <Animated.View
          style={[
            styles.activeTabIndicator,
            {
              width: tabWidth,
              transform: [{ translateX: indicatorTranslateX }],
            },
          ]}
        />

        <Pressable
          style={styles.filterTab}
          onPress={() => switchTab(0)}
          accessibilityRole="tab"
          accessibilityLabel="Trending Chapters"
          accessibilityState={{ selected: activeTab === 0 }}
        >
          <View style={styles.tabTextWrapper}>
            <Animated.Text
              style={[styles.filterTextActive, { opacity: chaptersActiveOpacity }]}
              maxFontSizeMultiplier={1.15}
            >
              Chapters
            </Animated.Text>
            <Animated.Text
              style={[styles.filterTextInactive, { opacity: chaptersInactiveOpacity }]}
              maxFontSizeMultiplier={1.15}
            >
              Chapters
            </Animated.Text>
          </View>
        </Pressable>

        <Pressable
          style={styles.filterTab}
          onPress={() => switchTab(1)}
          accessibilityRole="tab"
          accessibilityLabel="Trending Series"
          accessibilityState={{ selected: activeTab === 1 }}
        >
          <View style={styles.tabTextWrapper}>
            <Animated.Text
              style={[styles.filterTextActive, { opacity: seriesActiveOpacity }]}
              maxFontSizeMultiplier={1.15}
            >
              Series
            </Animated.Text>
            <Animated.Text
              style={[styles.filterTextInactive, { opacity: seriesInactiveOpacity }]}
              maxFontSizeMultiplier={1.15}
            >
              Series
            </Animated.Text>
          </View>
        </Pressable>
      </View>

      {/* HORIZONTAL PAGER DRIVEN ON NATIVE THREAD */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={ACCENT} />
        </View>
      ) : (
        <Animated.ScrollView
          ref={pagerRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          bounces={false}
          overScrollMode="never"
          decelerationRate="fast"
          scrollEventThrottle={16}
          directionalLockEnabled={true}
          onScroll={onPagerScroll}
          onMomentumScrollEnd={onPagerMomentumEnd}
          style={{ flex: 1 }}
        >
          {/* PAGE 1: CHAPTERS / BOOKS */}
          <View style={{ width }}>
            <FlatList
              ref={booksListRef}
              data={data.books}
              keyExtractor={keyExtractor}
              renderItem={renderBookItem}
              getItemLayout={getItemLayout}
              ItemSeparatorComponent={ListSeparator}
              contentContainerStyle={[
                styles.listContent,
                { paddingBottom: listBottomPadding },
                data.books.length === 0 && styles.emptyListGrow,
              ]}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
              ListEmptyComponent={
                <EmptyListState fetchError={fetchError} onRetry={handleRetry} />
              }
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor={ACCENT}
                  colors={[ACCENT]}
                  progressBackgroundColor={SURFACE_CARD}
                />
              }
              initialNumToRender={6}
              maxToRenderPerBatch={4}
              windowSize={5}
              updateCellsBatchingPeriod={30}
              nestedScrollEnabled={true}
              removeClippedSubviews={Platform.OS === "ios"}
            />
          </View>

          {/* PAGE 2: SERIES */}
          <View style={{ width }}>
            <FlatList
              ref={seriesListRef}
              data={data.series}
              keyExtractor={keyExtractor}
              renderItem={renderSeriesItem}
              getItemLayout={getItemLayout}
              ItemSeparatorComponent={ListSeparator}
              contentContainerStyle={[
                styles.listContent,
                { paddingBottom: listBottomPadding },
                data.series.length === 0 && styles.emptyListGrow,
              ]}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
              ListEmptyComponent={
                <EmptyListState fetchError={fetchError} onRetry={handleRetry} />
              }
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor={ACCENT}
                  colors={[ACCENT]}
                  progressBackgroundColor={SURFACE_CARD}
                />
              }
              initialNumToRender={6}
              maxToRenderPerBatch={4}
              windowSize={5}
              updateCellsBatchingPeriod={30}
              nestedScrollEnabled={true}
              removeClippedSubviews={Platform.OS === "ios"}
            />
          </View>
        </Animated.ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SURFACE_BG,
  },

  // Header
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: GUTTER,
    paddingBottom: 16,
    backgroundColor: SURFACE_BG,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    justifyContent: "center",
    alignItems: "center",
  },
  headerTextWrap: {
    flex: 1,
    alignItems: "center",
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: "#ffffff",
    letterSpacing: -0.2,
    marginBottom: 2,
  },
  headerSubTitle: {
    fontSize: 12,
    color: "#94a3b8",
  },

  // Tabs
  filterContainer: {
    flexDirection: "row",
    marginHorizontal: GUTTER,
    marginBottom: 14,
    height: 44,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    borderRadius: 14,
    position: "relative",
    overflow: "hidden",
  },
  activeTabIndicator: {
    position: "absolute",
    top: 0,
    left: 0,
    height: "100%",
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    borderRadius: 13,
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.4)",
  },
  filterTab: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 1,
  },
  tabTextWrapper: {
    position: "relative",
    justifyContent: "center",
    alignItems: "center",
  },
  filterTextActive: {
    fontSize: 14,
    fontWeight: "700",
    color: ACCENT,
  },
  filterTextInactive: {
    fontSize: 14,
    fontWeight: "700",
    color: "#94a3b8",
    position: "absolute",
  },

  // List States
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  emptyListGrow: {
    flexGrow: 1,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 36,
    paddingBottom: 80,
  },
  emptyTitle: {
    color: "#ffffff",
    fontSize: 17.5,
    fontWeight: "700",
    marginBottom: 6,
  },
  emptyText: {
    color: "#94a3b8",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  retryBtn: {
    marginTop: 16,
    backgroundColor: ACCENT,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 12,
  },
  retryBtnText: {
    color: "#090c14",
    fontSize: 13.5,
    fontWeight: "800",
  },
  listContent: {
    paddingHorizontal: GUTTER,
    paddingTop: LIST_PADDING_TOP,
  },
  separator: {
    height: ITEM_SEPARATOR_HEIGHT,
  },

  // Matte Dark Card Styles
  cardContainer: {
    height: CARD_HEIGHT,
    flexDirection: "row",
    backgroundColor: SURFACE_CARD,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    overflow: "hidden",
  },
  cardPressed: {
    opacity: 0.85,
    backgroundColor: SURFACE_CARD_PRESSED,
  },

  // Rank Block
  rankBlock: {
    width: 42,
    alignSelf: "stretch",
    justifyContent: "center",
    alignItems: "center",
    borderRightWidth: 1,
    borderRightColor: "rgba(255, 255, 255, 0.06)",
  },
  rankBlockText: {
    fontSize: 19,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },

  // Card Internal Layout
  cardContent: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
  },

  // Cover Image
  bookCoverWrapper: {
    width: 50,
    height: 72,
    borderRadius: 7,
    overflow: "hidden",
    backgroundColor: SURFACE_SUBTLE,
  },
  seriesCoverWrapper: {
    width: 78,
    height: 50,
    borderRadius: 7,
    overflow: "hidden",
    backgroundColor: SURFACE_SUBTLE,
    position: "relative",
  },
  coverImage: {
    width: "100%",
    height: "100%",
  },
  frameworkBadge: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(245, 158, 11, 0.92)",
    paddingVertical: 1.5,
    alignItems: "center",
  },
  frameworkBadgeText: {
    fontSize: 6.5,
    fontWeight: "800",
    color: "#ffffff",
    letterSpacing: 0.5,
  },

  // Info Container
  infoContainer: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
    justifyContent: "center",
  },
  title: {
    fontSize: 14,
    fontWeight: "600",
    color: "#f8fafc",
    marginBottom: 3,
    lineHeight: 18,
  },
  author: {
    fontSize: 12,
    color: "#94a3b8",
    marginBottom: 4,
  },
  tagText: {
    fontSize: 11,
    color: ACCENT,
    fontWeight: "600",
  },

  // Right Section
  rightSectionStacked: {
    justifyContent: "center",
    alignItems: "flex-end",
    gap: 6,
  },
  rightSectionCentered: {
    justifyContent: "center",
    alignItems: "flex-end",
  },

  // Badges
  statBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(0, 210, 180, 0.1)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    minWidth: 54,
    justifyContent: "center",
  },
  statBadgeMuted: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: SURFACE_SUBTLE,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    minWidth: 54,
    justifyContent: "center",
  },
  statText: {
    fontSize: 11,
    fontWeight: "700",
    color: ACCENT,
  },
  statTextMuted: {
    fontSize: 11,
    fontWeight: "600",
    color: "#94a3b8",
  },
  joinedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(0, 210, 180, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.25)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
  },
  joinedText: {
    fontSize: 11,
    fontWeight: "700",
    color: ACCENT,
  },
});