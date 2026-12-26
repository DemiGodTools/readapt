// File: components/props/BannerSlider.tsx
import React, { memo, useState, useCallback, useMemo, useEffect, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Platform,
  AppState,
  useWindowDimensions,
} from "react-native";
import Carousel from "react-native-reanimated-carousel";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
  interpolate,
  interpolateColor,
  Extrapolation,
  SharedValue,
} from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Path } from "react-native-svg";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { RootStackParamList } from "../nav/MainNavigation";
import { safeNavigate } from "../../lib/safeNav";
import { useUser } from "../../hooks/useUser";
import { useToast } from "../../hooks/useToast";
import { canUserAccessChapter } from "../../lib/entitlements";
import { checkAndOpenSeriesGateIfBlocked } from "../../lib/seriesAccessGuard";
import BannerSkelly, {
  BANNER_CARD_WIDTH,
  BANNER_CARD_HEIGHT,
  BANNER_STACK_INTERVAL,
  BANNER_STACK_SCALE_INTERVAL,
} from "./BannerSkelly";
import CachedImage, { prefetchImages } from "./CachedImage";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const TAP_COOLDOWN_MS = 450;
const SCREEN_DESTINATIONS = new Set([
  "downloads",
  "trending",
  "subscription",
  "upgrade",
  "profile",
  "liked",
  "recent_reads",
  "history",
]);

const PRESS_IN_TIMING = { duration: 90, easing: Easing.out(Easing.cubic) };
const PRESS_OUT_TIMING = { duration: 140, easing: Easing.out(Easing.cubic) };
const SNAP_TIMING_CONFIG = { duration: 280, easing: Easing.out(Easing.cubic) };

// --- Shared Banner Classification (Single Source of Truth for UI & Routing) ---
function classifyBanner(item: any) {
  const bannerType = String(item?.bannerType || "standalone_book").toLowerCase().trim();
  const redirectionType = String(item?.redirectionType || "").toLowerCase().trim();
  const action = String(item?.action || "").toLowerCase().trim();
  const rawType = String(item?.type || "").toLowerCase().trim();
  const targetModel = String(item?.targetModel || "").toLowerCase().trim();

  const rawTargetScreen = (
    item?.targetScreen ||
    item?.action ||
    (bannerType === "screen" || redirectionType === "screen"
      ? item?.targetId
      : redirectionType) ||
    ""
  )
    .toString()
    .toLowerCase()
    .trim();

  const isSeries =
    bannerType === "series" ||
    redirectionType === "series" ||
    rawType === "series" ||
    targetModel === "series";

  const isScreen =
    !isSeries &&
    (bannerType === "screen" ||
      redirectionType === "screen" ||
      redirectionType === "page" ||
      Boolean(item?.targetScreen) ||
      SCREEN_DESTINATIONS.has(redirectionType) ||
      SCREEN_DESTINATIONS.has(action) ||
      SCREEN_DESTINATIONS.has(rawTargetScreen));

  const isAnnouncement =
    !isSeries &&
    !isScreen &&
    (bannerType === "announcement" || redirectionType === "none");

  const isChapter = !isSeries && !isScreen && !isAnnouncement;
  const isFramework = Boolean(item?.isFramework || rawType === "framework");
  const isAudio = rawType.includes("audio");
  const targetScreen = isScreen
    ? SCREEN_DESTINATIONS.has(rawTargetScreen)
      ? rawTargetScreen
      : redirectionType
    : rawTargetScreen;

  return {
    bannerType,
    redirectionType,
    isSeries,
    isScreen,
    isAnnouncement,
    isChapter,
    isFramework,
    isAudio,
    targetScreen,
  };
}

// --- Memoized Icons ---
const HeadphoneIcon = memo(() => (
  <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
    <Path
      d="M3 18v-6a9 9 0 0 1 18 0v6"
      stroke="#38bdf8"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3v5ZM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3v5Z"
      fill="#38bdf8"
    />
  </Svg>
));

const DocumentIcon = memo(() => (
  <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
    <Path
      d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
      stroke="#FFFFFF"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M14 2v6h6"
      stroke="#FFFFFF"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M16 13H8M16 17H8M10 9H8"
      stroke="#FFFFFF"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const ChevronRightIcon = memo(() => (
  <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9 18l6-6-6-6"
      stroke="#fff"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

// --- Worklet Pagination Dot ---
const NativePaginationDot = memo(
  ({
    index,
    progress,
    count,
  }: {
    index: number;
    progress: SharedValue<number>;
    count: number;
  }) => {
    const animatedDotStyle = useAnimatedStyle(() => {
      if (count <= 1) return { width: 6, opacity: 0.4 };

      const current = progress.value;
      const mod = ((current % count) + count) % count;
      let diff = Math.abs(mod - index);
      if (diff > count / 2) {
        diff = count - diff;
      }

      const dotWidth = interpolate(
        diff,
        [0, 0.5, 1],
        [18, 10, 6],
        Extrapolation.CLAMP
      );
      const opacity = interpolate(
        diff,
        [0, 1],
        [1, 0.32],
        Extrapolation.CLAMP
      );
      const scale = interpolate(
        diff,
        [0, 1],
        [1, 0.9],
        Extrapolation.CLAMP
      );
      const backgroundColor = interpolateColor(
        diff,
        [0, 0.65, 1],
        ["#F8FAFC", "rgba(255, 255, 255, 0.5)", "rgba(255, 255, 255, 0.28)"]
      );

      return {
        width: dotWidth,
        opacity,
        transform: [{ scale }],
        backgroundColor,
      };
    });

    return <Animated.View style={[styles.dot, animatedDotStyle]} />;
  }
);

interface BannerCardProps {
  item: any;
  isActive: boolean;
  onPress: (item: any) => void;
}

const BannerCard = memo(({ item, isActive, onPress }: BannerCardProps) => {
  const pressScale = useSharedValue(1);

  const animatedCardContainerStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));

  const handlePressIn = useCallback(() => {
    pressScale.value = withTiming(0.976, PRESS_IN_TIMING);
  }, [pressScale]);

  const handlePressOut = useCallback(() => {
    pressScale.value = withTiming(1, PRESS_OUT_TIMING);
  }, [pressScale]);

  const handleCardPress = useCallback(() => {
    onPress(item);
  }, [onPress, item]);

  const {
    isSeries,
    isScreen,
    isAnnouncement,
    isChapter,
    isFramework,
    isAudio,
    targetScreen,
    redirectionType,
  } = classifyBanner(item);

  const isNoTarget =
    isAnnouncement &&
    (redirectionType === "none" || !targetScreen || targetScreen === "toast");

  const title = item?.title || "Featured Selection";
  const subText = isAnnouncement
    ? item?.subText || item?.subtitle || "Stay updated with Readapt milestones"
    : isScreen
      ? item?.subText || item?.subtitle || "Tap to explore"
      : isSeries
        ? item?.subText || `${item?.chapters?.length || 0} Chapters • Curated Series`
        : item?.subText || `By ${item?.author || "Readapt Curators"}`;

  let ctaText: string | null = "Start Reading";
  if (isSeries) {
    ctaText = isFramework ? "Join Framework" : "Join Series";
  } else if (isChapter) {
    ctaText = isAudio ? "Listen Now" : "Start Reading";
  } else if (isScreen) {
    if (targetScreen === "downloads") ctaText = "Go to Downloads";
    else if (targetScreen === "trending") ctaText = "Go to Trending";
    else if (targetScreen === "subscription" || targetScreen === "upgrade")
      ctaText = "Early Access Perks";
    else if (targetScreen === "profile") ctaText = "Go to Profile";
    else if (targetScreen === "liked") ctaText = "Go to Favorites";
    else if (targetScreen === "recent_reads" || targetScreen === "history")
      ctaText = "Go to Recent Reads";
    else ctaText = item?.ctaText || "Explore";
  } else if (isNoTarget) {
    ctaText = null;
  } else if (isAnnouncement) {
    ctaText = item?.ctaText || "Explore";
  }

  const badgeLabel = isSeries
    ? isFramework
      ? "FRAMEWORK"
      : "SERIES"
    : isChapter
      ? isAudio
        ? "AUDIO"
        : "READ"
      : null;

  return (
    <AnimatedPressable
      disabled={isNoTarget}
      onPressIn={isNoTarget ? undefined : handlePressIn}
      onPressOut={isNoTarget ? undefined : handlePressOut}
      onPress={isNoTarget ? undefined : handleCardPress}
      style={[
        styles.cardContainer,
        { width: BANNER_CARD_WIDTH, height: BANNER_CARD_HEIGHT },
        animatedCardContainerStyle,
      ]}
    >
      <View style={[styles.coverImage, styles.coverImageClip]}>
        <CachedImage
          uri={item?.cover || item?.image || undefined}
          label={title}
          contentFit="cover"
          style={StyleSheet.absoluteFillObject}
          letterSize={64}
          transition={0}
          priority={isActive ? "high" : "normal"}
        />
      </View>

      <LinearGradient
        colors={[
          "rgba(0, 0, 0, 0.22)",
          "rgba(11, 15, 23, 0.0)",
          "rgba(11, 15, 23, 0.78)",
          "rgba(11, 15, 23, 0.96)",
        ]}
        locations={[0, 0.28, 0.68, 1]}
        style={styles.gradientOverlay}
      />

      {badgeLabel && (
        <View style={styles.topTypePill}>
          <Text style={styles.topTypePillText}>{badgeLabel}</Text>
        </View>
      )}

      {isChapter && (
        <View
          style={[
            styles.chapterMediaBadge,
            isAudio && styles.audioChapterMediaBadge,
          ]}
        >
          {isAudio ? <HeadphoneIcon /> : <DocumentIcon />}
        </View>
      )}

      <View style={styles.bottomContent}>
        <Text style={styles.bannerTitle} numberOfLines={2}>
          {title}
        </Text>

        <Text
          style={[styles.bannerAuthor, !ctaText && { marginBottom: 0 }]}
          numberOfLines={1}
        >
          {subText}
        </Text>

        {ctaText && (
          <View style={styles.actionRow}>
            <View
              style={[
                styles.ctaButton,
                isSeries &&
                  (isFramework
                    ? styles.frameworkCtaButton
                    : styles.seriesCtaButton),
              ]}
            >
              <Text style={styles.ctaButtonText}>{ctaText}</Text>
              <ChevronRightIcon />
            </View>
          </View>
        )}
      </View>
    </AnimatedPressable>
  );
});

interface BannerSliderProps {
  banners: any[];
  loading?: boolean;
}

export default function BannerSlider({
  banners,
  loading = false,
}: BannerSliderProps) {
  const { width: windowWidth } = useWindowDimensions();
  const isFocused = useIsFocused();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user } = useUser();
  const { showToast } = useToast();

  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [isAppActive, setIsAppActive] = useState(
    AppState.currentState === "active"
  );
  const progressValue = useSharedValue<number>(0);
  const lastTapAtRef = useRef(0);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      setIsAppActive(nextState === "active");
    });
    return () => sub.remove();
  }, []);

  const handlePress = useCallback(
    (item: any) => {
      if (!item) return;

      const now = Date.now();
      if (now - lastTapAtRef.current < TAP_COOLDOWN_MS) return;
      lastTapAtRef.current = now;

      const {
        isSeries,
        isScreen,
        isAnnouncement,
        isAudio,
        targetScreen,
        redirectionType,
      } = classifyBanner(item);

      // 1. App Screen / Page Redirection
      if (isScreen) {
        const dest = targetScreen || redirectionType;
        switch (dest) {
          case "downloads":
            navigation.navigate("Tabs" as any, { screen: "Downloads" } as any);
            return;
          case "profile":
            navigation.navigate("Tabs" as any, { screen: "Profile" } as any);
            return;
          case "trending":
            navigation.navigate("TrendingBooks" as any);
            return;
          case "subscription":
          case "upgrade":
            navigation.navigate("Subscription" as any);
            return;
          case "liked":
            navigation.navigate("LikedContent" as any);
            return;
          case "recent_reads":
          case "history":
            navigation.navigate("RecentReads" as any);
            return;
          default:
            navigation.navigate("Tabs" as any);
            return;
        }
      }

      // 2. Announcement without redirection / Static -> Do nothing
      if (
        isAnnouncement &&
        (redirectionType === "none" ||
          !targetScreen ||
          targetScreen === "toast")
      ) {
        return;
      }

      // 3. Series Banner Action -> Navigate to Series Overview
      if (isSeries) {
        const seriesId = item?.targetId || item?._id || item?.id;
        if (seriesId) {
          navigation.navigate("SeriesOverview", { seriesId: String(seriesId) });
        }
        return;
      }

      // 4. Standalone Book / Chapter Action
      const targetId = item?.targetId || item?._id || item?.id;
      if (!targetId) return;

      const accessCheck = canUserAccessChapter(user, item?.for ?? 0);
      if (!accessCheck.allowed) {
        showToast({
          title:
            accessCheck.reason ||
            "Upgrade your subscription to access this content.",
        });
        navigation.navigate("Subscription" as any);
        return;
      }

      if (checkAndOpenSeriesGateIfBlocked(item, user?.joinedSeries)) {
        return;
      }

      if (isAudio) {
        safeNavigate(navigation, "AudioRdr", {
          bookId: String(targetId),
          initialBookData: item,
        } as any);
      } else {
        safeNavigate(navigation, "ReadBook", {
          bookId: String(targetId),
          initialBookData: item,
        } as any);
      }
    },
    [user, navigation, showToast]
  );

  const data = useMemo(() => {
    if (!Array.isArray(banners) || banners.length === 0) return [];
    return banners.filter(Boolean);
  }, [banners]);

  useEffect(() => {
    if (data.length === 0) return;
    prefetchImages(
      data
        .slice(0, 3)
        .map((b) => b?.cover || b?.image)
        .filter(Boolean)
    );
  }, [data]);

  // Symmetric 1:1 card-deck animation:
  // Swiping left smoothly peels the top card away and brings the next card forward.
  // Swiping right immediately slides the previous card back on top with identical sensitivity.
  const customAnimation = useCallback(
    (value: number) => {
      "worklet";
      const zIndex = Math.round(
        interpolate(
          value,
          [-1, 0, 1, 2],
          [4, 3, 2, 1],
          Extrapolation.CLAMP
        )
      );

      const translateX = interpolate(
        value,
        [-1, 0, 1, 2],
        [
          -windowWidth * 0.92,
          0,
          BANNER_STACK_INTERVAL,
          BANNER_STACK_INTERVAL * 2,
        ],
        Extrapolation.CLAMP
      );

      const scale = interpolate(
        value,
        [-1, 0, 1, 2],
        [
          0.95,
          1,
          Math.max(0.84, 1 - BANNER_STACK_SCALE_INTERVAL),
          Math.max(0.76, 1 - BANNER_STACK_SCALE_INTERVAL * 2),
        ],
        Extrapolation.CLAMP
      );

      const opacity = interpolate(
        value,
        [-1.1, -1, 0, 1, 2, 2.2],
        [0, 0.92, 1, 0.86, 0.58, 0],
        Extrapolation.CLAMP
      );

      const rotateZ = interpolate(
        value,
        [-1, 0, 1, 2],
        [-1.6, 0, 1.2, 2.2],
        Extrapolation.CLAMP
      );

      return {
        zIndex,
        opacity,
        transform: [
          { translateX },
          { scale },
          { rotateZ: `${rotateZ}deg` },
        ],
      };
    },
    [windowWidth]
  );

  const withAnimation = useMemo(
    () => ({
      type: "timing" as const,
      config: SNAP_TIMING_CONFIG,
    }),
    []
  );

  const handleConfigurePanGesture = useCallback(
    (gestureChain: any) =>
      gestureChain
        .activeOffsetX([-10, 10])
        .failOffsetY([-12, 12]),
    []
  );

  const handleSnapToItem = useCallback((index: number) => {
    setActiveSlideIndex((prev) => (prev === index ? prev : index));
  }, []);

  const renderItem = useCallback(
    ({ item, index }: { item: any; index: number }) => (
      <View style={[styles.slideItemWrap, { width: windowWidth }]}>
        <BannerCard
          item={item}
          isActive={index === activeSlideIndex}
          onPress={handlePress}
        />
      </View>
    ),
    [windowWidth, activeSlideIndex, handlePress]
  );

  if (loading) {
    return <BannerSkelly />;
  }

  if (data.length === 0) {
    return null;
  }

  const shouldAutoPlay = data.length > 1 && isFocused && isAppActive;

  return (
    <View style={styles.sliderWrapper}>
      <Carousel
        loop={data.length > 1}
        autoPlay={shouldAutoPlay}
        autoPlayInterval={4800}
        scrollAnimationDuration={280}
        withAnimation={withAnimation}
        width={windowWidth}
        height={BANNER_CARD_HEIGHT + 16}
        windowSize={Math.min(5, data.length)}
        style={{ width: windowWidth, alignSelf: "center" }}
        data={data}
        pagingEnabled
        snapEnabled
        overscrollEnabled={false}
        customAnimation={customAnimation}
        onProgressChange={progressValue}
        onSnapToItem={handleSnapToItem}
        onConfigurePanGesture={handleConfigurePanGesture}
        renderItem={renderItem}
      />

      {data.length > 1 && (
        <View style={styles.paginationRow}>
          {data.map((item, idx) => (
            <NativePaginationDot
              key={String(item?._id || item?.id || idx)}
              index={idx}
              progress={progressValue}
              count={data.length}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  sliderWrapper: {
    width: "100%",
    marginTop: 18,
    marginBottom: 8,
    alignItems: "center",
  },
  slideItemWrap: {
    height: BANNER_CARD_HEIGHT + 16,
    justifyContent: "center",
    alignItems: "center",
  },
  cardContainer: {
    borderRadius: 18,
    backgroundColor: "#111625",
    overflow: "hidden",
    position: "relative",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.34,
        shadowRadius: 14,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  coverImage: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 18,
  },
  coverImageClip: {
    overflow: "hidden",
  },
  gradientOverlay: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 18,
  },
  topTypePill: {
    position: "absolute",
    top: 10,
    left: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "rgba(11, 15, 23, 0.62)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.16)",
    zIndex: 10,
  },
  topTypePillText: {
    fontSize: 9.5,
    fontWeight: "700",
    color: "#E2E8F0",
    letterSpacing: 0.65,
  },
  chapterMediaBadge: {
    position: "absolute",
    top: 10,
    right: 12,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(11, 15, 23, 0.65)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.18)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
  },
  audioChapterMediaBadge: {
    borderColor: "rgba(56, 189, 248, 0.42)",
    backgroundColor: "rgba(11, 15, 23, 0.75)",
  },
  bottomContent: {
    position: "absolute",
    bottom: 12,
    left: 14,
    right: 14,
    zIndex: 10,
  },
  bannerTitle: {
    fontSize: 15.5,
    fontWeight: "800",
    color: "#F8FAFC",
    lineHeight: 20,
    letterSpacing: -0.25,
    marginBottom: 2,
  },
  bannerAuthor: {
    fontSize: 11.5,
    fontWeight: "500",
    color: "#CBD5E1",
    lineHeight: 15,
    marginBottom: 8,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  ctaButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.14)",
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    gap: 5,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.22)",
  },
  seriesCtaButton: {
    backgroundColor: "rgba(16, 185, 129, 0.2)",
    borderColor: "rgba(52, 211, 153, 0.4)",
  },
  frameworkCtaButton: {
    backgroundColor: "rgba(56, 189, 248, 0.2)",
    borderColor: "rgba(56, 189, 248, 0.42)",
  },
  ctaButtonText: {
    color: "#FFFFFF",
    fontSize: 11.5,
    fontWeight: "700",
  },
  paginationRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    marginTop: 10,
    gap: 6,
  },
  dot: {
    height: 5,
    borderRadius: 3,
  },
});