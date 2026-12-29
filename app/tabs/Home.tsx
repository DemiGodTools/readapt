// File: Home.tsx
import React, { useEffect, useState, useMemo, useCallback, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Dimensions,
  useWindowDimensions,
  Platform,
  Vibration,
  DeviceEventEmitter,
  TouchableOpacity,
  Pressable,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import {
  useFonts,
  Poppins_400Regular,
  Poppins_500Medium,
  Poppins_600SemiBold,
} from "@expo-google-fonts/poppins";
import * as Haptics from "expo-haptics";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import Carousel from "react-native-reanimated-carousel";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Svg, {
  Path,
  Line,
  Defs,
  LinearGradient as SvgGradient,
  Stop,
  Text as SvgText,
} from "react-native-svg";

import pallete from "../../lib/Colors";
import useAuth from "../../hooks/useAuth";
import { api } from "../../lib/api";
import { getCompletedSeriesChapterCount } from "../../lib/questionUtils";
import { fetchFeedShared } from "../../lib/feedClient";
import { prefetchImages } from "../../components/props/CachedImage";
import ContentCard from "../../components/props/ContentCard";
import SeriesCard from "../../components/props/SeriesCard";
import BannerSlider from "../../components/props/BannerSlider";
import {
  ThoughtReactionOverlay,
  ThoughtSelectedBadge,
} from "../../components/props/ThoughtReactionDock";
import {
  buildThoughtKey,
  getCachedThoughtReaction,
  hydrateThoughtReaction,
  saveThoughtReaction,
} from "../../lib/thoughtStorage";
import ChapterCardSkelly from "../../components/props/ChapterCardSkelly";
import SeriesCardSkelly from "../../components/props/SeriesCardSkelly";
import { safeNavigate } from "../../lib/safeNav";
import { syncMostJoinedFromList } from "../../lib/mostJoinedSeries";
import { ISeries } from "../../types/Series";
import { IS_EARLY_ACCESS_FREE } from "../../lib/entitlements";
import { getRecentReads } from "../../lib/userStorage";
import { IChapter } from "../../types/Chapter";
import { useUser } from "../../hooks/useUser";
import PopButton from "../../components/props/PopButton";
import Contentprogress from "../../components/props/ContentProgress";
import { RootStackParamList } from "../../components/nav/MainNavigation";
import { useNetworkStatus } from "../../hooks/useNetwork";
import Offline from "../../components/state/Offline";
import {
  useStreak,
  consumePendingStreakCelebration,
} from "../../hooks/useStreak";
import StreakCelebrationModal, {
  preloadStreakCelebrationAssets,
} from "../../components/props/StreakCelebrationModal";
import HomeCountdownPill from "../../components/props/HomeCountdownPill";
import CompleteProfileCard from "../../components/props/CompleteProfileCard";

const { width } = Dimensions.get("window");
const CARD_GAP = 5;
const SIDE_PADDING = 22;
const CARD_WIDTH = (width - SIDE_PADDING * 2 - CARD_GAP) / 2;

const getJoinedSeriesId = (val: any): string => {
  if (!val) return "";
  if (typeof val === "string") {
    const clean = val.trim();
    return clean === "[object Object]" ? "" : clean;
  }
  if (typeof val === "object") return String(val._id || val.id || "").trim();
  return "";
};

// --- Icons ---
const QuickPicksIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Path
      d="M13 2L3.5 13.5H11.5L10.5 22L20.5 10.5H12.5L13 2Z"
      fill="#F59E0B"
      stroke="#F59E0B"
      strokeWidth={1}
      strokeLinejoin="round"
    />
  </Svg>
);

const SeriesIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Line
      x1="8"
      y1="6"
      x2="21"
      y2="6"
      stroke="#01796F"
      strokeWidth={2.5}
      strokeLinecap="round"
    />
    <Line
      x1="8"
      y1="12"
      x2="21"
      y2="12"
      stroke="#01796F"
      strokeWidth={2.5}
      strokeLinecap="round"
    />
    <Line
      x1="8"
      y1="18"
      x2="21"
      y2="18"
      stroke="#01796F"
      strokeWidth={2.5}
      strokeLinecap="round"
    />
    <Line
      x1="3"
      y1="6"
      x2="3.01"
      y2="6"
      stroke="#01796F"
      strokeWidth={2.5}
      strokeLinecap="round"
    />
    <Line
      x1="3"
      y1="12"
      x2="3.01"
      y2="12"
      stroke="#01796F"
      strokeWidth={2.5}
      strokeLinecap="round"
    />
    <Line
      x1="3"
      y1="18"
      x2="3.01"
      y2="18"
      stroke="#01796F"
      strokeWidth={2.5}
      strokeLinecap="round"
    />
  </Svg>
);

const ContinueIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 640 640">
    <Path
      fill="#4ade80"
      d="M175.3 160C161.3 160 148.8 169.2 144.7 182.6L102.4 320L256 320C273.7 320 288 334.3 288 352L352 352C352 334.3 366.3 320 384 320L537.6 320L495.3 182.6C491.2 169.2 478.8 160 464.7 160L432 160C414.3 160 400 145.7 400 128C400 110.3 414.3 96 432 96L464.7 96C506.8 96 544.1 123.5 556.5 163.8L601.9 311.3C606 324.5 608 338.2 608 352L608 448C608 501 565 544 512 544L448 544C395 544 352 501 352 448L352 416L288 416L288 448C288 501 245 544 192 544L128 544C75 544 32 501 32 448L32 352C32 338.2 34.1 324.5 38.1 311.3L83.5 163.8C95.9 123.5 133.1 96 175.3 96L208 96C225.7 96 240 110.3 240 128C240 145.7 225.7 160 208 160L175.3 160z"
    />
  </Svg>
);

const TrendingIcon = () => (
  <Svg viewBox="0 0 640 640" width={18} height={18} fill="#f97316">
    <Path d="M281.6 93.9L297.6 72.6C301.6 67.2 308 64 314.7 64C326.4 64 336 73.6 336 85.3L336 107.4C336 120.5 341.4 133.1 350.9 142.1L435.6 223C484.4 269.6 512 334.2 512 401.7C512 498 434 576 337.7 576L320 576C214 576 128 490 128 384L128 380.2C128 331.4 147.4 284.6 181.9 250.1L185.4 246.6C189.6 242.4 195.4 240 201.4 240C213.9 240 224 250.1 224 262.6L224 352C224 387.3 252.7 416 288 416C323.3 416 352 387.3 352 352L352 348.1C352 330.1 344.8 312.8 332.1 300.1L293.5 261.5C269.5 237.5 256 204.8 256 170.8C256 143.1 265 116 281.6 93.9z" />
  </Svg>
);

const YourFeedIcon = () => (
  <Svg viewBox="0 0 640 640" width={18} height={18} fill="#60a5fa">
    <Path d="M128 128C128 92.7 156.7 64 192 64L448 64C483.3 64 512 92.7 512 128L512 545.1C512 570.7 483.5 585.9 462.2 571.7L320 476.8L177.8 571.7C156.5 585.9 128 570.6 128 545.1L128 128zM192 112C183.2 112 176 119.2 176 128L176 515.2L293.4 437C309.5 426.3 330.5 426.3 346.6 437L464 515.2L464 128C464 119.2 456.8 112 448 112L192 112z" />
  </Svg>
);

const FeaturedIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 2C12.4 7.2 16.8 11.6 22 12C16.8 12.4 12.4 16.8 12 22C11.6 16.8 7.2 12.4 2 12C7.2 11.6 11.6 7.2 12 2Z"
      fill="#FBBF24"
    />
  </Svg>
);

const SLIDER_MODE_CONFIG = {
  parallaxScrollingScale: 0.95,
  parallaxScrollingOffset: 0,
};

// Hard page-lock snap: one swipe moves one card and springs into place.
const SNAP_LOCK_ANIMATION = {
  type: "spring" as const,
  config: {
    damping: 38,
    stiffness: 360,
    mass: 1,
  },
};

const SERIES_MODE_CONFIG = {
  parallaxScrollingScale: 0.96,
  parallaxScrollingOffset: 0,
};

const SKELLY_DATA = [1, 2, 3, 4];

const SLIDER_ITEM_OUTER_STYLE = {
  width: CARD_WIDTH + CARD_GAP,
  height: "100%" as const,
  justifyContent: "center" as const,
  alignItems: "center" as const,
};

const SLIDER_ITEM_INNER_STYLE = {
  width: CARD_WIDTH,
  height: "100%" as const,
};

const SLIDER_SKELLY_ITEM_STYLE = {
  width: CARD_WIDTH,
  marginLeft: SIDE_PADDING,
};

const SERIES_SKELLY_ITEM_STYLE = {
  width: 280,
  marginLeft: SIDE_PADDING,
};

const SERIES_ITEM_WRAP_STYLE = {
  width: "100%" as const,
  marginHorizontal: 0,
};

const configureHorizontalPanGesture = (gestureChain: any) =>
  gestureChain.activeOffsetX([-10, 10]).failOffsetY([-10, 10]);

const renderContentSliderItem = ({ item, index }: { item: any; index: number }) => {
  if (!item) return <View style={{ width: CARD_WIDTH }} />;
  return (
    <View style={SLIDER_ITEM_OUTER_STYLE}>
      <View style={SLIDER_ITEM_INNER_STYLE}>
        <ContentCard
          book={item}
          index={index}
          seriesType="standalone"
          isLiked={Boolean(item.isLiked)}
        />
      </View>
    </View>
  );
};

const renderSkellyItem = () => (
  <View style={SLIDER_SKELLY_ITEM_STYLE}>
    <ChapterCardSkelly />
  </View>
);

const renderSeriesSkellyItem = () => (
  <View style={SERIES_SKELLY_ITEM_STYLE}>
    <SeriesCardSkelly />
  </View>
);

const ContentSlider = React.memo(({ data }: { data: any[] }) => {
  if (!data || data.length === 0) return null;

  return (
    <Carousel
      loop={false}
      width={CARD_WIDTH + CARD_GAP}
      height={300}
      style={{ width }}
      data={data}
      pagingEnabled
      overscrollEnabled={false}
      withAnimation={SNAP_LOCK_ANIMATION}
      mode="parallax"
      onConfigurePanGesture={configureHorizontalPanGesture}
      modeConfig={SLIDER_MODE_CONFIG}
      renderItem={renderContentSliderItem}
    />
  );
});

const SkellyCrousel = React.memo(() => {
  return (
    <Carousel
      loop={false}
      width={CARD_WIDTH + CARD_GAP}
      height={260}
      style={{ width }}
      data={SKELLY_DATA}
      pagingEnabled
      overscrollEnabled={false}
      withAnimation={SNAP_LOCK_ANIMATION}
      onConfigurePanGesture={configureHorizontalPanGesture}
      mode="parallax"
      modeConfig={SERIES_MODE_CONFIG}
      renderItem={renderSkellyItem}
    />
  );
});

const HeroGradientTitle = ({
  text,
  fontsLoaded,
}: {
  text: string;
  fontsLoaded: boolean;
}) => {
  const { width: winWidth } = useWindowDimensions();
  const isCompact = winWidth < 360;
  const fontSize = isCompact ? 23 : 26;
  const lineHeight = isCompact ? 31 : 35;
  const availableWidth = Math.max(220, winWidth - 52);
  const maxCharsPerLine = Math.max(
    14,
    Math.floor(availableWidth / (fontSize * 0.52))
  );

  const displayText = (text || "Good to see you again.").trim();
  const hasIndic = /[\u0900-\u097F]/.test(displayText);

  const fontFamily = fontsLoaded
    ? "Poppins_600SemiBold"
    : Platform.select({
        ios: "System",
        android: "sans-serif-medium",
        default: "System",
      });

  if (hasIndic) {
    return (
      <View style={{ width: "100%", paddingTop: 4 }}>
        <Text
          style={{
            fontFamily,
            fontSize,
            lineHeight: Math.round(fontSize * 1.48),
            fontWeight: "600",
            color: "#E2E8F0",
            textShadowColor: "rgba(226, 232, 240, 0.28)",
            textShadowOffset: { width: 0, height: 1 },
            textShadowRadius: 6,
          }}
        >
          {displayText}
        </Text>
      </View>
    );
  }

  const words = displayText.split(/\s+/);
  const lines: string[] = [];
  let cur = "";

  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if ((cur + " " + w).length <= maxCharsPerLine) {
      cur += " " + w;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);

  const svgHeight = lines.length * lineHeight + 8;

  return (
    <View style={{ width: "100%", minHeight: svgHeight }}>
      <Svg height={svgHeight} width="100%">
        <Defs>
          <SvgGradient
            id="thoughtTitleGrad"
            x1="0%"
            y1="0%"
            x2="92%"
            y2="88%"
          >
            <Stop offset="0%" stopColor="#CBD5E1" stopOpacity={1} />
            <Stop offset="24%" stopColor="#FFFFFF" stopOpacity={1} />
            <Stop offset="50%" stopColor="#E2E8F0" stopOpacity={1} />
            <Stop offset="76%" stopColor="#94A3B8" stopOpacity={1} />
            <Stop offset="100%" stopColor="#E5E7EB" stopOpacity={1} />
          </SvgGradient>
        </Defs>
        {lines.map((line, idx) => (
          <SvgText
            key={idx}
            fill="url(#thoughtTitleGrad)"
            fontFamily={fontFamily}
            fontSize={fontSize}
            fontWeight={fontsLoaded ? "normal" : "600"}
            letterSpacing={-0.4}
            x="1"
            y={lineHeight * idx + fontSize + 2}
          >
            {line}
          </SvgText>
        ))}
      </Svg>
    </View>
  );
};

const HomeScreen = () => {
  const [fontsLoaded] = useFonts({
    Poppins_400Regular,
    Poppins_500Medium,
    Poppins_600SemiBold,
  });
  const insets = useSafeAreaInsets();
  const topNavHeight = 70 + insets.top;
  const { accessToken } = useAuth();
  const { streak, refreshStreak } = useStreak();
  const [celebrationModalVisible, setCelebrationModalVisible] = useState(false);
  const [celebrationStreak, setCelebrationStreak] = useState(1);
  const [feedData, setFeedData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [seriesData, setSeriesData] = useState<ISeries | null>(null);
  const { user } = useUser();
  const [completeChapters, setCompleteChapters] = useState(0);
  const [continueReading, setContinueReading] = useState<any[] | null>(null);

  // Thought reaction overlay & badge state
  const [thoughtDockOpen, setThoughtDockOpen] = useState(false);
  const [thoughtDockPos, setThoughtDockPos] = useState({ x: 96, y: 180 });
  const [selectedThoughtEmoji, setSelectedThoughtEmoji] = useState<string | null>(null);
  const [thoughtBurstKey, setThoughtBurstKey] = useState(0);

  const rootContainerRef = useRef<View>(null);
  const rootOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hasVibratedAtEnd = useRef(false);
  const joinedSeriesReqRef = useRef(0);
  const joinedSeriesMetaRef = useRef<{ id: string; at: number }>({
    id: "",
    at: 0,
  });
  const lastFeedFetchRef = useRef(0);
  const lastThoughtTapRef = useRef(0);
  const pdfPrefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedDataRef = useRef<any>(null);
  feedDataRef.current = feedData;
  const streakRef = useRef(streak);
  streakRef.current = streak;

  useEffect(() => {
    return () => {
      if (pdfPrefetchTimerRef.current) {
        clearTimeout(pdfPrefetchTimerRef.current);
        pdfPrefetchTimerRef.current = null;
      }
    };
  }, []);

  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { isConnected } = useNetworkStatus();

  const currentThoughtKey = useMemo(
    () => buildThoughtKey(feedData?.thought),
    [feedData?.thought]
  );

  // Hydrate persisted reaction for the active thought without wiping on loading/flicker.
  // Automatically clears ONLY when a real new thought arrives.
  useEffect(() => {
    if (!currentThoughtKey) return;

    const cached = getCachedThoughtReaction(currentThoughtKey);
    if (cached !== undefined) {
      setSelectedThoughtEmoji(cached);
      if (cached === null) setThoughtDockOpen(false);
      return;
    }

    let active = true;
    hydrateThoughtReaction(currentThoughtKey).then((saved) => {
      if (!active) return;
      setSelectedThoughtEmoji(saved);
      if (saved === null) setThoughtDockOpen(false);
    });
    return () => {
      active = false;
    };
  }, [currentThoughtKey]);

  const handleRootLayout = useCallback(() => {
    rootContainerRef.current?.measureInWindow((x, y) => {
      rootOffsetRef.current = { x: x || 0, y: y || 0 };
    });
  }, []);

  const handleThoughtLongPress = useCallback(
    (e: any) => {
      lastThoughtTapRef.current = 0;
      if (thoughtDockOpen) return;
      const pageX = e?.nativeEvent?.pageX ?? 120;
      const pageY = e?.nativeEvent?.pageY ?? 180;
      const localX = pageX - rootOffsetRef.current.x;
      const localY = pageY - rootOffsetRef.current.y;
      setThoughtDockPos({ x: localX, y: localY });
      setThoughtDockOpen(true);
    },
    [thoughtDockOpen]
  );

  const handleCloseThoughtDock = useCallback(() => {
    setThoughtDockOpen(false);
  }, []);

  const handleSelectThoughtEmoji = useCallback(
    (emoji: string) => {
      setSelectedThoughtEmoji(emoji);
      setThoughtBurstKey((k) => k + 1);
      if (currentThoughtKey) {
        saveThoughtReaction(currentThoughtKey, emoji);
      }
    },
    [currentThoughtKey]
  );

  const handleThoughtPress = useCallback(() => {
    if (thoughtDockOpen) {
      lastThoughtTapRef.current = 0;
      setThoughtDockOpen(false);
      return;
    }
    const now = Date.now();
    if (now - lastThoughtTapRef.current <= 300) {
      lastThoughtTapRef.current = 0;
      handleSelectThoughtEmoji("🔥");
    } else {
      lastThoughtTapRef.current = now;
    }
  }, [thoughtDockOpen, handleSelectThoughtEmoji]);

  const joinedSeriesId = useMemo(
    () => getJoinedSeriesId((user as any)?.joinedSeries),
    [user?.joinedSeries]
  );

  const likedIdsSet = useMemo(() => {
    const ids = new Set<string>();
    const userLikes =
      (user as any)?.likedChapters ||
      (user as any)?.liked ||
      (user as any)?.likes ||
      [];
    userLikes.forEach((item: any) => {
      const id = typeof item === "string" ? item : item?._id;
      if (id) ids.add(String(id));
    });
    return ids;
  }, [user]);

  const seriesChapterIdsSet = useMemo(() => {
    const ids = new Set<string>();
    const allSeriesList: any[] = [...(feedData?.series || [])];
    if (seriesData) allSeriesList.push(seriesData);

    allSeriesList.forEach((s) => {
      if (Array.isArray(s.chapters)) {
        s.chapters.forEach((ch: any) => {
          const chId = ch?.content?._id || ch?.content || ch?._id;
          if (chId) ids.add(String(chId));
        });
      }
    });
    return ids;
  }, [feedData?.series, seriesData]);

  const isStrictlyStandalone = useCallback(
    (item: any): boolean => {
      if (!item || !item._id) return false;
      if (seriesChapterIdsSet.has(String(item._id))) return false;
      if (Array.isArray(item.chapters) && item.chapters.length > 0) return false;
      if (item.contentModel && item.contentModel !== "Chapter") return false;
      if (typeof item.series === "string" && item.series.trim() !== "")
        return false;
      if (item.series && typeof item.series === "object") {
        if (item.series._id) return false;
        if (Object.keys(item.series).length > 0) return false;
      }
      if (item.seriesId && String(item.seriesId).trim() !== "") return false;
      if (item.parentSeries && String(item.parentSeries).trim() !== "")
        return false;
      if (item.isSeriesContent || item.isSeriesChapter || item.isSeries)
        return false;
      return true;
    },
    [seriesChapterIdsSet]
  );

  const loadRecentReads = useCallback(async () => {
    try {
      const recentReads = await getRecentReads(user?._id || user?.userId);
      if (!recentReads || recentReads.length === 0) {
        setContinueReading(null);
        return;
      }
      const sorted = [...(recentReads as any[])].sort((a: any, b: any) => {
        const timeA = a?.readAt ? new Date(a.readAt).getTime() : 0;
        const timeB = b?.readAt ? new Date(b.readAt).getTime() : 0;
        return timeB - timeA;
      });

      const validReads = await Promise.all(
        sorted
          .filter((item: any) => item?.content?._id)
          .slice(0, 3)
          .map(async (item: any) => {
            const chapterId = String(item.content._id);
            const isAudioItem = String(item?.content?.type || "")
              .toLowerCase()
              .includes("audio");

            let resolvedTotal: any = "0";

            if (isAudioItem) {
              resolvedTotal =
                (item.total && Number(item.total) > 0 ? item.total : null) ??
                (item.duration && Number(item.duration) > 0
                  ? item.duration
                  : null) ??
                item.content?.duration ??
                item.content?.totalDuration ??
                item.content?.total ??
                "0";
            } else {
              const verifiedEnginePages = await AsyncStorage.getItem(
                `pdf_real_pages_${chapterId}`
              );
              if (verifiedEnginePages && Number(verifiedEnginePages) > 0) {
                resolvedTotal = verifiedEnginePages;
              } else if (item.total && Number(item.total) > 0) {
                resolvedTotal = String(item.total);
              } else if (item.content?.total && Number(item.content.total) > 0) {
                resolvedTotal = String(item.content.total);
              } else {
                resolvedTotal = String(item.readtill || "1");
              }
            }

            return {
              ...item,
              readtill:
                item.readtill ??
                item.progress ??
                item.currentTime ??
                item.position ??
                (isAudioItem ? "0" : "1"),
              total: resolvedTotal,
            };
          })
      );

      setContinueReading(validReads.length > 0 ? validReads : null);

      // Silently pre-cache top 1 Continue Reading PDF so tapping it opens instantaneously
      const topRead = validReads[0];
      const topId = String(topRead?.content?._id || topRead?.content?.id || "").trim();
      const topType = String(topRead?.content?.type || "pdf").toLowerCase();
      const topUrl = String(
        topRead?.content?.streamUrl || topRead?.content?.media || ""
      ).trim();
      if (topId && topType === "pdf" && /^https?:\/\//i.test(topUrl)) {
        const expMatch = topUrl.match(/[?&]exp=(\d+)/);
        const isExpired = expMatch ? Date.now() + 60_000 >= Number(expMatch[1]) : false;
        if (!isExpired) {
          if (pdfPrefetchTimerRef.current) {
            clearTimeout(pdfPrefetchTimerRef.current);
          }
          pdfPrefetchTimerRef.current = setTimeout(() => {
            pdfPrefetchTimerRef.current = null;
            void import("../../lib/pdfCacheManager")
              .then(({ PdfCacheManager }) =>
                PdfCacheManager.cacheRemotePdf(topId, topUrl)
              )
              .catch(() => {});
          }, 1200);
        }
      }
    } catch {
      setContinueReading(null);
    }
  }, [user?._id, user?.userId]);

  const seriesChapterIds = useMemo(() => {
    const ids = new Set<string>();
    (seriesData?.chapters || []).forEach((item: any) => {
      if (item?.contentModel === "Chapter" || item?.content) {
        const id =
          item?.content?._id || item?.content?.id || item?.content || item?._id;
        if (id) ids.add(String(id));
      }
    });
    return ids;
  }, [seriesData?.chapters]);

  const totalSeriesChapters = seriesChapterIds.size;
  const seriesProgressPercent =
    totalSeriesChapters > 0
      ? Math.min(100, Math.round((completeChapters / totalSeriesChapters) * 100))
      : 0;

  const syncSeriesProgress = useCallback(async () => {
    const userId = user?._id || user?.userId || "guest";
    if (!seriesData || seriesChapterIds.size === 0) {
      setCompleteChapters(0);
      return;
    }
    try {
      const storageKey = `@completed_qna_chapters_${userId}`;
      const raw = await AsyncStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      const completedIds: string[] = Array.isArray(parsed) ? parsed : [];
      setCompleteChapters(
        getCompletedSeriesChapterCount(
          seriesData,
          completedIds,
          user?.questionsAttempted
        )
      );
    } catch {
      setCompleteChapters(
        getCompletedSeriesChapterCount(seriesData, [], user?.questionsAttempted)
      );
    }
  }, [seriesData, seriesChapterIds, user?._id, user?.userId, user?.questionsAttempted]);

  useEffect(() => {
    syncSeriesProgress();
  }, [syncSeriesProgress]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener("CHAPTER_QNA_COMPLETED", () => {
      syncSeriesProgress();
    });
    return () => sub.remove();
  }, [syncSeriesProgress]);

  useEffect(() => {
    loadRecentReads();
  }, [user?._id, user?.userId, loadRecentReads]);

  const fetchFeed = useCallback(async () => {
    try {
      const payload = await fetchFeedShared({
        accessToken,
        force: false,
        timeoutMs: 15000,
      });
      if (payload) {
        lastFeedFetchRef.current = Date.now();
        setFeedData(payload);

        const coversToWarm: string[] = [];
        (payload.banners || []).forEach((b: any) => {
          if (b.cover || b.image) coversToWarm.push(b.cover || b.image);
        });
        (payload.available || []).forEach((c: any) => {
          if (c.cover) coversToWarm.push(c.cover);
        });
        (payload.trending || []).forEach((c: any) => {
          if (c.cover) coversToWarm.push(c.cover);
        });
        (payload.series || []).forEach((s: any) => {
          if (s.cover) coversToWarm.push(s.cover);
        });
        prefetchImages(coversToWarm).catch(() => {});
      }
    } catch (err: any) {
      console.warn("Feed API Notice:", err?.message);
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  const isHomeFocusedRef = useRef(true);

  useFocusEffect(
    useCallback(() => {
      isHomeFocusedRef.current = true;
      loadRecentReads();
      syncSeriesProgress();
      refreshStreak();
      if (!feedDataRef.current || Date.now() - lastFeedFetchRef.current > 15000) {
        fetchFeed();
      }
      let isMounted = true;
      consumePendingStreakCelebration(true).then((res) => {
        if (isMounted && res.shouldShow) {
          const count =
            res.streak > 0 ? res.streak : streakRef.current > 0 ? streakRef.current : 1;
          setCelebrationStreak(count);
          setCelebrationModalVisible(true);
        }
      });
      return () => {
        isMounted = false;
        isHomeFocusedRef.current = false;
      };
    }, [loadRecentReads, syncSeriesProgress, refreshStreak, fetchFeed])
  );

  useEffect(() => {
    preloadStreakCelebrationAssets();
    const sub = DeviceEventEmitter.addListener(
      "READAPT_STREAK_UNLOCKED",
      (unlockedData: any) => {
        if (unlockedData?.currentStreak !== undefined) {
          const count =
            Number(unlockedData.currentStreak) > 0
              ? Number(unlockedData.currentStreak)
              : 1;
          setCelebrationStreak(count);
          if (!unlockedData?.deferred) {
            setCelebrationModalVisible(true);
          }
        }
      }
    );
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener("RECENT_READS_UPDATED", () => {
      if (isHomeFocusedRef.current) {
        loadRecentReads();
      }
    });
    return () => sub.remove();
  }, [loadRecentReads]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(
      "like-updated",
      ({ chapterId, liked, count }: any) => {
        if (!chapterId) return;
        const targetId = String(chapterId);

        setFeedData((prev: any) => {
          if (!prev) return prev;

          const updateItem = (item: any) => {
            if (!item) return item;
            const id = item._id ? String(item._id) : "";
            if (id === targetId) {
              return {
                ...item,
                likes: count,
                isLiked: liked,
              };
            }
            return item;
          };

          const nextCategories = prev.categories?.map((cat: any) => ({
            ...cat,
            chapters: Array.isArray(cat?.chapters)
              ? cat.chapters.map(updateItem)
              : cat.chapters,
          }));

          const nextContinue = Array.isArray(prev.continueReading)
            ? prev.continueReading.map(updateItem)
            : prev.continueReading;

          const nextTrending = Array.isArray(prev.trending)
            ? prev.trending.map(updateItem)
            : prev.trending;

          const nextStandalones = Array.isArray(prev.standalones)
            ? prev.standalones.map(updateItem)
            : prev.standalones;

          const nextAvailable = Array.isArray(prev.available)
            ? prev.available.map(updateItem)
            : prev.available;

          const nextPersonalized = Array.isArray(prev.personalized)
            ? prev.personalized.map(updateItem)
            : prev.personalized;

          return {
            ...prev,
            ...(nextCategories ? { categories: nextCategories } : {}),
            ...(nextContinue ? { continueReading: nextContinue } : {}),
            ...(nextTrending ? { trending: nextTrending } : {}),
            ...(nextStandalones ? { standalones: nextStandalones } : {}),
            ...(nextAvailable ? { available: nextAvailable } : {}),
            ...(nextPersonalized ? { personalized: nextPersonalized } : {}),
          };
        });
      }
    );
    return () => sub.remove();
  }, []);

  useEffect(() => {
    AsyncStorage.getItem("cached_feed_data")
      .then((raw) => {
        if (raw) {
          const parsed = JSON.parse(raw);
          setFeedData((prev: any) => prev ?? parsed);
          setLoading(false);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!joinedSeriesId) {
      joinedSeriesMetaRef.current = { id: "", at: 0 };
      setSeriesData(null);
      return;
    }

    let cancelled = false;
    const requestToken = ++joinedSeriesReqRef.current;
    const cacheKey = `cached_series_${joinedSeriesId}`;

    const applySeries = (data: any) => {
      if (!data || cancelled || requestToken !== joinedSeriesReqRef.current)
        return;
      setSeriesData({ ...data, _id: data._id || joinedSeriesId } as ISeries);
    };

    const fromFeed = (Array.isArray(feedData?.series) ? feedData.series : []).find(
      (s: any) => String(s?._id || "") === joinedSeriesId
    );

    if (fromFeed) {
      applySeries(fromFeed);
    } else {
      setSeriesData((prev) =>
        prev && String((prev as any)._id || "") === joinedSeriesId ? prev : null
      );
    }

    const loadJoinedSeries = async () => {
      if (!fromFeed) {
        try {
          const cachedRaw = await AsyncStorage.getItem(cacheKey);
          if (cachedRaw) applySeries(JSON.parse(cachedRaw));
        } catch {}
      }

      if (cancelled || requestToken !== joinedSeriesReqRef.current) return;
      if (!accessToken || !isConnected) return;

      const lastAttempt = joinedSeriesMetaRef.current;
      if (
        lastAttempt.id === joinedSeriesId &&
        Date.now() - lastAttempt.at < 10000
      ) {
        return;
      }
      joinedSeriesMetaRef.current = { id: joinedSeriesId, at: Date.now() };

      try {
        const res = await api.get(`/series/${joinedSeriesId}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          timeout: 18000,
        });
        const fetched = res?.data?.data;
        if (!fetched) return;
        applySeries(fetched);
        AsyncStorage.setItem(cacheKey, JSON.stringify(fetched)).catch(() => {});
      } catch (error: any) {
        if (cancelled) return;
        console.warn(
          "Joined series unavailable, using cached copy:",
          error?.message || String(error)
        );
      }
    };

    void loadJoinedSeries();

    return () => {
      cancelled = true;
    };
  }, [joinedSeriesId, accessToken, isConnected, feedData?.series]);

  const quickPicks = useMemo(() => {
    return (feedData?.available || [])
      .filter(isStrictlyStandalone)
      .slice(0, 4)
      .map((item: any) => ({
        ...item,
        isLiked: likedIdsSet.has(item._id),
      }));
  }, [feedData?.available, isStrictlyStandalone, likedIdsSet]);

  const bannerList = useMemo(() => {
    if (Array.isArray(feedData?.banners) && feedData.banners.length > 0) {
      return feedData.banners.map((item: any) => ({
        ...item,
        _id: item._id || item.id || item.targetId,
        cover: item.cover || item.image,
        bannerType:
          item.bannerType ||
          (item.redirectionType === "series"
            ? "series"
            : item.redirectionType === "chapter"
              ? "standalone_book"
              : item.redirectionType === "screen" || item.targetScreen
                ? "screen"
                : item.type === "series"
                  ? "series"
                  : "standalone_book"),
      }));
    }

    const list: any[] = [];
    const seenIds = new Set<string>();

    const standaloneCandidates = [
      ...(feedData?.trending || []),
      ...(feedData?.personalized || []),
      ...(feedData?.available || []),
    ].filter((item) => item?.cover && isStrictlyStandalone(item));

    for (const book of standaloneCandidates) {
      const id = String(book._id || "");
      if (id && !seenIds.has(id)) {
        seenIds.add(id);
        list.push({
          ...book,
          bannerType: "standalone_book",
        });
        if (list.length >= 3) break;
      }
    }

    const userJoinedId = String(user?.joinedSeries || "").trim();
    const seriesCandidates = (feedData?.series || []).filter((s: any) => {
      const sId = String(s?._id || "");
      return sId && sId !== userJoinedId && Boolean(s?.cover);
    });

    for (const s of seriesCandidates) {
      const id = String(s._id);
      if (!seenIds.has(id)) {
        seenIds.add(id);
        list.push({
          ...s,
          bannerType: "series",
          isFramework: s.type === "framework",
        });
        if (list.filter((x) => x.bannerType === "series").length >= 2) break;
      }
    }

    return list;
  }, [
    feedData?.banners,
    feedData?.trending,
    feedData?.personalized,
    feedData?.available,
    feedData?.series,
    user?.joinedSeries,
    isStrictlyStandalone,
  ]);

  const availableSeries = useMemo(() => {
    if (IS_EARLY_ACCESS_FREE) {
      return (feedData?.series || []).slice(0, 6);
    }
    const userPlan = (user as any)?.subscription?.plan || 0;
    return (feedData?.series || [])
      .filter((s: any) => (s.for || 0) <= userPlan)
      .slice(0, 3);
  }, [feedData?.series, user]);

  const trendingStandaloneFive = useMemo(() => {
    return (feedData?.trending || [])
      .filter(isStrictlyStandalone)
      .slice(0, 5)
      .map((item: any) => ({
        ...item,
        isLiked: likedIdsSet.has(item._id),
      }));
  }, [feedData?.trending, isStrictlyStandalone, likedIdsSet]);

  const mostJoinedSeriesId = useMemo(() => {
    const rawSeries: ISeries[] = feedData?.series || [];
    if (!rawSeries.length) return null;
    return syncMostJoinedFromList(rawSeries);
  }, [feedData?.series]);

  const prioritizedSeriesFive = useMemo(() => {
    const rawSeries: ISeries[] = feedData?.series || [];
    if (!rawSeries.length) return [];

    const frameworks = rawSeries.filter((s) => s.type === "framework");
    const regulars = rawSeries.filter((s) => s.type !== "framework");

    const selected: ISeries[] = [];

    frameworks.slice(0, 2).forEach((f) => selected.push(f));

    const remainingPool = [...frameworks.slice(2), ...regulars];
    for (const item of remainingPool) {
      if (selected.length >= 5) break;
      if (!selected.some((s) => s._id === item._id)) {
        selected.push(item);
      }
    }

    return selected.slice(0, 5);
  }, [feedData?.series]);

  const feedPersonalizedFour = useMemo(() => {
    const pool = (feedData?.personalized || feedData?.available || []).filter(
      isStrictlyStandalone
    );
    const userCategories = new Set(
      (
        (user as any)?.preferredCategories ||
        (user as any)?.interests ||
        []
      ).map((c: any) =>
        String(typeof c === "string" ? c : c?._id || c?.name).toLowerCase()
      )
    );

    const ranked = [...pool].sort((a, b) => {
      const aCat = String(a?.category?.name || a?.category || "").toLowerCase();
      const aSub = String(
        a?.subCategory?.name || a?.subCategory || ""
      ).toLowerCase();
      const bCat = String(b?.category?.name || b?.category || "").toLowerCase();
      const bSub = String(
        b?.subCategory?.name || b?.subCategory || ""
      ).toLowerCase();

      const aScore =
        (userCategories.has(aCat) ? 2 : 0) + (userCategories.has(aSub) ? 1 : 0);
      const bScore =
        (userCategories.has(bCat) ? 2 : 0) + (userCategories.has(bSub) ? 1 : 0);
      return bScore - aScore;
    });

    return ranked.slice(0, 4).map((item: any) => ({
      ...item,
      isLiked: likedIdsSet.has(item._id),
    }));
  }, [feedData?.personalized, feedData?.available, isStrictlyStandalone, user, likedIdsSet]);

  const feedSeriesFour = useMemo(() => {
    return (feedData?.series || []).slice(0, 4);
  }, [feedData?.series]);

  const handleScroll = (event: any) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const isCloseToBottom =
      layoutMeasurement.height + contentOffset.y >= contentSize.height - 30;

    if (isCloseToBottom && !hasVibratedAtEnd.current) {
      hasVibratedAtEnd.current = true;
    } else if (!isCloseToBottom && hasVibratedAtEnd.current) {
      hasVibratedAtEnd.current = false;
    }
  };

  const renderSeries = useCallback(
    ({ item }: { item: ISeries }) => {
      if (!item) return <View />;
      const firstChapter = item.chapters?.find(
        (ch) => ch?.contentModel === "Chapter"
      );
      const seriesAuthor =
        item.author || (firstChapter?.content as IChapter)?.author || "READAPT";

      return (
        <View style={SERIES_ITEM_WRAP_STYLE}>
          <SeriesCard
            id={item._id}
            title={item.title}
            author={seriesAuthor}
            cover={item.cover}
            type={item.type}
            isMostJoined={Boolean(
              mostJoinedSeriesId && String(item._id) === mostJoinedSeriesId
            )}
            chapterCount={
              item.chapters?.filter((ch) => ch?.contentModel === "Chapter").length ||
              0
            }
          />
        </View>
      );
    },
    [mostJoinedSeriesId]
  );

  const seriesCarouselStyle = useMemo(
    () => [styles.horizontalList, { width }],
    []
  );

  const handleViewAllTrending = () => {
    safeNavigate(navigation, "TrendingBooks");
  };

  if (!seriesData && !feedData && !isConnected) {
    return (
      <View style={styles.container}>
        <Offline />
      </View>
    );
  }

  return (
    <View
      ref={rootContainerRef}
      onLayout={handleRootLayout}
      style={styles.container}
    >
      {/* Ambient Top Teal Gradient Drop (Starts at y=0 behind TopNav for seamless blending) */}
      <LinearGradient
        colors={[
          "rgba(0, 210, 180, 0.16)",
          "rgba(0, 210, 180, 0.06)",
          "rgba(9, 3, 20, 0)",
        ]}
        locations={[0, 0.48, 1]}
        style={[styles.ambientTopGlow, { height: topNavHeight + 230 }]}
        pointerEvents="none"
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        onScrollBeginDrag={thoughtDockOpen ? handleCloseThoughtDock : undefined}
        onScroll={handleScroll}
        scrollEventThrottle={64}
        contentContainerStyle={{
          paddingTop: topNavHeight + 16,
          paddingBottom: 110,
        }}
      >
        <View style={styles.hero}>
          <Pressable
            delayLongPress={250}
            onLongPress={handleThoughtLongPress}
            onPress={handleThoughtPress}
            style={{ borderRadius: 12 }}
          >
            <View style={styles.heroTopRow}>
              <HeroGradientTitle
                text={feedData?.thought?.title || "Good to see you again."}
                fontsLoaded={fontsLoaded}
              />
            </View>
            <Text
              style={[
                styles.heroSubtitle,
                fontsLoaded && { fontFamily: "Poppins_400Regular" },
              ]}
            >
              {feedData?.thought?.desc ||
                "Discover stories that matter. Continue where you left off."}
            </Text>
          </Pressable>

          <ThoughtSelectedBadge
            selectedEmoji={selectedThoughtEmoji}
            burstKey={thoughtBurstKey}
            onPress={handleThoughtLongPress}
          />
        </View>

        <HomeCountdownPill />

        <CompleteProfileCard user={user} />

        {joinedSeriesId && seriesData && (() => {
          const isFramework = seriesData?.type === "framework";
          const accent = isFramework ? "#38bdf8" : (pallete.accent || "#00D2B4");
          const remaining = Math.max(0, totalSeriesChapters - completeChapters);
          const isNotStarted = completeChapters === 0;
          const isDone = totalSeriesChapters > 0 && remaining === 0;

          const kickerLabel = isNotStarted
            ? "READY TO BEGIN"
            : isDone
            ? "JOURNEY COMPLETE"
            : "YOUR LEARNING JOURNEY";

          const actionLabel = isNotStarted
            ? "Start"
            : isDone
            ? "Review"
            : "Resume";

          const urgeCopy = isNotStarted
            ? "Take the first step — just 1 chapter today"
            : isDone
            ? "All milestones cleared — review or pick a new series"
            : remaining === 1
            ? `Only 1 ${isFramework ? "level" : "chapter"} left to finish`
            : seriesProgressPercent >= 50
            ? `Over halfway there — ${remaining} left to finish`
            : `${remaining} left — keep your momentum alive`;

          return (
            <View style={styles.section}>
              <PopButton
                onPress={() => {
                  safeNavigate(navigation, "SeriesOverview", {
                    seriesId: joinedSeriesId,
                  });
                }}
              >
                <View style={styles.progressCard}>
                  <View style={styles.progressTopRow}>
                    <Text style={[styles.progressKicker, { color: accent }]}>
                      {kickerLabel}
                    </Text>

                    <View style={styles.progressActionWrap}>
                      <View
                        style={[
                          styles.progressResumePill,
                          isNotStarted && {
                            backgroundColor: isFramework
                              ? "rgba(56, 189, 248, 0.14)"
                              : "rgba(0, 210, 180, 0.14)",
                            borderColor: isFramework
                              ? "rgba(56, 189, 248, 0.35)"
                              : "rgba(0, 210, 180, 0.35)",
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.progressResumeText,
                            isNotStarted && { color: accent },
                          ]}
                        >
                          {actionLabel}
                        </Text>
                      </View>
                      <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
                        <Path
                          fillRule="evenodd"
                          clipRule="evenodd"
                          d="M10.853 7.647a.5.5 0 0 1 0 .706l-5 5a.5.5 0 0 1-.706-.706L9.793 8 5.147 3.353a.5.5 0 0 1 .706-.706l5 5Z"
                          fill="rgba(255,255,255,0.65)"
                        />
                      </Svg>
                    </View>
                  </View>

                  <Text
                    style={styles.progressTitle}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    {seriesData.title}
                  </Text>

                  <Text style={styles.progressMeta}>
                    {completeChapters} of {totalSeriesChapters} completed •{" "}
                    <Text style={[styles.accentText, { color: accent }]}>
                      {seriesProgressPercent}%
                    </Text>
                  </Text>

                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${seriesProgressPercent}%`,
                          backgroundColor: accent,
                        },
                      ]}
                    />
                  </View>

                  <Text style={styles.progressUrgeText} numberOfLines={1}>
                    {urgeCopy}
                  </Text>
                </View>
              </PopButton>
            </View>
          );
        })()}

        {continueReading && continueReading.length > 0 && (
          <SectionHeader title="Continue Learning" icon={<ContinueIcon />} />
        )}

        {continueReading && continueReading.length > 0 && (
          <View style={styles.continueSectionContainer}>
            {continueReading.map((item) => (
              <Contentprogress
                key={item.content._id || (item.content as any)?.id}
                id={item.content._id || (item.content as any)?.id}
                cover={item.content.cover}
                title={item.content.title}
                readtill={item.readtill}
                total={item.total}
                type={item.content.type}
                author={item.content.author}
                media={item.content.media}
                learWidth={(width / 100) * 85}
                series={(item.content as any)?.series}
              />
            ))}
          </View>
        )}

        <SectionHeader title="Quick Picks" icon={<QuickPicksIcon />} />
        {loading ? (
          <SkellyCrousel />
        ) : (
          <ContentSlider data={quickPicks} />
        )}

        <SectionHeader
          title="Series"
          icon={<SeriesIcon />}
          rightAction={
            <TouchableOpacity
              onPress={() => navigation.navigate("AllSeries" as any)}
            >
              <Text style={styles.viewAllText}>View All</Text>
            </TouchableOpacity>
          }
        />
        {loading ? (
          <Carousel
            loop={false}
            width={280 + 16}
            height={260}
            style={seriesCarouselStyle}
            data={SKELLY_DATA}
            pagingEnabled
            overscrollEnabled={false}
            withAnimation={SNAP_LOCK_ANIMATION}
            onConfigurePanGesture={configureHorizontalPanGesture}
            mode="parallax"
            modeConfig={SERIES_MODE_CONFIG}
            renderItem={renderSeriesSkellyItem}
          />
        ) : (
          <Carousel
            loop={false}
            width={280 + 16}
            height={260}
            style={seriesCarouselStyle}
            data={prioritizedSeriesFive}
            pagingEnabled
            overscrollEnabled={false}
            withAnimation={SNAP_LOCK_ANIMATION}
            onConfigurePanGesture={configureHorizontalPanGesture}
            mode="parallax"
            modeConfig={SERIES_MODE_CONFIG}
            renderItem={renderSeries}
          />
        )}

        <SectionHeader
          title="Trending Now"
          icon={<TrendingIcon />}
          rightAction={
            <TouchableOpacity onPress={handleViewAllTrending}>
              <Text style={styles.viewAllText}>View All</Text>
            </TouchableOpacity>
          }
        />
        {loading ? (
          <SkellyCrousel />
        ) : (
          <ContentSlider data={trendingStandaloneFive} />
        )}

        <SectionHeader title="For You" icon={<YourFeedIcon />} />
        <View style={styles.gridSectionWrap}>
          {loading ? (
            <View style={styles.gridContainer}>
              {[1, 2, 3, 4].map((k) => (
                <View key={k} style={styles.gridCardWrapper}>
                  <ChapterCardSkelly />
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.gridContainer}>
              {feedPersonalizedFour.map((item: any, idx: number) => (
                <View key={item._id || idx} style={styles.gridCardWrapper}>
                  <ContentCard
                    book={item}
                    index={idx}
                    seriesType="standalone"
                    isLiked={Boolean(item.isLiked)}
                  />
                </View>
              ))}
            </View>
          )}
        </View>

        <SectionHeader title="Something New" icon={<FeaturedIcon />} />
        <BannerSlider banners={bannerList} loading={loading} />

        <View style={styles.endOfFeedContainer}>
          <Text style={styles.endOfFeedText}>You're all caught up!</Text>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => navigation.navigate("Categories" as any)}
            style={styles.exploreCategoriesBtn}
          >
            <Text style={styles.exploreCategoriesText}>Explore Categories</Text>
            <Svg width={14} height={14} viewBox="0 0 16 16" fill="none">
              <Path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M10.853 7.647a.5.5 0 0 1 0 .706l-5 5a.5.5 0 0 1-.706-.706L9.793 8 5.147 3.353a.5.5 0 0 1 .706-.706l5 5Z"
                fill="#94A3B8"
              />
            </Svg>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* Root-level Floating Glass Dock Overlay */}
      <ThoughtReactionOverlay
        visible={thoughtDockOpen}
        anchorX={thoughtDockPos.x}
        anchorY={thoughtDockPos.y}
        selectedEmoji={selectedThoughtEmoji}
        onSelectEmoji={handleSelectThoughtEmoji}
        onClose={handleCloseThoughtDock}
      />

      <StreakCelebrationModal
        visible={celebrationModalVisible}
        currentStreak={celebrationStreak}
        onClose={() => setCelebrationModalVisible(false)}
        onViewRewards={() => {
          setCelebrationModalVisible(false);
          navigation.navigate("DailyRewards" as any);
        }}
      />
    </View>
  );
};

function SectionHeader({
  title,
  icon,
  rightAction,
}: {
  title: string;
  icon: React.ReactNode;
  rightAction?: React.ReactNode;
}) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.left}>
        {icon}
        <Text style={styles.title}>{title}</Text>
      </View>
      {rightAction && rightAction}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: pallete.bgmain,
  },
  ambientTopGlow: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
  },
  hero: {
    paddingHorizontal: 24,
    marginTop: 0,
    marginBottom: 20,
  },
  heroTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  heroSubtitle: {
    marginTop: 8,
    fontSize: 14.5,
    lineHeight: 23,
    letterSpacing: 0.15,
    color: "#A3B1C6",
    maxWidth: "95%",
  },
  sectionHeader: {
    paddingHorizontal: 24,
    marginTop: 22,
    marginBottom: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 1,
    color: "#F5F5F5",
  },
  viewAllText: {
    fontSize: 12,
    color: pallete.accent,
    fontWeight: "600",
  },
  horizontalList: {
    paddingLeft: 24,
    paddingRight: 16,
    paddingBottom: 10,
  },
  left: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  section: {
    width: "100%",
  },
  progressCard: {
    marginHorizontal: pallete.paddingside,
    marginVertical: 10,
    backgroundColor: pallete.bgcard,
    borderColor: "rgba(255, 255, 255, 0.08)",
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    overflow: "hidden",
  },
  progressTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  progressKicker: {
    color: pallete.accent,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1,
  },
  progressActionWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  progressResumePill: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.14)",
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 999,
  },
  progressResumeText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#F8FAFC",
  },
  progressTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#F8FAFC",
    marginBottom: 3,
  },
  progressMeta: {
    fontSize: 12.5,
    color: "#94A3B8",
    marginBottom: 10,
  },
  accentText: {
    color: pallete.accent,
    fontWeight: "700",
  },
  progressTrack: {
    width: "100%",
    height: 7,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: pallete.accent,
    borderRadius: 999,
  },
  progressUrgeText: {
    fontSize: 11.5,
    fontWeight: "500",
    color: "#94A3B8",
    marginTop: 9,
  },
  continueSectionContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 16,
  },
  gridSectionWrap: {
    paddingHorizontal: SIDE_PADDING,
  },
  gridContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  gridCardWrapper: {
    width: CARD_WIDTH,
    marginBottom: 16,
  },
  endOfFeedContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 32,
    gap: 12,
  },
  endOfFeedText: {
    color: "#6b7280",
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  exploreCategoriesBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
  },
  exploreCategoriesText: {
    color: "#CBD5E1",
    fontSize: 12.5,
    fontWeight: "600",
  },
});

export default HomeScreen;