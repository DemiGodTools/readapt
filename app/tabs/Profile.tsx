import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Alert,
  Animated,
  AppState,
  DeviceEventEmitter,
  Dimensions,
  Easing,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { Image as ExpoImage } from "expo-image";
import Svg, { Circle, Line, Path, Polyline, Rect } from "react-native-svg";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import Constants from "expo-constants";
import {
  useFocusEffect,
  useIsFocused,
  useNavigation,
} from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import Reanimated, {
  Easing as ReanimatedEasing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import pallete from "../../lib/Colors";
import useAuth from "../../hooks/useAuth";
import { useUser } from "../../hooks/useUser";
import { api } from "../../lib/api";
import { getCompletedSeriesChapterCount } from "../../lib/questionUtils";
import { ISeries } from "../../types/Series";
import CachedImage, { isRenderableUrl, prefetchImages } from "../../components/props/CachedImage";
import ProfileSkeleton from "../../components/props/ProfileSkeleton";
import UpgradeSheet from "../../components/props/UpgradeSheet";
import CompleteProfileCard from "../../components/props/CompleteProfileCard";
import EarlyBadgeUnlockModal from "../../components/props/EarlyBadgeUnlockModal";
import { RootStackParamList } from "../../components/nav/MainNavigation";
import { useToast } from "../../hooks/useToast";
import { useStreak } from "../../hooks/useStreak";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { useQuery } from "../../lib/queryCache";
import { copyText } from "../../lib/safeNative";
import { getCachedRemoteConfig, syncRemoteConfig } from "../../lib/remoteConfig";
import { getReferralShareMessage } from "../../lib/referral";
import {
  avatarUri,
  createAvatarVariants,
  ImageValidationError,
  validateImageAsset,
} from "../../lib/imageUpload";
import {
  enqueueAvatarUploadJob,
  processPendingAvatarUpload,
} from "../../lib/avatarUploadQueue";

const { width } = Dimensions.get("window");
const PREVIEW_SIZE = Math.min(width * 0.82, 330);
const GUTTER = 18;
const COMPLETED_QNA_KEY_PREFIX = "@completed_qna_chapters_";
const MAX_REFRESH_SPINNER_MS = 3500;

// Unified Matte Dark Surface Tokens
const SURFACE_BG = pallete.bgmain;
const SURFACE_CARD = "#131722";
const SURFACE_INSET = "#0f131d";
const SURFACE_SUBTLE = "rgba(255, 255, 255, 0.05)";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const BORDER_HAIRLINE = "rgba(255, 255, 255, 0.06)";

const ACCENT = "#00D2B4";
const ACCENT_BLUE = "#38bdf8";
const AMBER = "#f59e0b";
const DANGER = "#ef4444";

const APP_VERSION = Constants.expoConfig?.version || "1.0.0";

type JoinedSeriesRef = string | { _id?: string; id?: string } | null | undefined;

const normalizeSeriesId = (raw: JoinedSeriesRef): string | null => {
  if (!raw) return null;
  const value = typeof raw === "string" ? raw : raw?._id || raw?.id;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === "[object Object]") return null;
  return trimmed;
};

/* -------------------------------------------------------------------------
 * Memoized Icons & Micro-Components
 * ---------------------------------------------------------------------- */

const ChevronRight = memo(
  ({ color = "rgba(255,255,255,0.5)", size = 18 }: { color?: string; size?: number }) => (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Polyline points="9 18 15 12 9 6" />
    </Svg>
  )
);

const InfoQuestionIcon = memo(
  ({
    onPress,
    size = 15,
    color = "rgba(255,255,255,0.55)",
  }: {
    onPress: () => void;
    size?: number;
    color?: string;
  }) => (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      style={{ padding: 2, justifyContent: "center", alignItems: "center" }}
    >
      <Svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <Circle cx="12" cy="12" r="10" />
        <Path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
        <Line x1="12" y1="17" x2="12.01" y2="17" />
      </Svg>
    </Pressable>
  )
);

const GiftBoxIcon = memo(
  ({ size = 22, color = ACCENT }: { size?: number; color?: string }) => (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Polyline points="20 12 20 22 4 22 4 12" />
      <Rect x="2" y="7" width="20" height="5" rx="1" />
      <Line x1="12" y1="22" x2="12" y2="7" />
      <Path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z" />
      <Path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" />
    </Svg>
  )
);

const ActivityBarsIcon = memo(() => (
  <Svg width={20} height={20} viewBox="0 0 24 24" fill={ACCENT}>
    <Rect x="3" y="12" width="4" height="9" rx="1.2" />
    <Rect x="10" y="8" width="4" height="13" rx="1.2" />
    <Rect x="17" y="4" width="4" height="17" rx="1.2" />
  </Svg>
));

const SettingsGearIcon = memo(() => (
  <Svg
    width={18}
    height={18}
    viewBox="0 0 24 24"
    fill="none"
    stroke="rgba(255,255,255,0.82)"
    strokeWidth={1.9}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Circle cx="12" cy="12" r="3" />
    <Path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.14.36.4.66.74.86.34.2.72.3 1.11.3H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </Svg>
));

const GlobeIcon = memo(() => (
  <Svg
    width={13}
    height={13}
    viewBox="0 0 24 24"
    fill="none"
    stroke={ACCENT}
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Circle cx="12" cy="12" r="9" />
    <Path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
  </Svg>
));

const FlameIcon = memo(
  ({
    size = 30,
    fill = "none",
    stroke,
  }: {
    size?: number;
    fill?: string;
    stroke?: string;
  }) => (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke={stroke ?? (fill === "none" ? AMBER : "none")}
      strokeWidth={1.9}
      strokeLinejoin="round"
    >
      <Path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
    </Svg>
  )
);

const ANIFLAME_ASSET = require("../../assets/aniflame.webp");
const ANIFLAME_OFF_ASSET = require("../../assets/aniflame_off.png");
const STREAK_FLAME_PLAY_MS = 3000;

// Warm the local flame assets in memory-disk cache at module load so first
// paint and active/inactive swaps are instant and flicker-free, offline and on low-end devices.
try {
  const resolvedOn = Image.resolveAssetSource(ANIFLAME_ASSET);
  if (resolvedOn?.uri) {
    ExpoImage.prefetch(resolvedOn.uri, "memory-disk").catch(() => {});
  }
  const resolvedOff = Image.resolveAssetSource(ANIFLAME_OFF_ASSET);
  if (resolvedOff?.uri) {
    ExpoImage.prefetch(resolvedOff.uri, "memory-disk").catch(() => {});
  }
} catch {}

/**
 * Animated WebP flame for the Profile Streak card.
 * Active: plays for 3s on focus (or when toggled on), then pauses in-place.
 * Inactive: stops animating and cross-fades instantly (0ms) to the exact same
 * frozen grayscale frame (aniflame_off.png) with zero layout shift or flicker.
 */
const StreakFlame = memo(({ active = true }: { active?: boolean }) => {
  const imageRef = useRef<ExpoImage>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isFocusedRef = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;

  const clearStopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const playForThreeSeconds = useCallback(() => {
    clearStopTimer();
    if (!activeRef.current) {
      imageRef.current?.stopAnimating().catch(() => {});
      return;
    }
    imageRef.current?.startAnimating().catch(() => {});
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      imageRef.current?.stopAnimating().catch(() => {});
    }, STREAK_FLAME_PLAY_MS);
  }, [clearStopTimer]);

  useEffect(() => {
    if (!isFocusedRef.current) return;
    if (active) {
      playForThreeSeconds();
    } else {
      clearStopTimer();
      imageRef.current?.stopAnimating().catch(() => {});
    }
  }, [active, playForThreeSeconds, clearStopTimer]);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      if (activeRef.current) {
        playForThreeSeconds();
      } else {
        imageRef.current?.stopAnimating().catch(() => {});
      }

      return () => {
        isFocusedRef.current = false;
        clearStopTimer();
        imageRef.current?.stopAnimating().catch(() => {});
      };
    }, [playForThreeSeconds, clearStopTimer])
  );

  const handleLoad = useCallback(() => {
    if (isFocusedRef.current && activeRef.current) {
      playForThreeSeconds();
    } else {
      imageRef.current?.stopAnimating().catch(() => {});
    }
  }, [playForThreeSeconds]);

  return (
    <View style={styles.streakFlameStack}>
      <ExpoImage
        source={ANIFLAME_OFF_ASSET}
        style={[
          styles.streakFlameImage,
          styles.streakFlameLayer,
          { opacity: active ? 0 : 1 },
        ]}
        contentFit="contain"
        cachePolicy="memory-disk"
        priority="high"
        transition={0}
      />
      <ExpoImage
        ref={imageRef}
        source={ANIFLAME_ASSET}
        style={[
          styles.streakFlameImage,
          styles.streakFlameLayer,
          { opacity: active ? 1 : 0 },
        ]}
        contentFit="contain"
        autoplay={active}
        allowDownscaling={true}
        cachePolicy="memory-disk"
        priority="high"
        transition={0}
        onLoad={handleLoad}
      />
    </View>
  );
});

const ShareNodesIcon = memo(({ color = "#04211d", size = 15 }: { color?: string; size?: number }) => (
  <Svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={2.4}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Circle cx="18" cy="5" r="3" />
    <Circle cx="6" cy="12" r="3" />
    <Circle cx="18" cy="19" r="3" />
    <Line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
    <Line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
  </Svg>
));

const LogoutIcon = memo(() => (
  <Svg
    width={18}
    height={18}
    viewBox="0 0 24 24"
    fill="none"
    stroke={DANGER}
    strokeWidth={2.1}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Path d="M10 3H6a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h4" />
    <Polyline points="16 17 21 12 16 7" />
    <Line x1="21" y1="12" x2="9" y2="12" />
  </Svg>
));

/**
 * Early Reader Badge (pauses automatically when unfocused/backgrounded)
 */
const EarlyBadgeWithGlow = memo(
  ({ onPress, active }: { onPress: () => void; active: boolean }) => {
    const spark1Anim = useRef(new Animated.Value(0)).current;
    const spark2Anim = useRef(new Animated.Value(0)).current;
    const spark3Anim = useRef(new Animated.Value(0)).current;

    useEffect(() => {
      if (!active) {
        spark1Anim.stopAnimation();
        spark2Anim.stopAnimation();
        spark3Anim.stopAnimation();
        spark1Anim.setValue(0);
        spark2Anim.setValue(0);
        spark3Anim.setValue(0);
        return;
      }

      const createSparkLoop = (
        anim: Animated.Value,
        duration: number,
        delay: number
      ) =>
        Animated.loop(
          Animated.sequence([
            Animated.delay(delay),
            Animated.timing(anim, {
              toValue: 1,
              duration,
              useNativeDriver: true,
            }),
            Animated.timing(anim, {
              toValue: 0,
              duration: 0,
              useNativeDriver: true,
            }),
          ])
        );

      const s1 = createSparkLoop(spark1Anim, 2500, 0);
      const s2 = createSparkLoop(spark2Anim, 2700, 800);
      const s3 = createSparkLoop(spark3Anim, 2400, 1500);

      s1.start();
      s2.start();
      s3.start();

      return () => {
        s1.stop();
        s2.stop();
        s3.stop();
      };
    }, [active, spark1Anim, spark2Anim, spark3Anim]);

    return (
      <Pressable onPress={onPress} style={styles.badgeContainer} hitSlop={8}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.goldenSpark,
            {
              left: 8,
              bottom: 2,
              width: 3,
              height: 3,
              opacity: spark1Anim.interpolate({
                inputRange: [0, 0.3, 0.8, 1],
                outputRange: [0, 0.85, 0.6, 0],
              }),
              transform: [
                {
                  translateY: spark1Anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-1, 10],
                  }),
                },
                {
                  translateX: spark1Anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, -7],
                  }),
                },
              ],
            },
          ]}
        />

        <Animated.View
          pointerEvents="none"
          style={[
            styles.goldenSpark,
            {
              right: 10,
              top: 2,
              width: 3,
              height: 3,
              opacity: spark2Anim.interpolate({
                inputRange: [0, 0.3, 0.75, 1],
                outputRange: [0, 0.8, 0.55, 0],
              }),
              transform: [
                {
                  translateY: spark2Anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [1, -9],
                  }),
                },
                {
                  translateX: spark2Anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, 6],
                  }),
                },
              ],
            },
          ]}
        />

        <Animated.View
          pointerEvents="none"
          style={[
            styles.goldenSpark,
            {
              right: 22,
              bottom: 1,
              width: 3.5,
              height: 3.5,
              opacity: spark3Anim.interpolate({
                inputRange: [0, 0.35, 0.8, 1],
                outputRange: [0, 0.75, 0.45, 0],
              }),
              transform: [
                {
                  translateY: spark3Anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, 9],
                  }),
                },
                {
                  translateX: spark3Anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, 5],
                  }),
                },
              ],
            },
          ]}
        />

        <Image
          source={require("../../assets/earlybadge.png")}
          style={styles.earlyBadgeImage}
        />
      </Pressable>
    );
  }
);

/**
 * 100% UI-Thread Reanimated Copy Button
 */
const AnimatedCircleCopyButton = memo(
  ({ copied, onPress }: { copied: boolean; onPress: () => void }) => {
    const progress = useSharedValue(copied ? 1 : 0);

    useEffect(() => {
      progress.value = withTiming(copied ? 1 : 0, {
        duration: 180,
        easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
      });
    }, [copied, progress]);

    const containerStyle = useAnimatedStyle(() => ({
      backgroundColor: interpolateColor(
        progress.value,
        [0, 1],
        ["rgba(0, 210, 180, 0.12)", "#16a34a"]
      ),
      borderColor: interpolateColor(
        progress.value,
        [0, 1],
        ["rgba(0, 210, 180, 0.3)", "#16a34a"]
      ),
    }));

    const copyIconStyle = useAnimatedStyle(() => ({
      opacity: interpolate(progress.value, [0, 0.4, 1], [1, 0, 0]),
      transform: [{ scale: interpolate(progress.value, [0, 0.45, 1], [1, 0.5, 0]) }],
    }));

    const checkIconStyle = useAnimatedStyle(() => ({
      opacity: interpolate(progress.value, [0, 0.5, 1], [0, 0, 1]),
      transform: [{ scale: interpolate(progress.value, [0, 0.5, 1], [0, 0.6, 1]) }],
    }));

    return (
      <Pressable
        onPress={onPress}
        hitSlop={6}
        style={styles.circleActionPressable}
        accessibilityLabel={copied ? "Referral code copied" : "Copy referral code"}
      >
        <Reanimated.View style={[styles.circleActionBtn, containerStyle]}>
          <Reanimated.View
            pointerEvents="none"
            style={[styles.circleIconWrap, copyIconStyle]}
          >
            <Svg
              width={15}
              height={15}
              viewBox="0 0 24 24"
              fill="none"
              stroke={ACCENT}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <Rect x="9" y="9" width="12" height="12" rx="2.5" />
              <Path d="M5 15V5a2 2 0 0 1 2-2h10" />
            </Svg>
          </Reanimated.View>

          <Reanimated.View
            pointerEvents="none"
            style={[
              styles.circleIconWrap,
              styles.circleIconWrapAbsolute,
              checkIconStyle,
            ]}
          >
            <Svg
              width={15}
              height={15}
              viewBox="0 0 24 24"
              fill="none"
              stroke="#ffffff"
              strokeWidth={2.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <Polyline points="20 6 9 17 4 12" />
            </Svg>
          </Reanimated.View>
        </Reanimated.View>
      </Pressable>
    );
  }
);

const CircularProgress = memo(({ progress }: { progress: number }) => {
  const size = 46;
  const strokeWidth = 3.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(Math.max(progress, 0), 1);

  return (
    <View style={styles.progressRing}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="rgba(255,255,255,0.22)"
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={ACCENT}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          strokeLinecap="round"
          fill="none"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={styles.progressRingCenter}>
        <Text style={styles.progressRingText}>{Math.round(clamped * 100)}%</Text>
      </View>
    </View>
  );
});

const ActionRow = memo(
  ({
    icon,
    label,
    onPress,
  }: {
    icon: React.ReactNode;
    label: string;
    onPress: () => void;
  }) => (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
      android_ripple={{ color: "rgba(255,255,255,0.06)" }}
    >
      <View style={styles.actionIcon}>{icon}</View>
      <Text style={styles.actionLabel}>{label}</Text>
      <ChevronRight />
    </Pressable>
  )
);

/* -------------------------------------------------------------------------
 * Lazy-Mounted Sheet Contents
 * ---------------------------------------------------------------------- */

const StreakInfoContent = memo(
  ({
    streak,
    onGoToDailyRewards,
  }: {
    streak: number;
    onGoToDailyRewards: () => void;
  }) => (
    <ScrollView
      showsVerticalScrollIndicator={false}
      overScrollMode="never"
      contentContainerStyle={styles.streakSheetScroll}
    >
      <View style={styles.streakSheetHero}>
        <View style={styles.streakHeroPill}>
          <FlameIcon size={17} fill={AMBER} />
          <Text style={styles.streakHeroPillText}>
            {streak > 0 ? `${streak} Day Streak Active` : "Start Your Streak Today"}
          </Text>
        </View>
        <Text style={styles.streakHeroSub}>
          Read daily to build unstoppable momentum and unlock milestone rewards.
        </Text>
      </View>

      <View style={styles.streakStepsWrap}>
        <View style={styles.streakStepCard}>
          <View
            style={[
              styles.streakStepIconWrap,
              {
                backgroundColor: "rgba(0,210,180,0.12)",
                borderColor: "rgba(0,210,180,0.28)",
              },
            ]}
          >
            <Svg
              width={20}
              height={20}
              viewBox="0 0 24 24"
              fill="none"
              stroke={ACCENT}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <Path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
              <Path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
            </Svg>
          </View>
          <View style={styles.streakStepBody}>
            <View style={styles.streakStepHeader}>
              <Text style={[styles.streakStepTag, { color: ACCENT }]}>STEP 1</Text>
              <Text style={styles.streakStepTitle}>Read or Listen Daily</Text>
            </View>
            <Text style={styles.streakStepDesc}>
              Read or listen for at least{" "}
              <Text style={{ fontWeight: "700", color: "#f1f5f9" }}>4 minutes</Text>{" "}
              every day before midnight.
            </Text>
          </View>
        </View>

        <View style={styles.streakStepCard}>
          <View
            style={[
              styles.streakStepIconWrap,
              {
                backgroundColor: "rgba(245,158,11,0.12)",
                borderColor: "rgba(245,158,11,0.28)",
              },
            ]}
          >
            <FlameIcon size={20} />
          </View>
          <View style={styles.streakStepBody}>
            <View style={styles.streakStepHeader}>
              <Text style={[styles.streakStepTag, { color: AMBER }]}>STEP 2</Text>
              <Text style={styles.streakStepTitle}>Never Break The Chain</Text>
            </View>
            <Text style={styles.streakStepDesc}>
              Every consecutive day grows your fire. Missing a day resets the counter to 0.
            </Text>
          </View>
        </View>

        <View style={styles.streakStepCard}>
          <View
            style={[
              styles.streakStepIconWrap,
              {
                backgroundColor: "rgba(56,189,248,0.12)",
                borderColor: "rgba(56,189,248,0.28)",
              },
            ]}
          >
            <GiftBoxIcon size={20} color={ACCENT_BLUE} />
          </View>
          <View style={styles.streakStepBody}>
            <View style={styles.streakStepHeader}>
              <Text style={[styles.streakStepTag, { color: ACCENT_BLUE }]}>STEP 3</Text>
              <Text style={styles.streakStepTitle}>Unlock Milestone Rewards</Text>
            </View>
            <Text style={styles.streakStepDesc}>
              Hit 7, 14, and 21 days in a row to unlock lucky spins, badges, and perks.
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.milestoneBox}>
        <Text style={styles.milestoneBoxTitle}>MILESTONE TARGETS</Text>
        <View style={styles.milestoneGrid}>
          {[
            { days: 7, sub: "Bronze Spin" },
            { days: 14, sub: "Silver Spin" },
            { days: 21, sub: "Gold Legend" },
          ].map((m) => {
            const reached = streak >= m.days;
            return (
              <View
                key={m.days}
                style={[styles.milestonePill, reached && styles.milestonePillActive]}
              >
                <Text
                  style={[styles.milestoneDays, reached && styles.milestoneDaysActive]}
                >
                  {m.days} Days
                </Text>
                <Text style={styles.milestoneSub}>{m.sub}</Text>
                {reached ? <View style={styles.milestoneDot} /> : null}
              </View>
            );
          })}
        </View>
      </View>

      <TouchableOpacity
        style={styles.streakPrimaryBtn}
        activeOpacity={0.85}
        onPress={onGoToDailyRewards}
      >
        <Svg
          width={18}
          height={18}
          viewBox="0 0 24 24"
          fill="none"
          stroke="#090c14"
          strokeWidth={2.4}
        >
          <Path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
        </Svg>
        <Text style={styles.streakPrimaryBtnText}>Go to Daily Rewards</Text>
      </TouchableOpacity>
    </ScrollView>
  )
);

const ReferInfoContent = memo(
  ({
    referralCode,
    copied,
    onCopy,
    onShare,
    onOpenDashboard,
  }: {
    referralCode: string;
    copied: boolean;
    onCopy: () => void;
    onShare: () => void;
    onOpenDashboard: () => void;
  }) => (
    <ScrollView
      showsVerticalScrollIndicator={false}
      overScrollMode="never"
      contentContainerStyle={styles.referSheetScroll}
    >
      <View style={styles.referSheetHero}>
        <View style={styles.referHeroPill}>
          <GiftBoxIcon size={16} color={ACCENT} />
          <Text style={styles.referHeroPillText}>Invite Friends & Win</Text>
        </View>
        <Text style={styles.referHeroSub}>
          Share Readapt with your friends to unlock exclusive reading perks and climb the leaderboard together.
        </Text>
      </View>

      <View style={styles.referSheetCodeCard}>
        <View style={styles.referSheetCodeLeft}>
          <Text style={styles.referSheetCodeTag}>YOUR REFERRAL CODE</Text>
          <Text style={styles.referSheetCodeText} selectable>
            {referralCode}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.referSheetCopyBtn}
          activeOpacity={0.8}
          onPress={onCopy}
        >
          <Svg
            width={15}
            height={15}
            viewBox="0 0 24 24"
            fill="none"
            stroke={ACCENT}
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
            <Path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </Svg>
          <Text style={styles.referSheetCopyText}>{copied ? "Copied" : "Copy"}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.referStepsWrap}>
        <View style={styles.referStepCard}>
          <View
            style={[
              styles.referStepIconWrap,
              {
                backgroundColor: "rgba(0,210,180,0.12)",
                borderColor: "rgba(0,210,180,0.28)",
              },
            ]}
          >
            <ShareNodesIcon color={ACCENT} size={18} />
          </View>
          <View style={styles.referStepBody}>
            <View style={styles.referStepHeader}>
              <Text style={[styles.referStepTag, { color: ACCENT }]}>STEP 1</Text>
              <Text style={styles.referStepTitle}>Share Your Unique Code</Text>
            </View>
            <Text style={styles.referStepDesc}>
              Invite friends to Readapt using your personal referral code or invite link.
            </Text>
          </View>
        </View>

        <View style={styles.referStepCard}>
          <View
            style={[
              styles.referStepIconWrap,
              {
                backgroundColor: "rgba(245,158,11,0.12)",
                borderColor: "rgba(245,158,11,0.28)",
              },
            ]}
          >
            <Svg
              width={19}
              height={19}
              viewBox="0 0 24 24"
              fill="none"
              stroke={AMBER}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <Path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
              <Path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
            </Svg>
          </View>
          <View style={styles.referStepBody}>
            <View style={styles.referStepHeader}>
              <Text style={[styles.referStepTag, { color: AMBER }]}>STEP 2</Text>
              <Text style={styles.referStepTitle}>They Sign Up & Read</Text>
            </View>
            <Text style={styles.referStepDesc}>
              When they create an account and start reading, you both earn milestone rewards.
            </Text>
          </View>
        </View>

        <View style={styles.referStepCard}>
          <View
            style={[
              styles.referStepIconWrap,
              {
                backgroundColor: "rgba(56,189,248,0.12)",
                borderColor: "rgba(56,189,248,0.28)",
              },
            ]}
          >
            <Svg
              width={19}
              height={19}
              viewBox="0 0 24 24"
              fill="none"
              stroke={ACCENT_BLUE}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <Polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
              <Polyline points="17 6 23 6 23 12" />
            </Svg>
          </View>
          <View style={styles.referStepBody}>
            <View style={styles.referStepHeader}>
              <Text style={[styles.referStepTag, { color: ACCENT_BLUE }]}>STEP 3</Text>
              <Text style={styles.referStepTitle}>Track Live Earnings</Text>
            </View>
            <Text style={styles.referStepDesc}>
              Monitor joined friends, active streaks, and bonus points live in the app.
            </Text>
          </View>
        </View>

        <View style={styles.referStepCard}>
          <View
            style={[
              styles.referStepIconWrap,
              {
                backgroundColor: "rgba(52,211,153,0.12)",
                borderColor: "rgba(52,211,153,0.28)",
              },
            ]}
          >
            <Svg
              width={19}
              height={19}
              viewBox="0 0 24 24"
              fill="none"
              stroke="#34d399"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <Circle cx="12" cy="8" r="6" />
              <Path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" />
            </Svg>
          </View>
          <View style={styles.referStepBody}>
            <View style={styles.referStepHeader}>
              <Text style={[styles.referStepTag, { color: "#34d399" }]}>STEP 4</Text>
              <Text style={styles.referStepTitle}>Unlock Badges & Perks</Text>
            </View>
            <Text style={styles.referStepDesc}>
              Gain rare reader badges, streak shields, and higher rank on the leaderboard.
            </Text>
          </View>
        </View>
      </View>

      <TouchableOpacity
        style={styles.referPrimaryBtn}
        activeOpacity={0.85}
        onPress={onShare}
      >
        <ShareNodesIcon color="#090c14" size={17} />
        <Text style={styles.referPrimaryBtnText}>Share Referral Link</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.referSecondaryBtn}
        activeOpacity={0.8}
        onPress={onOpenDashboard}
      >
        <Text style={styles.referSecondaryBtnText}>Open Refer & Earn Dashboard</Text>
      </TouchableOpacity>
    </ScrollView>
  )
);

const EarlyBadgeInfoContent = memo(() => (
  <ScrollView
    showsVerticalScrollIndicator={false}
    overScrollMode="never"
    contentContainerStyle={styles.earlySheetScroll}
  >
    <View style={styles.earlySheetHeroCard}>
      <Image
        source={require("../../assets/earlybadge.png")}
        style={styles.earlySheetBadgeImage}
      />

      <View style={styles.lifetimePill}>
        <Text style={styles.lifetimePillText}>Lifetime Badge</Text>
      </View>

      <Text style={styles.earlySheetTitle}>Early Reader</Text>
      <Text style={styles.earlySheetSubtitle}>
        Proud to have you with us from the beginning.
      </Text>
    </View>

    <View style={styles.earlySheetMiddle}>
      <Text style={styles.earlySheetHeadline}>
        A little recognition, just for you.
      </Text>
      <Text style={styles.earlySheetBodyText}>
        You were among the early members who joined READAPT before its official subscription launch.
      </Text>
    </View>

    <View style={styles.earlySheetDivider} />

    <View style={styles.earlySheetRows}>
      <View style={styles.earlySheetRow}>
        <View style={styles.earlySheetIconCol}>
          <Svg
            width={20}
            height={20}
            viewBox="0 0 24 24"
            fill="none"
            stroke="rgba(255,255,255,0.75)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <Line x1="16" y1="2" x2="16" y2="6" />
            <Line x1="8" y1="2" x2="8" y2="6" />
            <Line x1="3" y1="10" x2="21" y2="10" />
          </Svg>
        </View>
        <View style={styles.earlySheetTextCol}>
          <Text style={styles.earlySheetRowTitle}>Awarded for</Text>
          <Text style={styles.earlySheetRowSub}>
            Joining during READAPT's early access phase
          </Text>
        </View>
      </View>

      <View style={styles.earlySheetRow}>
        <View style={styles.earlySheetIconCol}>
          <Svg
            width={20}
            height={20}
            viewBox="0 0 24 24"
            fill="none"
            stroke="rgba(255,255,255,0.75)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Circle cx="12" cy="8" r="6" />
            <Path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" />
          </Svg>
        </View>
        <View style={styles.earlySheetTextCol}>
          <Text style={styles.earlySheetRowTitle}>Your recognition</Text>
          <Text style={styles.earlySheetRowSub}>Permanent badge on your profile</Text>
        </View>
      </View>

      <View style={styles.earlySheetRow}>
        <View style={styles.earlySheetIconCol}>
          <Svg
            width={20}
            height={20}
            viewBox="0 0 24 24"
            fill="none"
            stroke="rgba(255,255,255,0.75)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </Svg>
        </View>
        <View style={styles.earlySheetTextCol}>
          <Text style={styles.earlySheetRowTitle}>Our appreciation</Text>
          <Text style={styles.earlySheetRowSub}>
            Thank you for being part of our early journey.
          </Text>
        </View>
      </View>
    </View>
  </ScrollView>
));

/* -------------------------------------------------------------------------
 * MAIN COMPONENT: ProfileScreen
 * ---------------------------------------------------------------------- */

const ProfileScreen = () => {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { accessToken } = useAuth();
  const { user, reload, loadingUser, updateUser, logout } = useUser() as any;
  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();
  const { streak, isCompletedToday, refreshStreak } = useStreak();
  const [previewStreakActive, setPreviewStreakActive] = useState(false);
  const isStreakActive = previewStreakActive || streak > 0 || isCompletedToday;
  const displayStreak = isStreakActive ? (streak > 0 ? streak : 1) : 0;

  const [isAppActive, setIsAppActive] = useState(AppState.currentState === "active");
  const [avatarOverride, setAvatarOverride] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [photoMenuVisible, setPhotoMenuVisible] = useState(false);
  const [avatarPreviewVisible, setAvatarPreviewVisible] = useState(false);
  const [showStreakInfo, setShowStreakInfo] = useState(false);
  const [showLogoutSheet, setShowLogoutSheet] = useState(false);
  const [showReferInfo, setShowReferInfo] = useState(false);
  const [showEarlyBadgeInfo, setShowEarlyBadgeInfo] = useState(false);
  const [showEarlyUnlockModal, setShowEarlyUnlockModal] = useState(false);
  const [claimingEarlyBadge, setClaimingEarlyBadge] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [completeChapters, setCompleteChapters] = useState(0);
  const [copied, setCopied] = useState(false);

  const isMountedRef = useRef(true);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const avatarResetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshTokenRef = useRef(0);
  const lastNavTapRef = useRef(0);
  const isSharingRef = useRef(false);
  const isLoggingOutRef = useRef(false);
  const isRefreshingRef = useRef(false);

  const stopRefreshSpinner = useCallback(() => {
    refreshTokenRef.current += 1;
    if (refreshSafetyTimerRef.current) {
      clearTimeout(refreshSafetyTimerRef.current);
      refreshSafetyTimerRef.current = null;
    }
    isRefreshingRef.current = false;
    if (isMountedRef.current) {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      if (avatarResetTimeoutRef.current) clearTimeout(avatarResetTimeoutRef.current);
      if (refreshSafetyTimerRef.current) clearTimeout(refreshSafetyTimerRef.current);
    };
  }, []);

  // Safe rapid-tap guarded navigation
  const safeNavigateTo = useCallback(
    (routeName: keyof RootStackParamList, params?: any) => {
      const now = Date.now();
      if (now - lastNavTapRef.current < 450) return;
      lastNavTapRef.current = now;
      navigation.navigate(routeName as any, params);
    },
    [navigation]
  );

  const [remoteEarlyBadgeLive, setRemoteEarlyBadgeLive] = useState<boolean>(
    () => Boolean(getCachedRemoteConfig()?.isEarlyBadgeLive)
  );

  // Sync Firebase Remote Config flag cleanly when Profile is focused
  useEffect(() => {
    if (!isFocused) return;
    let active = true;
    syncRemoteConfig().then((rc) => {
      if (active && rc) {
        setRemoteEarlyBadgeLive(rc.isEarlyBadgeLive);
      }
    });
    return () => {
      active = false;
    };
  }, [isFocused]);

  // Early badge unlock trigger: strictly controlled by Remote Config / Backend live flag
  useEffect(() => {
    const isBadgeLive = Boolean(user?.isEarlyBadgeLive || remoteEarlyBadgeLive);
    if (user?.isEarlyReader && !user?.hasClaimedEarlyBadge && isBadgeLive) {
      setShowEarlyUnlockModal(true);
    }
  }, [user?.isEarlyReader, user?.hasClaimedEarlyBadge, user?.isEarlyBadgeLive, remoteEarlyBadgeLive]);

  const handleClaimEarlyBadge = useCallback(async () => {
    if (claimingEarlyBadge) return;
    setClaimingEarlyBadge(true);
    try {
      await api.post("/badge/claim-early");
      if (!isMountedRef.current) return;
      updateUser?.({ hasClaimedEarlyBadge: true } as any);
      setShowEarlyUnlockModal(false);
      showToast({ title: "Early Reader Badge Unlocked!" });
    } catch {
      if (isMountedRef.current) {
        showToast({ title: "Couldn't claim badge right now. Please try again." });
      }
    } finally {
      if (isMountedRef.current) setClaimingEarlyBadge(false);
    }
  }, [claimingEarlyBadge, updateUser, showToast]);

  const previewScale = useRef(new Animated.Value(0.88)).current;
  const previewOpacity = useRef(new Animated.Value(0)).current;
  const lastFocusRefresh = useRef(0);

  const joinedSeriesId = useMemo(
    () => normalizeSeriesId(user?.joinedSeries as JoinedSeriesRef),
    [user?.joinedSeries]
  );

  /* ---------------- SWR: joined series + Q&A progress ---------------- */
  const seriesQuery = useQuery<ISeries | null>(
    joinedSeriesId ? `series:${joinedSeriesId}` : null,
    async () => {
      if (!joinedSeriesId) return null;
      const res = await api.get(`/series/${joinedSeriesId}`, {
        timeout: 15000,
      });
      return (res.data?.data?.data ?? res.data?.data ?? null) as ISeries | null;
    },
    {
      staleTime: 60_000,
      enabled: Boolean(joinedSeriesId && isConnected),
    }
  );

  const seriesData = seriesQuery.data ?? null;
  const seriesChapterIds = useMemo(() => {
    const ids = new Set<string>();
    (seriesData?.chapters || []).forEach((item: any) => {
      if (item?.contentModel === "Chapter" || item?.content) {
        const id = item?.content?._id || item?.content?.id || item?.content || item?._id;
        if (id) ids.add(String(id));
      }
    });
    return ids;
  }, [seriesData?.chapters]);

  const totalChapters = seriesChapterIds.size;
  const progressPercent =
    totalChapters > 0
      ? Math.min(100, Math.round((completeChapters / totalChapters) * 100))
      : 0;

  // Strict Q&A completion progress (100% consistent with SeriesOverview & Home)
  const syncSeriesProgress = useCallback(async () => {
    const userId = user?._id || user?.userId || "guest";
    if (!seriesData || seriesChapterIds.size === 0) {
      if (isMountedRef.current) setCompleteChapters(0);
      return;
    }

    try {
      const storageKey = `${COMPLETED_QNA_KEY_PREFIX}${userId}`;
      const raw = await AsyncStorage.getItem(storageKey);
      if (!isMountedRef.current) return;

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
      if (isMountedRef.current) {
        setCompleteChapters(
          getCompletedSeriesChapterCount(seriesData, [], user?.questionsAttempted)
        );
      }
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

  /* ---------------- Focus / foreground revalidation ---------------- */
  const refreshSeries = seriesQuery.refresh;
  const revalidate = useCallback(() => {
    lastFocusRefresh.current = Date.now();
    Promise.resolve(refreshStreak?.()).catch(() => {});
    Promise.resolve(refreshSeries?.()).catch(() => {});
    Promise.resolve(reload?.()).catch(() => {});
  }, [reload, refreshSeries, refreshStreak]);

  useFocusEffect(
    useCallback(() => {
      syncSeriesProgress();
      if (Date.now() - lastFocusRefresh.current > 30_000) {
        revalidate();
      }
      // Critical Android fix: immediately dismiss RefreshControl on tab blur
      // so native SwipeRefreshLayout never freezes stuck across tab switches.
      return () => {
        stopRefreshSpinner();
      };
    }, [revalidate, syncSeriesProgress, stopRefreshSpinner])
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      setIsAppActive(active);
      if (!active) {
        stopRefreshSpinner();
      } else if (Date.now() - lastFocusRefresh.current > 60_000) {
        revalidate();
      }
    });
    return () => sub.remove();
  }, [revalidate, stopRefreshSpinner]);

  /**
   * Industry-standard bounded pull-to-refresh:
   * - Never hangs for 10-15s or gets stuck: hard-capped at MAX_REFRESH_SPINNER_MS (3.5s).
   * - Background fetches can finish silently without locking the UI spinner.
   */
  const onRefresh = useCallback(async () => {
    if (isRefreshingRef.current) return;
    if (uploadingPhoto) {
      stopRefreshSpinner();
      return;
    }
    if (!isConnected) {
      stopRefreshSpinner();
      showToast({ title: "You're offline. Showing saved data." });
      return;
    }

    isRefreshingRef.current = true;
    setRefreshing(true);
    const currentToken = ++refreshTokenRef.current;

    const timeoutPromise = new Promise<void>((resolve) => {
      if (refreshSafetyTimerRef.current) {
        clearTimeout(refreshSafetyTimerRef.current);
      }
      refreshSafetyTimerRef.current = setTimeout(resolve, MAX_REFRESH_SPINNER_MS);
    });

    const refreshWork = Promise.allSettled([
      Promise.resolve(reload?.()).catch(() => {}),
      Promise.resolve(refreshSeries?.()).catch(() => {}),
      Promise.resolve(refreshStreak?.()).catch(() => {}),
      syncSeriesProgress(),
    ]);

    try {
      await Promise.race([refreshWork, timeoutPromise]);
    } finally {
      if (refreshTokenRef.current === currentToken) {
        if (refreshSafetyTimerRef.current) {
          clearTimeout(refreshSafetyTimerRef.current);
          refreshSafetyTimerRef.current = null;
        }
        isRefreshingRef.current = false;
        if (isMountedRef.current) {
          setRefreshing(false);
          lastFocusRefresh.current = Date.now();
        }
      }
    }
  }, [
    isConnected,
    uploadingPhoto,
    reload,
    refreshSeries,
    refreshStreak,
    syncSeriesProgress,
    showToast,
    stopRefreshSpinner,
  ]);

  /* ---------------- Avatar ---------------- */
  const avatarSource = avatarOverride || avatarUri(user, "md");

  const openAvatarPreview = useCallback(() => {
    setAvatarPreviewVisible(true);
    previewScale.setValue(0.88);
    previewOpacity.setValue(0);
    Animated.parallel([
      Animated.timing(previewScale, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(previewOpacity, {
        toValue: 1,
        duration: 190,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [previewScale, previewOpacity]);

  const closeAvatarPreview = useCallback(() => {
    Animated.parallel([
      Animated.timing(previewScale, {
        toValue: 0.9,
        duration: 160,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(previewOpacity, {
        toValue: 0,
        duration: 160,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      if (isMountedRef.current) setAvatarPreviewVisible(false);
    });
  }, [previewScale, previewOpacity]);

  const changePhoto = useCallback(async () => {
    setPhotoMenuVisible(false);
    if (uploadingPhoto) return;

    if (!isConnected) {
      showToast({ title: "Please connect to the Internet to change your photo." });
      return;
    }

    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        if (!permission.canAskAgain) {
          Alert.alert(
            "Photo permission needed",
            "Readapt needs access to your photos to update your profile picture.",
            [
              { text: "Not now", style: "cancel" },
              {
                text: "Open settings",
                onPress: () => Linking.openSettings().catch(() => {}),
              },
            ]
          );
        } else {
          showToast({ title: "Photo library permission is required." });
        }
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images" as any],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
        exif: false,
        selectionLimit: 1,
      });

      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];

      await validateImageAsset(asset);

      setUploadingPhoto(true);
      setUploadProgress(0.08);
      setAvatarOverride(asset.uri);

      const { variants, previewUri } = await createAvatarVariants(asset);
      if (!isMountedRef.current) return;
      const mdUri = variants.find((v) => v.key === "md")?.uri || previewUri;
      const smUri = variants.find((v) => v.key === "sm")?.uri || mdUri;
      setAvatarOverride(previewUri);
      updateUser?.({ image: previewUri, imageMd: mdUri, imageSm: smUri } as any);
      setUploadProgress(0.32);

      await enqueueAvatarUploadJob({
        userId: String(user?._id || ""),
        variants,
      });

      let lastReportedRatio = 0.32;
      const queueRes = await processPendingAvatarUpload({
        currentUserId: user?._id || "",
        allowImmediateBackoff: true,
        onProgress: (ratio) => {
          const next = 0.32 + ratio * 0.63;
          if (next - lastReportedRatio >= 0.04 || ratio >= 1) {
            lastReportedRatio = next;
            if (isMountedRef.current) {
              setUploadProgress((prev) => Math.max(prev, next));
            }
          }
        },
      });

      if (queueRes.status !== "synced") {
        if (isMountedRef.current) {
          setUploadProgress(1);
        }
        showToast({ title: "Photo saved locally — will sync when online" });
        return;
      }

      const uploaded = queueRes.result;
      if (isMountedRef.current) {
        setUploadProgress(1);
      }

      const nextUrls = [
        uploaded.user?.imageMd,
        uploaded.user?.image,
        uploaded.urls?.imageMd,
        uploaded.urls?.image,
      ].filter((u): u is string => typeof u === "string" && u.length > 0);

      // Always update global DataContext even if user navigated away from Profile tab mid-upload
      if (uploaded.user) {
        updateUser?.(uploaded.user);
      } else if (uploaded.urls) {
        updateUser?.(uploaded.urls as any);
      } else {
        updateUser?.({ image: previewUri, imageMd: previewUri, imageSm: previewUri } as any);
      }

      showToast({ title: "Profile photo updated" });

      if (avatarResetTimeoutRef.current) clearTimeout(avatarResetTimeoutRef.current);
      // Warm ExpoImage cache with the new CDN URL before dropping local previewUri
      if (nextUrls.length > 0) {
        prefetchImages(nextUrls)
          .catch(() => {})
          .finally(() => {
            if (isMountedRef.current) setAvatarOverride(null);
          });
      } else if (isMountedRef.current) {
        avatarResetTimeoutRef.current = setTimeout(() => {
          if (isMountedRef.current) setAvatarOverride(null);
        }, 900);
      }
    } catch (error: any) {
      if (isMountedRef.current) setAvatarOverride(null);
      if (error instanceof ImageValidationError) {
        showToast({ title: error.message });
      } else if (error?.response?.status === 401) {
        showToast({ title: "Your session expired. Please log in again." });
      } else {
        showToast({
          title:
            error?.response?.data?.message ||
            error?.message ||
            "Could not update your photo. Please try again.",
        });
      }
    } finally {
      if (isMountedRef.current) {
        setUploadingPhoto(false);
        setUploadProgress(0);
      }
    }
  }, [isConnected, showToast, updateUser, uploadingPhoto]);

  /* ---------------- Derived profile bits ---------------- */
  const referralCode = useMemo(() => {
    if (
      user?.referralCode &&
      typeof user.referralCode === "string" &&
      user.referralCode.trim()
    ) {
      return user.referralCode.toUpperCase().trim();
    }
    const cleanId = (user?.userId || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (cleanId.length >= 5 && cleanId.length <= 12) return cleanId;
    const cleanName = (user?.name || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (cleanName.length >= 5 && cleanName.length <= 12) return cleanName;
    return cleanId || cleanName || "READAPT";
  }, [user?.referralCode, user?.userId, user?.name]);

  const copyReferral = useCallback(async () => {
    const success = await copyText(referralCode);
    if (success) {
      setCopied(true);
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = setTimeout(() => {
        if (isMountedRef.current) setCopied(false);
      }, 2000);
      showToast({ title: "Referral code copied" });
      return;
    }
    try {
      await Share.share({ message: referralCode });
    } catch {
      showToast({ title: "Couldn't copy the code" });
    }
  }, [referralCode, showToast]);

  const shareReferral = useCallback(async () => {
    if (isSharingRef.current) return;
    isSharingRef.current = true;
    try {
      await Share.share({
        message: getReferralShareMessage(referralCode),
      });
    } catch {
    } finally {
      setTimeout(() => {
        isSharingRef.current = false;
      }, 300);
    }
  }, [referralCode]);

  const handleLogout = useCallback(async () => {
    if (isLoggingOutRef.current) return;
    isLoggingOutRef.current = true;
    setShowLogoutSheet(false);
    try {
      if (logout) await logout();
    } catch {
    } finally {
      isLoggingOutRef.current = false;
    }
    navigation.reset({ index: 0, routes: [{ name: "Login" }] });
  }, [logout, navigation]);

  const openSeries = useCallback(() => {
    if (joinedSeriesId) {
      safeNavigateTo("SeriesOverview", { seriesId: joinedSeriesId });
    } else {
      safeNavigateTo("AllSeries");
    }
  }, [joinedSeriesId, safeNavigateTo]);

  const openSettings = useCallback(() => safeNavigateTo("Settings"), [safeNavigateTo]);
  const openDailyRewards = useCallback(
    () => safeNavigateTo("DailyRewards"),
    [safeNavigateTo]
  );
  const openReferDashboard = useCallback(
    () => safeNavigateTo("ReferAndEarn"),
    [safeNavigateTo]
  );
  const openRecentReads = useCallback(
    () => safeNavigateTo("RecentReads"),
    [safeNavigateTo]
  );

  const handleGoToDailyRewardsFromSheet = useCallback(() => {
    setShowStreakInfo(false);
    safeNavigateTo("DailyRewards");
  }, [safeNavigateTo]);

  const handleShareFromSheet = useCallback(() => {
    setShowReferInfo(false);
    shareReferral();
  }, [shareReferral]);

  const handleOpenReferDashboardFromSheet = useCallback(() => {
    setShowReferInfo(false);
    safeNavigateTo("ReferAndEarn");
  }, [safeNavigateTo]);

  /* ---------------- Render states ---------------- */
  if (!user) {
    if (loadingUser) {
      return (
        <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            overScrollMode="never"
            contentContainerStyle={styles.scrollContent}
          >
            <ProfileSkeleton />
          </ScrollView>
        </View>
      );
    }

    return (
      <View style={[styles.container, styles.centered, { paddingTop: insets.top }]}>
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle}>
            {isConnected ? "We couldn't load your profile" : "You're offline"}
          </Text>
          <Text style={styles.errorText}>
            {isConnected
              ? "Check your connection and try again. Your saved data is safe."
              : "Connect to the internet to load your profile. Your saved data is safe."}
          </Text>
          <Pressable
            style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.8 }]}
            onPress={() => {
              reload?.().catch(() => {});
            }}
          >
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const isBusy = uploadingPhoto;

  const hasAmbientAvatar = isRenderableUrl(avatarSource);

  return (
    <View style={[styles.container, { paddingTop: insets.top + 6 }]}>
      {/* Ambient Top Backdrop (Instant from avatar memory-disk cache; falls back to teal glow) */}
      {hasAmbientAvatar ? (
        <View pointerEvents="none" style={styles.ambientBackdropWrap}>
          <CachedImage
            uri={avatarSource}
            style={styles.ambientBackdropImage}
            blurRadius={Platform.OS === "ios" ? 36 : 24}
            priority="high"
            transition={0}
            showInitial={false}
            placeholder={<View />}
          />
          <LinearGradient
            colors={[
              "rgba(7, 11, 13, 0.32)",
              "rgba(7, 11, 13, 0.76)",
              SURFACE_BG,
            ]}
            locations={[0, 0.56, 1]}
            style={StyleSheet.absoluteFillObject}
          />
        </View>
      ) : (
        <LinearGradient
          colors={["rgba(0, 210, 180, 0.14)", "rgba(7, 11, 13, 0)"]}
          locations={[0, 0.45]}
          style={styles.ambientTopGlow}
          pointerEvents="none"
        />
      )}

      <ScrollView
        showsVerticalScrollIndicator={false}
        overScrollMode="never"
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: 100 + insets.bottom },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={ACCENT}
            colors={[ACCENT]}
            progressBackgroundColor={SURFACE_CARD}
          />
        }
      >
        {/* Identity */}
        <View style={styles.identityRow}>
          <View style={styles.avatarBlock}>
            <Pressable
              onPress={() => setPhotoMenuVisible(true)}
              onLongPress={openAvatarPreview}
              delayLongPress={350}
              disabled={isBusy}
              style={({ pressed }) => [styles.avatarPress, pressed && { opacity: 0.9 }]}
            >
              <View style={styles.avatarRing}>
                <CachedImage
                  uri={avatarSource}
                  label={user?.name}
                  style={styles.avatarImage}
                  letterSize={40}
                  transition={0}
                  priority="high"
                />
                {isBusy ? (
                  <View style={styles.avatarBusy}>
                    <CircularProgress progress={uploadProgress} />
                  </View>
                ) : null}
              </View>
            </Pressable>

            {user?.isEarlyReader && user?.hasClaimedEarlyBadge ? (
              <EarlyBadgeWithGlow
                onPress={() => setShowEarlyBadgeInfo(true)}
                active={isFocused && isAppActive}
              />
            ) : null}
          </View>

          <View style={styles.identityText}>
            <View style={styles.nameRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.userName} numberOfLines={1}>
                  {user?.name || "Readapt User"}
                </Text>
                <Text style={styles.userHandle} numberOfLines={1}>
                  @{user?.userId || "readapt_user"}
                </Text>
              </View>
              <Pressable
                style={({ pressed }) => [
                  styles.settingsBtn,
                  pressed && { opacity: 0.7 },
                ]}
                onPress={openSettings}
                hitSlop={8}
              >
                <SettingsGearIcon />
              </Pressable>
            </View>

            <View style={styles.badgesRow}>
              <View style={styles.metaPill}>
                <GlobeIcon />
                <Text style={styles.metaPillText}>
                  {user?.visibility === "Private" ? "Private" : "Public"}
                </Text>
              </View>
            </View>
          </View>
        </View>

        {!isConnected ? (
          <Pressable style={styles.offlineBar} onPress={onRefresh}>
            <View style={styles.offlineDot} />
            <Text style={styles.offlineText}>
              Offline — showing your saved profile
            </Text>
            <Text style={styles.offlineAction}>Retry</Text>
          </Pressable>
        ) : null}

        {/* Bio */}
        <View style={styles.bioWrap}>
          {user?.profession ? (
            <Text style={styles.professionText}>{user.profession}</Text>
          ) : null}
          {user?.bio ? (
            <Text style={styles.bioText}>{user.bio}</Text>
          ) : (
            <Text style={styles.bioPlaceholder}>
              Add a short bio so readers know you
            </Text>
          )}
          {Array.isArray(user?.interests) && user.interests.length > 0 ? (
            <View style={styles.interestsWrap}>
              {user.interests.slice(0, 6).map((topic: string) => (
                <View key={topic} style={styles.interestChip}>
                  <Text style={styles.interestChipText}>{topic}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {/* Learning Journey Card */}
        <Pressable
          onPress={openSeries}
          style={({ pressed }) => [styles.journeyCard, pressed && styles.cardPressed]}
        >
          <View style={styles.journeyTop}>
            <View style={styles.journeyBody}>
              <Text style={styles.journeyKicker}>YOUR LEARNING JOURNEY</Text>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {seriesData?.title || "Start your learning journey"}
              </Text>
              {joinedSeriesId && seriesQuery.isLoading && !seriesData ? (
                <View style={styles.inlineSkeletonRow}>
                  <View style={styles.inlineSkeletonBar} />
                </View>
              ) : joinedSeriesId && seriesData ? (
                <Text style={styles.cardMeta}>
                  {completeChapters} of {totalChapters} completed •{" "}
                  <Text style={styles.cardMetaAccent}>{progressPercent}%</Text>
                </Text>
              ) : joinedSeriesId ? (
                <Text style={styles.cardMeta}>Tap to open your series</Text>
              ) : (
                <Text style={styles.cardMeta}>
                  Join a series to track your progress
                </Text>
              )}

              {joinedSeriesId && seriesData ? (
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${progressPercent}%` as `${number}%` },
                    ]}
                  />
                </View>
              ) : null}
            </View>
            <ChevronRight color="rgba(255,255,255,0.65)" />
          </View>
        </Pressable>

        {/* Resume Tier 2 Profile Polish Banner */}
        <CompleteProfileCard user={user} compact />

        {/* Streak */}
        <Pressable
          onPress={() => setPreviewStreakActive((prev) => !prev)}
          onLongPress={() => setShowStreakInfo(true)}
          delayLongPress={400}
          style={({ pressed }) => [
            styles.streakCard,
            !isStreakActive && styles.streakCardInactive,
            pressed && styles.cardPressed,
          ]}
        >
          <View
            style={[
              styles.streakIconWrap,
              !isStreakActive && styles.streakIconWrapInactive,
            ]}
          >
            <StreakFlame active={isStreakActive} />
          </View>
          <View style={styles.streakBody}>
            <View style={styles.streakHeaderRow}>
              <Text
                style={[
                  styles.streakLabel,
                  !isStreakActive && styles.streakLabelInactive,
                ]}
              >
                CURRENT STREAK
              </Text>
              <InfoQuestionIcon
                onPress={() => setShowStreakInfo(true)}
                size={13}
                color={
                  isStreakActive
                    ? "rgba(255,255,255,0.7)"
                    : "rgba(148,163,184,0.65)"
                }
              />
            </View>
            <View style={styles.streakNumbers}>
              <Text
                style={[
                  styles.streakNumber,
                  !isStreakActive && styles.streakNumberInactive,
                ]}
              >
                {displayStreak}
              </Text>
              <Text
                style={[
                  styles.streakDays,
                  !isStreakActive && styles.streakDaysInactive,
                ]}
              >
                Days
              </Text>
            </View>
          </View>
          <ChevronRight
            color={
              isStreakActive
                ? "rgba(255,255,255,0.75)"
                : "rgba(148,163,184,0.55)"
            }
          />
        </Pressable>

        {/* Refer & Earn Card */}
        <Pressable
          onPress={openReferDashboard}
          onLongPress={() => {
            setShowReferInfo(true);
          }}
          delayLongPress={400}
          style={({ pressed }) => [styles.referCard, pressed && styles.cardPressed]}
        >
          <View style={styles.referTop}>
            <View style={styles.referIcon}>
              <GiftBoxIcon size={21} color={ACCENT} />
            </View>
            <View style={styles.referBody}>
              <View style={styles.referTitleRow}>
                <Text style={styles.cardTitle}>Refer &amp; Earn</Text>
                <InfoQuestionIcon
                  onPress={() => setShowReferInfo(true)}
                  size={14}
                  color="rgba(255,255,255,0.65)"
                />
              </View>
              <Text style={styles.cardMeta}>
                Share your code with friends and earn rewards.
              </Text>
            </View>
            <View style={styles.referActions}>
              <AnimatedCircleCopyButton copied={copied} onPress={copyReferral} />
              <TouchableOpacity
                style={styles.circleShareBtn}
                activeOpacity={0.8}
                onPress={shareReferral}
                hitSlop={6}
                accessibilityLabel="Share referral code"
              >
                <ShareNodesIcon color="#090c14" size={15} />
              </TouchableOpacity>
            </View>
          </View>

          <Pressable onPress={copyReferral} style={styles.referCodeBox}>
            <Text style={styles.referCodeLabel}>YOUR REFERRAL CODE</Text>
            <Text style={styles.referCode} selectable>
              {referralCode}
            </Text>
          </Pressable>
        </Pressable>

        {/* Quick Navigation Rows */}
        <View style={styles.actionsWrap}>
          <ActionRow
            icon={<ActivityBarsIcon />}
            label="My Activity"
            onPress={openRecentReads}
          />
          <ActionRow
            icon={<GiftBoxIcon size={20} color={ACCENT} />}
            label="Refer & Win"
            onPress={openReferDashboard}
          />
        </View>

        {/* Log out */}
        <Pressable
          style={({ pressed }) => [
            styles.logoutBtn,
            pressed && { opacity: 0.82 },
          ]}
          onPress={() => setShowLogoutSheet(true)}
        >
          <LogoutIcon />
          <Text style={styles.logoutText}>Log Out</Text>
        </Pressable>

        <Text style={styles.footer}>© 2026 Readapt • Version {APP_VERSION}</Text>
      </ScrollView>

      {/* Photo preview (Lazy mounted) */}
      {avatarPreviewVisible && (
        <Modal
          visible={avatarPreviewVisible}
          transparent
          animationType="none"
          statusBarTranslucent
          navigationBarTranslucent
          onRequestClose={closeAvatarPreview}
        >
          <TouchableOpacity
            style={styles.previewOverlay}
            activeOpacity={1}
            onPress={closeAvatarPreview}
          >
            <Animated.View
              style={[
                styles.previewWrap,
                { transform: [{ scale: previewScale }], opacity: previewOpacity },
              ]}
            >
              <CachedImage
                uri={avatarUri(user, "lg")}
                label={user?.name}
                style={styles.previewImage}
                letterSize={90}
              />
            </Animated.View>
            <Text style={styles.previewHint}>Tap anywhere to close</Text>
          </TouchableOpacity>
        </Modal>
      )}

      {/* Photo actions */}
      <UpgradeSheet
        visible={photoMenuVisible}
        onClose={() => setPhotoMenuVisible(false)}
        title="Profile photo"
      >
        {photoMenuVisible ? (
          <View style={styles.sheetBody}>
            <TouchableOpacity
              style={styles.sheetPrimary}
              activeOpacity={0.85}
              onPress={changePhoto}
            >
              <Text style={styles.sheetPrimaryText}>Change photo</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.sheetSecondary}
              activeOpacity={0.85}
              onPress={() => {
                setPhotoMenuVisible(false);
                openAvatarPreview();
              }}
            >
              <Text style={styles.sheetSecondaryText}>View photo</Text>
            </TouchableOpacity>
            <Text style={styles.sheetHint}>JPG, PNG, WebP or HEIC · max 10 MB</Text>
          </View>
        ) : null}
      </UpgradeSheet>

      {/* Streak help (Lazy content) */}
      <UpgradeSheet
        visible={showStreakInfo}
        onClose={() => setShowStreakInfo(false)}
        title="How Streak Works"
      >
        {showStreakInfo ? (
          <StreakInfoContent
            streak={streak}
            onGoToDailyRewards={handleGoToDailyRewardsFromSheet}
          />
        ) : null}
      </UpgradeSheet>

      {/* Refer & Earn info sheet (Lazy content) */}
      <UpgradeSheet
        visible={showReferInfo}
        onClose={() => setShowReferInfo(false)}
        title="How Refer & Earn Works"
      >
        {showReferInfo ? (
          <ReferInfoContent
            referralCode={referralCode}
            copied={copied}
            onCopy={copyReferral}
            onShare={handleShareFromSheet}
            onOpenDashboard={handleOpenReferDashboardFromSheet}
          />
        ) : null}
      </UpgradeSheet>

      {/* Early badge info sheet (Lazy content) */}
      <UpgradeSheet
        visible={showEarlyBadgeInfo}
        onClose={() => setShowEarlyBadgeInfo(false)}
        title=""
      >
        {showEarlyBadgeInfo ? <EarlyBadgeInfoContent /> : null}
      </UpgradeSheet>

      {/* Early badge unlock celebration modal */}
      <EarlyBadgeUnlockModal
        visible={showEarlyUnlockModal}
        onClaim={handleClaimEarlyBadge}
        loading={claimingEarlyBadge}
      />

      {/* Logout confirm */}
      <UpgradeSheet
        visible={showLogoutSheet}
        onClose={() => setShowLogoutSheet(false)}
        title="Are you sure you want to log out?"
      >
        {showLogoutSheet ? (
          <View style={styles.sheetBody}>
            <View style={styles.sheetRow}>
              <TouchableOpacity
                style={[styles.sheetBtn, styles.sheetCancel]}
                activeOpacity={0.85}
                onPress={() => setShowLogoutSheet(false)}
              >
                <Text style={styles.sheetBtnText}>Stay</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sheetBtn, styles.sheetDanger]}
                activeOpacity={0.85}
                onPress={handleLogout}
              >
                <Text style={styles.sheetBtnText}>Log Out</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
      </UpgradeSheet>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: SURFACE_BG },
  ambientTopGlow: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 260,
  },
  ambientBackdropWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 300,
    overflow: "hidden",
  },
  ambientBackdropImage: {
    width: "100%",
    height: "100%",
    opacity: 0.46,
    transform: [{ scale: 1.15 }],
  },
  centered: { alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  scrollContent: { paddingBottom: 110 },

  identityRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: GUTTER,
    paddingTop: 10,
    paddingBottom: 4,
  },
  avatarBlock: {
    width: 106,
    height: 112,
    alignItems: "center",
    justifyContent: "flex-start",
  },
  avatarPress: { borderRadius: 56 },
  avatarRing: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 2,
    borderColor: ACCENT,
    padding: 2,
    backgroundColor: SURFACE_CARD,
    marginTop: 2,
  },
  avatarImage: { width: "100%", height: "100%", borderRadius: 46 },
  avatarBusy: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(9, 11, 16, 0.68)",
    borderRadius: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  progressRing: { width: 46, height: 46, alignItems: "center", justifyContent: "center" },
  progressRingCenter: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },
  progressRingText: { color: "#ffffff", fontSize: 10, fontWeight: "800" },

  identityText: { flex: 1, marginLeft: 14 },
  nameRow: { flexDirection: "row", alignItems: "flex-start" },
  userName: {
    color: "#ffffff",
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  userHandle: {
    color: "#94a3b8",
    fontSize: 13.5,
    fontWeight: "500",
    marginTop: 2,
  },
  settingsBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
  },
  badgesRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    flexWrap: "wrap",
    gap: 8,
  },
  metaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(0, 210, 180, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.25)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  metaPillText: { color: "#7de9d8", fontSize: 11.5, fontWeight: "700" },

  offlineBar: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: GUTTER,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: "rgba(245, 158, 11, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.28)",
  },
  offlineDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: AMBER,
    marginRight: 8,
  },
  offlineText: { flex: 1, color: "#fcd34d", fontSize: 12, fontWeight: "600" },
  offlineAction: { color: AMBER, fontSize: 12, fontWeight: "800" },

  professionText: {
    color: "#94a3b8",
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.15,
    marginBottom: 4,
  },
  bioWrap: { paddingHorizontal: GUTTER, marginTop: 14, marginBottom: 18 },
  bioText: { color: "#e2e8f0", fontSize: 14, lineHeight: 21 },
  bioPlaceholder: { color: "#64748b", fontSize: 13.5 },
  interestsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  interestChip: {
    backgroundColor: "rgba(56, 189, 248, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(56, 189, 248, 0.25)",
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 4,
  },
  interestChipText: { color: "#7dd3fc", fontSize: 11.5, fontWeight: "600" },

  // Journey Card
  journeyCard: {
    marginHorizontal: GUTTER,
    marginBottom: 14,
    borderRadius: 16,
    padding: 16,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  journeyTop: { flexDirection: "row", alignItems: "center" },
  journeyBody: { flex: 1, marginRight: 10 },
  journeyKicker: {
    color: ACCENT,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1,
    marginBottom: 4,
  },
  badgeContainer: {
    position: "absolute",
    bottom: -2,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
  },
  goldenSpark: {
    position: "absolute",
    borderRadius: 999,
    backgroundColor: "#fde047",
  },
  earlyBadgeImage: {
    width: 103,
    height: 30,
    resizeMode: "contain",
  },
  inlineSkeletonRow: { height: 13, marginTop: 8, justifyContent: "center" },
  inlineSkeletonBar: {
    width: "55%",
    height: 11,
    borderRadius: 6,
    backgroundColor: SURFACE_SUBTLE,
  },

  cardTitle: {
    color: "#ffffff",
    fontSize: 15.5,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  cardMeta: {
    color: "#94a3b8",
    fontSize: 12.5,
    marginTop: 4,
    fontWeight: "500",
  },
  cardMetaAccent: { color: ACCENT, fontWeight: "700" },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    marginTop: 12,
    overflow: "hidden",
  },
  progressFill: { height: "100%", borderRadius: 3, backgroundColor: ACCENT },

  // Streak Card
  streakCard: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: GUTTER,
    marginBottom: 16,
    borderRadius: 16,
    padding: 16,
    backgroundColor: "rgba(120,63,4,0.18)",
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.45)",
  },
  streakCardInactive: {
    backgroundColor: "rgba(148,163,184,0.07)",
    borderColor: "rgba(148,163,184,0.22)",
  },
  streakIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(245,158,11,0.12)",
    marginRight: 14,
  },
  streakIconWrapInactive: {
    backgroundColor: "rgba(148,163,184,0.1)",
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.18)",
  },
  streakFlameStack: {
    width: 59,
    height: 59,
    alignItems: "center",
    justifyContent: "center",
  },
  streakFlameLayer: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  streakFlameImage: {
    width: 59,
    height: 59,
    transform: [{ scale: 1.20 }],
  },
  streakBody: { flex: 1 },
  streakHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  streakLabel: {
    color: AMBER,
    fontSize: 10.5,
    fontWeight: "800",
    letterSpacing: 1.2,
  },
  streakLabelInactive: {
    color: "#94a3b8",
  },
  streakNumbers: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
    marginTop: 2,
  },
  streakNumber: {
    color: "#c0c0c0",
    fontSize: 38,
    fontWeight: "800",
    fontStyle: "italic",
    letterSpacing: -1,
  },
  streakNumberInactive: {
    color: "#7c8798",
  },
  streakDays: {
    color: "rgba(203,213,225,0.75)",
    fontSize: 20,
    fontWeight: "700",
  },
  streakDaysInactive: {
    color: "rgba(148,163,184,0.58)",
  },
  // Refer & Earn Card
  referCard: {
    marginHorizontal: GUTTER,
    marginBottom: 14,
    borderRadius: 16,
    padding: 16,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  referTop: { flexDirection: "row", alignItems: "center" },
  referIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.25)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  referBody: { flex: 1, marginRight: 8 },
  referTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  referActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  circleActionPressable: { borderRadius: 999 },
  circleActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  circleIconWrap: { alignItems: "center", justifyContent: "center" },
  circleIconWrapAbsolute: { position: "absolute" },
  circleShareBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: ACCENT,
    alignItems: "center",
    justifyContent: "center",
  },
  referCodeBox: {
    marginTop: 14,
    borderRadius: 12,
    backgroundColor: SURFACE_INSET,
    borderWidth: 1,
    borderColor: BORDER_HAIRLINE,
    paddingVertical: 10,
    alignItems: "center",
  },
  referCodeLabel: {
    color: "#94a3b8",
    fontSize: 9.5,
    fontWeight: "800",
    letterSpacing: 1.3,
  },
  referCode: {
    color: "#ffffff",
    fontSize: 20,
    fontWeight: "800",
    letterSpacing: 1.6,
    marginTop: 3,
  },

  actionsWrap: { marginHorizontal: GUTTER, marginTop: 2, gap: 10 },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 58,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 14,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  actionRowPressed: { backgroundColor: "#191f2e" },
  actionIcon: { width: 26, alignItems: "flex-start" },
  actionLabel: {
    flex: 1,
    color: "#f1f5f9",
    fontSize: 15,
    fontWeight: "600",
    marginLeft: 10,
  },

  logoutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    marginHorizontal: GUTTER,
    marginTop: 20,
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: "rgba(239, 68, 68, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.35)",
  },
  logoutText: { color: "#f87171", fontSize: 15, fontWeight: "700" },
  footer: {
    color: "#64748b",
    fontSize: 11,
    textAlign: "center",
    marginTop: 18,
    fontWeight: "500",
  },

  /* Refer & Earn Sheet Styles */
  referSheetScroll: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 28,
  },
  referSheetHero: { alignItems: "center", marginBottom: 14 },
  referHeroPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.28)",
    marginBottom: 8,
  },
  referHeroPillText: {
    color: ACCENT,
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
  referHeroSub: {
    color: "#94a3b8",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
    paddingHorizontal: 12,
  },
  referSheetCodeCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 14,
  },
  referSheetCodeLeft: { flex: 1 },
  referSheetCodeTag: {
    color: "#94a3b8",
    fontSize: 9.5,
    fontWeight: "800",
    letterSpacing: 1.2,
  },
  referSheetCodeText: {
    color: "#ffffff",
    fontSize: 18,
    fontWeight: "800",
    letterSpacing: 1.5,
    marginTop: 2,
  },
  referSheetCopyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(0, 210, 180, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.32)",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  referSheetCopyText: { color: ACCENT, fontSize: 12.5, fontWeight: "700" },
  referStepsWrap: { gap: 10, marginBottom: 16 },
  referStepCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 14,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_HAIRLINE,
  },
  referStepIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  referStepBody: { flex: 1 },
  referStepHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 2,
  },
  referStepTag: { fontSize: 10, fontWeight: "800", letterSpacing: 0.8 },
  referStepTitle: { color: "#ffffff", fontSize: 13.5, fontWeight: "700" },
  referStepDesc: { color: "#94a3b8", fontSize: 12, lineHeight: 17 },
  referPrimaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: ACCENT,
    borderRadius: 14,
    paddingVertical: 14,
    marginBottom: 8,
  },
  referPrimaryBtnText: { color: "#090c14", fontSize: 15, fontWeight: "800" },
  referSecondaryBtn: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
  },
  referSecondaryBtnText: { color: "#94a3b8", fontSize: 13, fontWeight: "600" },

  cardPressed: { opacity: 0.88 },

  previewOverlay: {
    flex: 1,
    backgroundColor: "rgba(5, 7, 12, 0.92)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  previewWrap: {
    width: PREVIEW_SIZE,
    height: PREVIEW_SIZE,
    borderRadius: PREVIEW_SIZE / 2,
    borderWidth: 2,
    borderColor: ACCENT,
    overflow: "hidden",
    backgroundColor: SURFACE_CARD,
  },
  previewImage: { width: "100%", height: "100%", borderRadius: PREVIEW_SIZE / 2 },
  previewHint: {
    color: "#94a3b8",
    fontSize: 13,
    fontWeight: "500",
    marginTop: 22,
  },

  sheetBody: { paddingHorizontal: 20, paddingTop: 6 },
  sheetPrimary: {
    backgroundColor: ACCENT,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 10,
  },
  sheetPrimaryText: { color: "#090c14", fontSize: 15, fontWeight: "800" },
  sheetSecondary: {
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 10,
  },
  sheetSecondaryText: { color: "#e2e8f0", fontSize: 15, fontWeight: "700" },
  sheetHint: {
    color: "#64748b",
    fontSize: 11.5,
    textAlign: "center",
    marginTop: 12,
  },
  sheetRow: { flexDirection: "row", gap: 12, marginTop: 14, paddingHorizontal: 4 },
  sheetBtn: { flex: 1, paddingVertical: 14, borderRadius: 12, alignItems: "center" },
  sheetCancel: {
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  sheetDanger: { backgroundColor: DANGER },
  sheetBtnText: { color: "#ffffff", fontSize: 14.5, fontWeight: "700" },

  streakSheetScroll: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 28,
  },
  streakSheetHero: { alignItems: "center", marginBottom: 16 },
  streakHeroPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.3)",
    marginBottom: 8,
  },
  streakHeroPillText: {
    color: "#fcd34d",
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
  streakHeroSub: {
    color: "#94a3b8",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
    paddingHorizontal: 12,
  },
  streakStepsWrap: { gap: 10, marginBottom: 14 },
  streakStepCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 14,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_HAIRLINE,
  },
  streakStepIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  streakStepBody: { flex: 1 },
  streakStepHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 2,
  },
  streakStepTag: { fontSize: 10, fontWeight: "800", letterSpacing: 0.8 },
  streakStepTitle: { color: "#ffffff", fontSize: 13.5, fontWeight: "700" },
  streakStepDesc: { color: "#94a3b8", fontSize: 12, lineHeight: 17 },
  milestoneBox: {
    backgroundColor: SURFACE_INSET,
    borderWidth: 1,
    borderColor: BORDER_HAIRLINE,
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
  },
  milestoneBoxTitle: {
    color: "#94a3b8",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.2,
    marginBottom: 8,
    textAlign: "center",
  },
  milestoneGrid: { flexDirection: "row", gap: 8 },
  milestonePill: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_HAIRLINE,
    position: "relative",
  },
  milestonePillActive: {
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    borderColor: "rgba(245, 158, 11, 0.35)",
  },
  milestoneDays: { color: "#94a3b8", fontSize: 13, fontWeight: "800" },
  milestoneDaysActive: { color: "#fcd34d" },
  milestoneSub: { color: "#64748b", fontSize: 10, fontWeight: "600", marginTop: 2 },
  milestoneDot: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: AMBER,
  },
  streakPrimaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: AMBER,
    borderRadius: 14,
    paddingVertical: 14,
  },
  streakPrimaryBtnText: { color: "#090c14", fontSize: 14.5, fontWeight: "800" },

  earlySheetScroll: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 28,
  },
  earlySheetHeroCard: {
    backgroundColor: SURFACE_CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.24)",
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  earlySheetBadgeImage: {
    width: 140,
    height: 41,
    resizeMode: "contain",
  },
  earlySheetTitle: {
    color: "#ffffff",
    fontSize: 21,
    fontWeight: "800",
    letterSpacing: -0.3,
    marginTop: 10,
  },
  lifetimePill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ACCENT,
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    paddingHorizontal: 12,
    paddingVertical: 3.5,
    marginTop: 8,
  },
  lifetimePillText: {
    color: ACCENT,
    fontSize: 11.5,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  earlySheetSubtitle: {
    color: "#94a3b8",
    fontSize: 13,
    textAlign: "center",
    marginTop: 10,
    lineHeight: 18,
  },
  earlySheetMiddle: { marginTop: 20, paddingHorizontal: 4 },
  earlySheetHeadline: {
    color: "#ffffff",
    fontSize: 16.5,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
  earlySheetBodyText: {
    color: "#cbd5e1",
    fontSize: 13.5,
    lineHeight: 21,
    marginTop: 8,
  },
  earlySheetDivider: {
    height: 1,
    backgroundColor: BORDER_SUBTLE,
    marginVertical: 18,
    marginHorizontal: 4,
  },
  earlySheetRows: { gap: 16, paddingHorizontal: 4 },
  earlySheetRow: { flexDirection: "row", alignItems: "flex-start" },
  earlySheetIconCol: { width: 28, alignItems: "flex-start", paddingTop: 1 },
  earlySheetTextCol: { flex: 1, marginLeft: 6 },
  earlySheetRowTitle: { color: "#ffffff", fontSize: 14.5, fontWeight: "700" },
  earlySheetRowSub: {
    color: "#94a3b8",
    fontSize: 12.5,
    lineHeight: 18,
    marginTop: 2,
  },

  errorCard: {
    width: "100%",
    backgroundColor: SURFACE_CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    padding: 22,
    alignItems: "center",
  },
  errorTitle: {
    color: "#ffffff",
    fontSize: 17,
    fontWeight: "800",
    textAlign: "center",
  },
  errorText: {
    color: "#94a3b8",
    fontSize: 13,
    lineHeight: 20,
    textAlign: "center",
    marginTop: 8,
  },
  retryBtn: {
    marginTop: 18,
    backgroundColor: ACCENT,
    borderRadius: 12,
    paddingHorizontal: 26,
    paddingVertical: 11,
  },
  retryText: { color: "#090c14", fontSize: 14, fontWeight: "800" },
});

export default ProfileScreen;