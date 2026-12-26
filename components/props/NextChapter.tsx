import React, { useEffect, useState, useMemo, useCallback } from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { Feather } from "@expo/vector-icons";
import PopButton from "./PopButton";
import { useUser } from "../../hooks/useUser";
import { useNavigation } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { RootStackParamList } from "../nav/MainNavigation";
import { useToast } from "../../hooks/useToast";
import useAuth from "../../hooks/useAuth";
import { api } from "../../lib/api";
import NextChapterCardSkelly from "./NextChapterSkelly";
import CachedImage from "./CachedImage";
import { assetPallete } from "../../lib/Colors";
import { ISeriesContent } from "../../types/Series";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { SubscriptionPlan } from "../../enums";
import { IS_EARLY_ACCESS_FREE, canUserAccessChapter } from "../../lib/entitlements";
import { safeNavigate } from "../../lib/safeNav";
import { checkAndOpenSeriesGateIfBlocked } from "../../lib/seriesAccessGuard";

const colors = {
  bgCard: "rgba(20, 20, 20, 0.6)",
  border: "rgba(255, 255, 255, 0.08)",
  textGray: "#9ca3af",
  textMuted: "#6b7280",
  textWhite: "#ffffff",
  accentTeal: "#2dd4bf",
};

type BookPopulated = {
  _id: string;
  title: string;
  details?: string;
  media?: string;
  streamUrl?: string;
  type: "pdf" | "audio";
  for: SubscriptionPlan;
  isTrending?: boolean;
  isLocked?: boolean;
  order?: number;
  comments?: any[];
  cover: string;
  category?: any;
  series?: any;
  likes?: number;
  author: string;
  total: number;
  isDownloadable?: boolean;
  toc?: {
    cut: string;
    title: string;
  }[];
  createdAt?: Date;
  updatedAt?: Date;
};

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

type QueueCacheEntry = {
  chapters: BookPopulated[];
  at: number;
};

const QUEUE_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 30;

// Stores the FULL sorted chapter list per series (never pre-filtered by current bookId)
const chaptersMemoryCache = new Map<string, QueueCacheEntry>();

const setCacheEntry = (key: string, chapters: BookPopulated[]) => {
  if (chaptersMemoryCache.has(key)) {
    chaptersMemoryCache.delete(key);
  } else if (chaptersMemoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = chaptersMemoryCache.keys().next().value;
    if (oldestKey) chaptersMemoryCache.delete(oldestKey);
  }
  chaptersMemoryCache.set(key, { chapters, at: Date.now() });
};

const getFreshCacheEntry = (key: string): BookPopulated[] | null => {
  const entry = chaptersMemoryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > QUEUE_CACHE_TTL_MS) return null;
  return entry.chapters;
};

const isValidSeriesId = (raw: any): string => {
  const clean = String(raw || "").trim();
  if (
    !clean ||
    clean === "undefined" ||
    clean === "null" ||
    clean === "[object Object]" ||
    clean.length < 10
  ) {
    return "";
  }
  return clean;
};

const parseOrderedChapters = (
  seriesObj: any,
  fallbackSeriesId?: string
): BookPopulated[] => {
  const candidates: any[][] = [];
  if (Array.isArray(seriesObj?.items) && seriesObj.items.length > 0) {
    candidates.push(seriesObj.items);
  }
  if (Array.isArray(seriesObj?.chapters) && seriesObj.chapters.length > 0) {
    candidates.push(seriesObj.chapters);
  }
  if (candidates.length === 0) return [];

  const seriesId = isValidSeriesId(fallbackSeriesId || seriesObj?._id || seriesObj?.id);

  // Try each array (items, chapters) and pick the one with the most populated chapter objects
  let best: BookPopulated[] = [];
  for (const rawList of candidates) {
    const sorted = [...rawList].sort(
      (a: any, b: any) => (Number(a?.order) || 0) - (Number(b?.order) || 0)
    );

    const seen = new Set<string>();
    const parsed: BookPopulated[] = [];

    for (const item of sorted) {
      if (!item) continue;
      const model = typeof item.contentModel === "string" ? item.contentModel.trim().toLowerCase() : "";
      if (model === "question") continue;

      // Support both { content: { _id, ... }, contentModel: "Chapter" } and direct chapter objects
      const ch = item.content && typeof item.content === "object" ? item.content : item;
      if (!ch || typeof ch !== "object") continue;

      // Skip unpopulated references that only carry an ID / order and no title or type
      const chId = String(ch._id || ch.id || ch.$oid || "").trim();
      if (!chId || seen.has(chId)) continue;
      if (!ch.title && !ch.type && !ch.cover) continue;

      seen.add(chId);

      parsed.push({
        ...ch,
        _id: chId,
        type: ch.type === "audio" ? "audio" : "pdf",
        order: Number(item?.order ?? ch?.order ?? 0),
        // Preserve series reference so switching chapters keeps queue/gate context intact
        series: ch.series || seriesId || seriesObj?._id,
      });
    }

    if (parsed.length > best.length) {
      best = parsed;
    }
  }

  return best;
};

const formatTotalLabel = (total: any, type: "pdf" | "audio"): string | null => {
  const num = Number(total);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (type === "pdf") {
    return `${Math.round(num)} ${Math.round(num) === 1 ? "page" : "pages"}`;
  }
  return `${Math.round(num)} min`;
};

const NextChapter = ({
  book,
  onOpen,
  viewer,
}: {
  book: BookPopulated;
  onOpen?: (book: BookPopulated) => void;
  viewer: "pdf" | "audio";
}) => {
  const navigation = useNavigation<NavigationProp>();
  const { user } = useUser();
  const { showToast } = useToast();
  const { accessToken } = useAuth();
  const { isConnected } = useNetworkStatus();

  const bookId = String(book?._id || (book as any)?.id || "").trim();
  const targetSeriesId = useMemo(() => {
    const raw =
      typeof book?.series === "object"
        ? book?.series?._id || book?.series?.id
        : book?.series;
    return isValidSeriesId(raw || (book as any)?.seriesId);
  }, [book?.series, (book as any)?.seriesId]);

  const cacheKey = targetSeriesId ? `series_${targetSeriesId}` : `book_${bookId}`;

  const inlineSeriesChapters = useMemo(() => {
    if (!book?.series || typeof book.series !== "object") return [];
    return parseOrderedChapters(book.series, targetSeriesId);
  }, [book?.series, targetSeriesId]);

  const [cacheState, setCacheState] = useState<{
    key: string;
    chapters: BookPopulated[];
    settled: boolean;
  }>(() => {
    const cached = chaptersMemoryCache.get(cacheKey)?.chapters;
    if (cached && cached.length > 1) {
      return { key: cacheKey, chapters: cached, settled: true };
    }
    if (inlineSeriesChapters.length > 1) {
      return { key: cacheKey, chapters: inlineSeriesChapters, settled: true };
    }
    return {
      key: cacheKey,
      chapters: cached || inlineSeriesChapters,
      settled: false,
    };
  });
  const [fetchError, setFetchError] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Use best available list for THIS cacheKey immediately (never show stale chapters from another series)
  const activeChapters = useMemo(() => {
    if (cacheState.key === cacheKey && cacheState.chapters.length > 0) {
      if (inlineSeriesChapters.length > cacheState.chapters.length) {
        return inlineSeriesChapters;
      }
      return cacheState.chapters;
    }
    if (inlineSeriesChapters.length > 0) return inlineSeriesChapters;
    return chaptersMemoryCache.get(cacheKey)?.chapters || [];
  }, [cacheState, cacheKey, inlineSeriesChapters]);

  // Seed cache immediately when inline series data has multiple chapters
  useEffect(() => {
    if (inlineSeriesChapters.length > 1) {
      setCacheEntry(cacheKey, inlineSeriesChapters);
      setCacheState({ key: cacheKey, chapters: inlineSeriesChapters, settled: true });
      setFetchError(false);
    }
  }, [inlineSeriesChapters, cacheKey]);

  // Fetch authoritative /series/:id whenever we don't have a fresh multi-chapter list
  // (also re-verifies if inline data only contained 0 or 1 chapter so we never falsely show "all caught up")
  useEffect(() => {
    if (!targetSeriesId) {
      return;
    }

    const fresh = reloadNonce === 0 ? getFreshCacheEntry(cacheKey) : null;
    if (fresh && fresh.length > 1) {
      setCacheState({ key: cacheKey, chapters: fresh, settled: true });
      setFetchError(false);
      return;
    }

    if (inlineSeriesChapters.length > 1 && reloadNonce === 0) {
      return;
    }

    if (!isConnected) {
      setCacheState((prev) => ({
        key: cacheKey,
        chapters: prev.key === cacheKey ? prev.chapters : inlineSeriesChapters,
        settled: true,
      }));
      setFetchError(activeChapters.length === 0);
      return;
    }

    const controller = new AbortController();
    let active = true;

    const loadSeriesQueue = async () => {
      setFetchError(false);

      try {
        const res = await api.get(`/series/${targetSeriesId}`, {
          signal: controller.signal,
          headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
        });

        const seriesData = res?.data?.data;
        if (!active) return;

        const parsed = parseOrderedChapters(seriesData, targetSeriesId);
        if (parsed.length > 0) {
          setCacheEntry(cacheKey, parsed);
          setCacheState({ key: cacheKey, chapters: parsed, settled: true });
        } else {
          setCacheState({ key: cacheKey, chapters: [], settled: true });
        }
        setFetchError(false);
      } catch (err: any) {
        if (!active || err?.name === "CanceledError" || err?.code === "ERR_CANCELED") {
          return;
        }
        console.warn("Failed to load series chapters for queue:", err);
        setCacheState((prev) => ({
          key: cacheKey,
          chapters: prev.key === cacheKey ? prev.chapters : inlineSeriesChapters,
          settled: true,
        }));
        if (activeChapters.length === 0) {
          setFetchError(true);
        }
      }
    };

    void loadSeriesQueue();

    return () => {
      active = false;
      controller.abort();
    };
  }, [targetSeriesId, cacheKey, accessToken, isConnected, reloadNonce, inlineSeriesChapters.length]);

  // Filter out the currently playing/reading chapter at render time so cache is never poisoned
  const queueChapters = useMemo(
    () => activeChapters.filter((ch) => String(ch._id) !== bookId),
    [activeChapters, bookId]
  );

  // Show skeleton while fetching for this series (never prematurely flash "all caught up")
  const isLoading = Boolean(
    targetSeriesId &&
      queueChapters.length === 0 &&
      !(cacheState.key === cacheKey && cacheState.settled)
  );

  const handlePressItem = useCallback(
    (item: BookPopulated) => {
      const accessCheck = canUserAccessChapter(user, item.for ?? 0, Date.now());
      if (!IS_EARLY_ACCESS_FREE && !accessCheck.allowed) {
        showToast({
          title:
            accessCheck.reason ||
            "Upgrade your subscription to access this content.",
        });
        return;
      }

      if (checkAndOpenSeriesGateIfBlocked(item, user?.joinedSeries, targetSeriesId)) {
        return;
      }

      if (onOpen) {
        onOpen(item);
        return;
      }

      const route = item.type === "audio" ? "AudioRdr" : "ReadBook";
      safeNavigate(
        navigation,
        route,
        {
          bookId: item._id,
          initialBookData: item,
        },
        { replaceIfInReader: true }
      );
    },
    [user, showToast, targetSeriesId, onOpen, navigation]
  );

  const handleRetry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  if (isLoading) {
    return (
      <View style={styles.listContainer}>
        <NextChapterCardSkelly />
        <NextChapterCardSkelly />
        <NextChapterCardSkelly />
      </View>
    );
  }

  if (fetchError && queueChapters.length === 0) {
    return (
      <View style={styles.stateBox}>
        <Text style={styles.stateText}>
          {isConnected
            ? "Couldn't load upcoming chapters."
            : "Connect to the internet to load upcoming chapters."}
        </Text>
        <Pressable
          onPress={handleRetry}
          style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.8 }]}
          hitSlop={8}
        >
          <Feather name="refresh-cw" size={13} color={colors.accentTeal} />
          <Text style={styles.retryText}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  if (queueChapters.length === 0) {
    return (
      <View style={styles.stateBox}>
        <Text style={styles.stateText}>
          You're all caught up on this series.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.listContainer}>
      {queueChapters.map((item, index) => {
        if (!item || !item._id) return null;
        const accessCheck = canUserAccessChapter(user, item.for ?? 0, Date.now());
        const locked = Boolean(!IS_EARLY_ACCESS_FREE && (item.isLocked || !accessCheck.allowed));
        const totalLabel = formatTotalLabel(item.total, item.type);
        const matchesViewer = item.type === viewer;

        return (
          <PopButton
            key={String(item._id || `${item.title || "ch"}_${index}`)}
            styles={[styles.queueItem, locked && styles.queueItemLocked]}
            scale={0.97}
            onPress={() => handlePressItem(item)}
          >
            <View style={styles.queueWrapper}>
              <View style={styles.queueThumbContainer}>
                <CachedImage
                  uri={item.cover}
                  label={item.title}
                  style={styles.queueThumb}
                  transition={0}
                  letterSize={18}
                />
                <View
                  style={[
                    styles.queueCardBadge,
                    {
                      backgroundColor:
                        item.type === "pdf" ? assetPallete[0] : assetPallete[1],
                    },
                  ]}
                >
                  <Text style={styles.badgeText}>
                    {item.type === "pdf" ? "BOOK" : "AUDIO"}
                  </Text>
                </View>
              </View>

              <View style={styles.queueInfo}>
                <Text style={styles.queueTitle} numberOfLines={1}>
                  {item.title || "Untitled Chapter"}
                </Text>
                <Text style={styles.queueAuthor} numberOfLines={1}>
                  {item.author || "READAPT"}
                </Text>
                {totalLabel ? (
                  <Text style={styles.pages}>{totalLabel}</Text>
                ) : null}
              </View>

              <View style={styles.queueTrailing}>
                {locked ? (
                  <View style={styles.lockPill}>
                    <Feather name="lock" size={12} color="#9ca3af" />
                  </View>
                ) : (
                  <Feather
                    name={matchesViewer ? "chevron-right" : item.type === "audio" ? "headphones" : "book-open"}
                    size={16}
                    color="rgba(255,255,255,0.45)"
                  />
                )}
              </View>
            </View>
          </PopButton>
        );
      })}
    </View>
  );
};

export default NextChapter;

const styles = StyleSheet.create({
  listContainer: {
    paddingHorizontal: 20,
    gap: 12,
  },
  queueItem: {
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  queueItemLocked: {
    opacity: 0.72,
  },
  queueWrapper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    flex: 1,
  },
  queueThumbContainer: {
    width: 54,
    height: 54,
    position: "relative",
    borderRadius: 10,
    overflow: "hidden",
  },
  queueThumb: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },
  queueCardBadge: {
    position: "absolute",
    top: 0,
    right: 0,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderBottomLeftRadius: 6,
  },
  badgeText: {
    fontSize: 8,
    fontWeight: "700",
    color: "#fff",
    textTransform: "uppercase",
  },
  queueInfo: {
    flex: 1,
  },
  queueTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    color: colors.textWhite,
    marginBottom: 2,
  },
  queueAuthor: {
    fontSize: 11.5,
    color: colors.textGray,
    marginBottom: 4,
  },
  pages: {
    fontSize: 10,
    fontWeight: "700",
    color: colors.accentTeal,
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  queueTrailing: {
    paddingLeft: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  lockPill: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  stateBox: {
    marginHorizontal: 20,
    paddingVertical: 18,
    paddingHorizontal: 16,
    borderRadius: 14,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    gap: 10,
  },
  stateText: {
    color: colors.textGray,
    fontSize: 13,
    textAlign: "center",
  },
  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(45, 212, 191, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.28)",
  },
  retryText: {
    color: colors.accentTeal,
    fontSize: 12.5,
    fontWeight: "700",
  },
});
