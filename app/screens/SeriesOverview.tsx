import React, {
  useEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
  memo,
} from "react";
import {
  Text,
  View,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  ScrollView,
  FlatList,
  Dimensions,
  Platform,
  Vibration,
  ActivityIndicator,
  Share,
  DeviceEventEmitter,
  BackHandler,
  LayoutChangeEvent,
} from "react-native";
import Svg, { Path, Circle, Polyline, Line, Rect } from "react-native-svg";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import CachedImage, { isRenderableUrl, prefetchImages } from "../../components/props/CachedImage";
import { useNavigation, useRoute } from "@react-navigation/native";
import { useGlobalAudio } from "../../hooks/useGlobalAudio";
import { canAccessChapter } from "../../lib/seriesAccessGuard";
import { invalidateFeedCache } from "../../lib/feedClient";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { safeNavigate } from "../../lib/safeNav";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedScrollHandler,
  withSpring,
  withTiming,
  Easing,
  runOnJS,
  interpolate,
  Extrapolation,
} from "react-native-reanimated";

import pallete from "../../lib/Colors";
import { api, ROOT_API_BASE } from "../../lib/api";
import useAuth from "../../hooks/useAuth";
import { useUser } from "../../hooks/useUser";
import { useToast } from "../../hooks/useToast";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { canUserAccessChapter } from "../../lib/entitlements";
import { RootStackParamList } from "../../components/nav/MainNavigation";
import { ISeries } from "../../types/Series";
import ContentCard from "../../components/props/ContentCard";
import Offline from "../../components/state/Offline";

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get("window");
const MEMBERS_SHEET_HEIGHT = Math.round(SCREEN_HEIGHT * 0.72);
const COMPLETED_QNA_KEY_PREFIX = "@completed_qna_chapters_";
const GUTTER = 18;

// Unified Matte Dark Surface Tokens
const SURFACE_BG = pallete.bgmain;
const SURFACE_CARD = "#131722";
const SURFACE_SHEET = "#0D1316";
const SURFACE_SUBTLE = "rgba(255, 255, 255, 0.05)";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const BORDER_HAIRLINE = "rgba(255, 255, 255, 0.06)";

// --- Memoized SVG Icons ---
const BackIcon = memo(() => (
  <Svg width={21} height={21} viewBox="0 0 24 24" fill="none">
    <Path
      d="M19 12H5M5 12L12 19M5 12L12 5"
      stroke="#ffffff"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const ShareIcon = memo(() => (
  <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4 12V20C4 20.5304 4.21071 21.0391 4.58579 21.4142C4.96086 21.7893 5.46957 22 6 22H18C18.5304 22 19.0391 21.7893 19.4142 21.4142C19.7893 21.0391 20 20.5304 20 20V12"
      stroke="#ffffff"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Polyline
      points="16 6 12 2 8 6"
      stroke="#ffffff"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Line
      x1="12"
      y1="2"
      x2="12"
      y2="15"
      stroke="#ffffff"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const ExitDoorIcon = memo(() => (
  <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"
      stroke="#f87171"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Polyline
      points="16 17 21 12 16 7"
      stroke="#f87171"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Line
      x1="21"
      y1="12"
      x2="9"
      y2="12"
      stroke="#f87171"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const BookIcon = memo(({ color = "#94a3b8" }: { color?: string }) => (
  <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
    <Path
      d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const UsersIcon = memo(({ color = "#94a3b8" }: { color?: string }) => (
  <Svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2}>
    <Path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
    <Circle cx="9" cy="7" r="4" />
    <Path d="M23 21v-2a4 4 0 0 0-3-3.87" />
    <Path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </Svg>
));

const LockSmallIcon = memo(() => (
  <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
    <Rect x="3" y="11" width="18" height="11" rx="2" ry="2" stroke="#94a3b8" strokeWidth={2} />
    <Path d="M7 11V7a5 5 0 0 1 10 0v4" stroke="#94a3b8" strokeWidth={2} strokeLinecap="round" />
  </Svg>
));

const ChevronRightIcon = memo(
  ({ color = "#2dd4bf", size = 18 }: { color?: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M9 18L15 12L9 6"
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
);

const AlertTriangleIcon = memo(() => (
  <Svg width={30} height={30} viewBox="0 0 24 24" fill="none">
    <Path
      d="M10.29 3.86L1.82 18A2 2 0 003.55 21H20.45A2 2 0 0022.18 18L13.71 3.86A2 2 0 0010.29 3.86Z"
      stroke="#f59e0b"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Line x1="12" y1="9" x2="12" y2="13" stroke="#f59e0b" strokeWidth={2} strokeLinecap="round" />
    <Circle cx="12" cy="17" r="1" fill="#f59e0b" />
  </Svg>
));

const CloseXIcon = memo(({ color = "#94a3b8", size = 16 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M18 6L6 18M6 6L18 18"
      stroke={color}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const ChevronDownIcon = memo(({ color = "#2dd4bf", size = 15 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M6 9L12 15L18 9"
      stroke={color}
      strokeWidth={2.3}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

// --- Utilities ---
const formatCompactNumber = (num?: number): string => {
  if (!num || isNaN(num)) return "0";
  if (num >= 1000000) return (num / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
  if (num >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, "") + "k";
  return num.toString();
};

const getInitials = (name?: string): string => {
  if (!name || !name.trim()) return "U";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  }
  return parts[0].charAt(0).toUpperCase();
};

const getOptimizedThumb = (url?: string, width = 800, height = 500): string => {
  if (!url) {
    return "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?q=80&w=800&auto=format&fit=crop";
  }
  if (url.includes("cloudinary.com") && url.includes("/upload/")) {
    return url.replace("/upload/", `/upload/c_fill,w_${width},h_${height},q_auto,f_auto/`);
  }
  return url;
};

const getJoinedSeriesId = (val: any): string | null => {
  if (!val) return null;
  if (typeof val === "string") return val.trim();
  if (typeof val === "object") {
    if (val._id) return String(val._id).trim();
    if (val.id) return String(val.id).trim();
    if (typeof val.toString === "function") {
      const s = val.toString();
      if (s && s !== "[object Object]") return s.trim();
    }
  }
  return null;
};

// --- Memoized Member Row for FlatList Virtualization ---
interface MemberListItem {
  id: string;
  name: string;
  username: string;
  image?: string;
  isCurrentUser?: boolean;
}

const MemberRow = memo(
  ({ item, accentColor }: { item: MemberListItem; accentColor: string }) => {
    const cleanUsername = item.username.replace(/^@/, "");
    return (
      <View style={styles.memberRowItem}>
        <View
          style={[
            styles.avatarWrap,
            {
              borderColor: item.isCurrentUser
                ? `${accentColor}55`
                : "rgba(255, 255, 255, 0.08)",
            },
          ]}
        >
          <CachedImage
            uri={item.image}
            label={item.name}
            style={styles.memberAvatarImg}
            letterSize={15}
            priority="high"
            showInitial={false}
            transition={0}
            placeholder={
              <View
                style={[
                  styles.memberAvatarFallback,
                  item.isCurrentUser && { backgroundColor: `${accentColor}22` },
                ]}
              >
                <Text
                  style={[
                    styles.avatarInitialText,
                    item.isCurrentUser && { color: accentColor },
                  ]}
                >
                  {getInitials(item.name)}
                </Text>
              </View>
            }
          />
        </View>

        <View style={styles.memberInfoCol}>
          <View style={styles.memberNameRow}>
            <Text style={styles.memberNameText} numberOfLines={1}>
              {item.name}
            </Text>
            {item.isCurrentUser && (
              <View
                style={[
                  styles.youBadgePill,
                  {
                    backgroundColor: `${accentColor}1C`,
                    borderColor: `${accentColor}3D`,
                  },
                ]}
              >
                <Text style={[styles.youBadgeText, { color: accentColor }]}>
                  YOU
                </Text>
              </View>
            )}
          </View>
          <Text
            style={[
              styles.memberUsernameText,
              item.isCurrentUser && { color: accentColor },
            ]}
            numberOfLines={1}
          >
            @{cleanUsername}
          </Text>
        </View>
      </View>
    );
  }
);

// ============================================================================
// MAIN COMPONENT: SeriesOverview
// ============================================================================
export default function SeriesOverview() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<any>();

  const currentSeriesId = useMemo(() => {
    const raw =
      route.params?.seriesId ||
      route.params?.id ||
      route.params?._id ||
      route.params?.params?.seriesId ||
      route.params?.params?.id;
    if (!raw) return null;
    if (typeof raw === "string") return raw.trim();
    if (typeof raw === "object") return String(raw._id || raw.id || "").trim();
    return String(raw).trim();
  }, [route.params]);

  const { accessToken } = useAuth();
  const { user, reload, updateUser } = useUser();
  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();
  const { currentTrack, removeAllTracks } = useGlobalAudio();

  // State
  const [seriesData, setSeriesData] = useState<ISeries | null>(null);
  const [loading, setLoading] = useState(true);
  const [isJoined, setIsJoined] = useState(() => {
    const joinedId = getJoinedSeriesId(user?.joinedSeries);
    return Boolean(joinedId && currentSeriesId && joinedId === String(currentSeriesId));
  });
  const [joinedSeriesTitle, setJoinedSeriesTitle] = useState<string | null>(null);
  const [completeChapters, setCompleteChapters] = useState(0);
  const [completedChapterIds, setCompletedChapterIds] = useState<string[]>([]);
  const [recommendedBook, setRecommendedBook] = useState<any>(null);
  const [loadingRecommendedBook, setLoadingRecommendedBook] = useState<boolean>(false);

  // Tabs: 'chapters' | 'about'
  const [activeTab, setActiveTab] = useState<"chapters" | "about">(() => {
    const joinedId = getJoinedSeriesId(user?.joinedSeries);
    return Boolean(joinedId && currentSeriesId && joinedId === String(currentSeriesId))
      ? "chapters"
      : "about";
  });

  // Smooth Sliding Tab Indicator
  const tabLayoutsRef = useRef<{
    chapters?: { x: number; width: number };
    about?: { x: number; width: number };
  }>({});
  const indicatorX = useSharedValue(0);
  const indicatorW = useSharedValue(0);

  const syncTabIndicator = useCallback(
    (tab: "chapters" | "about", animate = true) => {
      const layout = tabLayoutsRef.current[tab];
      if (!layout) return;
      if (animate) {
        indicatorX.value = withTiming(layout.x, {
          duration: 180,
          easing: Easing.out(Easing.cubic),
        });
        indicatorW.value = withTiming(layout.width, {
          duration: 180,
          easing: Easing.out(Easing.cubic),
        });
      } else {
        indicatorX.value = layout.x;
        indicatorW.value = layout.width;
      }
    },
    [indicatorX, indicatorW]
  );

  const handleTabLayout = useCallback(
    (tab: "chapters" | "about") => (e: LayoutChangeEvent) => {
      const { x, width } = e.nativeEvent.layout;
      tabLayoutsRef.current[tab] = { x, width };
      if (activeTab === tab) {
        syncTabIndicator(tab, false);
      }
    },
    [activeTab, syncTabIndicator]
  );

  useEffect(() => {
    syncTabIndicator(activeTab, true);
  }, [activeTab, syncTabIndicator]);

  const tabIndicatorAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: indicatorX.value }],
    width: indicatorW.value,
  }));

  // Bottom Sheets
  const [isSwitchSheetVisible, setIsSwitchSheetVisible] = useState(false);
  const [isExitSheetVisible, setIsExitSheetVisible] = useState(false);
  const [isMembersSheetVisible, setIsMembersSheetVisible] = useState(false);
  const [membersSheetData, setMembersSheetData] = useState<any[] | null>(null);
  const [membersTotalCount, setMembersTotalCount] = useState<number | null>(null);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersExpanded, setMembersExpanded] = useState(false);
  const membersInFlightRef = useRef(false);
  const membersFetchedAtRef = useRef<{ seriesId: string; ts: number } | null>(null);

  // Rapid-tap & in-flight locks
  const [isJoiningLoading, setIsJoiningLoading] = useState(false);
  const isJoiningRef = useRef(false);
  const isExitingRef = useRef(false);
  const isSharingRef = useRef(false);
  const lastNavTapRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const isFramework = seriesData?.type === "framework";
  const accentColor = isFramework ? "#38bdf8" : "#2dd4bf";

  // Reanimated Sheet translations
  const switchSheetY = useSharedValue(SCREEN_HEIGHT);
  const exitSheetY = useSharedValue(SCREEN_HEIGHT);
  const membersSheetY = useSharedValue(MEMBERS_SHEET_HEIGHT);
  const membersScrollY = useSharedValue(0);
  const membersDragStartY = useSharedValue(0);
  const membersTouchStartY = useSharedValue(0);
  const membersWasAtTopAtStart = useSharedValue(true);

  // 1. Fetch Series Details (0ms cache hydration + cancellable API sync)
  const loadSeries = useCallback(
    async (signal?: AbortSignal) => {
      if (!currentSeriesId) {
        if (isMountedRef.current) setLoading(false);
        return;
      }
      const cacheKey1 = `cache_series_${currentSeriesId}`;
      const cacheKey2 = `cached_series_${currentSeriesId}`;

      try {
        const [c1, c2, feedRaw] = await AsyncStorage.multiGet([
          cacheKey1,
          cacheKey2,
          "cached_feed_data",
        ]);
        if (signal?.aborted || !isMountedRef.current) return;

        if (c1[1]) {
          setSeriesData(JSON.parse(c1[1]));
          setLoading(false);
        } else if (c2[1]) {
          setSeriesData(JSON.parse(c2[1]));
          setLoading(false);
        } else if (feedRaw[1]) {
          try {
            const feedParsed = JSON.parse(feedRaw[1]);
            const found = (feedParsed?.series || []).find(
              (s: any) => String(s?._id) === String(currentSeriesId)
            );
            if (found) {
              setSeriesData(found);
              setLoading(false);
            }
          } catch {}
        }
      } catch {}

      if (!isConnected) {
        if (isMountedRef.current && !signal?.aborted) setLoading(false);
        return;
      }

      try {
        let token = accessToken;
        if (!token) {
          const stored =
            (await SecureStore.getItemAsync("accessToken")) ||
            (await AsyncStorage.getItem("accessToken"));
          if (stored) {
            try {
              const parsed = JSON.parse(stored);
              token = parsed?.token || (typeof parsed === "string" ? parsed : "");
            } catch {
              token = stored;
            }
          }
        }

        if (signal?.aborted || !isMountedRef.current) return;
        const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

        let res: any = null;
        try {
          res = await api.get(`/series/${currentSeriesId}`, {
            headers,
            timeout: 12000,
            signal,
          });
        } catch {
          if (signal?.aborted) return;
          try {
            res = await api.get(`${ROOT_API_BASE}/user/series/${currentSeriesId}`, {
              headers,
              timeout: 12000,
              signal,
            });
          } catch {
            if (signal?.aborted) return;
            res = await api.get(`${ROOT_API_BASE}/series/${currentSeriesId}`, {
              headers,
              timeout: 12000,
              signal,
            });
          }
        }

        if (signal?.aborted || !isMountedRef.current) return;
        const fresh = res?.data?.data || res?.data?.series || res?.data;
        if (fresh && (fresh._id || fresh.title)) {
          setSeriesData(fresh);
          AsyncStorage.multiSet([
            [cacheKey1, JSON.stringify(fresh)],
            [cacheKey2, JSON.stringify(fresh)],
          ]).catch(() => {});
        }
      } catch (err: any) {
        if (!signal?.aborted) {
          console.warn("Series load failed:", err?.message);
        }
      } finally {
        if (!signal?.aborted && isMountedRef.current) {
          setLoading(false);
        }
      }
    },
    [currentSeriesId, accessToken, isConnected]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadSeries(controller.signal);
    return () => controller.abort();
  }, [loadSeries]);

  const hasInitializedTabRef = useRef(false);

  // Sync joined status with user object
  useEffect(() => {
    const joinedId = getJoinedSeriesId(user?.joinedSeries);
    const targetId1 = currentSeriesId ? String(currentSeriesId) : null;
    const targetId2 = seriesData?._id ? String(seriesData._id) : null;

    const currentlyJoined = Boolean(
      joinedId &&
        ((targetId1 && joinedId === targetId1) ||
          (targetId2 && joinedId === targetId2))
    );
    setIsJoined(currentlyJoined);
    if (!hasInitializedTabRef.current) {
      hasInitializedTabRef.current = true;
      setActiveTab(currentlyJoined ? "chapters" : "about");
    }
  }, [user?.joinedSeries, seriesData?._id, currentSeriesId]);

  // Fetch title of other joined series if user is enrolled in another one
  useEffect(() => {
    const controller = new AbortController();
    const fetchOtherJoinedTitle = async () => {
      const otherId = getJoinedSeriesId(user?.joinedSeries);
      const targetId1 = currentSeriesId ? String(currentSeriesId) : null;
      const targetId2 = seriesData?._id ? String(seriesData._id) : null;

      if (
        otherId &&
        otherId !== targetId1 &&
        otherId !== targetId2 &&
        isConnected
      ) {
        try {
          const cacheKey = `series_title_${otherId}`;
          const cached = await AsyncStorage.getItem(cacheKey);
          if (cached && !controller.signal.aborted) {
            setJoinedSeriesTitle(cached);
            return;
          }

          const res = await api.get(`/series/${otherId}`, {
            signal: controller.signal,
          });
          if (res?.data?.data?.title && !controller.signal.aborted) {
            setJoinedSeriesTitle(res.data.data.title);
            AsyncStorage.setItem(cacheKey, res.data.data.title).catch(() => {});
          }
        } catch {}
      } else if (!controller.signal.aborted) {
        setJoinedSeriesTitle(null);
      }
    };

    fetchOtherJoinedTitle();
    return () => controller.abort();
  }, [user?.joinedSeries, seriesData?._id, currentSeriesId, isConnected]);

  // Chapter items
  const chapterItems = useMemo(() => {
    return seriesData?.chapters?.filter((item) => item.contentModel === "Chapter") || [];
  }, [seriesData?.chapters]);

  const totalChapters = chapterItems.length;

  const chapterIdsSet = useMemo(() => {
    const ids = new Set<string>();
    chapterItems.forEach((item) => {
      if (item.content?._id) ids.add(String(item.content._id));
      else if (typeof item.content === "string") ids.add(String(item.content));
    });
    return ids;
  }, [chapterItems]);

  const completedChapterIdsSet = useMemo(
    () => new Set(completedChapterIds.map(String)),
    [completedChapterIds]
  );

  // Pre-memoized chapter cards data so ContentCard React.memo is never busted on re-renders
  const preparedChapters = useMemo(() => {
    const resolvedSeriesRef = seriesData?._id || seriesData;
    return chapterItems.map((item, index) => {
      const raw = item?.content;
      const chapterData: any = typeof raw === "object" ? raw : item;
      const chapterId = String(chapterData?._id || chapterData?.id || "");
      const prevItem = index > 0 ? chapterItems[index - 1] : null;
      const prevRaw = prevItem?.content;
      const prevId = String(
        (typeof prevRaw === "object"
          ? (prevRaw as any)?._id || (prevRaw as any)?.id
          : prevRaw) || ""
      );
      const isLocked =
        isFramework &&
        index > 0 &&
        (!prevId || !completedChapterIdsSet.has(prevId));
      const isCompleted = Boolean(chapterId && completedChapterIdsSet.has(chapterId));

      return {
        key: chapterId || String(index),
        book: {
          ...chapterData,
          series: resolvedSeriesRef,
        },
        index,
        isLocked,
        isCompleted,
      };
    });
  }, [chapterItems, seriesData?._id, seriesData, isFramework, completedChapterIdsSet]);

  // 2. Strict Q&A Progress Calculation
  const calculateQnaProgress = useCallback(async () => {
    if (chapterIdsSet.size === 0) return;
    try {
      const storageKey = `${COMPLETED_QNA_KEY_PREFIX}${user?._id || user?.userId || "guest"}`;
      const raw = await AsyncStorage.getItem(storageKey);
      if (!isMountedRef.current) return;

      if (raw) {
        const completedIds: string[] = JSON.parse(raw);
        setCompletedChapterIds(completedIds);
        let count = 0;
        completedIds.forEach((id) => {
          if (chapterIdsSet.has(String(id))) {
            count++;
          }
        });
        setCompleteChapters(count);
      } else {
        setCompletedChapterIds([]);
        setCompleteChapters(0);
      }
    } catch {}
  }, [chapterIdsSet, user?._id, user?.userId]);

  useEffect(() => {
    calculateQnaProgress();
  }, [calculateQnaProgress]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener("CHAPTER_QNA_COMPLETED", () => {
      calculateQnaProgress();
    });
    return () => sub.remove();
  }, [calculateQnaProgress]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(
      "like-updated",
      ({ chapterId, liked, count }: any) => {
        if (!chapterId) return;
        const targetId = String(chapterId);
        setSeriesData((prev: any) => {
          if (!prev || !Array.isArray(prev.chapters)) return prev;
          let changed = false;
          const nextChapters = prev.chapters.map((ch: any) => {
            const content = ch?.content || ch;
            const id = content?._id ? String(content._id) : "";
            if (id === targetId) {
              changed = true;
              const updatedContent = {
                ...content,
                likes: count,
                isLiked: liked,
              };
              return ch?.content ? { ...ch, content: updatedContent } : updatedContent;
            }
            return ch;
          });
          return changed ? { ...prev, chapters: nextChapters } : prev;
        });
      }
    );
    return () => sub.remove();
  }, []);

  const isSeriesFullyCompleted = useMemo(() => {
    return completeChapters >= totalChapters && totalChapters > 0;
  }, [completeChapters, totalChapters]);

  // Only fetch recommendation when user has actually completed all levels/chapters
  useEffect(() => {
    if (!isJoined || !isSeriesFullyCompleted || !seriesData) return;

    const controller = new AbortController();
    const resolveRecommendation = async () => {
      const recBookRef = seriesData.recommendationBookId;

      if (
        recBookRef &&
        typeof recBookRef === "object" &&
        (recBookRef.title || recBookRef._id)
      ) {
        if (!controller.signal.aborted) {
          setRecommendedBook(recBookRef);
          setLoadingRecommendedBook(false);
        }
        return;
      }

      setLoadingRecommendedBook(true);

      if (recBookRef && typeof recBookRef === "string") {
        try {
          const res = await api.get(`/chapter/${recBookRef}`, {
            signal: controller.signal,
          });
          const bookData = res?.data?.data || res?.data?.chapter || res?.data;
          if (bookData && !controller.signal.aborted) {
            setRecommendedBook(bookData);
            setLoadingRecommendedBook(false);
            return;
          }
        } catch {}
      }

      if (controller.signal.aborted) return;

      try {
        const res = await api.get("/chapter/popular", {
          signal: controller.signal,
        });
        const list = res?.data?.data;
        if (Array.isArray(list) && list.length > 0) {
          const candidate =
            list.find((c: any) => !chapterIdsSet.has(String(c._id || c.id))) ||
            list[0];
          if (candidate && !controller.signal.aborted) {
            setRecommendedBook(candidate);
            setLoadingRecommendedBook(false);
            return;
          }
        }
      } catch {}

      if (controller.signal.aborted) return;

      try {
        const res = await api.get("/chapter", { signal: controller.signal });
        const list = res?.data?.data;
        if (Array.isArray(list) && list.length > 0) {
          const candidate =
            list.find((c: any) => !chapterIdsSet.has(String(c._id || c.id))) ||
            list[0];
          if (candidate && !controller.signal.aborted) {
            setRecommendedBook(candidate);
          }
        }
      } catch {}

      if (!controller.signal.aborted) {
        setLoadingRecommendedBook(false);
      }
    };

    resolveRecommendation();
    return () => controller.abort();
  }, [
    isJoined,
    isSeriesFullyCompleted,
    seriesData?.recommendationBookId,
    seriesData?._id,
    chapterIdsSet,
  ]);

  // First Chapter for Fresh User
  const firstChapter = useMemo<any>(() => {
    if (!chapterItems || chapterItems.length === 0) return null;
    const raw = chapterItems[0]?.content;
    return raw && typeof raw === "object" ? raw : null;
  }, [chapterItems]);

  // Current active level/chapter for expanded progress state
  const currentActiveIdx = useMemo(() => {
    return Math.min(completeChapters, Math.max(0, totalChapters - 1));
  }, [completeChapters, totalChapters]);

  const currentActiveChapter = useMemo<any>(() => {
    if (!chapterItems || chapterItems.length === 0) return null;
    const raw = chapterItems[currentActiveIdx]?.content;
    return raw && typeof raw === "object" ? raw : null;
  }, [chapterItems, currentActiveIdx]);

  const currentActiveChapterId = useMemo(() => {
    return String(
      (typeof currentActiveChapter === "object"
        ? currentActiveChapter?._id || currentActiveChapter?.id
        : currentActiveChapter) || ""
    );
  }, [currentActiveChapter]);

  const isCurrentActiveCompleted = useMemo(() => {
    return Boolean(
      currentActiveChapterId && completedChapterIdsSet.has(currentActiveChapterId)
    );
  }, [currentActiveChapterId, completedChapterIdsSet]);

  const totalActiveQuestions = useMemo(() => {
    return currentActiveChapter?.questions?.length || 0;
  }, [currentActiveChapter]);

  const [currentChapterAttemptedCount, setCurrentChapterAttemptedCount] = useState(0);

  useEffect(() => {
    let isMounted = true;
    const loadAttemptCount = async () => {
      if (isCurrentActiveCompleted || isSeriesFullyCompleted) {
        if (isMounted) setCurrentChapterAttemptedCount(totalActiveQuestions);
        return;
      }
      let count = 0;
      try {
        const solvedRaw = await AsyncStorage.getItem(
          `@chapter_solved_qna_${currentActiveChapterId}`
        );
        if (solvedRaw) {
          const parsed = JSON.parse(solvedRaw);
          if (Array.isArray(parsed)) {
            count = parsed.length;
          }
        }
      } catch {}

      if (
        count === 0 &&
        user?.questionsAttempted &&
        Array.isArray(currentActiveChapter?.questions)
      ) {
        const attempts = user.questionsAttempted;
        currentActiveChapter.questions.forEach((q: any) => {
          const qId = String(q?._id || q?.id || q);
          const qText = q?.question || q?.title;
          if (
            attempts.some(
              (att: any) =>
                String(att?.questionId || att?.question) === qId ||
                (qText && att?.question === qText)
            )
          ) {
            count++;
          }
        });
      }

      if (isMounted) {
        setCurrentChapterAttemptedCount(Math.min(totalActiveQuestions, count));
      }
    };

    if (currentActiveChapterId) {
      loadAttemptCount();
    }
    return () => {
      isMounted = false;
    };
  }, [
    currentActiveChapterId,
    isCurrentActiveCompleted,
    isSeriesFullyCompleted,
    totalActiveQuestions,
    user?.questionsAttempted,
    currentActiveChapter?.questions,
  ]);

  // =========================================================================
  // BOTTOM SHEETS (Smooth Non-Bouncy Timing + Linked Backdrop Fade + Guards)
  // =========================================================================
  const openSwitchSheet = useCallback(() => {
    setIsSwitchSheetVisible(true);
    switchSheetY.value = withTiming(0, {
      duration: 240,
      easing: Easing.out(Easing.cubic),
    });
  }, [switchSheetY]);

  const closeSwitchSheet = useCallback(() => {
    switchSheetY.value = withTiming(
      SCREEN_HEIGHT,
      { duration: 190, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(setIsSwitchSheetVisible)(false);
      }
    );
  }, [switchSheetY]);

  const switchSheetGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(12)
        .onChange((event) => {
          "worklet";
          if (event.translationY > 0) switchSheetY.value = event.translationY;
        })
        .onEnd((event) => {
          "worklet";
          if (event.translationY > 80 || event.velocityY > 600) {
            runOnJS(closeSwitchSheet)();
          } else {
            switchSheetY.value = withTiming(0, {
              duration: 180,
              easing: Easing.out(Easing.cubic),
            });
          }
        }),
    [closeSwitchSheet, switchSheetY]
  );

  const switchSheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: switchSheetY.value }],
  }));

  const switchBackdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      switchSheetY.value,
      [0, SCREEN_HEIGHT * 0.6],
      [1, 0],
      Extrapolation.CLAMP
    ),
  }));

  const openExitSheet = useCallback(() => {
    if (isExitingRef.current) return;
    try {
      Vibration.vibrate(6);
    } catch {}
    setIsExitSheetVisible(true);
    exitSheetY.value = withTiming(0, {
      duration: 240,
      easing: Easing.out(Easing.cubic),
    });
  }, [exitSheetY]);

  const closeExitSheet = useCallback(() => {
    exitSheetY.value = withTiming(
      SCREEN_HEIGHT,
      { duration: 190, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(setIsExitSheetVisible)(false);
      }
    );
  }, [exitSheetY]);

  const exitSheetGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(12)
        .onChange((event) => {
          "worklet";
          if (event.translationY > 0) exitSheetY.value = event.translationY;
        })
        .onEnd((event) => {
          "worklet";
          if (event.translationY > 80 || event.velocityY > 600) {
            runOnJS(closeExitSheet)();
          } else {
            exitSheetY.value = withTiming(0, {
              duration: 180,
              easing: Easing.out(Easing.cubic),
            });
          }
        }),
    [closeExitSheet, exitSheetY]
  );

  const exitSheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: exitSheetY.value }],
  }));

  const exitBackdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      exitSheetY.value,
      [0, SCREEN_HEIGHT * 0.6],
      [1, 0],
      Extrapolation.CLAMP
    ),
  }));

  const openMembersSheet = useCallback(() => {
    if (!isJoined) return;
    try {
      Vibration.vibrate(6);
    } catch {}
    setMembersExpanded(false);
    membersScrollY.value = 0;
    membersSheetY.value = MEMBERS_SHEET_HEIGHT;
    setIsMembersSheetVisible(true);
    membersSheetY.value = withSpring(0, {
      damping: 30,
      stiffness: 320,
      mass: 0.85,
      overshootClamping: true,
    });

    const targetId = String(seriesData?._id || currentSeriesId || "");
    if (!targetId || !isConnected || membersInFlightRef.current) return;

    const cached = membersFetchedAtRef.current;
    if (cached && cached.seriesId === targetId && Date.now() - cached.ts < 30_000) {
      return;
    }

    membersInFlightRef.current = true;
    setMembersLoading(true);
    api
      .get(`/series/${targetId}/members`, { timeout: 10000 })
      .then((res) => {
        if (!isMountedRef.current) return;
        const rows = Array.isArray(res.data?.data) ? res.data.data.slice(0, 10) : [];
        const srvTotal = Number(res.data?.totalCount);
        setMembersSheetData(rows);
        if (Number.isFinite(srvTotal) && srvTotal >= 0) {
          setMembersTotalCount(srvTotal);
        }
        membersFetchedAtRef.current = { seriesId: targetId, ts: Date.now() };
        // Warm first 5 avatars immediately, then next 5 in background
        const firstFive = rows.slice(0, 5).map((r: any) => r?.imageSm || r?.image);
        const nextFive = rows.slice(5, 10).map((r: any) => r?.imageSm || r?.image);
        prefetchImages(firstFive).catch(() => {});
        if (nextFive.length > 0) {
          prefetchImages(nextFive).catch(() => {});
        }
      })
      .catch(() => {})
      .finally(() => {
        membersInFlightRef.current = false;
        if (isMountedRef.current) setMembersLoading(false);
      });
  }, [isJoined, membersScrollY, membersSheetY, seriesData?._id, currentSeriesId, isConnected]);

  const closeMembersSheet = useCallback(() => {
    membersSheetY.value = withTiming(
      MEMBERS_SHEET_HEIGHT,
      { duration: 200, easing: Easing.out(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(setIsMembersSheetVisible)(false);
      }
    );
  }, [membersSheetY]);

  const membersScrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      "worklet";
      membersScrollY.value = event.contentOffset.y;
    },
  });

  const membersScrollGesture = useMemo(() => Gesture.Native(), []);

  const membersHeaderGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-6, 6])
        .onStart(() => {
          "worklet";
          membersDragStartY.value = membersSheetY.value;
        })
        .onUpdate((event) => {
          "worklet";
          const raw = membersDragStartY.value + event.translationY;
          membersSheetY.value = raw < 0 ? raw * 0.12 : raw;
        })
        .onEnd((event) => {
          "worklet";
          if (
            membersSheetY.value > MEMBERS_SHEET_HEIGHT * 0.25 ||
            (event.velocityY > 500 && membersSheetY.value > 20)
          ) {
            membersSheetY.value = withTiming(
              MEMBERS_SHEET_HEIGHT,
              { duration: 185, easing: Easing.out(Easing.cubic) },
              (finished) => {
                if (finished) runOnJS(setIsMembersSheetVisible)(false);
              }
            );
          } else {
            membersSheetY.value = withSpring(0, {
              damping: 32,
              stiffness: 360,
              mass: 0.75,
              overshootClamping: true,
            });
          }
        }),
    [membersDragStartY, membersSheetY]
  );

  const membersListPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .manualActivation(true)
        .blocksExternalGesture(membersScrollGesture)
        .onTouchesDown((e) => {
          "worklet";
          if (e.allTouches.length > 0) {
            membersTouchStartY.value = e.allTouches[0].absoluteY;
            membersWasAtTopAtStart.value = membersScrollY.value <= 2;
          }
        })
        .onTouchesMove((e, state) => {
          "worklet";
          if (e.allTouches.length === 0) return;
          const dy = e.allTouches[0].absoluteY - membersTouchStartY.value;
          if (Math.abs(dy) < 6) return;
          if (membersWasAtTopAtStart.value && dy > 6) {
            state.activate();
          } else {
            state.fail();
          }
        })
        .onStart(() => {
          "worklet";
          membersDragStartY.value = membersSheetY.value;
        })
        .onUpdate((event) => {
          "worklet";
          const raw = membersDragStartY.value + event.translationY;
          membersSheetY.value = raw < 0 ? 0 : raw;
        })
        .onEnd((event) => {
          "worklet";
          if (
            membersSheetY.value > MEMBERS_SHEET_HEIGHT * 0.25 ||
            (event.velocityY > 500 && membersSheetY.value > 20)
          ) {
            membersSheetY.value = withTiming(
              MEMBERS_SHEET_HEIGHT,
              { duration: 185, easing: Easing.out(Easing.cubic) },
              (finished) => {
                if (finished) runOnJS(setIsMembersSheetVisible)(false);
              }
            );
          } else {
            membersSheetY.value = withSpring(0, {
              damping: 32,
              stiffness: 360,
              mass: 0.75,
              overshootClamping: true,
            });
          }
        }),
    [
      membersDragStartY,
      membersScrollGesture,
      membersScrollY,
      membersSheetY,
      membersTouchStartY,
      membersWasAtTopAtStart,
    ]
  );

  const membersListGesture = useMemo(
    () => Gesture.Simultaneous(membersListPanGesture, membersScrollGesture),
    [membersListPanGesture, membersScrollGesture]
  );

  const membersSheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: membersSheetY.value }],
  }));

  const membersBackdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      membersSheetY.value,
      [0, MEMBERS_SHEET_HEIGHT],
      [1, 0],
      Extrapolation.CLAMP
    ),
  }));

  // Android hardware back button closes active bottom sheets first
  useEffect(() => {
    const handleHardwareBack = () => {
      if (isMembersSheetVisible) {
        closeMembersSheet();
        return true;
      }
      if (isExitSheetVisible) {
        closeExitSheet();
        return true;
      }
      if (isSwitchSheetVisible) {
        closeSwitchSheet();
        return true;
      }
      return false;
    };

    const backSub = BackHandler.addEventListener("hardwareBackPress", handleHardwareBack);
    return () => backSub.remove();
  }, [
    isMembersSheetVisible,
    isExitSheetVisible,
    isSwitchSheetVisible,
    closeMembersSheet,
    closeExitSheet,
    closeSwitchSheet,
  ]);

  // Resolve active auth token helper
  const getCleanAuthToken = useCallback(async () => {
    let token = accessToken;
    if (!token) {
      const stored =
        (await SecureStore.getItemAsync("accessToken")) ||
        (await AsyncStorage.getItem("accessToken"));
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          token = parsed?.token || (typeof parsed === "string" ? parsed : "");
        } catch {
          token = stored;
        }
      }
    }
    return token ? token.trim() : "";
  }, [accessToken]);

  const executeJoinSeries = useCallback(async () => {
    const targetId = String(seriesData?._id || currentSeriesId || "");
    if (!targetId || isJoiningRef.current) return;
    isJoiningRef.current = true;
    setIsJoiningLoading(true);
    closeSwitchSheet();

    try {
      const token = await getCleanAuthToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (user?.email) headers["x-user-email"] = user.email;

      const res = await api.post(
        "/series/join",
        { seriesId: targetId },
        { headers, timeout: 12000 }
      );

      if (res.status === 200 || res.status === 201 || res.data?.success !== false) {
        setIsJoined(true);
        updateUser({ joinedSeries: targetId });
        setActiveTab("chapters");
        if (currentTrack && !canAccessChapter(currentTrack, targetId).allowed) {
          removeAllTracks();
        }

        showToast({
          title: `Enrolled in ${seriesData?.title || "series"}!`,
        });
        setSeriesData((prev) => {
          if (!prev) return prev;
          const currentJoined = prev.joinedBy || [];
          const alreadyIn = currentJoined.some((m: any) =>
            typeof m === "object"
              ? m._id === user?._id || m.userId === user?.userId
              : m === user?._id
          );
          const nextJoinedCount =
            typeof res.data?.joinedCount === "number"
              ? res.data.joinedCount
              : Math.max(0, (Number((prev as any).joinedCount) || 0) + (alreadyIn ? 0 : 1));
          if (alreadyIn) {
            return { ...prev, joinedCount: nextJoinedCount };
          }
          const newUserObj = user
            ? {
                _id: user._id || "me",
                name: user.name || "You",
                userId: user.userId || "you",
                imageSm: user.imageSm || user.image || "",
                image: user.imageSm || user.image || "",
              }
            : "me";
          return {
            ...prev,
            joinedCount: nextJoinedCount,
            joinedBy: [newUserObj, ...currentJoined],
          };
        });
        membersFetchedAtRef.current = null;
        setMembersSheetData(null);
        setMembersTotalCount(null);
        invalidateFeedCache();
        DeviceEventEmitter.emit("SERIES_JOINED", { seriesId: targetId });
      } else {
        showToast({ title: res.data?.message || "Failed to join series" });
      }
    } catch (err: any) {
      console.warn("Join series error:", err?.response?.data || err?.message);
      const status = err?.response?.status;
      const errMsg =
        status === 401
          ? "Session expired. Please sign in again."
          : err?.response?.data?.message || "Failed to join series. Please try again.";
      showToast({ title: errMsg });
    } finally {
      isJoiningRef.current = false;
      if (isMountedRef.current) setIsJoiningLoading(false);
    }
  }, [
    seriesData?._id,
    seriesData?.title,
    currentSeriesId,
    user,
    updateUser,
    getCleanAuthToken,
    showToast,
    closeSwitchSheet,
    currentTrack,
    removeAllTracks,
  ]);

  const handleJoinPress = useCallback(() => {
    if (isJoiningRef.current) return;
    try {
      Vibration.vibrate(6);
    } catch {}

    if (!isConnected) {
      showToast({ title: "You are offline. Please connect to the Internet." });
      return;
    }

    const otherJoined = getJoinedSeriesId(user?.joinedSeries);
    const targetId = String(seriesData?._id || currentSeriesId || "");

    if (otherJoined && targetId && otherJoined !== targetId) {
      openSwitchSheet();
      return;
    }

    executeJoinSeries();
  }, [
    isConnected,
    showToast,
    user?.joinedSeries,
    seriesData?._id,
    currentSeriesId,
    openSwitchSheet,
    executeJoinSeries,
  ]);

  const executeExitSeries = useCallback(async () => {
    if (isExitingRef.current) return;
    isExitingRef.current = true;
    const targetId = String(seriesData?._id || currentSeriesId || "");
    const prevJoinedSeries = user?.joinedSeries;
    const prevSeriesData = seriesData;
    closeExitSheet();

    setIsJoined(false);
    updateUser({ joinedSeries: undefined });
    setActiveTab("about");
    if (currentTrack && !canAccessChapter(currentTrack, null).allowed) {
      removeAllTracks();
    }
    setSeriesData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        joinedCount: Math.max(0, (Number((prev as any).joinedCount) || 1) - 1),
        joinedBy: (prev.joinedBy || []).filter((m: any) =>
          typeof m === "object"
            ? m._id !== user?._id && m.userId !== user?.userId
            : m !== user?._id
        ),
      };
    });
    membersFetchedAtRef.current = null;
    setMembersSheetData(null);
    setMembersTotalCount(null);

    try {
      const token = await getCleanAuthToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (user?.email) headers["x-user-email"] = user.email;

      await api.post("/series/exit", { seriesId: targetId }, { headers, timeout: 12000 });
      showToast({ title: "Exited series." });
      invalidateFeedCache();
      DeviceEventEmitter.emit("SERIES_EXITED", { seriesId: targetId });
    } catch (err: any) {
      console.warn("Exit series error:", err?.response?.data || err?.message);
      setIsJoined(true);
      updateUser({ joinedSeries: prevJoinedSeries });
      setSeriesData(prevSeriesData);
      const status = err?.response?.status;
      showToast({
        title:
          status === 401
            ? "Session expired. Please sign in again."
            : err?.response?.data?.message || "Failed to exit series. Please try again.",
      });
      if (!err?.isOfflineBlocked) {
        showToast({ title: "Could not exit series. Please try again." });
      }
    } finally {
      isExitingRef.current = false;
    }
  }, [
    seriesData,
    currentSeriesId,
    closeExitSheet,
    updateUser,
    user?._id,
    user?.userId,
    user?.email,
    user?.joinedSeries,
    getCleanAuthToken,
    showToast,
    reload,
  ]);

  // Start Chapter Handler (with rapid-tap cooldown guard)
  const handleStartChapter = useCallback(
    (targetChapter: any) => {
      const now = Date.now();
      if (now - lastNavTapRef.current < 450) return;
      lastNavTapRef.current = now;

      try {
        Vibration.vibrate(6);
      } catch {}

      if (!targetChapter) {
        showToast({ title: "No chapters available yet" });
        return;
      }

      const accessCheck = canUserAccessChapter(user, targetChapter.for ?? 0);
      if (!accessCheck.allowed) {
        showToast({
          title:
            accessCheck.reason ||
            "Upgrade your subscription to access this content.",
        });
        return;
      }

      const rawTargetId =
        targetChapter?._id ||
        targetChapter?.id ||
        (typeof targetChapter?.content === "string" ? targetChapter.content : "");
      if (!rawTargetId) {
        showToast({ title: "Chapter reference missing" });
        return;
      }
      const targetId = String(rawTargetId);
      const mediaType = targetChapter.type ?? "pdf";
      const resolvedSeriesId = String(seriesData?._id || currentSeriesId || "");
      const resolvedSeriesType = seriesData?.type;
      const enrichedBookData = {
        ...targetChapter,
        ...(resolvedSeriesId && !targetChapter.series ? { series: resolvedSeriesId } : {}),
        ...(resolvedSeriesType && !targetChapter.seriesType
          ? { seriesType: resolvedSeriesType }
          : {}),
      };

      const targetRoute = mediaType === "pdf" ? "ReadBook" : "AudioRdr";
      safeNavigate(navigation, targetRoute, {
        bookId: targetId,
        initialBookData: enrichedBookData,
        ...(resolvedSeriesId ? { seriesId: resolvedSeriesId } : {}),
        ...(resolvedSeriesType
          ? {
              seriesType: resolvedSeriesType,
              isFramework: resolvedSeriesType === "framework",
            }
          : {}),
        showQnaRequirementToast: true,
      } as any);
    },
    [user, showToast, seriesData?._id, seriesData?.type, currentSeriesId, navigation]
  );

  // Share Handler (with in-flight lock to prevent duplicate Android share dialogs)
  const handleShare = useCallback(async () => {
    if (isSharingRef.current) return;
    isSharingRef.current = true;
    try {
      await Share.share({
        title: seriesData?.title || "Readapt Series",
        message: `Check out "${seriesData?.title}" on Readapt! Build actionable skills with curated series.`,
      });
    } catch {
    } finally {
      setTimeout(() => {
        isSharingRef.current = false;
      }, 300);
    }
  }, [seriesData?.title]);

  // Top 10 Joined Members list (prefers /members API response, falls back to seriesData.joinedBy)
  const flatMembersData = useMemo<MemberListItem[]>(() => {
    const rawJoined = membersSheetData ?? seriesData?.joinedBy ?? [];
    const others: MemberListItem[] = [];

    rawJoined.forEach((m: any, idx: number) => {
      if (!m || typeof m !== "object") return;
      const id = String(m._id || m.id || idx);
      const name = m.name || "Learner";
      const username = String(
        m.userId || m.username || name.toLowerCase().replace(/\s+/g, "")
      );
      const image = m.imageSm || m.image || m.avatar || m.pp || "";
      const isCurrent =
        Boolean(user?._id && String(user._id) === id) ||
        Boolean(user?.userId && user.userId === username);

      if (!isCurrent) {
        others.push({ id, name, username, image, isCurrentUser: false });
      }
    });

    if (isJoined && user) {
      const currentUserRow: MemberListItem = {
        id: String(user._id || "current-user"),
        name: user.name || "You",
        username: String(
          user.userId || user.name?.toLowerCase().replace(/\s+/g, "") || "you"
        ),
        image: user.imageSm || user.image || "",
        isCurrentUser: true,
      };
      return [currentUserRow, ...others].slice(0, 10);
    }

    return others.slice(0, 10);
  }, [membersSheetData, seriesData?.joinedBy, isJoined, user]);

  const renderMemberItem = useCallback(
    ({ item }: { item: MemberListItem }) => (
      <MemberRow item={item} accentColor={accentColor} />
    ),
    [accentColor]
  );

  const memberKeyExtractor = useCallback((item: MemberListItem) => item.id, []);

  // Total count of joined learners
  const totalJoinedCount = useMemo(() => {
    const serverCount = Number((seriesData as any)?.joinedCount) || 0;
    const rawJoined = seriesData?.joinedBy;
    if (Array.isArray(rawJoined)) {
      const currentUserId = user?._id ? String(user._id) : null;
      const userInRaw =
        currentUserId &&
        rawJoined.some((m: any) =>
          typeof m === "object"
            ? String(m._id) === currentUserId
            : String(m) === currentUserId
        );
      const arrayCount = isJoined && !userInRaw ? rawJoined.length + 1 : rawJoined.length;
      return Math.max(serverCount, arrayCount);
    }
    return Math.max(serverCount, isJoined ? 1 : 0);
  }, [(seriesData as any)?.joinedCount, seriesData?.joinedBy, isJoined, user?._id]);

  const visibleMembersData = useMemo(
    () => (membersExpanded ? flatMembersData : flatMembersData.slice(0, 5)),
    [flatMembersData, membersExpanded]
  );

  const canShowSeeMore = !membersExpanded && flatMembersData.length > 5;

  const membersSheetTotalCount = useMemo(
    () => Math.max(totalJoinedCount, membersTotalCount ?? 0, flatMembersData.length),
    [totalJoinedCount, membersTotalCount, flatMembersData.length]
  );

  const membersOthersCount = useMemo(
    () => Math.max(0, membersSheetTotalCount - visibleMembersData.length),
    [membersSheetTotalCount, visibleMembersData.length]
  );

  if (!seriesData && !isConnected) {
    return (
      <View style={[styles.body, { paddingTop: insets.top + 60, alignItems: "center" }]}>
        <Offline />
      </View>
    );
  }

  if (loading && !seriesData) {
    return (
      <View style={[styles.body, styles.centerState]}>
        <ActivityIndicator size="large" color={accentColor} />
      </View>
    );
  }

  if (!seriesData && !loading) {
    return (
      <View style={[styles.body, styles.centerState, { paddingHorizontal: 24 }]}>
        <AlertTriangleIcon />
        <Text style={styles.errorTitle}>Unable to Load Series</Text>
        <Text style={styles.errorSubtitle}>
          {currentSeriesId
            ? "Could not fetch series details. Please check your connection and try again."
            : "No series was selected."}
        </Text>
        <View style={styles.errorActionsRow}>
          <TouchableOpacity
            style={styles.errorBackBtn}
            activeOpacity={0.75}
            onPress={() => navigation.goBack()}
          >
            <Text style={styles.errorBackBtnText}>Go Back</Text>
          </TouchableOpacity>
          {currentSeriesId && (
            <TouchableOpacity
              style={[styles.errorRetryBtn, { backgroundColor: accentColor }]}
              activeOpacity={0.8}
              onPress={() => {
                setLoading(true);
                loadSeries();
              }}
            >
              <Text style={styles.errorRetryBtnText}>Try Again</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  }

  const progressPercent = Math.round(
    (completeChapters / Math.max(1, totalChapters)) * 100
  );

  return (
    <GestureHandlerRootView style={styles.body}>
      {/* ============================================================ */}
      {/* TOP HEADER NAVIGATION                                         */}
      {/* ============================================================ */}
      <View style={[styles.topHeader, { paddingTop: Math.max(insets.top + 6, 20) }]}>
        <TouchableOpacity
          style={styles.headerIconBtn}
          activeOpacity={0.65}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <BackIcon />
        </TouchableOpacity>

        <Text style={styles.headerTitleText}>
          {isFramework ? "Framework Series" : "Series"}
        </Text>

        <View style={styles.headerRightActions}>
          <TouchableOpacity
            style={styles.headerIconBtn}
            activeOpacity={0.65}
            onPress={handleShare}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <ShareIcon />
          </TouchableOpacity>

          {isJoined && (
            <TouchableOpacity
              style={styles.headerIconBtn}
              activeOpacity={0.65}
              onPress={openExitSheet}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <ExitDoorIcon />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* ============================================================ */}
      {/* SCROLLABLE MAIN CONTENT BODY                                 */}
      {/* ============================================================ */}
      <ScrollView
        showsVerticalScrollIndicator={false}
        overScrollMode="never"
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: isJoined ? insets.bottom + 60 : insets.bottom + 104 },
        ]}
      >
        {/* 1. HERO COVER: Edge-to-edge, smooth fade into unified matte bg */}
        <View style={styles.heroCoverWrapper}>
          <CachedImage
            uri={
              isRenderableUrl(seriesData?.cover)
                ? getOptimizedThumb(seriesData?.cover, 800, 500)
                : null
            }
            label={seriesData?.title}
            style={styles.heroCoverImage}
            letterSize={110}
            priority="high"
          />
          <LinearGradient
            colors={["rgba(0, 0, 0, 0.08)", "rgba(9, 11, 16, 0.45)", SURFACE_BG]}
            locations={[0, 0.52, 1]}
            style={styles.heroGradientOverlay}
          />

          <View style={styles.heroFloatingDetails}>
            <Text style={styles.heroSeriesTitle} numberOfLines={2}>
              {seriesData?.title}
            </Text>
            <Text style={styles.heroAuthorText} numberOfLines={1}>
              {seriesData?.author || "READAPT"}
            </Text>
          </View>
        </View>

        {/* 2. STATS & BADGE ROW */}
        <View style={styles.statsRowContainer}>
          <View style={styles.statsInfoLeft}>
            <View style={styles.statPill}>
              <BookIcon color="#94a3b8" />
              <Text style={styles.statPillText}>
                {totalChapters} {isFramework ? "Levels" : "Chapters"}
              </Text>
            </View>

            <TouchableOpacity
              style={[
                styles.statPill,
                isJoined && {
                  backgroundColor: `${accentColor}14`,
                  borderColor: `${accentColor}30`,
                },
                !isJoined && styles.joinedBadgeDisabled,
              ]}
              activeOpacity={isJoined ? 0.7 : 1}
              onPress={isJoined ? openMembersSheet : undefined}
              disabled={!isJoined}
            >
              <UsersIcon color={isJoined ? accentColor : "#94a3b8"} />
              <Text style={[styles.statPillText, isJoined && { color: accentColor }]}>
                {formatCompactNumber(totalJoinedCount)} joined
              </Text>
            </TouchableOpacity>
          </View>

          {isFramework ? (
            <View style={styles.frameworkBlueBadge}>
              <Text style={styles.frameworkBadgeText}>Framework</Text>
            </View>
          ) : (
            <View style={styles.seriesGreenBadge}>
              <Text style={styles.seriesBadgeText}>Series</Text>
            </View>
          )}
        </View>

        {/* 3. IF NOT JOINED: ABOUT CARD WITH LOCKED NOTICE */}
        {!isJoined && (
          <View style={styles.aboutCardContainer}>
            <Text style={styles.aboutCardTitle}>
              About This {isFramework ? "Framework" : "Series"}
            </Text>
            <Text style={styles.aboutCardDescription}>
              {seriesData?.description || "Curated lessons to build actionable mastery."}
            </Text>

            <View style={styles.cardDivider} />

            <View style={styles.lockedNoticeBox}>
              <LockSmallIcon />
              <Text style={styles.lockedNoticeText}>
                {totalChapters} Locked {isFramework ? "Levels" : "Chapters"}. Join the series to unlock and start learning.
              </Text>
            </View>
          </View>
        )}

        {/* 4. IF JOINED: PROGRESS CARD & TABS */}
        {isJoined && (
          <>
            {completeChapters === 0 ? (
              <TouchableOpacity
                style={[
                  styles.freshStartCard,
                  { borderColor: `${accentColor}38` },
                ]}
                activeOpacity={0.78}
                onPress={() => handleStartChapter(firstChapter)}
              >
                <View style={styles.freshStartLeft}>
                  <Text style={[styles.freshHeadingText, { color: accentColor }]}>
                    {isFramework ? "Level 1" : "Chapter 1"}
                  </Text>
                  <Text style={styles.freshChapterNameText} numberOfLines={1}>
                    {firstChapter?.title || "Introduction"}
                  </Text>
                </View>
                <ChevronRightIcon color={accentColor} size={20} />
              </TouchableOpacity>
            ) : (
              <View
                style={[
                  styles.progressCardContainer,
                  { borderColor: `${accentColor}30` },
                ]}
              >
                <View style={styles.progressTextRow}>
                  <Text style={styles.progressRatioText}>
                    {completeChapters} of {totalChapters}{" "}
                    <Text style={{ color: accentColor, fontWeight: "700" }}>
                      {isFramework ? "levels" : "chapters"}
                    </Text>{" "}
                    complete
                  </Text>
                  <Text style={[styles.progressPercentText, { color: accentColor }]}>
                    {progressPercent}%
                  </Text>
                </View>

                <View style={styles.progressBarTrack}>
                  <View
                    style={[
                      styles.progressBarFill,
                      {
                        width: `${progressPercent}%`,
                        backgroundColor: accentColor,
                      },
                    ]}
                  />
                </View>

                <TouchableOpacity
                  style={styles.progressExpandedBottom}
                  activeOpacity={0.72}
                  onPress={() => handleStartChapter(currentActiveChapter)}
                >
                  <View style={styles.expandedBottomLeft}>
                    <View style={styles.progressTagRow}>
                      <Text style={[styles.expandedLevelTag, { color: accentColor }]}>
                        {isSeriesFullyCompleted
                          ? isFramework
                            ? `Level ${totalChapters}`
                            : `Chapter ${totalChapters}`
                          : isFramework
                          ? `Level ${currentActiveIdx + 1}`
                          : `Chapter ${currentActiveIdx + 1}`}
                      </Text>
                      {(isCurrentActiveCompleted || isSeriesFullyCompleted) && (
                        <View style={styles.progressCompletedBadge}>
                          <Svg width={11} height={11} viewBox="0 0 24 24" fill="none">
                            <Circle cx="12" cy="12" r="10" fill="#10b981" />
                            <Path
                              d="M8 12.5l2.5 2.5L16 9"
                              stroke="#ffffff"
                              strokeWidth={2.5}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </Svg>
                          <Text style={styles.progressCompletedBadgeText}>Completed</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.expandedLevelTitle} numberOfLines={1}>
                      {currentActiveChapter?.title || "Continue journey"}
                    </Text>
                    <Text style={styles.expandedQnaText}>
                      {isSeriesFullyCompleted
                        ? "All levels completed"
                        : isCurrentActiveCompleted
                        ? `Q&A ${totalActiveQuestions}/${totalActiveQuestions} completed`
                        : `Q&A ${currentChapterAttemptedCount}/${totalActiveQuestions || 3} attempted`}
                    </Text>
                  </View>
                  <ChevronRightIcon color={accentColor} size={18} />
                </TouchableOpacity>
              </View>
            )}

            {/* TABS NAVIGATION WITH SMOOTH SLIDING INDICATOR */}
            <View style={styles.tabsRow}>
              <TouchableOpacity
                style={styles.tabBtn}
                activeOpacity={0.7}
                onLayout={handleTabLayout("chapters")}
                onPress={() => setActiveTab("chapters")}
              >
                <Text
                  style={[
                    styles.tabBtnText,
                    activeTab === "chapters" && { color: accentColor, fontWeight: "700" },
                  ]}
                >
                  {isFramework ? "Levels" : "Chapters"}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.tabBtn}
                activeOpacity={0.7}
                onLayout={handleTabLayout("about")}
                onPress={() => setActiveTab("about")}
              >
                <Text
                  style={[
                    styles.tabBtnText,
                    activeTab === "about" && { color: accentColor, fontWeight: "700" },
                  ]}
                >
                  About
                </Text>
              </TouchableOpacity>

              <Animated.View
                style={[
                  styles.slidingTabIndicator,
                  { backgroundColor: accentColor },
                  tabIndicatorAnimatedStyle,
                ]}
              />
            </View>

            {/* TAB 1: 2-COLUMNS GRID FOR CHAPTERS / LEVELS */}
            {activeTab === "chapters" && (
              <>
                <View style={styles.chaptersGridContainer}>
                  {preparedChapters.map((item) => (
                    <ContentCard
                      key={item.key}
                      book={item.book}
                      index={item.index}
                      seriesType={isFramework ? "framework" : "normal"}
                      isFramework={isFramework}
                      isLocked={item.isLocked}
                      isCompleted={item.isCompleted}
                    />
                  ))}
                </View>

                {/* RECOMMENDATION CARD AT BOTTOM WHEN ALL LEVELS COMPLETED */}
                {isSeriesFullyCompleted && (
                  <View style={styles.recommendationSection}>
                    <View style={styles.recommendationHeader}>
                      <View
                        style={[
                          styles.recommendationBadge,
                          { backgroundColor: `${accentColor}18` },
                        ]}
                      >
                        <Text
                          style={[styles.recommendationBadgeText, { color: accentColor }]}
                        >
                          Curriculum Mastered
                        </Text>
                      </View>
                      <Text style={styles.recommendationTitle}>Recommended Next Read</Text>
                      <Text style={styles.recommendationSubtitle}>
                        {seriesData?.recommendationText ||
                          `You've mastered all ${chapterItems.length} levels! Continue growing with this curated recommendation.`}
                      </Text>
                    </View>

                    {loadingRecommendedBook ? (
                      <View style={styles.recBookCardLoading}>
                        <ActivityIndicator size="small" color={accentColor} />
                        <Text style={styles.recLoadingText}>
                          Finding next recommendation...
                        </Text>
                      </View>
                    ) : recommendedBook ? (
                      <View style={styles.recommendedBookCard}>
                        <CachedImage
                          uri={
                            isRenderableUrl(recommendedBook.cover)
                              ? getOptimizedThumb(recommendedBook.cover, 300, 420)
                              : null
                          }
                          label={recommendedBook.title}
                          style={styles.recommendedBookCover}
                          letterSize={30}
                        />
                        <View style={styles.recommendedBookDetails}>
                          <View style={styles.recTypeBadge}>
                            <Text style={[styles.recTypeBadgeText, { color: accentColor }]}>
                              {recommendedBook.type === "audio" ? "AUDIO BOOK" : "BOOK"}
                            </Text>
                          </View>
                          <Text style={styles.recommendedBookTitle} numberOfLines={2}>
                            {recommendedBook.title}
                          </Text>
                          <Text style={styles.recommendedBookAuthor} numberOfLines={1}>
                            {recommendedBook.author || "READAPT"}
                          </Text>

                          <TouchableOpacity
                            style={[styles.recStartButton, { backgroundColor: accentColor }]}
                            activeOpacity={0.8}
                            onPress={() => handleStartChapter(recommendedBook)}
                          >
                            <Text style={styles.recStartButtonText}>
                              {recommendedBook.type === "audio"
                                ? "Start Listening"
                                : "Read Book"}
                            </Text>
                            <ChevronRightIcon color="#090c14" size={16} />
                          </TouchableOpacity>
                        </View>
                      </View>
                    ) : null}
                  </View>
                )}
              </>
            )}

            {/* TAB 2: ABOUT TAB CONTENT */}
            {activeTab === "about" && (
              <View style={styles.aboutTabWrapper}>
                <Text style={styles.aboutSectionHeading}>
                  About This {isFramework ? "Framework" : "Series"}
                </Text>
                <Text style={styles.aboutDescriptionText}>
                  {seriesData?.description ||
                    "This curated series provides practical frameworks, structured lessons, and actionable insights to help you build real mastery."}
                </Text>
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* ============================================================ */}
      {/* 5. FIXED BOTTOM JOIN BUTTON (When NOT joined)                */}
      {/* ============================================================ */}
      {!isJoined && (
        <View
          style={[
            styles.bottomBarFixed,
            { paddingBottom: Math.max(insets.bottom + 10, 18) },
          ]}
        >
          <TouchableOpacity
            style={[
              styles.bottomJoinBtn,
              { backgroundColor: isFramework ? "#38bdf8" : "#00d2a0" },
              isJoiningLoading && { opacity: 0.75 },
            ]}
            activeOpacity={0.85}
            disabled={isJoiningLoading}
            onPress={handleJoinPress}
          >
            {isJoiningLoading ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <ActivityIndicator size="small" color="#090c14" />
                <Text style={styles.bottomJoinBtnText}>Enrolling...</Text>
              </View>
            ) : (
              <Text style={styles.bottomJoinBtnText}>
                Join the {isFramework ? "framework" : "series"} and start learning
              </Text>
            )}
          </TouchableOpacity>
        </View>
      )}

      {/* ============================================================ */}
      {/* 6. SWITCH SERIES BOTTOM SHEET                                */}
      {/* ============================================================ */}
      {isSwitchSheetVisible && (
        <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
          <Animated.View style={[styles.sheetBackdrop, switchBackdropAnimatedStyle]}>
            <Pressable style={StyleSheet.absoluteFillObject} onPress={closeSwitchSheet} />
          </Animated.View>
          <GestureDetector gesture={switchSheetGesture}>
            <Animated.View
              style={[
                styles.bottomSheetPanel,
                switchSheetAnimatedStyle,
                { paddingBottom: Math.max(insets.bottom + 16, 24) },
              ]}
            >
              <View style={styles.sheetDragHandle} />

              <View style={styles.sheetHeaderIconWrap}>
                <AlertTriangleIcon />
              </View>

              <Text style={styles.sheetTitle}>Switch Active Series?</Text>
              <Text style={styles.sheetMessage}>
                You are currently enrolled in{" "}
                <Text style={{ color: accentColor, fontWeight: "700" }}>
                  "{joinedSeriesTitle || "another series"}"
                </Text>
                . By joining{" "}
                <Text style={{ color: "#ffffff", fontWeight: "700" }}>
                  "{seriesData?.title}"
                </Text>
                , you will exit from your current active series. Your progress is saved.
              </Text>

              <View style={styles.sheetActionsRow}>
                <TouchableOpacity
                  style={styles.sheetDismissBtn}
                  activeOpacity={0.72}
                  onPress={closeSwitchSheet}
                >
                  <Text style={styles.sheetDismissBtnText}>Dismiss</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.sheetContinueBtn, { backgroundColor: accentColor }]}
                  activeOpacity={0.82}
                  onPress={() => {
                    closeSwitchSheet();
                    executeJoinSeries();
                  }}
                >
                  <Text style={styles.sheetContinueBtnText}>Continue & Switch</Text>
                </TouchableOpacity>
              </View>
            </Animated.View>
          </GestureDetector>
        </View>
      )}

      {/* ============================================================ */}
      {/* 7. EXIT SERIES CONFIRMATION SHEET                            */}
      {/* ============================================================ */}
      {isExitSheetVisible && (
        <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
          <Animated.View style={[styles.sheetBackdrop, exitBackdropAnimatedStyle]}>
            <Pressable style={StyleSheet.absoluteFillObject} onPress={closeExitSheet} />
          </Animated.View>
          <GestureDetector gesture={exitSheetGesture}>
            <Animated.View
              style={[
                styles.bottomSheetPanel,
                exitSheetAnimatedStyle,
                { paddingBottom: Math.max(insets.bottom + 16, 24) },
              ]}
            >
              <View style={styles.sheetDragHandle} />

              <View
                style={[
                  styles.sheetHeaderIconWrap,
                  { backgroundColor: "rgba(239, 68, 68, 0.12)" },
                ]}
              >
                <ExitDoorIcon />
              </View>

              <Text style={styles.sheetTitle}>Exit Series?</Text>
              <Text style={styles.sheetMessage}>
                Are you sure you want to exit{" "}
                <Text style={{ color: "#ffffff", fontWeight: "700" }}>
                  "{seriesData?.title}"
                </Text>
                ? Your progress and completed Q&A will remain intact, but you won't be actively enrolled.
              </Text>

              <View style={styles.sheetActionsRow}>
                <TouchableOpacity
                  style={styles.sheetDismissBtn}
                  activeOpacity={0.72}
                  onPress={closeExitSheet}
                >
                  <Text style={styles.sheetDismissBtnText}>Dismiss</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.sheetContinueBtn, { backgroundColor: "#ef4444" }]}
                  activeOpacity={0.82}
                  onPress={executeExitSeries}
                >
                  <Text style={[styles.sheetContinueBtnText, { color: "#ffffff" }]}>
                    Exit Series
                  </Text>
                </TouchableOpacity>
              </View>
            </Animated.View>
          </GestureDetector>
        </View>
      )}

      {/* ============================================================ */}
      {/* 8. JOINED MEMBERS BOTTOM SHEET (Virtualized FlatList)        */}
      {/* ============================================================ */}
      {isMembersSheetVisible && (
        <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
          <Animated.View style={[styles.sheetBackdrop, membersBackdropAnimatedStyle]}>
            <Pressable style={StyleSheet.absoluteFillObject} onPress={closeMembersSheet} />
          </Animated.View>
          <Animated.View
            style={[styles.membersBottomSheetPanel, membersSheetAnimatedStyle]}
          >
            <GestureDetector gesture={membersHeaderGesture}>
              <View style={styles.sheetTopDragArea}>
                <View style={styles.sheetHandleContainer}>
                  <View style={styles.membersSheetDragHandle} />
                </View>

                <View style={styles.membersSheetHeader}>
                  <View style={styles.membersSheetHeaderLeft}>
                    <Text style={styles.membersSheetTitle}>Joined Members</Text>
                    <View
                      style={[
                        styles.membersTotalPill,
                        {
                          backgroundColor: `${accentColor}16`,
                          borderColor: `${accentColor}35`,
                        },
                      ]}
                    >
                      <Text style={[styles.membersTotalText, { color: accentColor }]}>
                        {formatCompactNumber(membersSheetTotalCount)} Joined
                      </Text>
                    </View>
                  </View>

                  <TouchableOpacity
                    onPress={closeMembersSheet}
                    activeOpacity={0.75}
                    style={styles.membersSheetCloseBtn}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <CloseXIcon size={16} color="#94a3b8" />
                  </TouchableOpacity>
                </View>
              </View>
            </GestureDetector>

            <GestureDetector gesture={membersListGesture}>
              <Animated.FlatList
                style={{ flex: 1 }}
                data={visibleMembersData}
                renderItem={renderMemberItem}
                keyExtractor={memberKeyExtractor}
                showsVerticalScrollIndicator={false}
                bounces={false}
                overScrollMode="never"
                scrollEventThrottle={16}
                onScroll={membersScrollHandler}
                initialNumToRender={10}
                maxToRenderPerBatch={10}
                windowSize={3}
                removeClippedSubviews={Platform.OS === "android"}
                contentContainerStyle={[
                  styles.membersVerticalListContent,
                  { paddingBottom: Math.max(insets.bottom + 24, 36) },
                ]}
                ListFooterComponent={
                  canShowSeeMore ? (
                    <View style={styles.seeMoreFooterWrap}>
                      <Pressable
                        onPress={() => setMembersExpanded(true)}
                        style={({ pressed }) => [
                          styles.seeMoreMembersBtn,
                          {
                            backgroundColor: `${accentColor}14`,
                            borderColor: `${accentColor}35`,
                          },
                          pressed && { opacity: 0.72, transform: [{ scale: 0.98 }] },
                        ]}
                        hitSlop={8}
                      >
                        <Text style={[styles.seeMoreMembersText, { color: accentColor }]}>
                          See more
                        </Text>
                        <ChevronDownIcon color={accentColor} size={15} />
                      </Pressable>
                    </View>
                  ) : membersOthersCount > 0 ? (
                    <View style={styles.membersOthersFooterCard}>
                      <View
                        style={[
                          styles.membersOthersPill,
                          {
                            backgroundColor: `${accentColor}16`,
                            borderColor: `${accentColor}35`,
                          },
                        ]}
                      >
                        <UsersIcon color={accentColor} />
                        <Text style={[styles.membersOthersCountText, { color: accentColor }]}>
                          {membersOthersCount.toLocaleString()}+ others
                        </Text>
                      </View>
                      <Text style={styles.membersOthersSubText}>
                        Active learners in this{" "}
                        {isFramework ? "framework" : "series"}
                      </Text>
                    </View>
                  ) : null
                }
                ListEmptyComponent={
                  membersLoading ? (
                    <View style={styles.emptyMembersWrap}>
                      <ActivityIndicator size="small" color={accentColor} />
                    </View>
                  ) : (
                    <View style={styles.emptyMembersWrap}>
                      <UsersIcon color="#64748b" />
                      <Text style={styles.emptyMembersTitle}>No learners joined yet</Text>
                      <Text style={styles.emptyMembersSubtitle}>
                        Be the first to join this {isFramework ? "framework" : "series"} and
                        start learning!
                      </Text>
                    </View>
                  )
                }
              />
            </GestureDetector>
          </Animated.View>
        </View>
      )}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    backgroundColor: SURFACE_BG,
  },
  centerState: {
    justifyContent: "center",
    alignItems: "center",
  },
  errorTitle: {
    color: "#ffffff",
    fontSize: 18,
    fontWeight: "700",
    marginTop: 14,
    textAlign: "center",
  },
  errorSubtitle: {
    color: "#94a3b8",
    fontSize: 13,
    marginTop: 8,
    textAlign: "center",
    lineHeight: 20,
  },
  errorActionsRow: {
    flexDirection: "row",
    gap: 12,
    marginTop: 22,
  },
  errorBackBtn: {
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  errorBackBtnText: {
    color: "#ffffff",
    fontWeight: "600",
    fontSize: 14,
  },
  errorRetryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 12,
  },
  errorRetryBtnText: {
    color: "#090c14",
    fontWeight: "700",
    fontSize: 14,
  },

  // Top Header
  topHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: GUTTER - 2,
    paddingBottom: 10,
    backgroundColor: SURFACE_BG,
    zIndex: 20,
  },
  headerIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 255, 255, 0.04)",
  },
  headerTitleText: {
    fontSize: 16.5,
    fontWeight: "700",
    color: "#ffffff",
    letterSpacing: 0.15,
  },
  headerRightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  scrollContent: {
    paddingBottom: 60,
  },

  // 1. Hero Cover
  heroCoverWrapper: {
    width: SCREEN_WIDTH,
    height: 240,
    position: "relative",
    backgroundColor: SURFACE_CARD,
  },
  heroCoverImage: {
    width: "100%",
    height: "100%",
  },
  heroGradientOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  heroFloatingDetails: {
    position: "absolute",
    bottom: 14,
    left: GUTTER,
    right: GUTTER,
  },
  heroSeriesTitle: {
    fontSize: 24,
    fontWeight: "800",
    color: "#ffffff",
    lineHeight: 30,
    letterSpacing: -0.2,
  },
  heroAuthorText: {
    fontSize: 13,
    color: "#94a3b8",
    marginTop: 4,
    fontWeight: "500",
    letterSpacing: 0.2,
  },

  // 2. Stats & Badge Row
  statsRowContainer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 14,
    paddingHorizontal: GUTTER,
  },
  statsInfoLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  statPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_HAIRLINE,
    paddingHorizontal: 10,
    paddingVertical: 5.5,
    borderRadius: 14,
  },
  statPillText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "#94a3b8",
  },
  joinedBadgeDisabled: {
    opacity: 0.85,
  },
  frameworkBlueBadge: {
    backgroundColor: "rgba(56, 189, 248, 0.15)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(56, 189, 248, 0.35)",
  },
  frameworkBadgeText: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.3,
  },
  seriesGreenBadge: {
    backgroundColor: "rgba(45, 212, 191, 0.14)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.32)",
  },
  seriesBadgeText: {
    color: "#2dd4bf",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.3,
  },

  // 3. About Card (When NOT joined)
  aboutCardContainer: {
    backgroundColor: SURFACE_CARD,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    padding: 18,
    marginHorizontal: GUTTER,
    marginTop: 16,
  },
  aboutCardTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 8,
  },
  aboutCardDescription: {
    fontSize: 14,
    color: "#cbd5e1",
    lineHeight: 22,
  },
  cardDivider: {
    height: 1,
    backgroundColor: BORDER_HAIRLINE,
    marginVertical: 16,
  },
  lockedNoticeBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 255, 255, 0.025)",
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "rgba(255, 255, 255, 0.14)",
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14,
    gap: 8,
  },
  lockedNoticeText: {
    flex: 1,
    fontSize: 12.5,
    color: "#94a3b8",
    lineHeight: 18,
    textAlign: "center",
  },

  // Fixed Bottom Bar & Join Button
  bottomBarFixed: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: SURFACE_BG,
    paddingHorizontal: GUTTER,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: BORDER_HAIRLINE,
    zIndex: 30,
  },
  bottomJoinBtn: {
    height: 50,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  bottomJoinBtnText: {
    color: "#090c14",
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: 0.1,
  },

  // Fresh Start Card
  freshStartCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SURFACE_CARD,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginHorizontal: GUTTER,
    marginTop: 18,
    borderWidth: 1,
  },
  freshStartLeft: {
    flex: 1,
    marginRight: 12,
  },
  freshHeadingText: {
    fontSize: 11.5,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 3,
  },
  freshChapterNameText: {
    fontSize: 14.5,
    fontWeight: "600",
    color: "#ffffff",
  },

  // Progress Card Container
  progressCardContainer: {
    backgroundColor: SURFACE_CARD,
    borderRadius: 14,
    padding: 16,
    marginHorizontal: GUTTER,
    marginTop: 18,
    borderWidth: 1,
  },
  progressTextRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  progressRatioText: {
    fontSize: 13.5,
    color: "#ffffff",
    fontWeight: "500",
  },
  progressPercentText: {
    fontSize: 13,
    fontWeight: "700",
  },
  progressBarTrack: {
    width: "100%",
    height: 6,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: 3,
    overflow: "hidden",
  },
  progressBarFill: {
    height: "100%",
    borderRadius: 3,
  },
  progressExpandedBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: BORDER_HAIRLINE,
  },
  expandedBottomLeft: {
    flex: 1,
    marginRight: 10,
  },
  progressTagRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  progressCompletedBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(16, 185, 129, 0.15)",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    gap: 4,
  },
  progressCompletedBadgeText: {
    color: "#10b981",
    fontSize: 10.5,
    fontWeight: "700",
  },
  expandedLevelTag: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  expandedLevelTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#ffffff",
    marginTop: 1,
  },
  expandedQnaText: {
    fontSize: 12,
    color: "#94a3b8",
    marginTop: 2,
    fontWeight: "500",
  },

  // Tabs Row with Sliding Indicator
  tabsRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 22,
    paddingHorizontal: GUTTER,
    borderBottomWidth: 1,
    borderBottomColor: BORDER_SUBTLE,
    position: "relative",
  },
  tabBtn: {
    paddingVertical: 12,
    marginRight: 28,
  },
  tabBtnText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#64748b",
  },
  slidingTabIndicator: {
    position: "absolute",
    bottom: -1,
    left: 0,
    height: 2.5,
    borderRadius: 2,
  },

  // 2-Columns Grid Container for Chapters/Levels
  chaptersGridContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    paddingHorizontal: GUTTER,
    paddingTop: 16,
  },

  // About Tab Content (When Joined)
  aboutTabWrapper: {
    paddingHorizontal: GUTTER,
    paddingTop: 18,
  },
  aboutSectionHeading: {
    fontSize: 16,
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 8,
  },
  aboutDescriptionText: {
    fontSize: 14,
    color: "#cbd5e1",
    lineHeight: 22,
    letterSpacing: 0.1,
  },

  // Bottom Sheets (Unified Matte Dark Surface)
  sheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
  },
  bottomSheetPanel: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: SURFACE_SHEET,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: BORDER_SUBTLE,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: Platform.OS === "ios" ? 38 : 24,
    alignItems: "center",
    zIndex: 100,
  },
  sheetDragHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255, 255, 255, 0.24)",
    marginBottom: 18,
  },
  sheetHeaderIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 8,
    textAlign: "center",
  },
  sheetMessage: {
    fontSize: 13.5,
    color: "#94a3b8",
    textAlign: "center",
    lineHeight: 20,
    marginBottom: 22,
  },
  sheetActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    width: "100%",
  },
  sheetDismissBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: SURFACE_SUBTLE,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  sheetDismissBtnText: {
    color: "#ffffff",
    fontSize: 14.5,
    fontWeight: "600",
  },
  sheetContinueBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetContinueBtnText: {
    color: "#090c14",
    fontSize: 14.5,
    fontWeight: "700",
  },

  // Members Bottom Sheet
  membersBottomSheetPanel: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: MEMBERS_SHEET_HEIGHT,
    backgroundColor: SURFACE_SHEET,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: BORDER_SUBTLE,
    zIndex: 100,
    overflow: "hidden",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -10 },
    shadowOpacity: 0.65,
    shadowRadius: 24,
    elevation: 20,
  },
  sheetTopDragArea: {
    width: "100%",
    backgroundColor: SURFACE_SHEET,
  },
  sheetHandleContainer: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 12,
    paddingBottom: 8,
  },
  membersSheetDragHandle: {
    width: 44,
    height: 4.5,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.24)",
    alignSelf: "center",
  },
  membersSheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 2,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: BORDER_HAIRLINE,
  },
  membersSheetHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  membersSheetTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#F8FAFC",
    letterSpacing: -0.2,
  },
  membersTotalPill: {
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  membersTotalText: {
    fontSize: 11.5,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  membersSheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  membersVerticalListContent: {
    paddingHorizontal: 20,
    paddingTop: 6,
  },
  memberRowItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 11.5,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255, 255, 255, 0.05)",
  },
  avatarWrap: {
    position: "relative",
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  memberAvatarImg: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#141D22",
  },
  memberAvatarFallback: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255, 255, 255, 0.07)",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarInitialText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#F8FAFC",
  },
  memberInfoCol: {
    flex: 1,
    marginLeft: 12,
    justifyContent: "center",
  },
  memberNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  memberNameText: {
    fontSize: 14.5,
    fontWeight: "600",
    color: "#F8FAFC",
  },
  youBadgePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  youBadgeText: {
    fontSize: 9.5,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  memberUsernameText: {
    fontSize: 12.5,
    color: "#94a3b8",
    marginTop: 2,
    fontWeight: "500",
  },
  emptyMembersWrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 44,
    gap: 8,
  },
  emptyMembersTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: "#cbd5e1",
    marginTop: 6,
  },
  seeMoreFooterWrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 14,
    paddingBottom: 6,
  },
  seeMoreMembersBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  seeMoreMembersText: {
    fontSize: 13.5,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  membersOthersFooterCard: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginTop: 14,
    borderRadius: 14,
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.06)",
    gap: 8,
  },
  membersOthersPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  membersOthersCountText: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  membersOthersSubText: {
    fontSize: 12.5,
    color: "#94a3b8",
    fontWeight: "500",
    textAlign: "center",
  },
  emptyMembersSubtitle: {
    fontSize: 12.5,
    color: "#64748b",
    textAlign: "center",
    maxWidth: 240,
    lineHeight: 18,
  },

  // Recommendation Section
  recommendationSection: {
    marginTop: 26,
    marginBottom: 20,
    paddingTop: 20,
    borderTopWidth: 1,
    borderTopColor: BORDER_SUBTLE,
  },
  recommendationHeader: {
    paddingHorizontal: GUTTER,
    marginBottom: 12,
  },
  recommendationBadge: {
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginBottom: 6,
  },
  recommendationBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  recommendationTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 4,
  },
  recommendationSubtitle: {
    fontSize: 12.5,
    color: "#94a3b8",
    lineHeight: 18,
  },
  recommendedBookCard: {
    flexDirection: "row",
    backgroundColor: SURFACE_CARD,
    borderRadius: 14,
    padding: 14,
    marginHorizontal: GUTTER,
    marginTop: 10,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    alignItems: "center",
  },
  recommendedBookCover: {
    width: 80,
    height: 112,
    borderRadius: 8,
    backgroundColor: "#1f2937",
  },
  recommendedBookDetails: {
    flex: 1,
    marginLeft: 14,
    justifyContent: "center",
  },
  recTypeBadge: {
    alignSelf: "flex-start",
    backgroundColor: SURFACE_SUBTLE,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
    marginBottom: 6,
  },
  recTypeBadgeText: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  recommendedBookTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#ffffff",
    lineHeight: 20,
    marginBottom: 4,
  },
  recommendedBookAuthor: {
    fontSize: 12.5,
    color: "#94a3b8",
    fontWeight: "500",
    marginBottom: 10,
  },
  recStartButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignSelf: "flex-start",
    gap: 4,
  },
  recStartButtonText: {
    color: "#090c14",
    fontSize: 13,
    fontWeight: "700",
  },
  recBookCardLoading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SURFACE_CARD,
    borderRadius: 14,
    paddingVertical: 28,
    marginHorizontal: GUTTER,
    marginTop: 10,
    gap: 10,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  recLoadingText: {
    color: "#94a3b8",
    fontSize: 13,
    fontWeight: "500",
  },
});