import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { navigationRef } from "../nav/MainNavigation";

const TAB_ROUTES = ["Home", "Categories", "Search", "Downloads", "Profile"];

type BannerMode = "hidden" | "offline" | "online";

export default function NetworkStatusBanner() {
  const { isConnected } = useNetworkStatus();
  const insets = useSafeAreaInsets();

  const [currentScreen, setCurrentScreen] = useState<string>("");
  const [mode, setMode] = useState<BannerMode>("hidden");
  const [mounted, setMounted] = useState(false);

  const wasOfflineRef = useRef(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const translateY = useSharedValue(24);
  const opacity = useSharedValue(0);

  // Track active route so the banner sits above the bottom tab bar on tab screens
  useEffect(() => {
    const updateRoute = () => {
      try {
        const route = navigationRef.getCurrentRoute();
        const name = (route as any)?.name ?? "";
        setCurrentScreen(name);
      } catch {}
    };
    updateRoute();
    const unsub = navigationRef?.addListener?.("state", updateRoute);
    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, []);

  useEffect(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }

    if (!isConnected) {
      wasOfflineRef.current = true;
      setMode("offline");
      setMounted(true);
      translateY.value = withTiming(0, {
        duration: 220,
        easing: Easing.out(Easing.cubic),
      });
      opacity.value = withTiming(1, { duration: 200 });
    } else if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      setMode("online");
      setMounted(true);
      translateY.value = withTiming(0, {
        duration: 200,
        easing: Easing.out(Easing.cubic),
      });
      opacity.value = withTiming(1, { duration: 180 });

      hideTimerRef.current = setTimeout(() => {
        translateY.value = withTiming(24, {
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
  }, [isConnected, opacity, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  if (!mounted || mode === "hidden") return null;

  const isTabScreen = TAB_ROUTES.includes(currentScreen);
  const bottomOffset = isTabScreen ? insets.bottom + 72 : insets.bottom + 10;
  const isOnline = mode === "online";

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.wrapper,
        { bottom: bottomOffset },
        animStyle,
      ]}
    >
      <View
        style={[
          styles.card,
          isOnline ? styles.onlineCard : styles.offlineCard,
        ]}
      >
        <View
          style={[
            styles.dot,
            isOnline ? styles.onlineDot : styles.offlineDot,
          ]}
        />
        <Text
          style={[
            styles.text,
            isOnline ? styles.onlineText : styles.offlineText,
          ]}
          numberOfLines={1}
        >
          {isOnline ? "Back online" : "No internet"}
        </Text>
      </View>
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
  card: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 8,
    gap: 8,
  },
  offlineCard: {
    backgroundColor: "#D1D5DB",
  },
  onlineCard: {
    backgroundColor: "#16A34A",
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  offlineDot: {
    backgroundColor: "#374151",
  },
  onlineDot: {
    backgroundColor: "#FFFFFF",
  },
  text: {
    fontSize: 12.5,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
  offlineText: {
    color: "#111827",
  },
  onlineText: {
    color: "#FFFFFF",
  },
});
