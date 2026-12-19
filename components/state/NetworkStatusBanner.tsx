import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolateColor,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNetworkStatus } from "../../hooks/useNetwork";

type BannerMode = "hidden" | "offline" | "online";

const SLIDE_OFFSET = -48;

export default function NetworkStatusBanner() {
  const { isConnected } = useNetworkStatus();
  const insets = useSafeAreaInsets();

  const [mode, setMode] = useState<BannerMode>("hidden");
  const [mounted, setMounted] = useState(false);

  const wasOfflineRef = useRef(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const translateY = useSharedValue(SLIDE_OFFSET);
  const opacity = useSharedValue(0);
  const colorProgress = useSharedValue(0); // 0 = gray (offline), 1 = green (back online)

  useEffect(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }

    if (!isConnected) {
      wasOfflineRef.current = true;
      setMode("offline");
      setMounted(true);

      cancelAnimation(translateY);
      cancelAnimation(opacity);
      cancelAnimation(colorProgress);

      colorProgress.value = withTiming(0, { duration: 180 });
      translateY.value = withTiming(0, {
        duration: 230,
        easing: Easing.out(Easing.cubic),
      });
      opacity.value = withTiming(1, { duration: 180 });
    } else if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      setMode("online");
      setMounted(true);

      cancelAnimation(translateY);
      cancelAnimation(opacity);
      cancelAnimation(colorProgress);

      colorProgress.value = withTiming(1, {
        duration: 220,
        easing: Easing.out(Easing.cubic),
      });
      translateY.value = withTiming(0, {
        duration: 200,
        easing: Easing.out(Easing.cubic),
      });
      opacity.value = withTiming(1, { duration: 160 });

      hideTimerRef.current = setTimeout(() => {
        translateY.value = withTiming(SLIDE_OFFSET, {
          duration: 240,
          easing: Easing.in(Easing.cubic),
        });
        opacity.value = withTiming(0, { duration: 220 }, (finished) => {
          if (finished) {
            runOnJS(setMounted)(false);
            runOnJS(setMode)("hidden");
          }
        });
      }, 2000);
    }

    return () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [isConnected, opacity, translateY, colorProgress]);

  const wrapperAnimStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  const pillColorStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      colorProgress.value,
      [0, 1],
      ["#52525B", "#16A34A"]
    ),
  }));

  if (!mounted || mode === "hidden") return null;

  const isOnline = mode === "online";

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.wrapper,
        { top: Math.max(insets.top + 6, 12) },
        wrapperAnimStyle,
      ]}
    >
      <Animated.View style={[styles.pill, pillColorStyle]}>
        <View style={styles.dot} />
        <Text style={styles.text} numberOfLines={1}>
          {isOnline ? "Back online" : "No internet"}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 9998,
    elevation: 10,
    alignItems: "center",
  },
  pill: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
    gap: 8,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.14)",
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: "#FFFFFF",
  },
  text: {
    fontSize: 12.5,
    fontWeight: "600",
    letterSpacing: 0.2,
    color: "#FFFFFF",
  },
});
