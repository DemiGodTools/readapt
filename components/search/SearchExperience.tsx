import React, { useEffect, useState, useMemo, useCallback, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  Pressable,
  TouchableOpacity,
  ScrollView,
  FlatList,
  Dimensions,
  Vibration,
  BackHandler,
  Modal,
  Animated,
  Easing,
  Keyboard,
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
  SortOption,
  getLiveTypeahead,
  runSearchQuery,
} from "../../lib/searchEngine";

const { width: SCREEN_WIDTH } = Dimensions.get("window");

const HORIZONTAL_PADDING = 16;
const BOOK_GAP = 10;
const BOOK_CARD_WIDTH = Math.floor(
  (SCREEN_WIDTH - HORIZONTAL_PADDING * 2 - BOOK_GAP * 2) / 3
);
const BOOK_COVER_HEIGHT = Math.round(BOOK_CARD_WIDTH * 1.45);

const SERIES_GAP = 12;
const SERIES_CARD_WIDTH = Math.floor(
  (SCREEN_WIDTH - HORIZONTAL_PADDING * 2 - SERIES_GAP) / 2
);

const RECENT_SEARCHES_KEY = "@readapt_recent_searches";
const SEARCH_INDEX_CACHE_KEY = "@readapt_search_index_v1";
const SEARCH_INDEX_ETAG_KEY = "@readapt_search_index_etag_v1";
const SEARCH_INDEX_TS_KEY = "@readapt_search_index_ts_v1";
const INDEX_TTL_MS = 15 * 60 * 1000; // 15 minutes client-side refresh interval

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

const SORT_OPTIONS: { key: SortOption; label: string; desc: string }[] = [
  { key: "relevance", label: "Relevance", desc: "Best match for your search" },
  { key: "popular", label: "Most Popular", desc: "Highest liked & joined" },
  { key: "newest", label: "Newest First", desc: "Recently added or updated" },
  { key: "quickest", label: "Quickest", desc: "Shortest read or listen time" },
];

const getOptimizedThumb = (url?: string, width = 180, height = 260): string => {
  if (!url) {
    return "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?q=80&w=300&auto=format&fit=crop";
  }
  if (url.includes("cloudinary.com") && url.includes("/upload/")) {
    return url.replace("/upload/", `/upload/c_fill,w_${width},h_${height},q_auto,f_auto/`);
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

// SVG Icons
const BackIcon = () => (
  <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
    <Path
      d="M19 12H5M5 12L12 19M5 12L12 5"
      stroke="#ffffff"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const SearchIcon = ({ color = "#9ca3af", size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="11" cy="11" r="7" stroke={color} strokeWidth={2} />
    <Path d="M20 20L16.5 16.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
  </Svg>
);

const ClearIcon = ({ size = 18 }: { size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="10" fill="#334155" />
    <Path d="M15 9L9 15M9 9L15 15" stroke="#ffffff" strokeWidth={1.75} strokeLinecap="round" />
  </Svg>
);

const TrendingFlameIcon = () => (
  <Svg viewBox="0 0 640 640" width={18} height={18} fill="#f97316">
    <Path d="M281.6 93.9L297.6 72.6C301.6 67.2 308 64 314.7 64C326.4 64 336 73.6 336 85.3L336 107.4C336 120.5 341.4 133.1 350.9 142.1L435.6 223C484.4 269.6 512 334.2 512 401.7C512 498 434 576 337.7 576L320 576C214 576 128 490 128 384L128 380.2C128 331.4 147.4 284.6 181.9 250.1L185.4 246.6C189.6 242.4 195.4 240 201.4 240C213.9 240 224 250.1 224 262.6L224 352C224 387.3 252.7 416 288 416C323.3 416 352 387.3 352 352L352 348.1C352 330.1 344.8 312.8 332.1 300.1L293.5 261.5C269.5 237.5 256 204.8 256 170.8C256 143.1 265 116 281.6 93.9z" />
  </Svg>
);

const ClockIcon = () => (
  <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" stroke="#9ca3af" strokeWidth={2} />
    <Path d="M12 7V12L15 14" stroke="#9ca3af" strokeWidth={2} strokeLinecap="round" />
  </Svg>
);

const ChevronRightIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Path d="M9 18L15 12L9 6" stroke="#64748b" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const ChevronDownIcon = () => (
  <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
    <Path d="M6 9L12 15L18 9" stroke="#9ca3af" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const SmallCloseIcon = () => (
  <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
    <Path d="M18 6L6 18M6 6L18 18" stroke="#94a3b8" strokeWidth={2.2} strokeLinecap="round" />
  </Svg>
);

const IndexSyncLoader = () => {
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
          <SearchIcon color="#2dd4bf" size={24} />
        </View>
      </View>
      <Text style={loaderStyles.titleText}>Syncing library catalog...</Text>
      <Text style={loaderStyles.subText}>Preparing instant offline search</Text>
    </View>
  );
};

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
    borderColor: "#2dd4bf",
    backgroundColor: "rgba(45, 212, 191, 0.08)",
  },
  centerBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#161d2d",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.3)",
  },
  titleText: { fontSize: 15, fontWeight: "700", color: "#ffffff", marginBottom: 4 },
  subText: { fontSize: 12.5, color: "#94a3b8" },
});

interface SearchExperienceProps {
  mode: "tab" | "screen";
  initialQuery?: string;
}

export default function SearchExperience({ mode, initialQuery }: SearchExperienceProps) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user } = useUser();
  const { showToast } = useToast();
  const inputRef = useRef<TextInput>(null);

  const [viewMode, setViewMode] = useState<"home" | "typing" | "results">(
    initialQuery ? "results" : mode === "screen" ? "typing" : "home"
  );
  const [query, setQuery] = useState(initialQuery || "");
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery || "");
  const [activeSearchTerm, setActiveSearchTerm] = useState(initialQuery || "");
  const [activeFilter, setActiveFilter] = useState<FilterTab>("All");
  const [freeOnly, setFreeOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>("relevance");
  const [sortModalVisible, setSortModalVisible] = useState(false);

  const [catalogItems, setCatalogItems] = useState<SearchIndexItem[]>([]);
  const [categories, setCategories] = useState<SearchIndexCategory[]>([]);
  const [isLoadingIndex, setIsLoadingIndex] = useState(true);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [requestedQueries, setRequestedQueries] = useState<Record<string, boolean>>({});

  // Load recent searches
  useEffect(() => {
    AsyncStorage.getItem(RECENT_SEARCHES_KEY)
      .then((raw) => {
        if (!raw) return;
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
      AsyncStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated)).catch(() => {});
      return updated;
    });
  }, []);

  const removeRecentSearch = useCallback((termToRemove: string) => {
    try {
      Vibration.vibrate(6);
    } catch {}
    setRecentSearches((prev) => {
      const updated = prev.filter((item) => item !== termToRemove);
      AsyncStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated)).catch(() => {});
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

  // Hydrate full catalog search-index (0ms AsyncStorage + ETag CDN-cached sync)
  useEffect(() => {
    let isMounted = true;

    const hydrate = async () => {
      let hasCached = false;
      let cachedEtag: string | null = null;
      let cachedTs = 0;

      try {
        const [rawIndex, rawEtag, rawTs] = await Promise.all([
          AsyncStorage.getItem(SEARCH_INDEX_CACHE_KEY),
          AsyncStorage.getItem(SEARCH_INDEX_ETAG_KEY),
          AsyncStorage.getItem(SEARCH_INDEX_TS_KEY),
        ]);

        if (rawIndex && isMounted) {
          const parsed: SearchIndexPayload = JSON.parse(rawIndex);
          if (Array.isArray(parsed?.items) && parsed.items.length > 0) {
            setCatalogItems(parsed.items);
            setCategories(Array.isArray(parsed.categories) ? parsed.categories : []);
            setIsLoadingIndex(false);
            hasCached = true;
          }
        }
        cachedEtag = rawEtag;
        cachedTs = rawTs ? Number(rawTs) : 0;
      } catch {}

      const isFresh = hasCached && Date.now() - cachedTs < INDEX_TTL_MS;
      if (isFresh) return;

      try {
        const res = await api.get("/search-index", {
          headers: cachedEtag ? { "If-None-Match": cachedEtag } : undefined,
          validateStatus: (status) => status === 200 || status === 304,
          timeout: 12000,
        });

        if (!isMounted) return;

        if (res.status === 304) {
          AsyncStorage.setItem(SEARCH_INDEX_TS_KEY, String(Date.now())).catch(() => {});
          setIsLoadingIndex(false);
          return;
        }

        const payload: SearchIndexPayload = res?.data;
        if (payload && Array.isArray(payload.items)) {
          setCatalogItems(payload.items);
          setCategories(Array.isArray(payload.categories) ? payload.categories : []);
          setIsLoadingIndex(false);

          const nextEtag = res.headers?.etag || res.headers?.ETag;
          AsyncStorage.setItem(SEARCH_INDEX_CACHE_KEY, JSON.stringify(payload)).catch(() => {});
          AsyncStorage.setItem(SEARCH_INDEX_TS_KEY, String(Date.now())).catch(() => {});
          if (nextEtag) {
            AsyncStorage.setItem(SEARCH_INDEX_ETAG_KEY, String(nextEtag)).catch(() => {});
          }
        }
      } catch {
        // Graceful fallback to cached_feed_data if /search-index is unreachable or not yet deployed
        if (!hasCached && isMounted) {
          try {
            const rawFeed = await AsyncStorage.getItem("cached_feed_data");
            if (rawFeed) {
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
                  categoryName: typeof doc.category === "object" ? String(doc.category?.name || "") : "",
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
                  categoryName: typeof s.category === "object" ? String(s.category?.name || "") : "",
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
              if (fallbackItems.length > 0 && isMounted) {
                setCatalogItems(fallbackItems);
              }
            }
          } catch {}
        }
        if (isMounted) setIsLoadingIndex(false);
      }
    };

    hydrate();
    return () => {
      isMounted = false;
    };
  }, []);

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

  // Trending books for Home & Zero-Result Rescue
  const trendingBooks = useMemo(() => {
    const books = catalogItems.filter((i) => i.kind === "book");
    const flagged = books.filter((b) => b.isTrending).sort((a, b) => b.likes - a.likes);
    const pool = flagged.length >= 6 ? flagged : [...books].sort((a, b) => b.likes - a.likes);
    return pool.slice(0, 8);
  }, [catalogItems]);

  const popularChips = useMemo(() => {
    const catNames = categories.slice(0, 5).map((c) => c.name);
    const topTitles = trendingBooks.slice(0, 3).map((b) => b.title);
    const combined = Array.from(new Set([...topTitles, ...catNames, ...FALLBACK_POPULAR]));
    return combined.slice(0, 8);
  }, [categories, trendingBooks]);

  // 120ms smart debounce for thumbnail-heavy direct hits (text suggestions remain 0ms)
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery("");
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 120);
    return () => clearTimeout(timer);
  }, [query]);

  // Live 0ms text typeahead (topics & authors) + 120ms debounced direct-hit cards (2+ chars)
  const instantTypeahead = useMemo(
    () => getLiveTypeahead(query, catalogItems, categories),
    [query, catalogItems, categories]
  );

  const debouncedDirectHits = useMemo(() => {
    if (debouncedQuery.trim().length < 2) return [];
    return getLiveTypeahead(debouncedQuery, catalogItems, categories).directHits;
  }, [debouncedQuery, catalogItems, categories]);

  // Full Scored Search Results
  const searchResults = useMemo(
    () => runSearchQuery(activeSearchTerm, catalogItems, { freeOnly, sortBy }),
    [activeSearchTerm, catalogItems, freeOnly, sortBy]
  );

  // Active tab filtered items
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

      setQuery(clean);
      setActiveSearchTerm(clean);
      setActiveFilter("All");
      saveRecentSearch(clean);
      Keyboard.dismiss();
      setViewMode("results");

      const res = runSearchQuery(clean, catalogItems, { freeOnly, sortBy });
      trackEvent("search_performed", {
        query: clean.slice(0, 80),
        results_count: res.totalCount,
      });
      if (res.totalCount === 0 && catalogItems.length > 0) {
        trackEvent("search_zero_results", { query: clean.slice(0, 80) });
      }
    },
    [catalogItems, freeOnly, saveRecentSearch, sortBy]
  );

  const handleOpenItem = useCallback(
    (item: SearchIndexItem, fromSearch = false) => {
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
          title: accessCheck.reason || "Upgrade your subscription to access this content.",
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

  const handleRequestBook = useCallback(() => {
    const clean = activeSearchTerm.trim();
    if (!clean || requestedQueries[clean]) return;
    try {
      Vibration.vibrate(8);
    } catch {}
    setRequestedQueries((prev) => ({ ...prev, [clean]: true }));
    trackEvent("book_request", { query: clean.slice(0, 80) });
    showToast({ title: `Requested "${clean}" — we'll look into adding it!` });
  }, [activeSearchTerm, requestedQueries, showToast]);

  // Hardware back handler scoped to screen focus
  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (sortModalVisible) {
          setSortModalVisible(false);
          return true;
        }
        if (viewMode === "results") {
          setViewMode("typing");
          return true;
        }
        if (viewMode === "typing") {
          if (mode === "screen") {
            navigation.goBack();
          } else {
            setViewMode("home");
          }
          return true;
        }
        return false;
      };
      const sub = BackHandler.addEventListener("hardwareBackPress", onBackPress);
      return () => sub.remove();
    }, [mode, navigation, sortModalVisible, viewMode])
  );

  const handleHeaderBack = () => {
    try {
      Vibration.vibrate(6);
    } catch {}
    if (viewMode === "results") {
      setViewMode("typing");
    } else if (viewMode === "typing") {
      if (mode === "screen") {
        navigation.goBack();
      } else {
        setViewMode("home");
      }
    }
  };

  const activeSortLabel = SORT_OPTIONS.find((s) => s.key === sortBy)?.label || "Relevance";
  const bottomPad = mode === "tab" ? insets.bottom + 90 : insets.bottom + 40;

  const renderBookCard = (item: SearchIndexItem, idx: number, fromSearch = false) => {
    const isAudio = item.mediaType === "audio";
    const isLocked = !canUserAccessChapter(user, item.forPlan ?? 0).allowed;
    const durationLabel = formatDurationBadge(item);

    return (
      <TouchableOpacity
        key={`${item.id}-${idx}`}
        style={styles.bookCard}
        activeOpacity={0.8}
        onPress={() => handleOpenItem(item, fromSearch)}>
        <View style={styles.bookCoverWrapper}>
          <CachedImage
            uri={isRenderableUrl(item.cover) ? getOptimizedThumb(item.cover, 180, 260) : null}
            label={item.title}
            style={styles.bookCoverImage}
            letterSize={38}
          />
          <View style={[styles.bookTypeBadge, isAudio && styles.audioBadge]}>
            <Text style={styles.bookTypeBadgeText}>{isAudio ? "Audio" : "Book"}</Text>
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
  };

  const renderSeriesCard = (entry: ScoredSearchItem, idx: number) => {
    const s = entry.item;
    return (
      <View key={`${s.id}-${idx}`} style={{ width: SERIES_CARD_WIDTH, marginBottom: 14 }}>
        <SeriesCard
          id={s.id}
          title={s.title}
          author={s.author || "READAPT"}
          cover={s.cover}
          chapterCount={s.chapterCount}
          type={s.kind === "framework" ? "framework" : "normal"}
          cardWidth={SERIES_CARD_WIDTH}
        />
        {entry.matchedChapter && (
          <Text style={styles.matchedChapterHint} numberOfLines={1}>
            Includes: {entry.matchedChapter}
          </Text>
        )}
      </View>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top + 10, 24) }]}>
      {/* ============================================================ */}
      {/* 1. HOME STATE                                                */}
      {/* ============================================================ */}
      {viewMode === "home" && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.homeScrollContent, { paddingBottom: bottomPad }]}>
          <View style={styles.header}>
            <Text style={styles.headerTitle}>Search</Text>
            <Text style={styles.headerSubtitle}>
              Books, Audio, Series, Frameworks & Topics
            </Text>
          </View>

          <Pressable
            style={styles.searchBar}
            android_ripple={{ color: "rgba(255, 255, 255, 0.08)" }}
            onPress={() => {
              try {
                Vibration.vibrate(6);
              } catch {}
              setViewMode("typing");
            }}>
            <SearchIcon color="#9ca3af" size={19} />
            <Text style={styles.searchPlaceholder}>
              Search books, authors, topics...
            </Text>
          </Pressable>

          {/* Recent Searches */}
          {recentSearches.length > 0 && (
            <View style={styles.section}>
              <View style={styles.sectionTitleRow}>
                <View style={styles.sectionTitleLeft}>
                  <ClockIcon />
                  <Text style={styles.sectionHeading}>Recent</Text>
                </View>
                <TouchableOpacity onPress={clearAllRecentSearches} activeOpacity={0.7}>
                  <Text style={styles.clearAllBtnText}>Clear All</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.chipsWrap}>
                {recentSearches.slice(0, 6).map((term, idx) => (
                  <View key={`${term}-${idx}`} style={styles.recentChip}>
                    <TouchableOpacity
                      activeOpacity={0.75}
                      onPress={() => handleExecuteSearch(term)}>
                      <Text style={styles.recentChipText}>{term}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => removeRecentSearch(term)}
                      hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                      style={styles.chipDeleteBtn}>
                      <SmallCloseIcon />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* Popular Searches */}
          <View style={styles.section}>
            <Text style={[styles.sectionHeading, { marginBottom: 12 }]}>Popular Searches</Text>
            <View style={styles.chipsWrap}>
              {popularChips.map((term, index) => (
                <TouchableOpacity
                  key={`${term}-${index}`}
                  style={styles.popularChip}
                  activeOpacity={0.75}
                  onPress={() => handleExecuteSearch(term)}>
                  <Text style={styles.popularChipText}>{term}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* Browse by Topic */}
          {categories.length > 0 && (
            <View style={styles.section}>
              <Text style={[styles.sectionHeading, { marginBottom: 12 }]}>Browse Topics</Text>
              <View style={styles.chipsWrap}>
                {categories.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={styles.topicChip}
                    activeOpacity={0.75}
                    onPress={() => handleExecuteSearch(cat.name)}>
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
                  onPress={() => safeNavigate(navigation, "TrendingBooks")}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.viewAllText}>View All</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.trendingListContent}>
                {trendingBooks.map((book, idx) => {
                  const isAudio = book.mediaType === "audio";
                  return (
                    <TouchableOpacity
                      key={book.id || idx}
                      style={styles.trendingCard}
                      activeOpacity={0.8}
                      onPress={() => handleOpenItem(book, false)}>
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
                        <View style={[styles.trendingBadge, isAudio && styles.audioBadge]}>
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
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <BackIcon />
            </TouchableOpacity>

            <View style={styles.inputWrapper}>
              <SearchIcon color="#9ca3af" size={18} />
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
                onSubmitEditing={() => handleExecuteSearch(query)}
              />
              {query.length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setQuery("");
                    setViewMode("typing");
                    inputRef.current?.focus();
                  }}
                  style={styles.clearBtn}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                  <ClearIcon size={16} />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {viewMode === "typing" && (
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[styles.typingScrollContent, { paddingBottom: bottomPad }]}>
            {query.trim().length === 0 ? (
              <>
                {recentSearches.length > 0 && (
                  <View style={styles.sectionWrap}>
                    <View style={styles.sectionTitleRow}>
                      <View style={styles.sectionTitleLeft}>
                        <ClockIcon />
                        <Text style={styles.sectionTitleText}>Recent Searches</Text>
                      </View>
                      <TouchableOpacity onPress={clearAllRecentSearches} activeOpacity={0.7}>
                        <Text style={styles.clearAllBtnText}>Clear All</Text>
                      </TouchableOpacity>
                    </View>
                    <View style={styles.recentChipsWrap}>
                      {recentSearches.map((term, index) => (
                        <View key={`${term}-${index}`} style={styles.recentChip}>
                          <TouchableOpacity
                            activeOpacity={0.75}
                            onPress={() => handleExecuteSearch(term)}>
                            <Text style={styles.recentChipText}>{term}</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => removeRecentSearch(term)}
                            hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                            style={styles.chipDeleteBtn}>
                            <SmallCloseIcon />
                          </TouchableOpacity>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

                <View style={styles.sectionWrap}>
                  <View style={[styles.sectionTitleLeft, { marginBottom: 10 }]}>
                    <SearchIcon color="#9ca3af" size={17} />
                    <Text style={styles.sectionTitleText}>Suggested Topics</Text>
                  </View>
                  {popularChips.map((item, index) => (
                    <TouchableOpacity
                      key={`${item}-${index}`}
                      style={styles.suggestedItemRow}
                      activeOpacity={0.65}
                      onPress={() => handleExecuteSearch(item)}>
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
                {/* Direct Top Matches (120ms debounced, 2+ chars to prevent thumbnail churn) */}
                {debouncedDirectHits.length > 0 && (
                  <View style={styles.sectionWrap}>
                    <Text style={styles.typeaheadLabel}>TOP MATCHES</Text>
                    {debouncedDirectHits.map((hit) => (
                      <TouchableOpacity
                        key={hit.id}
                        style={styles.directHitRow}
                        activeOpacity={0.7}
                        onPress={() => handleOpenItem(hit, true)}>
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

                {/* Instant 0ms Topic & Query Suggestions */}
                {instantTypeahead.topics.length > 0 && (
                  <View style={styles.sectionWrap}>
                    <Text style={styles.typeaheadLabel}>SUGGESTIONS</Text>
                    {instantTypeahead.topics.map((topic) => (
                      <TouchableOpacity
                        key={topic}
                        style={styles.suggestedItemRow}
                        activeOpacity={0.65}
                        onPress={() => handleExecuteSearch(topic)}>
                        <View style={styles.suggestedItemLeft}>
                          <SearchIcon color="#64748b" size={16} />
                          <Text style={styles.suggestedItemText}>{topic}</Text>
                        </View>
                        <ChevronRightIcon />
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {/* Authors */}
                {instantTypeahead.authors.length > 0 && (
                  <View style={styles.sectionWrap}>
                    <Text style={styles.typeaheadLabel}>AUTHORS</Text>
                    {instantTypeahead.authors.map((author) => (
                      <TouchableOpacity
                        key={author}
                        style={styles.suggestedItemRow}
                        activeOpacity={0.65}
                        onPress={() => handleExecuteSearch(author)}>
                        <View style={styles.suggestedItemLeft}>
                          <SearchIcon color="#2dd4bf" size={16} />
                          <Text style={styles.suggestedItemText}>{author}</Text>
                        </View>
                        <ChevronRightIcon />
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {/* Search All Results Row */}
                <TouchableOpacity
                  style={styles.searchAllRow}
                  activeOpacity={0.75}
                  onPress={() => handleExecuteSearch(query)}>
                  <SearchIcon color="#2dd4bf" size={17} />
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

          {/* Filter Chips Row with Live Counts + Free Only Toggle */}
          <View style={styles.filterChipsRow}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterChipsScroll}>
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
                    }}>
                    <Text
                      style={[
                        styles.filterTabPillText,
                        isActive && styles.filterTabPillTextActive,
                      ]}>
                      {tab} ({count})
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                style={[styles.filterTabPill, freeOnly && styles.freeToggleActive]}
                activeOpacity={0.75}
                onPress={() => {
                  try {
                    Vibration.vibrate(6);
                  } catch {}
                  setFreeOnly((v) => !v);
                }}>
                <Text
                  style={[
                    styles.filterTabPillText,
                    freeOnly && styles.freeToggleTextActive,
                  ]}>
                  Free Only
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>

          {/* Meta Bar + Working Sort Button */}
          <View style={styles.resultsMetaBar}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.resultsCountText} numberOfLines={1}>
                {searchResults.totalCount}{" "}
                {searchResults.totalCount === 1 ? "result" : "results"} for "{activeSearchTerm}"
              </Text>
              {searchResults.correctedNote && (
                <Text style={styles.fuzzyNoteText} numberOfLines={1}>
                  Closest match: {searchResults.correctedNote}
                </Text>
              )}
            </View>

            <TouchableOpacity
              style={styles.sortSelector}
              activeOpacity={0.75}
              onPress={() => {
                try {
                  Vibration.vibrate(6);
                } catch {}
                setSortModalVisible(true);
              }}>
              <Text style={styles.sortSelectorText}>Sort: {activeSortLabel}</Text>
              <ChevronDownIcon />
            </TouchableOpacity>
          </View>

          {isLoadingIndex && catalogItems.length === 0 ? (
            <IndexSyncLoader />
          ) : searchResults.totalCount === 0 ? (
            /* SMART NO-RESULTS RESCUE */
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.resultsScrollContent, { paddingBottom: bottomPad }]}>
              <View style={styles.emptyStateContainer}>
                <View style={styles.emptyIconCircle}>
                  <SearchIcon color="#2dd4bf" size={30} />
                </View>
                <Text style={styles.emptyTitle}>
                  No exact matches for "{activeSearchTerm}"
                </Text>
                <Text style={styles.emptySubtitle}>
                  Try a broader keyword, explore a topic below, or request this title.
                </Text>

                <TouchableOpacity
                  style={[
                    styles.requestBookBtn,
                    requestedQueries[activeSearchTerm.trim()] && styles.requestBookBtnDone,
                  ]}
                  activeOpacity={0.8}
                  disabled={Boolean(requestedQueries[activeSearchTerm.trim()])}
                  onPress={handleRequestBook}>
                  <Text style={styles.requestBookBtnText}>
                    {requestedQueries[activeSearchTerm.trim()]
                      ? "✓ Request Logged"
                      : `Request "${activeSearchTerm.trim()}"`}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.rescueSection}>
                <Text style={styles.rescueHeading}>Try Popular Topics</Text>
                <View style={styles.chipsWrap}>
                  {popularChips.map((chip) => (
                    <TouchableOpacity
                      key={chip}
                      style={styles.popularChip}
                      activeOpacity={0.75}
                      onPress={() => handleExecuteSearch(chip)}>
                      <Text style={styles.popularChipText}>{chip}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {trendingBooks.length > 0 && (
                <View style={styles.rescueSection}>
                  <Text style={styles.rescueHeading}>Trending Instead</Text>
                  <View style={styles.booksGridWrap}>
                    {trendingBooks.slice(0, 6).map((b, i) => renderBookCard(b, i, false))}
                  </View>
                </View>
              )}
            </ScrollView>
          ) : activeTabItems.length === 0 ? (
            /* TAB-SPECIFIC EMPTY STATE (NO MORE BLANK SCREEN) */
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
                onPress={() => {
                  setFreeOnly(false);
                  setActiveFilter("All");
                }}>
                <Text style={styles.resetFilterBtnText}>
                  Show All ({searchResults.totalCount})
                </Text>
              </TouchableOpacity>
            </View>
          ) : activeFilter === "All" ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.resultsScrollContent, { paddingBottom: bottomPad }]}>
              {searchResults.books.length > 0 && (
                <View style={styles.resultsSection}>
                  <Text style={styles.gridHeaderTitle}>
                    Books & Audio ({searchResults.books.length})
                  </Text>
                  <View style={styles.booksGridWrap}>
                    {searchResults.books.map((entry, idx) =>
                      renderBookCard(entry.item, idx, true)
                    )}
                  </View>
                </View>
              )}

              {searchResults.series.length > 0 && (
                <View style={styles.resultsSection}>
                  <Text style={styles.gridHeaderTitle}>
                    Series ({searchResults.series.length})
                  </Text>
                  <View style={styles.seriesGridWrap}>
                    {searchResults.series.map((entry, idx) => renderSeriesCard(entry, idx))}
                  </View>
                </View>
              )}

              {searchResults.frameworks.length > 0 && (
                <View style={styles.resultsSection}>
                  <Text style={styles.gridHeaderTitle}>
                    Frameworks ({searchResults.frameworks.length})
                  </Text>
                  <View style={styles.seriesGridWrap}>
                    {searchResults.frameworks.map((entry, idx) => renderSeriesCard(entry, idx))}
                  </View>
                </View>
              )}
            </ScrollView>
          ) : activeFilter === "Books" || activeFilter === "Audio" ? (
            <FlatList
              key={`grid-books-${activeFilter}`}
              data={activeTabItems}
              keyExtractor={(entry) => entry.item.id}
              numColumns={3}
              columnWrapperStyle={styles.booksColumnWrap}
              contentContainerStyle={[styles.resultsScrollContent, { paddingBottom: bottomPad }]}
              showsVerticalScrollIndicator={false}
              renderItem={({ item: entry, index }) => renderBookCard(entry.item, index, true)}
            />
          ) : (
            <FlatList
              key={`grid-series-${activeFilter}`}
              data={activeTabItems}
              keyExtractor={(entry) => entry.item.id}
              numColumns={2}
              columnWrapperStyle={styles.seriesColumnWrap}
              contentContainerStyle={[styles.resultsScrollContent, { paddingBottom: bottomPad }]}
              showsVerticalScrollIndicator={false}
              renderItem={({ item: entry, index }) => renderSeriesCard(entry, index)}
            />
          )}
            </>
          )}
        </View>
      )}

      {/* SORT MODAL */}
      <Modal
        visible={sortModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSortModalVisible(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setSortModalVisible(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.modalTitle}>Sort Results By</Text>
            {SORT_OPTIONS.map((opt) => {
              const selected = sortBy === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.modalOption, selected && styles.modalOptionActive]}
                  activeOpacity={0.75}
                  onPress={() => {
                    try {
                      Vibration.vibrate(6);
                    } catch {}
                    setSortBy(opt.key);
                    setSortModalVisible(false);
                  }}>
                  <View>
                    <Text
                      style={[
                        styles.modalOptionTitle,
                        selected && styles.modalOptionTitleActive,
                      ]}>
                      {opt.label}
                    </Text>
                    <Text style={styles.modalOptionDesc}>{opt.desc}</Text>
                  </View>
                  {selected && <Text style={styles.modalCheck}>✓</Text>}
                </TouchableOpacity>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: pallete.bgmain },
  homeScrollContent: { paddingHorizontal: 20 },
  header: { marginBottom: 16 },
  headerTitle: { fontSize: 32, fontWeight: "700", color: "#ffffff", letterSpacing: -0.3 },
  headerSubtitle: { fontSize: 14, color: "#94a3b8", marginTop: 4 },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#131927",
    borderRadius: 26,
    height: 52,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    marginBottom: 24,
  },
  searchPlaceholder: { flex: 1, color: "#64748b", fontSize: 14.5, paddingHorizontal: 12 },
  section: { marginBottom: 26 },
  sectionHeading: { fontSize: 16, fontWeight: "700", color: "#ffffff" },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  sectionTitleLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
  viewAllText: { fontSize: 13.5, fontWeight: "600", color: "#38bdf8" },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  popularChip: {
    backgroundColor: "#181e2c",
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.07)",
  },
  popularChipText: { fontSize: 13.5, fontWeight: "500", color: "#e2e8f0" },
  topicChip: {
    backgroundColor: "rgba(45, 212, 191, 0.09)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.28)",
  },
  topicChipText: { fontSize: 13, fontWeight: "600", color: "#2dd4bf" },
  trendingListContent: { paddingRight: 10, gap: 12 },
  trendingCard: { width: 122 },
  trendingCoverWrapper: {
    width: 122,
    height: 175,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#1a2030",
    marginBottom: 8,
    position: "relative",
  },
  trendingCoverImage: { width: "100%", height: "100%" },
  trendingBadge: {
    position: "absolute",
    top: 8,
    right: 8,
    backgroundColor: "rgba(15, 23, 42, 0.85)",
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  audioBadge: { backgroundColor: "rgba(2, 132, 199, 0.9)" },
  trendingBadgeText: { fontSize: 10, fontWeight: "700", color: "#ffffff" },
  trendingTitle: { fontSize: 13, fontWeight: "600", color: "#ffffff", lineHeight: 17 },
  trendingAuthor: { fontSize: 11.5, color: "#94a3b8", marginTop: 2 },
  subViewContainer: { flex: 1 },
  headerInputBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 10,
  },
  backButton: { padding: 4 },
  inputWrapper: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#131927",
    borderRadius: 22,
    height: 44,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
  },
  textInput: {
    flex: 1,
    color: "#ffffff",
    fontSize: 14.5,
    paddingHorizontal: 10,
    paddingVertical: 0,
  },
  clearBtn: { padding: 2 },
  typingScrollContent: { paddingHorizontal: 16, paddingTop: 6 },
  sectionWrap: { marginBottom: 22 },
  sectionTitleText: { fontSize: 15, fontWeight: "700", color: "#ffffff" },
  clearAllBtnText: { fontSize: 13, fontWeight: "600", color: "#38bdf8" },
  recentChipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  recentChip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#181e2c",
    paddingLeft: 13,
    paddingRight: 8,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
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
    borderBottomColor: "rgba(255, 255, 255, 0.05)",
  },
  suggestedItemLeft: { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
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
    borderBottomColor: "rgba(255, 255, 255, 0.05)",
    gap: 12,
  },
  directHitThumb: { width: 40, height: 56, borderRadius: 6, backgroundColor: "#1a2030" },
  directHitMeta: { flex: 1 },
  directHitTitle: { fontSize: 14.5, fontWeight: "600", color: "#ffffff" },
  directHitSub: { fontSize: 12, color: "#94a3b8", marginTop: 2 },
  directHitKindPill: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
  },
  directHitKindText: { fontSize: 11, fontWeight: "600", color: "#cbd5e1" },
  searchAllRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(45, 212, 191, 0.08)",
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.25)",
    marginTop: 4,
    gap: 10,
  },
  searchAllText: { flex: 1, fontSize: 14, fontWeight: "600", color: "#2dd4bf" },
  filterChipsRow: { marginBottom: 10 },
  filterChipsScroll: { paddingHorizontal: 16, gap: 8 },
  filterTabPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: "#181e2c",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.07)",
  },
  filterTabPillActive: {
    backgroundColor: "#2dd4bf",
    borderColor: "#2dd4bf",
  },
  filterTabPillDimmed: { opacity: 0.5 },
  filterTabPillText: { fontSize: 13, fontWeight: "600", color: "#cbd5e1" },
  filterTabPillTextActive: { color: "#0f172a" },
  freeToggleActive: {
    backgroundColor: "rgba(56, 189, 248, 0.16)",
    borderColor: "#38bdf8",
  },
  freeToggleTextActive: { color: "#38bdf8" },
  resultsMetaBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  resultsCountText: { fontSize: 13, color: "#94a3b8", fontWeight: "500" },
  fuzzyNoteText: { fontSize: 11.5, color: "#2dd4bf", marginTop: 2 },
  sortSelector: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#181e2c",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
  },
  sortSelectorText: { fontSize: 12.5, color: "#e2e8f0", fontWeight: "600" },
  resultsScrollContent: { paddingHorizontal: HORIZONTAL_PADDING, paddingTop: 4 },
  resultsSection: { marginBottom: 24 },
  gridHeaderTitle: { fontSize: 16, fontWeight: "700", color: "#ffffff", marginBottom: 12 },
  booksGridWrap: { flexDirection: "row", flexWrap: "wrap", gap: BOOK_GAP },
  booksColumnWrap: { gap: BOOK_GAP, marginBottom: 14 },
  seriesGridWrap: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  seriesColumnWrap: { justifyContent: "space-between" },
  bookCard: { width: BOOK_CARD_WIDTH, marginBottom: 6 },
  bookCoverWrapper: {
    width: BOOK_CARD_WIDTH,
    height: BOOK_COVER_HEIGHT,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: "#1a2030",
    marginBottom: 6,
    position: "relative",
  },
  bookCoverImage: { width: "100%", height: "100%" },
  bookTypeBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    backgroundColor: "rgba(15, 23, 42, 0.85)",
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
  proBadgeText: { fontSize: 9, fontWeight: "800", color: "#0f172a" },
  durationBadge: {
    position: "absolute",
    bottom: 6,
    right: 6,
    backgroundColor: "rgba(15, 23, 42, 0.82)",
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  durationBadgeText: { fontSize: 9.5, fontWeight: "600", color: "#e2e8f0" },
  bookTitle: { fontSize: 12.5, fontWeight: "600", color: "#ffffff", lineHeight: 16 },
  bookAuthor: { fontSize: 11, color: "#94a3b8", marginTop: 2 },
  matchedChapterHint: {
    fontSize: 11,
    color: "#2dd4bf",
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
    backgroundColor: "rgba(45, 212, 191, 0.1)",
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
  requestBookBtn: {
    backgroundColor: "rgba(45, 212, 191, 0.14)",
    borderWidth: 1,
    borderColor: "#2dd4bf",
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 20,
  },
  requestBookBtnDone: {
    backgroundColor: "rgba(34, 197, 94, 0.14)",
    borderColor: "#22c55e",
  },
  requestBookBtnText: { fontSize: 13.5, fontWeight: "700", color: "#2dd4bf" },
  resetFilterBtn: {
    backgroundColor: "#2dd4bf",
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 20,
  },
  resetFilterBtnText: { fontSize: 13.5, fontWeight: "700", color: "#0f172a" },
  rescueSection: { marginTop: 10, marginBottom: 22 },
  rescueHeading: { fontSize: 15, fontWeight: "700", color: "#ffffff", marginBottom: 12 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    backgroundColor: "#131927",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    paddingBottom: 32,
    borderTopWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
  },
  modalTitle: { fontSize: 17, fontWeight: "700", color: "#ffffff", marginBottom: 14 },
  modalOption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
    marginBottom: 6,
  },
  modalOptionActive: { backgroundColor: "rgba(45, 212, 191, 0.12)" },
  modalOptionTitle: { fontSize: 15, fontWeight: "600", color: "#e2e8f0" },
  modalOptionTitleActive: { color: "#2dd4bf" },
  modalOptionDesc: { fontSize: 12, color: "#94a3b8", marginTop: 2 },
  modalCheck: { fontSize: 16, fontWeight: "700", color: "#2dd4bf" },
});
