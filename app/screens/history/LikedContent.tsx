import React, { useMemo, useState, useEffect, useCallback, useRef } from "react";
import {
  View,
  Dimensions,
  FlatList,
  StyleSheet,
  Text,
  RefreshControl,
  DeviceEventEmitter,
  ActivityIndicator,
  Platform,
} from "react-native";
import ContentCard from "../../../components/props/ContentCard";
import { useUser } from "../../../hooks/useUser";
import pallete from "../../../lib/Colors";

import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { RootStackParamList } from "../../../components/nav/MainNavigation";
import { Path, Svg } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Offline from "../../../components/state/Offline";
import { useNetworkStatus } from "../../../hooks/useNetwork";
import { useFocusEffect } from "@react-navigation/native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "../../../lib/api";
import { LikeManager } from "../../../lib/likeManager";

type Props = NativeStackScreenProps<RootStackParamList, "LikedContent">;

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const NUM_COLUMNS = 3;
const HORIZONTAL_PADDING = 16;
const GRID_GAP = 10;
const CARD_WIDTH = Math.floor(
  (SCREEN_WIDTH - HORIZONTAL_PADDING * 2 - GRID_GAP * (NUM_COLUMNS - 1)) / NUM_COLUMNS
);

const BATCH_SIZE = 25;
const FALLBACK_CONCURRENCY = 3;
const FOCUS_RELOAD_COOLDOWN_MS = 30_000;

/**
 * Keeps only lightweight card fields in AsyncStorage so 80-90+ liked items
 * stay small and fast on low-end devices.
 */
const slimChapterForCardCache = (ch: any, id: string, likesCount: number) => ({
  _id: id,
  title: ch?.title ?? "",
  author: ch?.author ?? "",
  cover: ch?.cover ?? ch?.image ?? "",
  type: ch?.type ?? "pdf",
  for: ch?.for ?? 0,
  likes: likesCount,
  likedAt: ch?.likedAt ?? undefined,
  createdAt: ch?.createdAt ?? undefined,
  updatedAt: ch?.updatedAt ?? undefined,
  series: ch?.series ?? undefined,
  seriesType: ch?.seriesType ?? undefined,
  isFramework: Boolean(ch?.isFramework),
});

const getNumericLikeCount = (rawLikes: any): number | null => {
  if (Array.isArray(rawLikes)) return rawLikes.length;
  if (typeof rawLikes === "number" && Number.isFinite(rawLikes)) {
    return Math.max(0, rawLikes);
  }
  return null;
};

/**
 * Extracts all rich chapter objects from cached feed data (zero network, instant in-memory lookup)
 */
const extractFeedChapterMap = (rawFeed: string | null): Map<string, any> => {
  const map = new Map<string, any>();
  if (!rawFeed) return map;
  try {
    const parsed = JSON.parse(rawFeed);

    const registerChapter = (raw: any) => {
      if (!raw) return;
      const ch = raw.content && typeof raw.content === "object" ? raw.content : raw;
      const id = String(ch._id || ch.id || "");
      if (id && !map.has(id)) {
        map.set(id, ch);
      }
    };

    if (Array.isArray(parsed.categories)) {
      parsed.categories.forEach((cat: any) => {
        if (Array.isArray(cat?.chapters)) cat.chapters.forEach(registerChapter);
      });
    }
    if (Array.isArray(parsed.series)) {
      parsed.series.forEach((s: any) => {
        if (Array.isArray(s?.chapters)) s.chapters.forEach(registerChapter);
      });
    }
    if (Array.isArray(parsed.available)) parsed.available.forEach(registerChapter);
    if (Array.isArray(parsed.standalones)) parsed.standalones.forEach(registerChapter);
    if (Array.isArray(parsed.personalized)) parsed.personalized.forEach(registerChapter);
    if (Array.isArray(parsed.continueReading)) parsed.continueReading.forEach(registerChapter);
    if (Array.isArray(parsed.trending)) parsed.trending.forEach(registerChapter);
  } catch (_) {}
  return map;
};

/**
 * Runs async work over items with a strict concurrency cap to prevent request storms.
 */
const mapWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  });

  await Promise.all(runners);
  return results;
};

const chunkArray = <T,>(items: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
};

const LikedContent = ({ route, navigation }: Props) => {
  const { user, loadingUser, reload } = useUser();
  const insets = useSafeAreaInsets();
  const { isConnected } = useNetworkStatus();
  const [refreshing, setRefreshing] = useState(false);
  const [isResolving, setIsResolving] = useState(true);
  const [resolvedLikes, setResolvedLikes] = useState<any[]>([]);
  const lastFocusReloadRef = useRef(0);
  const hasResolvedOnceRef = useRef(false);

  const navHeaderPadding = Math.max(insets.top + 55, 75);

  // 1. Throttled refresh on focus (avoids hammering /get-self on every quick back-and-forth)
  useFocusEffect(
    useCallback(() => {
      const now = Date.now();
      if (
        !LikeManager.hasAnyPendingMutation() &&
        now - lastFocusReloadRef.current > FOCUS_RELOAD_COOLDOWN_MS
      ) {
        lastFocusReloadRef.current = now;
        reload().catch(() => {});
      }
    }, [reload])
  );

  // 2. Real-time local update when like event fires anywhere across the app
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener("like-updated", (event: any) => {
      const evId = String(event?.chapterId || "");
      if (!evId) return;
      if (event?.liked === false) {
        setResolvedLikes((prev) => prev.filter((it) => String(it?._id || it?.id) !== evId));
      } else if (event?.liked === true && typeof event?.count === "number") {
        setResolvedLikes((prev) =>
          prev.map((it) =>
            String(it?._id || it?.id) === evId
              ? { ...it, likes: event.count, isLiked: true }
              : it
          )
        );
      }
    });
    return () => sub.remove();
  }, []);

  // 3. Fast, chunked, storm-proof resolution of liked content
  useEffect(() => {
    let isMounted = true;

    const resolveLikes = async () => {
      if (!hasResolvedOnceRef.current && isMounted) {
        setIsResolving(true);
      }

      try {
        await LikeManager.init();

        if (!user?.likes || !Array.isArray(user.likes)) {
          if (isMounted) setResolvedLikes([]);
          return;
        }

        // Preserve original order index so newest likes stay at top when timestamps are missing
        const orderIndexMap = new Map<string, number>();

        let feedMap = new Map<string, any>();
        try {
          const rawFeed = await AsyncStorage.getItem("cached_feed_data");
          feedMap = extractFeedChapterMap(rawFeed);
        } catch (_) {}

        const resolvedList: any[] = [];
        const missingIds: string[] = [];
        const seenIds = new Set<string>();

        const computeDisplayCount = (id: string, bookData: any): number => {
          const lmEntry = LikeManager.get(id);
          const serverCount = getNumericLikeCount(bookData?.likes);
          if (LikeManager.hasPendingMutation(id) && lmEntry) {
            return Math.max(0, lmEntry.count);
          }
          // Trust server/data count so decreases are reflected accurately
          if (serverCount !== null) {
            return Math.max(1, serverCount);
          }
          return Math.max(1, lmEntry?.count || 0);
        };

        user.likes.forEach((rawItem: any, idx: number) => {
          if (!rawItem) return;
          const id =
            typeof rawItem === "string"
              ? rawItem.trim()
              : String(rawItem?._id || rawItem?.id || "").trim();
          if (!id || seenIds.has(id)) return;
          seenIds.add(id);
          orderIndexMap.set(id, idx);

          // Skip if user just unliked optimistically
          if (LikeManager.hasPendingMutation(id) && !LikeManager.isLiked(id, true)) {
            return;
          }

          let bookData = feedMap.get(id);
          if (!bookData && typeof rawItem === "object" && (rawItem.title || rawItem.cover)) {
            bookData = rawItem;
          }

          if (bookData) {
            const realCount = computeDisplayCount(id, bookData);
            LikeManager.seedFromServer(id, true, realCount, false);
            resolvedList.push({
              ...bookData,
              _id: id,
              likes: realCount,
              likedAt: rawItem?.likedAt ?? bookData?.likedAt,
              _likeOrder: idx,
              isLiked: true,
            });
          } else {
            missingIds.push(id);
          }
        });

        // Check local per-chapter cache in a single batched multiGet
        if (missingIds.length > 0) {
          const remainingToFetch: string[] = [];

          try {
            const pairs = await AsyncStorage.multiGet(
              missingIds.map((id) => `cached_ch_${id}`)
            );
            pairs.forEach(([, chRaw], idx) => {
              const id = missingIds[idx];
              if (chRaw) {
                try {
                  const parsed = JSON.parse(chRaw);
                  const realCount = computeDisplayCount(id, parsed);
                  LikeManager.seedFromServer(id, true, realCount, false);
                  resolvedList.push({
                    ...parsed,
                    _id: id,
                    likes: realCount,
                    _likeOrder: orderIndexMap.get(id) ?? 0,
                    isLiked: true,
                  });
                  return;
                } catch (_) {}
              }
              remainingToFetch.push(id);
            });
          } catch {
            remainingToFetch.push(...missingIds);
          }

          // Fetch missing chapters in chunked batches of 25 (prevents huge payloads & N+1 storms)
          if (remainingToFetch.length > 0 && isConnected) {
            const chunks = chunkArray(remainingToFetch, BATCH_SIZE);
            const failedIds: string[] = [];
            const cachePairs: [string, string][] = [];

            for (const chunk of chunks) {
              if (!isMounted) return;
              try {
                const batchRes = await api.post(
                  "/chapter/by-IDs",
                  { ids: chunk, mode: "card" },
                  { timeout: 10000 }
                );
                const batchChapters = batchRes?.data?.chapters || batchRes?.data?.data;
                if (Array.isArray(batchChapters)) {
                  batchChapters.forEach((ch: any) => {
                    const id = String(ch?._id || ch?.id || "");
                    if (!id) return;
                    const realCount = computeDisplayCount(id, ch);
                    LikeManager.seedFromServer(id, true, realCount, false);
                    const slim = slimChapterForCardCache(ch, id, realCount);
                    cachePairs.push([`cached_ch_${id}`, JSON.stringify(slim)]);
                    resolvedList.push({
                      ...slim,
                      _likeOrder: orderIndexMap.get(id) ?? 0,
                      isLiked: true,
                    });
                  });
                } else {
                  failedIds.push(...chunk);
                }
              } catch {
                failedIds.push(...chunk);
              }
            }

            // Concurrency-capped fallback (max 3 simultaneous requests instead of 80-90)
            if (failedIds.length > 0 && isMounted) {
              const fetchedResults = await mapWithConcurrency(
                failedIds,
                FALLBACK_CONCURRENCY,
                async (id) => {
                  try {
                    const res = await api.get(`/chapter/${id}`, { timeout: 6000 });
                    const ch = res?.data?.data || res?.data?.chapter || res?.data;
                    if (ch && (ch.title || ch._id)) {
                      const realCount = computeDisplayCount(id, ch);
                      LikeManager.seedFromServer(id, true, realCount, false);
                      const slim = slimChapterForCardCache(ch, id, realCount);
                      cachePairs.push([`cached_ch_${id}`, JSON.stringify(slim)]);
                      return {
                        ...slim,
                        _likeOrder: orderIndexMap.get(id) ?? 0,
                        isLiked: true,
                      };
                    }
                  } catch (_) {}
                  return null;
                }
              );
              fetchedResults.forEach((ch) => {
                if (ch) resolvedList.push(ch);
              });
            }

            if (cachePairs.length > 0) {
              AsyncStorage.multiSet(cachePairs).catch(() => {});
            }
          }
        }

        const uniqueMap = new Map<string, any>();
        resolvedList.forEach((it) => {
          const itId = String(it._id || it.id);
          if (itId && !uniqueMap.has(itId)) {
            uniqueMap.set(itId, it);
          }
        });

        if (isMounted) {
          setResolvedLikes(Array.from(uniqueMap.values()));
        }
      } finally {
        hasResolvedOnceRef.current = true;
        if (isMounted) setIsResolving(false);
      }
    };

    void resolveLikes();
    return () => {
      isMounted = false;
    };
  }, [user?.likes, isConnected]);

  // Sort by likedAt first (if available), then preserve newest user.likes order, then createdAt
  const sortedLikes = useMemo(() => {
    return [...resolvedLikes].sort((a: any, b: any) => {
      const likedB = a?.likedAt || b?.likedAt
        ? new Date(b?.likedAt || 0).getTime()
        : 0;
      const likedA = a?.likedAt || b?.likedAt
        ? new Date(a?.likedAt || 0).getTime()
        : 0;
      if (likedB !== likedA) return likedB - likedA;

      const orderB = typeof b?._likeOrder === "number" ? b._likeOrder : -1;
      const orderA = typeof a?._likeOrder === "number" ? a._likeOrder : -1;
      if (orderB !== orderA) return orderB - orderA;

      const timeB = new Date(b?.createdAt || b?.updatedAt || 0).getTime();
      const timeA = new Date(a?.createdAt || a?.updatedAt || 0).getTime();
      return timeB - timeA;
    });
  }, [resolvedLikes]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    lastFocusReloadRef.current = Date.now();
    try {
      await reload();
    } catch {}
    setRefreshing(false);
  }, [reload]);

  const keyExtractor = useCallback(
    (item: any, index: number) => String(item?._id || item?.id || index),
    []
  );

  const renderContentCard = useCallback(
    ({ item, index }: { item: any; index: number }) => (
      <ContentCard
        book={item}
        index={index}
        isLiked={true}
        compact={true}
        cardWidth={CARD_WIDTH}
      />
    ),
    []
  );

  if (!user && !isConnected) {
    return (
      <View
        style={[
          styles.container,
          { paddingTop: navHeaderPadding, paddingBottom: insets.bottom },
        ]}
      >
        <Offline />
      </View>
    );
  }

  const showLoader = (loadingUser && !user) || (isResolving && sortedLikes.length === 0);

  return (
    <View
      style={[
        styles.container,
        { paddingTop: navHeaderPadding, paddingBottom: insets.bottom },
      ]}
    >
      {showLoader ? (
        <View style={styles.loaderWrap}>
          <Text style={styles.title}>Liked Content</Text>
          <View style={styles.loaderCenter}>
            <ActivityIndicator size="large" color={pallete.accent || "#01796F"} />
          </View>
        </View>
      ) : (
        <FlatList
          key="liked-grid-3-col"
          data={sortedLikes}
          keyExtractor={keyExtractor}
          renderItem={renderContentCard}
          numColumns={NUM_COLUMNS}
          scrollEnabled={true}
          initialNumToRender={12}
          maxToRenderPerBatch={9}
          windowSize={5}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews={Platform.OS === "android"}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={pallete.accent || "#01796F"}
              colors={[pallete.accent || "#01796F"]}
            />
          }
          columnWrapperStyle={{
            gap: GRID_GAP,
          }}
          ListHeaderComponent={<Text style={styles.title}>Liked Content</Text>}
          contentContainerStyle={[
            styles.listContent,
            {
              paddingHorizontal: HORIZONTAL_PADDING,
              paddingBottom: insets.bottom + 24,
            },
          ]}
          ListEmptyComponent={
            <View style={styles.emptyLikedBox}>
              <View style={styles.emptyIconCircle}>
                <Svg
                  width={24}
                  height={24}
                  viewBox="0 0 24 24"
                  fill={pallete.accent || "#01796F"}
                >
                  <Path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                </Svg>
              </View>

              <Text style={styles.emptyTitleText}>No Liked Content</Text>
              <Text style={styles.emptySubText}>
                Books and audios you like will appear here.
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: pallete.bgmain || "#090314",
  },
  loaderWrap: {
    flex: 1,
    paddingHorizontal: HORIZONTAL_PADDING,
  },
  loaderCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 60,
  },
  title: {
    fontSize: 20,
    fontWeight: "600",
    textAlign: "center",
    letterSpacing: 0.5,
    color: pallete.textwhite,
    marginTop: 12,
    marginBottom: 20,
  },
  listContent: {
    flexGrow: 1,
    paddingBottom: 24,
  },
  emptyLikedBox: {
    flex: 1,
    paddingVertical: 60,
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "rgba(1, 121, 111, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(1, 121, 111, 0.2)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  emptyTitleText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
    marginBottom: 6,
    textAlign: "center",
  },
  emptySubText: {
    fontSize: 12,
    color: "#9CA3AF",
    lineHeight: 18,
    maxWidth: 240,
    textAlign: "center",
  },
});

export default LikedContent;
