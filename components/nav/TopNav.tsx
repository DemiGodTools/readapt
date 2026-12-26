// File: components/nav/TopNav.tsx
import React, { useState, useEffect, useMemo, useCallback, memo } from "react";
import { View, Text, StyleSheet, Pressable, Platform } from "react-native";
import { BlurView } from "expo-blur";
import {
  useFonts,
  Poppins_500Medium,
  Poppins_600SemiBold,
} from "@expo-google-fonts/poppins";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useNavigation } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  cancelAnimation,
  Easing,
} from "react-native-reanimated";
import pallete from "../../lib/Colors";
import { RootStackParamList } from "./MainNavigation";
import { useUser } from "../../hooks/useUser";
import { avatarUri } from "../../lib/imageUpload";
import CachedImage from "../props/CachedImage";
import PlanPill from "./PlanPill";
import StreakBadge from "../props/StreakBadge";

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

const PRESS_TIMING = {
  duration: 110,
  easing: Easing.out(Easing.quad),
};

const TopNav = memo(() => {
  const [fontsLoaded] = useFonts({
    Poppins_500Medium,
    Poppins_600SemiBold,
  });
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavigationProp>();
  const { user } = useUser();

  const [showEarlyChip, setShowEarlyChip] = useState(false);

  const profileScale = useSharedValue(1);
  const planScale = useSharedValue(1);

  // Synchronous check on mount to avoid layout flicker
  const [isNewUser, setIsNewUser] = useState<boolean>(() => {
    if (!user) return false;
    const createdTime = user.createdAt ? new Date(user.createdAt).getTime() : 0;
    const isRecent =
      createdTime > 0 && Date.now() - createdTime < 36 * 60 * 60 * 1000;
    const hasActivity = Boolean(
      (user.recentReads && user.recentReads.length > 0) ||
        ((user as any)?.questionsAttempted &&
          (user as any).questionsAttempted.length > 0) ||
        ((user as any)?.streakData?.currentStreak &&
          (user as any).streakData.currentStreak > 0)
    );
    return isRecent && !hasActivity;
  });

  useEffect(() => {
    const activeId = user?._id || (user as any)?.userId;
    if (!activeId) return;

    let mounted = true;

    const checkUserStatus = async () => {
      try {
        const key = `readapt_first_seen_${activeId}`;
        const seen = await AsyncStorage.getItem(key);
        if (!mounted) return;

        if (!seen) {
          const createdTime = user?.createdAt
            ? new Date(user.createdAt).getTime()
            : 0;
          const isRecent =
            createdTime > 0 && Date.now() - createdTime < 48 * 60 * 60 * 1000;
          const hasActivity = Boolean(
            (user?.recentReads && user.recentReads.length > 0) ||
              ((user as any)?.questionsAttempted &&
                (user as any).questionsAttempted.length > 0)
          );
          if (!hasActivity || isRecent) {
            setIsNewUser(true);
          }
          await AsyncStorage.setItem(key, Date.now().toString());
        } else {
          setIsNewUser(false);
        }
      } catch (_) {}
    };

    checkUserStatus();
    return () => {
      mounted = false;
    };
  }, [
    user?._id,
    (user as any)?.userId,
    user?.createdAt,
    user?.recentReads?.length,
  ]);

  const greetingSubtitle = useMemo(() => {
    if (isNewUser) return "Welcome to Readapt";
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return "Good morning";
    if (hour >= 12 && hour < 17) return "Good afternoon";
    if (hour >= 17 && hour < 22) return "Good evening";
    return "Welcome back";
  }, [isNewUser]);

  // Small cached avatar URI (zero extra fetches, reuses already-loaded user object)
  const smallAvatarUri = useMemo(() => avatarUri(user, "sm"), [user?.imageSm, user?.imageMd, user?.image]);

  // First name for greeting
  const firstName = useMemo(() => {
    const raw = (user?.name || "").trim();
    if (!raw) return "Reader";
    const parts = raw.split(/\s+/).filter(Boolean);
    return parts[0] || "Reader";
  }, [user?.name]);

  // Profile tap feedback
  const handleProfilePressIn = useCallback(() => {
    cancelAnimation(profileScale);
    profileScale.value = withTiming(0.96, PRESS_TIMING);
  }, [profileScale]);

  const handleProfilePressOut = useCallback(() => {
    cancelAnimation(profileScale);
    profileScale.value = withTiming(1, PRESS_TIMING);
  }, [profileScale]);

  const handleProfilePress = useCallback(() => {
    navigation.navigate("Profile" as never);
  }, [navigation]);

  // PlanPill tap feedback
  const handlePlanPressIn = useCallback(() => {
    cancelAnimation(planScale);
    planScale.value = withTiming(0.93, PRESS_TIMING);
  }, [planScale]);

  const handlePlanPressOut = useCallback(() => {
    cancelAnimation(planScale);
    planScale.value = withTiming(1, PRESS_TIMING);
  }, [planScale]);

  const handlePlanLongPress = useCallback(() => {
    setShowEarlyChip(true);
  }, []);

  const handlePlanPress = useCallback(() => {
    navigation.navigate("Subscription");
  }, [navigation]);

  const handleDismissChip = useCallback(() => {
    setShowEarlyChip(false);
  }, []);

  const profileAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: profileScale.value }],
  }));

  const planAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: planScale.value }],
  }));

  return (
    <View
      style={[
        styles.navbar,
        {
          paddingTop: insets.top,
          height: 64 + insets.top,
        },
      ]}
    >
      {/* Clean Telegram-style frosted blur backdrop */}
      <BlurView
        intensity={Platform.OS === "ios" ?45 : 35}
        tint="dark"
        experimentalBlurMethod="dimezisBlurView"
        blurReductionFactor={4}
        pointerEvents="none"
        style={StyleSheet.absoluteFillObject}
      />
      <View pointerEvents="none" style={styles.blurScrim} />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${firstName}, open profile`}
        style={styles.leftPressable}
        hitSlop={6}
        onPressIn={handleProfilePressIn}
        onPressOut={handleProfilePressOut}
        onPress={handleProfilePress}
      >
        <Animated.View style={[styles.leftContainer, profileAnimStyle]}>
          <View style={styles.avatarRing}>
            <CachedImage
              uri={smallAvatarUri}
              label={user?.name || firstName}
              style={styles.avatarImg}
              letterSize={15}
              priority="high"
              transition={0}
            />
          </View>
          <View style={styles.textBlock}>
            <Text
              style={[
                styles.greetingText,
                fontsLoaded && { fontFamily: "Poppins_500Medium" },
              ]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
            >
              {greetingSubtitle}
            </Text>
            <Text
              style={[
                styles.userName,
                fontsLoaded && { fontFamily: "Poppins_600SemiBold", fontWeight: "normal" },
              ]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {firstName}
            </Text>
          </View>
        </Animated.View>
      </Pressable>

      <View style={styles.rightActions}>
        <StreakBadge />
        <Pressable
          onPressIn={handlePlanPressIn}
          onPressOut={handlePlanPressOut}
          delayLongPress={250}
          onLongPress={handlePlanLongPress}
          onPress={handlePlanPress}
        >
          <Animated.View style={planAnimStyle}>
            <PlanPill
              chipVisible={showEarlyChip}
              onDismissChip={handleDismissChip}
            />
          </Animated.View>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  navbar: {
    position: "absolute",
    left: 0,
    right: 0,
    backgroundColor: "transparent",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255, 255, 255, 0.1)",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    zIndex: 100,
    overflow: "hidden",
  },
  blurScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor:
      Platform.OS === "ios"
        ? "rgba(9, 11, 16, 0.42)"
        : "rgba(9, 11, 16, 0.5)",
  },
  leftPressable: {
    flex: 1,
    marginRight: 12,
    justifyContent: "center",
  },
  leftContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  avatarRing: {
    width: 36,
    height: 36,
    borderRadius: 18,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.14)",
    backgroundColor: "#131722",
    flexShrink: 0,
  },
  avatarImg: {
    width: "100%",
    height: "100%",
  },
  textBlock: {
    flex: 1,
    justifyContent: "center",
  },
  greetingText: {
    fontSize: 10.5,
    color: pallete.textgray || "#94A3B8",
    fontWeight: "500",
    letterSpacing: 0.25,
    lineHeight: 13,
  },
  userName: {
    fontSize: 16.5,
    fontWeight: "700",
    color: "#F8FAFC",
    letterSpacing: -0.25,
    lineHeight: 20,
  },
  rightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
});

export default TopNav;