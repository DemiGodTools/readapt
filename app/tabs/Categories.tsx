import React, {
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  memo,
} from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ScrollView,
  TouchableOpacity,
  Pressable,
  RefreshControl,
  Platform,
  LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import Svg, { Path } from "react-native-svg";
import { createShimmerPlaceholder } from "react-native-shimmer-placeholder";
import * as Haptics from "expo-haptics";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
  interpolate,
  Extrapolation,
  runOnJS,
} from "react-native-reanimated";

import { api, ROOT_API_BASE } from "../../lib/api";
import CachedImage, {
  isRenderableUrl,
  prefetchImages,
} from "../../components/props/CachedImage";
import { ICategory, ISubCategory } from "../../types/Category";
import { RootStackParamList } from "../../components/nav/MainNavigation";
import { useNetworkStatus } from "../../hooks/useNetwork";
import pallete from "../../lib/Colors";

const Shimmer = createShimmerPlaceholder(LinearGradient);
const CACHE_KEY = "@cached_categories_tree";
const GUTTER = 18;
const MAX_REFRESH_SPINNER_MS = 3500;
const SWR_COOLDOWN_MS = 45_000;

const SURFACE_BG = pallete.bgmain;
const SURFACE_CARD = "#131722";
const SURFACE_INSET = "#0f131d";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const BORDER_HAIRLINE = "rgba(255, 255, 255, 0.06)";
const ACCENT_BLUE = "#38bdf8";
const SHIMMER_COLORS = ["#161b28", "#202738", "#161b28"];

const ESTIMATED_POPULATED_BODY_HEIGHT = 234;

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

const triggerLightHaptic = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
};

const ChevronDownIcon = memo(() => (
  <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
    <Path
      d="M6 9L12 15L18 9"
      stroke={ACCENT_BLUE}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const ArrowRightIcon = memo(() => (
  <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
    <Path
      d="M5 12H19M19 12L13 6M19 12L13 18"
      stroke={ACCENT_BLUE}
      strokeWidth={2.3}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const ChevronRightSmallIcon = memo(() => (
  <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9 18L15 12L9 6"
      stroke={ACCENT_BLUE}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const SubCatItemSeparator = memo(() => <View style={{ width: 12 }} />);
const CardListSeparator = memo(() => <View style={{ height: 18 }} />);

const SubCategoryCardItem = memo(
  ({
    category,
    sub,
    onPress,
  }: {
    category: ICategory;
    sub: ISubCategory;
    onPress: (category: ICategory, sub: ISubCategory) => void;
  }) => {
    const handlePress = useCallback(() => {
      onPress(category, sub);
    }, [category, sub, onPress]);

    const itemCount = sub.counts?.total || 0;

    return (
      <TouchableOpacity
        style={styles.subCatCard169}
        activeOpacity={0.84}
        onPress={handlePress}
      >
        <View style={styles.subCatImageWrapper}>
          <CachedImage
            uri={isRenderableUrl(sub.image) ? sub.image : null}
            label={sub.name}
            style={styles.subCatImage169}
            letterSize={34}
          />
          {itemCount > 0 && (
            <View style={styles.subCatGlassBadge}>
              <Text style={styles.subCatGlassBadgeText}>
                {itemCount} {itemCount === 1 ? "ITEM" : "ITEMS"}
              </Text>
            </View>
          )}
        </View>
        <View style={styles.subCatCardInfo}>
          <Text style={styles.subCatCardTitle} numberOfLines={1}>
            {sub.name}
          </Text>
          <View style={styles.subCatViewRow}>
            <Text style={styles.subCatViewText}>Explore</Text>
            <ChevronRightSmallIcon />
          </View>
        </View>
      </TouchableOpacity>
    );
  }
);

const CategoryCard = memo(
  ({
    category,
    isExpanded,
    onToggleExpand,
    onDirectOpenCategory,
    onSubCategoryPress,
    priority = "normal",
  }: {
    category: ICategory;
    isExpanded: boolean;
    onToggleExpand: (category: ICategory) => void;
    onDirectOpenCategory: (category: ICategory) => void;
    onSubCategoryPress: (category: ICategory, sub: ISubCategory) => void;
    priority?: "low" | "normal" | "high";
  }) => {
    const subCats = category.subCategories || [];
    const hasSubCats = subCats.length > 0;
    const totalTitles = category.counts?.total || 0;
    const categoryImageUrl = isRenderableUrl(category.image)
      ? category.image
      : null;

    const [shouldRenderBody, setShouldRenderBody] = useState(
      isExpanded && hasSubCats
    );
    const progress = useSharedValue(isExpanded && hasSubCats ? 1 : 0);
    const bodyHeight = useSharedValue(ESTIMATED_POPULATED_BODY_HEIGHT);

    useEffect(() => {
      if (!hasSubCats) {
        setShouldRenderBody(false);
        progress.value = 0;
        return;
      }
      if (isExpanded) {
        setShouldRenderBody(true);
        progress.value = withTiming(1, {
          duration: 230,
          easing: Easing.out(Easing.cubic),
        });
      } else {
        progress.value = withTiming(
          0,
          {
            duration: 190,
            easing: Easing.in(Easing.cubic),
          },
          (finished) => {
            if (finished) {
              runOnJS(setShouldRenderBody)(false);
            }
          }
        );
      }
    }, [isExpanded, hasSubCats, progress]);

    const handleBodyLayout = useCallback(
      (e: LayoutChangeEvent) => {
        const h = e.nativeEvent.layout.height;
        if (h > 0) {
          bodyHeight.value = h;
        }
      },
      [bodyHeight]
    );

    const chevronAnimatedStyle = useAnimatedStyle(() => ({
      transform: [
        {
          rotate: `${interpolate(
            progress.value,
            [0, 1],
            [0, 180],
            Extrapolation.CLAMP
          )}deg`,
        },
      ],
    }));

    const accordionAnimatedStyle = useAnimatedStyle(() => ({
      height: progress.value * bodyHeight.value,
      opacity: interpolate(
        progress.value,
        [0, 0.25, 1],
        [0, 0.5, 1],
        Extrapolation.CLAMP
      ),
    }));

    const handleCardPress = useCallback(() => {
      if (hasSubCats) {
        onToggleExpand(category);
      } else {
        onDirectOpenCategory(category);
      }
    }, [hasSubCats, category, onToggleExpand, onDirectOpenCategory]);

    const renderSubCatItem = useCallback(
      ({ item }: { item: ISubCategory }) => (
        <SubCategoryCardItem
          category={category}
          sub={item}
          onPress={onSubCategoryPress}
        />
      ),
      [category, onSubCategoryPress]
    );

    const subCatKeyExtractor = useCallback(
      (item: ISubCategory, idx: number) => String(item._id || idx),
      []
    );

    const badgeText = useMemo(() => {
      const parts: string[] = [];
      if (hasSubCats) {
        parts.push(
          `${subCats.length} ${subCats.length === 1 ? "TOPIC" : "TOPICS"}`
        );
      }
      if (totalTitles > 0) {
        parts.push(`${totalTitles} ${totalTitles === 1 ? "TITLE" : "TITLES"}`);
      }
      return parts.length > 0 ? parts.join("  •  ") : "EXPLORE";
    }, [hasSubCats, subCats.length, totalTitles]);

    return (
      <View style={styles.cardContainer}>
        <Pressable
          style={({ pressed }) => [
            styles.card,
            pressed && Platform.OS === "ios" && styles.cardPressedIos,
          ]}
          android_ripple={{ color: "rgba(56, 189, 248, 0.08)" }}
          onPress={handleCardPress}
        >
          {/* Uncropped 16:9 Hero Cover Artwork (Zero grey gradient overlay) */}
          <View style={styles.coverHero169}>
            <CachedImage
              uri={categoryImageUrl}
              label={category.name}
              style={styles.cardImage}
              priority={priority}
              letterSize={56}
            />

            {/* Frosted glass pill badge in top-left */}
            <View style={styles.topFloatingBadgeRow}>
              <View style={styles.glassPillBadge}>
                <View pointerEvents="none" style={styles.glassTopHighlight} />
                <Text style={styles.glassPillBadgeText}>{badgeText}</Text>
              </View>
            </View>
          </View>

          {/* Clean Matte Footer Band */}
          <View style={styles.matteFooterBand}>
            <View style={styles.titleTextCol}>
              <Text style={styles.categoryName} numberOfLines={1}>
                {category.name}
              </Text>
              {category.description ? (
                <Text style={styles.categoryDesc} numberOfLines={1}>
                  {category.description}
                </Text>
              ) : null}
            </View>

            <View
              style={[
                styles.expandIconBtn,
                isExpanded && hasSubCats && styles.expandIconBtnActive,
              ]}
            >
              {hasSubCats ? (
                <Animated.View style={chevronAnimatedStyle}>
                  <ChevronDownIcon />
                </Animated.View>
              ) : (
                <ArrowRightIcon />
              )}
            </View>
          </View>
        </Pressable>

        {shouldRenderBody && hasSubCats && (
          <Animated.View style={[styles.accordionClip, accordionAnimatedStyle]}>
            <View style={styles.subCatSection} onLayout={handleBodyLayout}>
              <View style={styles.subCatSectionHeader}>
                <Text style={styles.subCatHeading}>SUB-CATEGORIES</Text>
                <Text style={styles.subCatCountLabel}>
                  {subCats.length} {subCats.length === 1 ? "topic" : "topics"}
                </Text>
              </View>

              <FlatList
                data={subCats}
                renderItem={renderSubCatItem}
                keyExtractor={subCatKeyExtractor}
                horizontal
                showsHorizontalScrollIndicator={false}
                overScrollMode="never"
                ItemSeparatorComponent={SubCatItemSeparator}
                contentContainerStyle={styles.subCatScroll}
                initialNumToRender={3}
                maxToRenderPerBatch={3}
                windowSize={3}
                removeClippedSubviews={Platform.OS === "android"}
              />
            </View>
          </Animated.View>
        )}
      </View>
    );
  }
);

const augmentCategoryCounts = (
  cats: ICategory[],
  feedSeries: any[]
): ICategory[] => {
  if (
    !Array.isArray(cats) ||
    !Array.isArray(feedSeries) ||
    feedSeries.length === 0
  ) {
    return cats;
  }

  const seriesBySubId = new Map<string, Set<string>>();
  const seriesBySubName = new Map<string, Set<string>>();

  for (let i = 0; i < feedSeries.length; i++) {
    const s = feedSeries[i];
    const sid = String(s?._id || s?.id || i);
    const sSubId = String(
      s?.subCategory?._id || s?.subCategory || s?.subCategoryId || ""
    ).trim();
    const sSubName = String(s?.subCategory?.name || "").trim().toLowerCase();

    if (sSubId) {
      let bucket = seriesBySubId.get(sSubId);
      if (!bucket) {
        bucket = new Set();
        seriesBySubId.set(sSubId, bucket);
      }
      bucket.add(sid);
    }
    if (sSubName) {
      let bucket = seriesBySubName.get(sSubName);
      if (!bucket) {
        bucket = new Set();
        seriesBySubName.set(sSubName, bucket);
      }
      bucket.add(sid);
    }
  }

  return cats.map((cat) => {
    let catTotalExtra = 0;

    const augmentedSubCats = (cat.subCategories || []).map((sub) => {
      const subId = String(sub._id || "").trim();
      const subName = (sub.name || "").trim().toLowerCase();

      const matchedIds = new Set<string>();
      const idMatches = subId ? seriesBySubId.get(subId) : undefined;
      const nameMatches = subName ? seriesBySubName.get(subName) : undefined;

      idMatches?.forEach((id) => matchedIds.add(id));
      nameMatches?.forEach((id) => matchedIds.add(id));

      const currentTotal = sub.counts?.total || 0;
      const seriesAlreadyCounted = (sub.counts as any)?.series || 0;
      const extraSeries = Math.max(0, matchedIds.size - seriesAlreadyCounted);

      if (extraSeries > 0) {
        catTotalExtra += extraSeries;
        return {
          ...sub,
          counts: {
            total: currentTotal + extraSeries,
            pdf: sub.counts?.pdf || 0,
            audio: sub.counts?.audio || 0,
            series: seriesAlreadyCounted + extraSeries,
          },
        };
      }
      return sub;
    });

    if (catTotalExtra === 0) return cat;

    return {
      ...cat,
      counts: {
        total: (cat.counts?.total || 0) + catTotalExtra,
        pdf: cat.counts?.pdf || 0,
        audio: cat.counts?.audio || 0,
        series: ((cat.counts as any)?.series || 0) + catTotalExtra,
      },
      subCategories: augmentedSubCats,
    };
  });
};

const Categories = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavigationProp>();
  const { isConnected } = useNetworkStatus();

  const warmMainCovers = useCallback((list: ICategory[]) => {
    prefetchImages(list.slice(0, 5).map((cat) => cat.image));
  }, []);

  const [categories, setCategories] = useState<ICategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<
    string | null
  >(null);
  const [expandedCategoryId, setExpandedCategoryId] = useState<string | null>(
    null
  );

  const isFetchingRef = useRef(false);
  const isMountedRef = useRef(true);
  const activeAbortRef = useRef<AbortController | null>(null);
  const refreshCapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFetchedRef = useRef(0);
  const lastNavTapRef = useRef(0);

  const clearRefreshTimer = useCallback(() => {
    if (refreshCapTimerRef.current) {
      clearTimeout(refreshCapTimerRef.current);
      refreshCapTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      activeAbortRef.current?.abort();
      clearRefreshTimer();
    };
  }, [clearRefreshTimer]);

  const loadCategories = useCallback(
    async (isPullToRefresh = false) => {
      if (isFetchingRef.current && !isPullToRefresh) return;
      isFetchingRef.current = true;

      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      const { signal } = controller;

      if (isPullToRefresh) {
        setRefreshing(true);
        clearRefreshTimer();
        refreshCapTimerRef.current = setTimeout(() => {
          if (isMountedRef.current) setRefreshing(false);
        }, MAX_REFRESH_SPINNER_MS);
      }

      let cachedFeedSeries: any[] = [];
      try {
        try {
          const [[, rawFeed], [, cachedTree]] = await AsyncStorage.multiGet([
            "cached_feed_data",
            CACHE_KEY,
          ]);
          if (signal.aborted || !isMountedRef.current) return;

          if (rawFeed) {
            try {
              const parsedFeed = JSON.parse(rawFeed);
              if (Array.isArray(parsedFeed?.series)) {
                cachedFeedSeries = parsedFeed.series;
              }
            } catch {}
          }

          if (!isPullToRefresh && cachedTree) {
            try {
              const parsedTree = JSON.parse(cachedTree);
              if (Array.isArray(parsedTree) && parsedTree.length > 0) {
                const augmented = augmentCategoryCounts(
                  parsedTree,
                  cachedFeedSeries
                );
                setCategories(augmented);
                setLoading(false);
                warmMainCovers(augmented);
              }
            } catch {}
          }
        } catch {}

        if (!isConnected) {
          return;
        }

        let res: any = null;
        try {
          res = await api.get("/category", { timeout: 12000, signal });
        } catch (primaryErr: any) {
          if (signal.aborted) return;
          if (primaryErr?.response?.status === 404) {
            try {
              res = await api.get(`${ROOT_API_BASE}/category`, {
                timeout: 12000,
                signal,
              });
            } catch {}
          }
        }

        if (signal.aborted || !isMountedRef.current) return;

        if (res?.data?.success && Array.isArray(res.data.data)) {
          const rawFreshList: ICategory[] = res.data.data;
          const augmentedFresh = augmentCategoryCounts(
            rawFreshList,
            cachedFeedSeries
          );
          lastFetchedRef.current = Date.now();
          setCategories(augmentedFresh);
          AsyncStorage.setItem(CACHE_KEY, JSON.stringify(rawFreshList)).catch(
            () => {}
          );
          warmMainCovers(augmentedFresh);
        }
      } catch (err: any) {
        if (!signal.aborted && err?.message !== "canceled") {
          console.warn(
            "Categories fetch notice:",
            err?.message || "Network request failed"
          );
        }
      } finally {
        if (activeAbortRef.current === controller) {
          isFetchingRef.current = false;
        }
        clearRefreshTimer();
        if (!signal.aborted && isMountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [warmMainCovers, isConnected, clearRefreshTimer]
  );

  useEffect(() => {
    loadCategories(false);
  }, [loadCategories]);

  useFocusEffect(
    useCallback(() => {
      if (
        isConnected &&
        (categories.length === 0 ||
          Date.now() - lastFetchedRef.current > SWR_COOLDOWN_MS)
      ) {
        void loadCategories(false);
      }
      return () => {
        clearRefreshTimer();
        setRefreshing(false);
      };
    }, [isConnected, categories.length, loadCategories, clearRefreshTimer])
  );

  const handleRefresh = useCallback(() => {
    loadCategories(true);
  }, [loadCategories]);

  const handleToggleExpand = useCallback((category: ICategory) => {
    triggerLightHaptic();
    setExpandedCategoryId((prev) => {
      const willExpand = prev !== category._id;
      if (willExpand && category.subCategories?.length) {
        prefetchImages(
          category.subCategories.slice(0, 6).map((sub) => sub.image)
        );
      }
      return willExpand ? category._id : null;
    });
  }, []);

  const handleDirectOpenCategory = useCallback(
    (category: ICategory) => {
      const now = Date.now();
      if (now - lastNavTapRef.current < 450) return;
      lastNavTapRef.current = now;
      triggerLightHaptic();

      navigation.navigate("SubCategoryOverview", {
        subCategoryId: category._id,
        categoryId: category._id,
        categoryName: category.name,
        subCategory: {
          _id: category._id,
          name: category.name,
          image: category.image,
          counts: category.counts,
        } as any,
      });
    },
    [navigation]
  );

  const handleSubCategoryPress = useCallback(
    (category: ICategory, sub: ISubCategory) => {
      const now = Date.now();
      if (now - lastNavTapRef.current < 450) return;
      lastNavTapRef.current = now;
      triggerLightHaptic();

      navigation.navigate("SubCategoryOverview", {
        subCategoryId: sub._id,
        categoryId: category._id,
        categoryName: category.name,
        subCategory: sub,
      });
    },
    [navigation]
  );

  const handleFilterPress = useCallback((catId: string | null) => {
    triggerLightHaptic();
    setExpandedCategoryId(null);
    setSelectedCategoryFilter((prev) =>
      catId === null ? null : prev === catId ? null : catId
    );
  }, []);

  const filteredCategories = useMemo(() => {
    if (!selectedCategoryFilter) return categories;
    return categories.filter((c) => c._id === selectedCategoryFilter);
  }, [categories, selectedCategoryFilter]);

  const listHeader = useMemo(
    () => (
      <View>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Explore Categories</Text>
          <Text style={styles.headerSubtitle}>
            Dive deep into curated subjects, specialized topics, and interactive
            materials
          </Text>
        </View>

        {categories.length > 0 && (
          <View style={styles.chipsSection}>
            <Text style={styles.popularCategoriesHeading}>
              Browse by Category
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              overScrollMode="never"
              contentContainerStyle={styles.filterBar}
            >
              <TouchableOpacity
                style={[
                  styles.filterChip,
                  selectedCategoryFilter === null && styles.filterChipActive,
                ]}
                activeOpacity={0.75}
                onPress={() => handleFilterPress(null)}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    selectedCategoryFilter === null &&
                      styles.filterChipTextActive,
                  ]}
                >
                  All ({categories.length})
                </Text>
              </TouchableOpacity>

              {categories.map((cat) => {
                const isSelected = selectedCategoryFilter === cat._id;
                return (
                  <TouchableOpacity
                    key={cat._id}
                    style={[
                      styles.filterChip,
                      isSelected && styles.filterChipActive,
                    ]}
                    activeOpacity={0.75}
                    onPress={() => handleFilterPress(cat._id)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        isSelected && styles.filterChipTextActive,
                      ]}
                    >
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}
      </View>
    ),
    [categories, selectedCategoryFilter, handleFilterPress]
  );

  const listEmpty = useMemo(() => {
    if (loading && categories.length === 0) {
      return (
        <View style={styles.skeletonContainer}>
          {[1, 2, 3].map((key) => (
            <View key={key} style={styles.skeletonCard}>
              <Shimmer
                shimmerColors={SHIMMER_COLORS}
                style={styles.skeletonBanner169}
              />
              <View style={styles.skeletonBody}>
                <Shimmer
                  shimmerColors={SHIMMER_COLORS}
                  style={styles.skeletonTitle}
                />
                <Shimmer
                  shimmerColors={SHIMMER_COLORS}
                  style={styles.skeletonDesc}
                />
              </View>
            </View>
          ))}
        </View>
      );
    }

    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyTitle}>No categories found</Text>
        <Text style={styles.emptySubtitle}>
          Try refreshing or check your internet connection
        </Text>
        <TouchableOpacity
          style={styles.retryBtn}
          activeOpacity={0.8}
          onPress={handleRefresh}
        >
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }, [loading, categories.length, handleRefresh]);

  const renderCategoryItem = useCallback(
    ({ item, index }: { item: ICategory; index: number }) => (
      <CategoryCard
        category={item}
        isExpanded={expandedCategoryId === item._id}
        onToggleExpand={handleToggleExpand}
        onDirectOpenCategory={handleDirectOpenCategory}
        onSubCategoryPress={handleSubCategoryPress}
        priority={index < 3 ? "high" : "normal"}
      />
    ),
    [
      expandedCategoryId,
      handleToggleExpand,
      handleDirectOpenCategory,
      handleSubCategoryPress,
    ]
  );

  const categoryKeyExtractor = useCallback(
    (item: ICategory) => String(item._id),
    []
  );

  return (
    <View
      style={[styles.container, { paddingTop: Math.max(insets.top + 16, 28) }]}
    >
      <FlatList
        data={filteredCategories}
        renderItem={renderCategoryItem}
        keyExtractor={categoryKeyExtractor}
        extraData={expandedCategoryId}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        ItemSeparatorComponent={CardListSeparator}
        showsVerticalScrollIndicator={false}
        overScrollMode="never"
        initialNumToRender={5}
        maxToRenderPerBatch={4}
        windowSize={7}
        removeClippedSubviews={Platform.OS === "android"}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: 100 + insets.bottom },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={ACCENT_BLUE}
            colors={[ACCENT_BLUE]}
            progressBackgroundColor={SURFACE_CARD}
          />
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SURFACE_BG,
  },
  scrollContent: {
    paddingHorizontal: GUTTER,
    paddingTop: 12,
  },
  header: {
    marginBottom: 16,
  },
  headerTitle: {
    fontSize: 26,
    fontWeight: "800",
    color: "#ffffff",
    letterSpacing: -0.4,
  },
  headerSubtitle: {
    fontSize: 13.5,
    color: "#94a3b8",
    marginTop: 5,
    lineHeight: 19,
  },
  chipsSection: {
    marginBottom: 18,
  },
  popularCategoriesHeading: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#94a3b8",
    letterSpacing: 0.6,
    marginBottom: 9,
    textTransform: "uppercase",
  },
  filterBar: {
    gap: 8,
    paddingBottom: 2,
  },
  filterChip: {
    backgroundColor: SURFACE_CARD,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  filterChipActive: {
    backgroundColor: "rgba(56, 189, 248, 0.16)",
    borderColor: "rgba(56, 189, 248, 0.45)",
  },
  filterChipText: {
    color: "#94a3b8",
    fontSize: 12.5,
    fontWeight: "600",
  },
  filterChipTextActive: {
    color: ACCENT_BLUE,
    fontWeight: "700",
  },
  skeletonContainer: {
    gap: 16,
  },
  skeletonCard: {
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_HAIRLINE,
  },
  skeletonBanner169: {
    width: "100%",
    aspectRatio: 16 / 9,
  },
  skeletonBody: {
    padding: 14,
    gap: 8,
  },
  skeletonTitle: {
    width: "55%",
    height: 18,
    borderRadius: 4,
  },
  skeletonDesc: {
    width: "82%",
    height: 12,
    borderRadius: 4,
  },
  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 60,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: "#94a3b8",
    textAlign: "center",
    marginBottom: 20,
    lineHeight: 19,
  },
  retryBtn: {
    backgroundColor: ACCENT_BLUE,
    paddingHorizontal: 24,
    paddingVertical: 11,
    borderRadius: 12,
  },
  retryBtnText: {
    color: "#090c14",
    fontSize: 14,
    fontWeight: "700",
  },
  cardContainer: {
    backgroundColor: SURFACE_CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    overflow: "hidden",
  },
  card: {
    backgroundColor: SURFACE_CARD,
  },
  cardPressedIos: {
    opacity: 0.9,
  },
  coverHero169: {
    width: "100%",
    aspectRatio: 16 / 9,
    position: "relative",
    backgroundColor: "#181f30",
    borderBottomWidth: 1,
    borderBottomColor: BORDER_HAIRLINE,
  },
  cardImage: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  topFloatingBadgeRow: {
    position: "absolute",
    top: 11,
    left: 12,
    flexDirection: "row",
    alignItems: "center",
  },
  glassPillBadge: {
    backgroundColor: "rgba(13, 17, 28, 0.72)",
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.18)",
    overflow: "hidden",
  },
  glassTopHighlight: {
    position: "absolute",
    top: 0,
    left: 10,
    right: 10,
    height: 1,
    backgroundColor: "rgba(255, 255, 255, 0.25)",
  },
  glassPillBadgeText: {
    color: "#f8fafc",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.65,
  },
  matteFooterBand: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 12,
    backgroundColor: SURFACE_CARD,
  },
  titleTextCol: {
    flex: 1,
    minWidth: 0,
  },
  categoryName: {
    fontSize: 18.5,
    fontWeight: "800",
    color: "#ffffff",
    letterSpacing: -0.25,
    lineHeight: 23,
  },
  categoryDesc: {
    fontSize: 12.5,
    color: "#94a3b8",
    marginTop: 3,
    lineHeight: 17,
  },
  expandIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  expandIconBtnActive: {
    backgroundColor: "rgba(56, 189, 248, 0.16)",
    borderColor: "rgba(56, 189, 248, 0.42)",
  },
  accordionClip: {
    overflow: "hidden",
    backgroundColor: SURFACE_INSET,
  },
  subCatSection: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 15,
    paddingTop: 13,
    paddingBottom: 16,
    borderTopWidth: 1,
    borderTopColor: BORDER_HAIRLINE,
    backgroundColor: SURFACE_INSET,
  },
  subCatSectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 11,
  },
  subCatHeading: {
    fontSize: 11,
    fontWeight: "700",
    color: "#cbd5e1",
    letterSpacing: 0.8,
  },
  subCatCountLabel: {
    fontSize: 11,
    color: "#94a3b8",
    fontWeight: "600",
  },
  subCatScroll: {
    paddingRight: 4,
  },
  subCatCard169: {
    width: 192,
    backgroundColor: SURFACE_CARD,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    overflow: "hidden",
  },
  subCatImageWrapper: {
    width: "100%",
    aspectRatio: 16 / 9,
    position: "relative",
    backgroundColor: "#181f30",
    borderBottomWidth: 1,
    borderBottomColor: BORDER_HAIRLINE,
  },
  subCatImage169: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  subCatGlassBadge: {
    position: "absolute",
    bottom: 6,
    left: 8,
    backgroundColor: "rgba(13, 17, 28, 0.74)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.16)",
  },
  subCatGlassBadgeText: {
    color: "#f8fafc",
    fontSize: 9.5,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  subCatCardInfo: {
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  subCatCardTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 3,
  },
  subCatViewRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  subCatViewText: {
    fontSize: 11.5,
    color: ACCENT_BLUE,
    fontWeight: "600",
  },
});

export default Categories;