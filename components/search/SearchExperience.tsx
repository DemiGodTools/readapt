import React, {
  memo,
  useEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
} from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  Pressable,
  TouchableOpacity,
  ScrollView,
  FlatList,
  useWindowDimensions,
  Vibration,
  BackHandler,
  Animated,
  Easing,
  Keyboard,
  Platform,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, Circle } from "react-native-svg";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import AsyncStorage from "@react-native-async-storage/async-storage";

import pallete from "../../lib/Colors";
import CachedImage, { isRenderableUrl } from "../props/CachedImage";
import { api } from "../../lib/api";
import { useUser } from "../../hooks/useUser";
import { useToast } from "../../hooks/useToast";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { canUserAccessChapter } from "../../lib/entitlements";
import { RootStackParamList } from "../nav/MainNavigation";
import SeriesCard from "../props/SeriesCard";
import { safeNavigate } from "../../lib/safeNav";
import { trackEvent } from "../../lib/analytics";
import {
  SearchIndexCategory,
  SearchIndexItem,
  SearchIndexPayload,
  ScoredSearchItem,
  getLiveTypeahead,
  prepareSearchIndex,
  runSearchQuery,
} from "../../lib/searchEngine";

// Unified Matte Dark Tokens
const GUTTER = 18;
const BOOK_GAP = 10;
const SERIES_GAP = 12;

const SURFACE_BG = pallete.bgmain;
const SURFACE_CARD = "#131722";
const SURFACE_INSET = "#0f131d";
const SURFACE_SUBTLE = "rgba(255, 255, 255, 0.05)";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const BORDER_HAIRLINE = "rgba(255, 255, 255, 0.06)";
const ACCENT = "#00D2B4";

const RECENT_SEARCHES_KEY = "@readapt_recent_searches";
const SEARCH_INDEX_CACHE_KEY = "@readapt_search_index_v1";
const SEARCH_INDEX_ETAG_KEY = "@readapt_search_index_etag_v1";
const SEARCH_INDEX_TS_KEY = "@readapt_search_index_ts_v1";
const INDEX_TTL_MS = 15 * 60 * 1000; // 15 minutes client-side refresh interval

const ALL_TAB_BOOKS_CAP = 9;
const ALL_TAB_SERIES_CAP = 4;

const FALLBACK_POPULAR = [
  "Atomic Habits",
  "Psychology",
  "Business",
  "Mindset",
  "Productivity",
  "Leadership",
  "Money",
  "Focus",
];

const FILTER_TABS = ["All", "Books", "Audio", "Series", "Frameworks"] as const;
type FilterTab = (typeof FILTER_TABS)[number];

const getOptimizedThumb = (url?: string, width = 180, height = 260): string => {
  if (!url) {
    return "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?q=80&w=240&auto=format&fit=crop";
  }
  if (url.includes("cloudinary.com") && url.includes("/upload/")) {
    return url.replace(
      "/upload/",
      `/upload/c_fill,w_${width},h_${height},q_auto,f_auto/`
    );
  }
  if (url.includes("unsplash.com")) {
    return `${url.split("?")[0]}?auto=format&fit=crop&w=${width}&h=${height}&q=80`;
  }
  return url;
};

const formatDurationBadge = (item: SearchIndexItem): string | null => {
  if (item.mediaType === "audio" && item.duration > 0) {
    const mins = Math.max(1, Math.round(item.duration / 60));
    return `${mins}m`;
  }
  if (item.total > 0) {
    return `${item.total}p`;
  }
  return null;
};

/* -------------------------------------------------------------------------
 * Memoized SVG Icons & Cards
 * ---------------------------------------------------------------------- */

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

const SearchIcon = memo(
  ({ color = "#94a3b8", size = 18 }: { color?: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="11" cy="11" r="7" stroke={color} strokeWidth={2} />
      <Path
        d="M20 20L16.5 16.5"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  )
);

const ClearIcon = memo(({ size = 18 }: { size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="10" fill="#334155" />
    <Path
      d="M15 9L9 15M9 9L15 15"
      stroke="#ffffff"
      strokeWidth={1.75}
      strokeLinecap="round"
    />
  </Svg>
));

const TrendingFlameIcon = memo(() => (
  <Svg viewBox="0 0 640 640" width={18} height={18} fill="#f97316">
    <Path d="M281.6 93.9L297.6 72.6C301.6 67.2 308 64 314.7 64C326.4 64 336 73.6 336 85.3L336 107.4C336 120.5 341.4 133.1 350.9 142.1L435.6 223C484.4 269.6 512 334.2 512 401.7C512 498 434 576 337.7 576L320 576C214 576 128 490 128 384L128 380.2C128 331.4 147.4 284.6 181.9 250.1L185.4 246.6C189.6 242.4 195.4 240 201.4 240C213.9 240 224 250.1 224 262.6L224 352C224 387.3 252.7 416 288 416C323.3 416 352 387.3 352 352L352 348.1C352 330.1 344.8 312.8 332.1 300.1L293.5 261.5C269.5 237.5 256 204.8 256 170.8C256 143.1 265 116 281.6 93.9z" />
  </Svg>
));

const ClockIcon = memo(() => (
  <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" stroke="#94a3b8" strokeWidth={2} />
    <Path
      d="M12 7V12L15 14"
      stroke="#94a3b8"
      strokeWidth={2}
      strokeLinecap="round"
    />
  </Svg>
));

const ChevronRightIcon = memo(() => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9 18L15 12L9 6"
      stroke="#64748b"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const SmallCloseIcon = memo(() => (
  <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
    <Path
      d="M18 6L6 18M6 6L18 18"
      stroke="#94a3b8"
      strokeWidth={2.2}
      strokeLinecap="round"
    />
  </Svg>
));

const IndexSyncLoader = memo(() => {
  const pulseAnim = useRef(new Animated.Value(0.85)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.35,
          duration: 1100,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.85,
          duration: 0,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  return (
    <View style={loaderStyles.container}>
      <View style={loaderStyles.auraWrap}>
        <Animated.View
          style={[
            loaderStyles.pulseRing,
            {
              transform: [{ scale: pulseAnim }],
              opacity: pulseAnim.interpolate({
                inputRange: [0.85, 1.35],
                outputRange: [0.5, 0],
              }),
            },
          ]}
        />
        <View style={loaderStyles.centerBadge}>
          <SearchIcon color={ACCENT} size={24} />
        </View>
      </View>
      <Text style={loaderStyles.titleText}>Syncing library catalog...</Text>
      <Text style={loaderStyles.subText}>Preparing instant offline search</Text>
    </View>
  );
});

const loaderStyles = StyleSheet.create({
  container: { alignItems: "center", justifyContent: "center", paddingVertical: 64 },
  auraWrap: {
    width: 84,
    height: 84,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
  },
  pulseRing: {
    position: "absolute",
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 2,
    borderColor: ACCENT,
    backgroundColor: "rgba(0, 210, 180, 0.08)",
  },
  centerBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: SURFACE_CARD,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.3)",
  },
  titleText: { fontSize: 15, fontWeight: "700", color: "#ffffff", marginBottom: 4 },
  subText: { fontSize: 12.5, color: "#94a3b8" },
});

interface BookResultCardProps {
  item: SearchIndexItem;
  cardWidth: number;
  coverHeight: number;
  isLocked: boolean;
  fromSearch: boolean;
  onOpen: (item: SearchIndexItem, fromSearch: boolean) => void;
}

const BookResultCard = memo(
  ({
    item,
    cardWidth,
    coverHeight,
    isLocked,
    fromSearch,
    onOpen,
  }: BookResultCardProps) => {
    const isAudio = item.mediaType === "audio";
    const durationLabel = formatDurationBadge(item);

    const handlePress = useCallback(() => {
      onOpen(item, fromSearch);
    }, [item, fromSearch, onOpen]);

    return (
      <TouchableOpacity
        style={[styles.bookCard, { width: cardWidth }]}
        activeOpacity={0.8}
        onPress={handlePress}
      >
        <View
          style={[
            styles.bookCoverWrapper,
            { width: cardWidth, height: coverHeight },
          ]}
        >
          <CachedImage
            uri={
              isRenderableUrl(item.cover)
                ? getOptimizedThumb(item.cover, 180, 260)
                : null
            }
            label={item.title}
            style={styles.bookCoverImage}
            letterSize={36}
          />
          <View style={[styles.bookTypeBadge, isAudio && styles.audioBadge]}>
            <Text style={styles.bookTypeBadgeText}>
              {isAudio ? "Audio" : "Book"}
            </Text>
          </View>
          {isLocked && (
            <View style={styles.proBadge}>
              <Text style={styles.proBadgeText}>PRO</Text>
            </View>
          )}
          {durationLabel && (
            <View style={styles.durationBadge}>
              <Text style={styles.durationBadgeText}>{durationLabel}</Text>
            </View>
          )}
        </View>
        <Text style={styles.bookTitle} numberOfLines={2}>
          {item.title}
        </Text>
        <Text style={styles.bookAuthor} numberOfLines={1}>
          {item.author || "READAPT"}
        </Text>
      </TouchableOpacity>
    );
  }
);

interface SeriesResultCardProps {
  entry: ScoredSearchItem;
  cardWidth: number;
}

const SeriesResultCard = memo(({ entry, cardWidth }: SeriesResultCardProps) => {
  const s = entry.item;
  return (
    <View style={{ width: cardWidth, marginBottom: 14 }}>
      <SeriesCard
        id={s.id}
        title={s.title}
        author={s.author || "READAPT"}
        cover={s.cover}
        chapterCount={s.chapterCount}
        type={s.kind === "framework" ? "framework" : "normal"}
        cardWidth={cardWidth}
      />
      {entry.matchedChapter ? (
        <Text style={styles.matchedChapterHint} numberOfLines={1}>
          Includes: {entry.matchedChapter}
        </Text>
      ) : null}
    </View>
  );
});

/* -------------------------------------------------------------------------
 * MAIN COMPONENT: SearchExperience
 * ---------------------------------------------------------------------- */

interface SearchExperienceProps {
  mode: "tab" | "screen";
  initialQuery?: string;
}

export default function SearchExperience({
  mode,
  initialQuery,
}: SearchExperienceProps) {
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user } = useUser();
  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();
  const inputRef = useRef<TextInput>(null);

  const bookCardWidth = Math.floor(
    (screenWidth - GUTTER * 2 - BOOK_GAP * 2) / 3
  );
  const bookCoverHeight = Math.round(bookCardWidth * 1.45);
  const seriesCardWidth = Math.floor((screenWidth - GUTTER * 2 - SERIES_GAP) / 2);

  const [viewMode, setViewMode] = useState<"home" | "typing" | "results">(
    initialQuery ? "results" : mode === "screen" ? "typing" : "home"
  );
  const [query, setQuery] = useState(initialQuery || "");
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery || "");
  const [activeSearchTerm, setActiveSearchTerm] = useState(initialQuery || "");
  const [activeFilter, setActiveFilter] = useState<FilterTab>("All");

  const [catalogItems, setCatalogItems] = useState<SearchIndexItem[]>([]);
  const [categories, setCategories] = useState<SearchIndexCategory[]>([]);
  const [isLoadingIndex, setIsLoadingIndex] = useState(true);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  const isMountedRef = useRef(true);
  const isSyncingRef = useRef(false);
  const syncAbortRef = useRef<AbortController | null>(null);
  const lastNavTapRef = useRef(0);
  const lastTrackedTermRef = useRef("");

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      syncAbortRef.current?.abort();
    };
  }, []);

  // Re-focus TextInput cleanly when returning from Results -> Typing
  useEffect(() => {
    if (viewMode === "typing") {
      const t = setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
      return () => clearTimeout(t);
    }
  }, [viewMode]);

  // Load recent searches
  useEffect(() => {
    AsyncStorage.getItem(RECENT_SEARCHES_KEY)
      .then((raw) => {
        if (!raw || !isMountedRef.current) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setRecentSearches(parsed);
      })
      .catch(() => {});
  }, []);

  const saveRecentSearch = useCallback((term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setRecentSearches((prev) => {
      const updated = [
        clean,
        ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase()),
      ].slice(0, 10);
      AsyncStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated)).catch(
        () => {}
      );
      return updated;
    });
  }, []);

  const removeRecentSearch = useCallback((termToRemove: string) => {
    try {
      Vibration.vibrate(6);
    } catch {}
    setRecentSearches((prev) => {
      const updated = prev.filter((item) => item !== termToRemove);
      AsyncStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated)).catch(
        () => {}
      );
      return updated;
    });
  }, []);

  const clearAllRecentSearches = useCallback(() => {
    try {
      Vibration.vibrate(6);
    } catch {}
    setRecentSearches([]);
    AsyncStorage.removeItem(RECENT_SEARCHES_KEY).catch(() => {});
  }, []);

  // Hydrate full catalog search-index (0ms AsyncStorage + ETag CDN-cached sync + Offline guard)
  const syncCatalog = useCallback(
    async (forceRefresh = false) => {
      if (isSyncingRef.current) return;
      isSyncingRef.current = true;

      let hasCached = false;
      let cachedEtag: string | null = null;
      let cachedTs = 0;

      try {
        const [rawIndex, rawEtag, rawTs] = await Promise.all([
          AsyncStorage.getItem(SEARCH_INDEX_CACHE_KEY),
          AsyncStorage.getItem(SEARCH_INDEX_ETAG_KEY),
          AsyncStorage.getItem(SEARCH_INDEX_TS_KEY),
        ]);

        if (rawIndex && isMountedRef.current) {
          const parsed: SearchIndexPayload = JSON.parse(rawIndex);
          if (Array.isArray(parsed?.items) && parsed.items.length > 0) {
            setCatalogItems(parsed.items);
            setCategories(
              Array.isArray(parsed.categories) ? parsed.categories : []
            );
            setIsLoadingIndex(false);
            hasCached = true;
          }
        }
        cachedEtag = rawEtag;
        cachedTs = rawTs ? Number(rawTs) : 0;
      } catch {}

      const isFresh =
        !forceRefresh && hasCached && Date.now() - cachedTs < INDEX_TTL_MS;
      if (isFresh) {
        isSyncingRef.current = false;
        return;
      }

      // Offline short-circuit: never hang for 12s when offline
      if (!isConnected) {
        if (!hasCached && isMountedRef.current) {
          await hydrateFromFeedCache();
        }
        if (isMountedRef.current) setIsLoadingIndex(false);
        isSyncingRef.current = false;
        return;
      }

      if (!hasCached && isMountedRef.current) {
        setIsLoadingIndex(true);
      }

      syncAbortRef.current?.abort();
      const controller = new AbortController();
      syncAbortRef.current = controller;

      try {
        const res = await api.get("/search-index", {
          headers:
            cachedEtag && !forceRefresh
              ? { "If-None-Match": cachedEtag }
              : undefined,
          validateStatus: (status) => status === 200 || status === 304,
          timeout: 12000,
          signal: controller.signal,
        });

        if (controller.signal.aborted || !isMountedRef.current) return;

        if (res.status === 304) {
          AsyncStorage.setItem(SEARCH_INDEX_TS_KEY, String(Date.now())).catch(
            () => {}
          );
          setIsLoadingIndex(false);
          return;
        }

        const payload: SearchIndexPayload = res?.data;
        if (
          payload &&
          payload.success !== false &&
          Array.isArray(payload.items) &&
          payload.items.length > 0
        ) {
          setCatalogItems(payload.items);
          setCategories(
            Array.isArray(payload.categories) ? payload.categories : []
          );
          setIsLoadingIndex(false);

          const nextEtag = res.headers?.etag || res.headers?.ETag;
          AsyncStorage.setItem(
            SEARCH_INDEX_CACHE_KEY,
            JSON.stringify(payload)
          ).catch(() => {});
          AsyncStorage.setItem(SEARCH_INDEX_TS_KEY, String(Date.now())).catch(
            () => {}
          );
          if (nextEtag) {
            AsyncStorage.setItem(
              SEARCH_INDEX_ETAG_KEY,
              String(nextEtag)
            ).catch(() => {});
          }
        } else {
          throw new Error("Invalid or empty search index response");
        }
      } catch {
        if (controller.signal.aborted) return;
        if (!hasCached && isMountedRef.current) {
          await hydrateFromFeedCache();
        }
        if (isMountedRef.current) setIsLoadingIndex(false);
      } finally {
        isSyncingRef.current = false;
      }
    },
    [isConnected]
  );

  const hydrateFromFeedCache = async () => {
    try {
      const rawFeed = await AsyncStorage.getItem("cached_feed_data");
      if (!rawFeed || !isMountedRef.current) return;
      const feed = JSON.parse(rawFeed);
      const fallbackItems: SearchIndexItem[] = [];
      const seen = new Set<string>();
      const pushFeedBook = (b: any) => {
        const doc = b?.content || b;
        if (!doc?._id || seen.has(String(doc._id))) return;
        seen.add(String(doc._id));
        fallbackItems.push({
          id: String(doc._id),
          kind: "book",
          mediaType: doc.type === "audio" ? "audio" : "pdf",
          title: String(doc.title || ""),
          author: String(doc.author || "READAPT"),
          cover: String(doc.cover || ""),
          categoryId: String(doc.category?._id || doc.category || ""),
          categoryName:
            typeof doc.category === "object" ? String(doc.category?.name || "") : "",
          subCategoryName: "",
          forPlan: typeof doc.for === "number" ? doc.for : 0,
          likes: typeof doc.likes === "number" ? doc.likes : 0,
          duration: typeof doc.duration === "number" ? doc.duration : 0,
          total: typeof doc.total === "number" ? doc.total : 0,
          chapterCount: 0,
          isTrending: Boolean(doc.isTrending),
          updatedAt: 0,
          shortDesc: String(doc.details || doc.description || "").slice(0, 180),
          keywords: "",
        });
      };
      (feed?.trending || []).forEach(pushFeedBook);
      (feed?.personalized || []).forEach(pushFeedBook);
      (feed?.available || []).forEach(pushFeedBook);
      (feed?.series || []).forEach((s: any) => {
        if (!s?._id) return;
        fallbackItems.push({
          id: String(s._id),
          kind: s.type === "framework" ? "framework" : "series",
          title: String(s.title || ""),
          author: String(s.author || "READAPT"),
          cover: String(s.cover || ""),
          categoryId: String(s.category?._id || s.category || ""),
          categoryName:
            typeof s.category === "object" ? String(s.category?.name || "") : "",
          subCategoryName: "",
          forPlan: typeof s.for === "number" ? s.for : 0,
          likes: typeof s.joinedCount === "number" ? s.joinedCount : 0,
          duration: 0,
          total: Array.isArray(s.chapters) ? s.chapters.length : 0,
          chapterCount: Array.isArray(s.chapters) ? s.chapters.length : 0,
          isTrending: false,
          updatedAt: 0,
          shortDesc: String(s.description || "").slice(0, 180),
          keywords: "",
        });
      });
      if (fallbackItems.length > 0 && isMountedRef.current) {
        setCatalogItems(fallbackItems);
      }
    } catch {}
  };

  useEffect(() => {
    void syncCatalog(false);
  }, [syncCatalog]);

  useFocusEffect(
    useCallback(() => {
      if (catalogItems.length === 0 && isConnected) {
        void syncCatalog(true);
      }
    }, [catalogItems.length, isConnected, syncCatalog])
  );

  // Sync initialQuery if route param changes
  useEffect(() => {
    if (initialQuery && initialQuery.trim()) {
      const clean = initialQuery.trim();
      setQuery(clean);
      setActiveSearchTerm(clean);
      saveRecentSearch(clean);
      setViewMode("results");
    }
  }, [initialQuery, saveRecentSearch]);

  const trendingBooks = useMemo(() => {
    const books = catalogItems.filter((i) => i.kind === "book");
    const flagged = books
      .filter((b) => b.isTrending)
      .sort((a, b) => b.likes - a.likes);
    const pool =
      flagged.length >= 6
        ? flagged
        : [...books].sort((a, b) => b.likes - a.likes);
    return pool.slice(0, 8);
  }, [catalogItems]);

  const popularChips = useMemo(() => {
    const catNames = categories.slice(0, 5).map((c) => c.name);
    const topTitles = trendingBooks.slice(0, 3).map((b) => b.title);
    const combined = Array.from(
      new Set([...topTitles, ...catNames, ...FALLBACK_POPULAR])
    );
    return combined.slice(0, 8);
  }, [categories, trendingBooks]);

  const preparedCatalog = useMemo(
    () => prepareSearchIndex(catalogItems),
    [catalogItems]
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery("");
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 90);
    return () => clearTimeout(timer);
  }, [query]);

  const typeahead = useMemo(
    () => getLiveTypeahead(debouncedQuery, preparedCatalog, categories),
    [debouncedQuery, preparedCatalog, categories]
  );

  const debouncedDirectHits = useMemo(() => {
    if (debouncedQuery.trim().length < 2) return [];
    return typeahead.directHits;
  }, [debouncedQuery, typeahead.directHits]);

  // Single scored search execution
  const searchResults = useMemo(
    () =>
      runSearchQuery(activeSearchTerm, preparedCatalog, { sortBy: "relevance" }),
    [activeSearchTerm, preparedCatalog]
  );

  // Track search analytics without running runSearchQuery twice
  useEffect(() => {
    const clean = activeSearchTerm.trim();
    if (!clean || viewMode !== "results" || lastTrackedTermRef.current === clean) {
      return;
    }
    lastTrackedTermRef.current = clean;
    trackEvent("search_performed", {
      query: clean.slice(0, 80),
      results_count: searchResults.totalCount,
    });
    if (searchResults.totalCount === 0 && catalogItems.length > 0) {
      trackEvent("search_zero_results", { query: clean.slice(0, 80) });
    }
  }, [activeSearchTerm, viewMode, searchResults.totalCount, catalogItems.length]);

  const activeTabItems: ScoredSearchItem[] = useMemo(() => {
    switch (activeFilter) {
      case "Books":
        return searchResults.pdfBooks;
      case "Audio":
        return searchResults.audioBooks;
      case "Series":
        return searchResults.series;
      case "Frameworks":
        return searchResults.frameworks;
      case "All":
      default:
        return searchResults.all;
    }
  }, [activeFilter, searchResults]);

  const tabCounts: Record<FilterTab, number> = useMemo(
    () => ({
      All: searchResults.totalCount,
      Books: searchResults.pdfBooks.length,
      Audio: searchResults.audioBooks.length,
      Series: searchResults.series.length,
      Frameworks: searchResults.frameworks.length,
    }),
    [searchResults]
  );

  const handleExecuteSearch = useCallback(
    (termToSearch: string) => {
      const clean = termToSearch.trim();
      if (!clean) return;
      try {
        Vibration.vibrate(6);
      } catch {}

      lastTrackedTermRef.current = "";
      setQuery(clean);
      setActiveSearchTerm(clean);
      setActiveFilter("All");
      saveRecentSearch(clean);
      Keyboard.dismiss();
      setViewMode("results");
    },
    [saveRecentSearch]
  );

  const handleOpenItem = useCallback(
    (item: SearchIndexItem, fromSearch = false) => {
      const now = Date.now();
      if (now - lastNavTapRef.current < 450) return;
      lastNavTapRef.current = now;

      try {
        Vibration.vibrate(6);
      } catch {}

      if (fromSearch && activeSearchTerm) {
        trackEvent("search_result_click", {
          query: activeSearchTerm.slice(0, 60),
          item_id: item.id,
          kind: item.kind,
        });
      }

      if (item.kind === "series" || item.kind === "framework") {
        safeNavigate(navigation, "SeriesOverview", { seriesId: item.id });
        return;
      }

      const accessCheck = canUserAccessChapter(user, item.forPlan ?? 0);
      if (!accessCheck.allowed) {
        showToast({
          title:
            accessCheck.reason ||
            "Upgrade your subscription to access this content.",
        });
        return;
      }

      const initialBookData = {
        _id: item.id,
        title: item.title,
        author: item.author,
        cover: item.cover,
        type: item.mediaType || "pdf",
        for: item.forPlan,
        likes: item.likes,
        duration: item.duration,
        total: item.total,
        details: item.shortDesc,
      };

      if (item.mediaType === "audio") {
        safeNavigate(navigation, "AudioRdr", {
          bookId: item.id,
          initialBookData,
        } as any);
      } else {
        safeNavigate(navigation, "ReadBook", {
          bookId: item.id,
          initialBookData,
        } as any);
      }
    },
    [activeSearchTerm, navigation, showToast, user]
  );

  const handleViewAllTrending = useCallback(() => {
    const now = Date.now();
    if (now - lastNavTapRef.current < 450) return;
    lastNavTapRef.current = now;
    safeNavigate(navigation, "TrendingBooks");
  }, [navigation]);

  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (viewMode === "results") {
          setViewMode("typing");
          return true;
        }
        if (viewMode === "typing") {
          if (mode === "screen") {
            navigation.goBack();
          } else {
            setQuery("");
            setDebouncedQuery("");
            setViewMode("home");
          }
          return true;
        }
        return false;
      };
      const sub = BackHandler.addEventListener("hardwareBackPress", onBackPress);
      return () => sub.remove();
    }, [mode, navigation, viewMode])
  );

  const handleHeaderBack = useCallback(() => {
    try {
      Vibration.vibrate(6);
    } catch {}
    if (viewMode === "results") {
      setViewMode("typing");
    } else if (viewMode === "typing") {
      if (mode === "screen") {
        navigation.goBack();
      } else {
        setQuery("");
        setDebouncedQuery("");
        setViewMode("home");
      }
    }
  }, [mode, navigation, viewMode]);

  const bottomPad = mode === "tab" ? insets.bottom + 90 : insets.bottom + 40;

  const renderGridBookItem = useCallback(
    ({ item: entry }: { item: ScoredSearchItem }) => (
      <BookResultCard
        item={entry.item}
        cardWidth={bookCardWidth}
        coverHeight={bookCoverHeight}
        isLocked={!canUserAccessChapter(user, entry.item.forPlan ?? 0).allowed}
        fromSearch={true}
        onOpen={handleOpenItem}
      />
    ),
    [bookCardWidth, bookCoverHeight, user, handleOpenItem]
  );

  const renderGridSeriesItem = useCallback(
    ({ item: entry }: { item: ScoredSearchItem }) => (
      <SeriesResultCard entry={entry} cardWidth={seriesCardWidth} />
    ),
    [seriesCardWidth]
  );

  const entryKeyExtractor = useCallback(
    (entry: ScoredSearchItem) => entry.item.id,
    []
  );

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top + 10, 24) }]}>
      {/* ============================================================ */}
      {/* 1. HOME STATE                                                */}
      {/* ============================================================ */}
      {viewMode === "home" && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          overScrollMode="never"
          contentContainerStyle={[
            styles.homeScrollContent,
            { paddingBottom: bottomPad },
          ]}
        >
          <View style={styles.header}>
            <Text style={styles.headerTitle}>Search</Text>
            <Text style={styles.headerSubtitle}>
              Books, Audio, Series, Frameworks &amp; Topics
            </Text>
          </View>

          <Pressable
            style={styles.searchBar}
            android_ripple={{ color: "rgba(255, 255, 255, 0.06)" }}
            onPress={() => {
              try {
                Vibration.vibrate(6);
              } catch {}
              setQuery("");
              setDebouncedQuery("");
              setViewMode("typing");
            }}
          >
            <SearchIcon color="#94a3b8" size={19} />
            <Text style={styles.searchPlaceholder}>
              Search books, authors, topics...
            </Text>
          </Pressable>

          {/* Cold-start offline/empty banner */}
          {!isLoadingIndex && catalogItems.length === 0 && (
            <View style={styles.offlineCard}>
              <Text style={styles.offlineCardTitle}>
                {isConnected ? "Catalog didn't sync" : "You're offline"}
              </Text>
              <Text style={styles.offlineCardSub}>
                {isConnected
                  ? "Tap retry to load books, audio, and topics."
                  : "Connect to the internet once to enable instant offline search."}
              </Text>
              <TouchableOpacity
                style={styles.retrySmallBtn}
                activeOpacity={0.82}
                onPress={() => syncCatalog(true)}
              >
                <Text style={styles.retrySmallBtnText}>Retry Sync</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Recent Searches */}
          {recentSearches.length > 0 && (
            <View style={styles.section}>
              <View style={styles.sectionTitleRow}>
                <View style={styles.sectionTitleLeft}>
                  <ClockIcon />
                  <Text style={styles.sectionHeading}>Recent</Text>
                </View>
                <TouchableOpacity
                  onPress={clearAllRecentSearches}
                  activeOpacity={0.7}
                >
                  <Text style={styles.clearAllBtnText}>Clear All</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.chipsWrap}>
                {recentSearches.slice(0, 6).map((term, idx) => (
                  <View key={`${term}-${idx}`} style={styles.recentChip}>
                    <TouchableOpacity
                      activeOpacity={0.75}
                      onPress={() => handleExecuteSearch(term)}
                    >
                      <Text style={styles.recentChipText}>{term}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => removeRecentSearch(term)}
                      hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                      style={styles.chipDeleteBtn}
                    >
                      <SmallCloseIcon />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* Popular Searches */}
          <View style={styles.section}>
            <Text style={[styles.sectionHeading, { marginBottom: 12 }]}>
              Popular Searches
            </Text>
            <View style={styles.chipsWrap}>
              {popularChips.map((term, index) => (
                <TouchableOpacity
                  key={`${term}-${index}`}
                  style={styles.popularChip}
                  activeOpacity={0.75}
                  onPress={() => handleExecuteSearch(term)}
                >
                  <Text style={styles.popularChipText}>{term}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* Browse by Topic */}
          {categories.length > 0 && (
            <View style={styles.section}>
              <Text style={[styles.sectionHeading, { marginBottom: 12 }]}>
                Browse Topics
              </Text>
              <View style={styles.chipsWrap}>
                {categories.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={styles.topicChip}
                    activeOpacity={0.75}
                    onPress={() => handleExecuteSearch(cat.name)}
                  >
                    <Text style={styles.topicChipText}>{cat.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {/* Trending Now */}
          {trendingBooks.length > 0 && (
            <View style={styles.section}>
              <View style={styles.sectionTitleRow}>
                <View style={styles.sectionTitleLeft}>
                  <TrendingFlameIcon />
                  <Text style={styles.sectionHeading}>Trending Now</Text>
                </View>
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={handleViewAllTrending}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={styles.viewAllText}>View All</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                overScrollMode="never"
                contentContainerStyle={styles.trendingListContent}
              >
                {trendingBooks.map((book, idx) => {
                  const isAudio = book.mediaType === "audio";
                  return (
                    <TouchableOpacity
                      key={book.id || idx}
                      style={styles.trendingCard}
                      activeOpacity={0.8}
                      onPress={() => handleOpenItem(book, false)}
                    >
                      <View style={styles.trendingCoverWrapper}>
                        <CachedImage
                          uri={
                            isRenderableUrl(book.cover)
                              ? getOptimizedThumb(book.cover, 180, 260)
                              : null
                          }
                          label={book.title}
                          style={styles.trendingCoverImage}
                          letterSize={38}
                        />
                        <View
                          style={[
                            styles.trendingBadge,
                            isAudio && styles.audioBadge,
                          ]}
                        >
                          <Text style={styles.trendingBadgeText}>
                            {isAudio ? "Audio" : "Book"}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.trendingTitle} numberOfLines={2}>
                        {book.title}
                      </Text>
                      <Text style={styles.trendingAuthor} numberOfLines={1}>
                        {book.author || "READAPT"}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}
        </ScrollView>
      )}

      {/* ============================================================ */}
      {/* 2 & 3. SHARED HEADER INPUT FOR TYPING & RESULTS STATES       */}
      {/* ============================================================ */}
      {viewMode !== "home" && (
        <View style={styles.subViewContainer}>
          <View style={styles.headerInputBar}>
            <TouchableOpacity
              style={styles.backButton}
              activeOpacity={0.7}
              onPress={handleHeaderBack}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <BackIcon />
            </TouchableOpacity>

            <View style={styles.inputWrapper}>
              <SearchIcon color="#94a3b8" size={18} />
              <TextInput
                ref={inputRef}
                style={styles.textInput}
                placeholder="Search books, authors, topics..."
                placeholderTextColor="#64748b"
                value={query}
                onChangeText={(txt) => {
                  setQuery(txt);
                  if (viewMode === "results") {
                    setViewMode("typing");
                  }
                }}
                onFocus={() => {
                  if (viewMode === "results") {
                    setViewMode("typing");
                  }
                }}
                autoFocus={viewMode === "typing"}
                returnKeyType="search"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                spellCheck={false}
                selectionColor={ACCENT}
                onSubmitEditing={() => handleExecuteSearch(query)}
              />
              {query.length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setQuery("");
                    setDebouncedQuery("");
                    setViewMode("typing");
                    inputRef.current?.focus();
                  }}
                  style={styles.clearBtn}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <ClearIcon size={16} />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {viewMode === "typing" && (
            <ScrollView
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[
                styles.typingScrollContent,
                { paddingBottom: bottomPad },
              ]}
            >
              {query.trim().length === 0 ? (
                <>
                  {recentSearches.length > 0 && (
                    <View style={styles.sectionWrap}>
                      <View style={styles.sectionTitleRow}>
                        <View style={styles.sectionTitleLeft}>
                          <ClockIcon />
                          <Text style={styles.sectionTitleText}>
                            Recent Searches
                          </Text>
                        </View>
                        <TouchableOpacity
                          onPress={clearAllRecentSearches}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.clearAllBtnText}>Clear All</Text>
                        </TouchableOpacity>
                      </View>
                      <View style={styles.recentChipsWrap}>
                        {recentSearches.map((term, index) => (
                          <View
                            key={`${term}-${index}`}
                            style={styles.recentChip}
                          >
                            <TouchableOpacity
                              activeOpacity={0.75}
                              onPress={() => handleExecuteSearch(term)}
                            >
                              <Text style={styles.recentChipText}>{term}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => removeRecentSearch(term)}
                              hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                              style={styles.chipDeleteBtn}
                            >
                              <SmallCloseIcon />
                            </TouchableOpacity>
                          </View>
                        ))}
                      </View>
                    </View>
                  )}

                  <View style={styles.sectionWrap}>
                    <View style={[styles.sectionTitleLeft, { marginBottom: 10 }]}>
                      <SearchIcon color="#94a3b8" size={17} />
                      <Text style={styles.sectionTitleText}>
                        Suggested Topics
                      </Text>
                    </View>
                    {popularChips.map((item, index) => (
                      <TouchableOpacity
                        key={`${item}-${index}`}
                        style={styles.suggestedItemRow}
                        activeOpacity={0.65}
                        onPress={() => handleExecuteSearch(item)}
                      >
                        <View style={styles.suggestedItemLeft}>
                          <SearchIcon color="#64748b" size={16} />
                          <Text style={styles.suggestedItemText}>{item}</Text>
                        </View>
                        <ChevronRightIcon />
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              ) : (
                <>
                  {debouncedDirectHits.length > 0 && (
                    <View style={styles.sectionWrap}>
                      <Text style={styles.typeaheadLabel}>TOP MATCHES</Text>
                      {debouncedDirectHits.map((hit) => (
                        <TouchableOpacity
                          key={hit.id}
                          style={styles.directHitRow}
                          activeOpacity={0.7}
                          onPress={() => handleOpenItem(hit, true)}
                        >
                          <CachedImage
                            uri={
                              isRenderableUrl(hit.cover)
                                ? getOptimizedThumb(hit.cover, 90, 130)
                                : null
                            }
                            label={hit.title}
                            style={styles.directHitThumb}
                            letterSize={18}
                          />
                          <View style={styles.directHitMeta}>
                            <Text style={styles.directHitTitle} numberOfLines={1}>
                              {hit.title}
                            </Text>
                            <Text style={styles.directHitSub} numberOfLines={1}>
                              {hit.author || "READAPT"}
                              {hit.categoryName ? ` • ${hit.categoryName}` : ""}
                            </Text>
                          </View>
                          <View style={styles.directHitKindPill}>
                            <Text style={styles.directHitKindText}>
                              {hit.kind === "book"
                                ? hit.mediaType === "audio"
                                  ? "Audio"
                                  : "Book"
                                : hit.kind === "framework"
                                  ? "Framework"
                                  : "Series"}
                            </Text>
                          </View>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}

                  {typeahead.topics.length > 0 && (
                    <View style={styles.sectionWrap}>
                      <Text style={styles.typeaheadLabel}>SUGGESTIONS</Text>
                      {typeahead.topics.map((topic) => (
                        <TouchableOpacity
                          key={topic}
                          style={styles.suggestedItemRow}
                          activeOpacity={0.65}
                          onPress={() => handleExecuteSearch(topic)}
                        >
                          <View style={styles.suggestedItemLeft}>
                            <SearchIcon color="#64748b" size={16} />
                            <Text style={styles.suggestedItemText}>{topic}</Text>
                          </View>
                          <ChevronRightIcon />
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}

                  {typeahead.authors.length > 0 && (
                    <View style={styles.sectionWrap}>
                      <Text style={styles.typeaheadLabel}>AUTHORS</Text>
                      {typeahead.authors.map((author) => (
                        <TouchableOpacity
                          key={author}
                          style={styles.suggestedItemRow}
                          activeOpacity={0.65}
                          onPress={() => handleExecuteSearch(author)}
                        >
                          <View style={styles.suggestedItemLeft}>
                            <SearchIcon color={ACCENT} size={16} />
                            <Text style={styles.suggestedItemText}>
                              {author}
                            </Text>
                          </View>
                          <ChevronRightIcon />
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}

                  <TouchableOpacity
                    style={styles.searchAllRow}
                    activeOpacity={0.75}
                    onPress={() => handleExecuteSearch(query)}
                  >
                    <SearchIcon color={ACCENT} size={17} />
                    <Text style={styles.searchAllText}>
                      See all results for "{query.trim()}"
                    </Text>
                    <ChevronRightIcon />
                  </TouchableOpacity>
                </>
              )}
            </ScrollView>
          )}

          {viewMode === "results" && (
            <>
              {/* Filter Chips Row with Live Counts */}
              <View style={styles.filterChipsRow}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  overScrollMode="never"
                  contentContainerStyle={styles.filterChipsScroll}
                >
                  {FILTER_TABS.map((tab) => {
                    const isActive = activeFilter === tab;
                    const count = tabCounts[tab];
                    return (
                      <TouchableOpacity
                        key={tab}
                        style={[
                          styles.filterTabPill,
                          isActive && styles.filterTabPillActive,
                          !isActive && count === 0 && styles.filterTabPillDimmed,
                        ]}
                        activeOpacity={0.75}
                        onPress={() => {
                          try {
                            Vibration.vibrate(6);
                          } catch {}
                          setActiveFilter(tab);
                        }}
                      >
                        <Text
                          style={[
                            styles.filterTabPillText,
                            isActive && styles.filterTabPillTextActive,
                          ]}
                        >
                          {tab} ({count})
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>

              {/* Results Meta Bar */}
              <View style={styles.resultsMetaBar}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.resultsCountText} numberOfLines={1}>
                    {searchResults.totalCount}{" "}
                    {searchResults.totalCount === 1 ? "result" : "results"} for "
                    {activeSearchTerm}"
                  </Text>
                  {searchResults.correctedNote && (
                    <Text style={styles.fuzzyNoteText} numberOfLines={1}>
                      Closest match: {searchResults.correctedNote}
                    </Text>
                  )}
                </View>
              </View>

              {isLoadingIndex && catalogItems.length === 0 ? (
                <IndexSyncLoader />
              ) : catalogItems.length === 0 ? (
                <View style={styles.emptyStateContainer}>
                  <Text style={styles.emptyTitle}>
                    Catalog unavailable offline
                  </Text>
                  <Text style={styles.emptySubtitle}>
                    Connect to the internet to sync the library catalog for
                    search.
                  </Text>
                  <TouchableOpacity
                    style={styles.resetFilterBtn}
                    activeOpacity={0.8}
                    onPress={() => syncCatalog(true)}
                  >
                    <Text style={styles.resetFilterBtnText}>Retry Sync</Text>
                  </TouchableOpacity>
                </View>
              ) : searchResults.totalCount === 0 ? (
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  overScrollMode="never"
                  contentContainerStyle={[
                    styles.resultsScrollContent,
                    { paddingBottom: bottomPad },
                  ]}
                >
                  <View style={styles.emptyStateContainer}>
                    <View style={styles.emptyIconCircle}>
                      <SearchIcon color={ACCENT} size={30} />
                    </View>
                    <Text style={styles.emptyTitle}>
                      No exact matches for "{activeSearchTerm}"
                    </Text>
                    <Text style={styles.emptySubtitle}>
                      We're adding new titles every week — try a broader keyword
                      or explore a popular topic below.
                    </Text>
                  </View>

                  <View style={styles.rescueSection}>
                    <Text style={styles.rescueHeading}>Try Popular Topics</Text>
                    <View style={styles.chipsWrap}>
                      {popularChips.map((chip) => (
                        <TouchableOpacity
                          key={chip}
                          style={styles.popularChip}
                          activeOpacity={0.75}
                          onPress={() => handleExecuteSearch(chip)}
                        >
                          <Text style={styles.popularChipText}>{chip}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>

                  {trendingBooks.length > 0 && (
                    <View style={styles.rescueSection}>
                      <Text style={styles.rescueHeading}>Trending Instead</Text>
                      <View style={styles.booksGridWrap}>
                        {trendingBooks.slice(0, 6).map((b) => (
                          <BookResultCard
                            key={b.id}
                            item={b}
                            cardWidth={bookCardWidth}
                            coverHeight={bookCoverHeight}
                            isLocked={
                              !canUserAccessChapter(user, b.forPlan ?? 0).allowed
                            }
                            fromSearch={false}
                            onOpen={handleOpenItem}
                          />
                        ))}
                      </View>
                    </View>
                  )}
                </ScrollView>
              ) : activeTabItems.length === 0 ? (
                <View style={styles.emptyStateContainer}>
                  <Text style={styles.emptyTitle}>
                    No {activeFilter} match "{activeSearchTerm}"
                  </Text>
                  <Text style={styles.emptySubtitle}>
                    We found {searchResults.totalCount} matches in other formats.
                  </Text>
                  <TouchableOpacity
                    style={styles.resetFilterBtn}
                    activeOpacity={0.8}
                    onPress={() => setActiveFilter("All")}
                  >
                    <Text style={styles.resetFilterBtnText}>
                      Show All ({searchResults.totalCount})
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : activeFilter === "All" ? (
                /* Capped preview in "All" tab prevents unvirtualized 100-card OOM on low-end Android */
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  overScrollMode="never"
                  contentContainerStyle={[
                    styles.resultsScrollContent,
                    { paddingBottom: bottomPad },
                  ]}
                >
                  {searchResults.books.length > 0 && (
                    <View style={styles.resultsSection}>
                      <View style={styles.sectionHeaderRow}>
                        <Text style={styles.gridHeaderTitle}>
                          Books &amp; Audio ({searchResults.books.length})
                        </Text>
                        {searchResults.books.length > ALL_TAB_BOOKS_CAP && (
                          <TouchableOpacity
                            activeOpacity={0.7}
                            onPress={() =>
                              setActiveFilter(
                                searchResults.pdfBooks.length >=
                                  searchResults.audioBooks.length
                                  ? "Books"
                                  : "Audio"
                              )
                            }
                          >
                            <Text style={styles.seeAllLink}>See all</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                      <View style={styles.booksGridWrap}>
                        {searchResults.books
                          .slice(0, ALL_TAB_BOOKS_CAP)
                          .map((entry) => (
                            <BookResultCard
                              key={entry.item.id}
                              item={entry.item}
                              cardWidth={bookCardWidth}
                              coverHeight={bookCoverHeight}
                              isLocked={
                                !canUserAccessChapter(
                                  user,
                                  entry.item.forPlan ?? 0
                                ).allowed
                              }
                              fromSearch={true}
                              onOpen={handleOpenItem}
                            />
                          ))}
                      </View>
                    </View>
                  )}

                  {searchResults.series.length > 0 && (
                    <View style={styles.resultsSection}>
                      <View style={styles.sectionHeaderRow}>
                        <Text style={styles.gridHeaderTitle}>
                          Series ({searchResults.series.length})
                        </Text>
                        {searchResults.series.length > ALL_TAB_SERIES_CAP && (
                          <TouchableOpacity
                            activeOpacity={0.7}
                            onPress={() => setActiveFilter("Series")}
                          >
                            <Text style={styles.seeAllLink}>See all</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                      <View style={styles.seriesGridWrap}>
                        {searchResults.series
                          .slice(0, ALL_TAB_SERIES_CAP)
                          .map((entry) => (
                            <SeriesResultCard
                              key={entry.item.id}
                              entry={entry}
                              cardWidth={seriesCardWidth}
                            />
                          ))}
                      </View>
                    </View>
                  )}

                  {searchResults.frameworks.length > 0 && (
                    <View style={styles.resultsSection}>
                      <View style={styles.sectionHeaderRow}>
                        <Text style={styles.gridHeaderTitle}>
                          Frameworks ({searchResults.frameworks.length})
                        </Text>
                        {searchResults.frameworks.length >
                          ALL_TAB_SERIES_CAP && (
                          <TouchableOpacity
                            activeOpacity={0.7}
                            onPress={() => setActiveFilter("Frameworks")}
                          >
                            <Text style={styles.seeAllLink}>See all</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                      <View style={styles.seriesGridWrap}>
                        {searchResults.frameworks
                          .slice(0, ALL_TAB_SERIES_CAP)
                          .map((entry) => (
                            <SeriesResultCard
                              key={entry.item.id}
                              entry={entry}
                              cardWidth={seriesCardWidth}
                            />
                          ))}
                      </View>
                    </View>
                  )}
                </ScrollView>
              ) : activeFilter === "Books" || activeFilter === "Audio" ? (
                <FlatList
                  key="grid-3col"
                  data={activeTabItems}
                  keyExtractor={entryKeyExtractor}
                  numColumns={3}
                  columnWrapperStyle={styles.booksColumnWrap}
                  contentContainerStyle={[
                    styles.resultsScrollContent,
                    { paddingBottom: bottomPad },
                  ]}
                  showsVerticalScrollIndicator={false}
                  overScrollMode="never"
                  initialNumToRender={9}
                  maxToRenderPerBatch={6}
                  windowSize={5}
                  removeClippedSubviews={Platform.OS === "ios"}
                  renderItem={renderGridBookItem}
                />
              ) : (
                <FlatList
                  key="grid-2col"
                  data={activeTabItems}
                  keyExtractor={entryKeyExtractor}
                  numColumns={2}
                  columnWrapperStyle={styles.seriesColumnWrap}
                  contentContainerStyle={[
                    styles.resultsScrollContent,
                    { paddingBottom: bottomPad },
                  ]}
                  showsVerticalScrollIndicator={false}
                  overScrollMode="never"
                  initialNumToRender={6}
                  maxToRenderPerBatch={4}
                  windowSize={5}
                  removeClippedSubviews={Platform.OS === "ios"}
                  renderItem={renderGridSeriesItem}
                />
              )}
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: SURFACE_BG },
  homeScrollContent: { paddingHorizontal: GUTTER },
  header: { marginBottom: 16 },
  headerTitle: {
    fontSize: 30,
    fontWeight: "800",
    color: "#ffffff",
    letterSpacing: -0.4,
  },
  headerSubtitle: { fontSize: 13.5, color: "#94a3b8", marginTop: 4 },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SURFACE_CARD,
    borderRadius: 16,
    height: 50,
    paddingHorizontal: 15,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    marginBottom: 22,
  },
  searchPlaceholder: {
    flex: 1,
    color: "#64748b",
    fontSize: 14.5,
    paddingHorizontal: 12,
  },
  offlineCard: {
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    borderRadius: 14,
    padding: 16,
    marginBottom: 22,
    alignItems: "center",
  },
  offlineCardTitle: { color: "#ffffff", fontSize: 15, fontWeight: "700" },
  offlineCardSub: {
    color: "#94a3b8",
    fontSize: 12.5,
    textAlign: "center",
    marginTop: 4,
    lineHeight: 18,
  },
  retrySmallBtn: {
    marginTop: 12,
    backgroundColor: ACCENT,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 10,
  },
  retrySmallBtnText: { color: "#090c14", fontSize: 13, fontWeight: "800" },

  section: { marginBottom: 24 },
  sectionHeading: { fontSize: 16, fontWeight: "700", color: "#ffffff" },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  seeAllLink: { fontSize: 13, fontWeight: "700", color: ACCENT },
  sectionTitleLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
  viewAllText: { fontSize: 13.5, fontWeight: "600", color: ACCENT },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
  popularChip: {
    backgroundColor: SURFACE_CARD,
    paddingHorizontal: 14,
    paddingVertical: 8.5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  popularChipText: { fontSize: 13, fontWeight: "500", color: "#e2e8f0" },
  topicChip: {
    backgroundColor: "rgba(0, 210, 180, 0.1)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.28)",
  },
  topicChipText: { fontSize: 13, fontWeight: "600", color: ACCENT },
  trendingListContent: { paddingRight: 10, gap: 12 },
  trendingCard: { width: 122 },
  trendingCoverWrapper: {
    width: 122,
    height: 175,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: SURFACE_CARD,
    marginBottom: 8,
    position: "relative",
  },
  trendingCoverImage: { width: "100%", height: "100%" },
  trendingBadge: {
    position: "absolute",
    top: 8,
    right: 8,
    backgroundColor: "rgba(15, 19, 29, 0.88)",
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  audioBadge: { backgroundColor: "rgba(2, 132, 199, 0.9)" },
  trendingBadgeText: { fontSize: 10, fontWeight: "700", color: "#ffffff" },
  trendingTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: "#ffffff",
    lineHeight: 17,
  },
  trendingAuthor: { fontSize: 11.5, color: "#94a3b8", marginTop: 2 },
  subViewContainer: { flex: 1 },
  headerInputBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: GUTTER,
    paddingBottom: 12,
    gap: 10,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    alignItems: "center",
    justifyContent: "center",
  },
  inputWrapper: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SURFACE_CARD,
    borderRadius: 16,
    height: 44,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  textInput: {
    flex: 1,
    color: "#ffffff",
    fontSize: 14.5,
    paddingHorizontal: 10,
    paddingVertical: 0,
  },
  clearBtn: { padding: 2 },
  typingScrollContent: { paddingHorizontal: GUTTER, paddingTop: 6 },
  sectionWrap: { marginBottom: 22 },
  sectionTitleText: { fontSize: 15, fontWeight: "700", color: "#ffffff" },
  clearAllBtnText: { fontSize: 13, fontWeight: "600", color: ACCENT },
  recentChipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  recentChip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SURFACE_CARD,
    paddingLeft: 13,
    paddingRight: 8,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    gap: 6,
  },
  recentChipText: { fontSize: 13, color: "#e2e8f0" },
  chipDeleteBtn: { padding: 2 },
  suggestedItemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: BORDER_HAIRLINE,
  },
  suggestedItemLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  suggestedItemText: { fontSize: 14.5, color: "#e2e8f0", flex: 1 },
  typeaheadLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#64748b",
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  directHitRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: BORDER_HAIRLINE,
    gap: 12,
  },
  directHitThumb: {
    width: 40,
    height: 56,
    borderRadius: 6,
    backgroundColor: SURFACE_CARD,
  },
  directHitMeta: { flex: 1 },
  directHitTitle: { fontSize: 14.5, fontWeight: "600", color: "#ffffff" },
  directHitSub: { fontSize: 12, color: "#94a3b8", marginTop: 2 },
  directHitKindPill: {
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_HAIRLINE,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
  },
  directHitKindText: { fontSize: 11, fontWeight: "600", color: "#cbd5e1" },
  searchAllRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(0, 210, 180, 0.08)",
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.25)",
    marginTop: 4,
    gap: 10,
  },
  searchAllText: { flex: 1, fontSize: 14, fontWeight: "600", color: ACCENT },
  filterChipsRow: { marginBottom: 10 },
  filterChipsScroll: { paddingHorizontal: GUTTER, gap: 8 },
  filterTabPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  filterTabPillActive: {
    backgroundColor: ACCENT,
    borderColor: ACCENT,
  },
  filterTabPillDimmed: { opacity: 0.48 },
  filterTabPillText: { fontSize: 13, fontWeight: "600", color: "#cbd5e1" },
  filterTabPillTextActive: { color: "#090c14", fontWeight: "700" },
  resultsMetaBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: GUTTER,
    paddingBottom: 10,
  },
  resultsCountText: { fontSize: 13, color: "#94a3b8", fontWeight: "500" },
  fuzzyNoteText: { fontSize: 11.5, color: ACCENT, marginTop: 2 },
  resultsScrollContent: { paddingHorizontal: GUTTER, paddingTop: 4 },
  resultsSection: { marginBottom: 24 },
  gridHeaderTitle: { fontSize: 16, fontWeight: "700", color: "#ffffff" },
  booksGridWrap: { flexDirection: "row", flexWrap: "wrap", gap: BOOK_GAP },
  booksColumnWrap: { gap: BOOK_GAP, marginBottom: 14 },
  seriesGridWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  seriesColumnWrap: { justifyContent: "space-between" },
  bookCard: { marginBottom: 6 },
  bookCoverWrapper: {
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: SURFACE_CARD,
    marginBottom: 6,
    position: "relative",
  },
  bookCoverImage: { width: "100%", height: "100%" },
  bookTypeBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    backgroundColor: "rgba(15, 19, 29, 0.88)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  bookTypeBadgeText: { fontSize: 9.5, fontWeight: "700", color: "#ffffff" },
  proBadge: {
    position: "absolute",
    top: 6,
    left: 6,
    backgroundColor: "rgba(245, 158, 11, 0.92)",
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  proBadgeText: { fontSize: 9, fontWeight: "800", color: "#090c14" },
  durationBadge: {
    position: "absolute",
    bottom: 6,
    right: 6,
    backgroundColor: "rgba(15, 19, 29, 0.85)",
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  durationBadgeText: { fontSize: 9.5, fontWeight: "600", color: "#e2e8f0" },
  bookTitle: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "#ffffff",
    lineHeight: 16,
  },
  bookAuthor: { fontSize: 11, color: "#94a3b8", marginTop: 2 },
  matchedChapterHint: {
    fontSize: 11,
    color: ACCENT,
    marginTop: 4,
    fontWeight: "500",
  },
  emptyStateContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 36,
    paddingHorizontal: 20,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "rgba(0, 210, 180, 0.1)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#ffffff",
    textAlign: "center",
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13.5,
    color: "#94a3b8",
    textAlign: "center",
    lineHeight: 19,
    marginBottom: 16,
  },
  resetFilterBtn: {
    backgroundColor: ACCENT,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 12,
  },
  resetFilterBtnText: { fontSize: 13.5, fontWeight: "800", color: "#090c14" },
  rescueSection: { marginTop: 10, marginBottom: 22 },
  rescueHeading: {
    fontSize: 15,
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 12,
  },
});