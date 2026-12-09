import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Dimensions,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Line, Rect } from "react-native-svg";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useIsFocused } from "@react-navigation/native";
import {
  computeRemaining,
  loadCountdownConfig,
  readCachedCountdown,
  ResolvedCountdownState,
} from "../../lib/countdown";

const { height: SCREEN_HEIGHT } = Dimensions.get("window");

const CalendarTealIcon = ({ size = 20 }: { size?: number }) => (
  <Svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="#00D2B4"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Rect x="3" y="4" width="18" height="18" rx="3" />
    <Line x1="16" y1="2" x2="16" y2="6" />
    <Line x1="8" y1="2" x2="8" y2="6" />
    <Line x1="3" y1="10" x2="21" y2="10" />
  </Svg>
);

interface CountdownInfoSheetProps {
  visible: boolean;
  label: string;
  formattedTime: string;
  infoText: string;
  onClose: () => void;
}

function CountdownInfoSheet({
  visible,
  label,
  formattedTime,
  infoText,
  onClose,
}: CountdownInfoSheetProps) {
  const insets = useSafeAreaInsets();
  const [modalOpen, setModalOpen] = useState(false);
  const translateY = useSharedValue(SCREEN_HEIGHT);
  const startY = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      setModalOpen(true);
      translateY.value = withSpring(0, { damping: 24, stiffness: 240, mass: 0.9 });
    } else if (modalOpen) {
      translateY.value = withTiming(SCREEN_HEIGHT, { duration: 220 }, (finished) => {
        if (finished) {
          runOnJS(setModalOpen)(false);
        }
      });
    }
  }, [visible, modalOpen, translateY]);

  const dismiss = useCallback(() => {
    translateY.value = withTiming(SCREEN_HEIGHT, { duration: 220 }, (finished) => {
      if (finished) {
        runOnJS(setModalOpen)(false);
        runOnJS(onClose)();
      }
    });
  }, [translateY, onClose]);

  const panGesture = Gesture.Pan()
    .onStart(() => {
      startY.value = translateY.value;
    })
    .onUpdate((e) => {
      const next = startY.value + e.translationY;
      translateY.value = next < 0 ? next * 0.2 : next;
    })
    .onEnd((e) => {
      if (e.translationY > 90 || e.velocityY > 750) {
        runOnJS(dismiss)();
      } else {
        translateY.value = withSpring(0, { damping: 24, stiffness: 240 });
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateY.value,
      [0, SCREEN_HEIGHT * 0.6],
      [1, 0],
      Extrapolation.CLAMP
    ),
  }));

  if (!modalOpen && !visible) return null;

  return (
    <Modal
      visible={modalOpen}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={dismiss}
    >
      <GestureHandlerRootView style={styles.sheetRoot}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} />
        </Animated.View>

        <GestureDetector gesture={panGesture}>
          <Animated.View
            style={[
              styles.sheetContainer,
              sheetStyle,
              { paddingBottom: Math.max(insets.bottom + 18, 28) },
            ]}
          >
            {/* Drag Handle */}
            <View style={styles.handleWrap}>
              <View style={styles.handleBar} />
            </View>

            {/* Compact Header Pill */}
            <View style={styles.sheetHeaderRow}>
              <View style={styles.sheetIconCircle}>
                <CalendarTealIcon size={20} />
              </View>
              <View style={styles.sheetTitleWrap}>
                <Text style={styles.sheetLabel}>{label}</Text>
                <Text style={styles.sheetTimer}>{formattedTime}</Text>
              </View>
            </View>

            {/* Info Text Body */}
            <ScrollView
              style={styles.sheetBodyScroll}
              bounces={false}
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.sheetInfoText}>
                {infoText ||
                  "Stay tuned — something special is on the way in READAPT."}
              </Text>
            </ScrollView>

            <TouchableOpacity
              style={styles.sheetCloseBtn}
              activeOpacity={0.85}
              onPress={dismiss}
            >
              <Text style={styles.sheetCloseBtnText}>Got it</Text>
            </TouchableOpacity>
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

/**
 * Minimal, zero-hammering Home Countdown Pill matched to READAPT's dark teal design.
 * Automatically hides once expired. Opens a draggable dark bottom sheet on tap.
 */
export default function HomeCountdownPill() {
  const isFocused = useIsFocused();
  const [resolved, setResolved] = useState<ResolvedCountdownState | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const [sheetVisible, setSheetVisible] = useState(false);
  const appActiveRef = useRef(AppState.currentState === "active");
  const [appActive, setAppActive] = useState(AppState.currentState === "active");

  const refreshState = useCallback(async () => {
    const fresh = await loadCountdownConfig(false);
    if (fresh) {
      setResolved(fresh);
      setTick(Date.now());
    }
  }, []);

  // Load instant cache first, then sync Remote Config / fallback
  useEffect(() => {
    let mounted = true;
    readCachedCountdown().then((cached) => {
      if (mounted && cached) setResolved(cached);
    });
    void refreshState();
    return () => {
      mounted = false;
    };
  }, [refreshState]);

  // Listen to AppState so we pause ticks in background & refresh on foreground
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      const active = nextState === "active";
      appActiveRef.current = active;
      setAppActive(active);
      if (active) {
        void refreshState();
      }
    });
    return () => sub.remove();
  }, [refreshState]);

  const remaining = computeRemaining(
    resolved?.config,
    resolved?.serverTimeOffsetMs || 0,
    tick
  );

  // Tick every second only while visible, focused, and foregrounded
  useEffect(() => {
    if (!remaining.isActive || !isFocused || !appActive) return;
    const id = setInterval(() => {
      setTick(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [remaining.isActive, isFocused, appActive]);

  // Close sheet automatically if countdown expires while open
  useEffect(() => {
    if (!remaining.isActive && sheetVisible) {
      setSheetVisible(false);
    }
  }, [remaining.isActive, sheetVisible]);

  if (!remaining.isActive || !resolved?.config) {
    return null;
  }

  return (
    <View style={styles.wrapper}>
      <TouchableOpacity
        activeOpacity={0.86}
        onPress={() => setSheetVisible(true)}
        accessibilityRole="button"
        accessibilityLabel={`${resolved.config.label} ${remaining.formatted}`}
      >
        <LinearGradient
          colors={["#061414", "#092020"]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={styles.pill}
        >
          <CalendarTealIcon size={20} />
          <View style={styles.divider} />
          <View style={styles.textBlock}>
            <Text style={styles.labelText} numberOfLines={1}>
              {resolved.config.label || "Launching in"}
            </Text>
            <Text style={styles.timeText}>{remaining.formatted}</Text>
          </View>
        </LinearGradient>
      </TouchableOpacity>

      <CountdownInfoSheet
        visible={sheetVisible}
        label={resolved.config.label || "Launching in"}
        formattedTime={remaining.formatted}
        infoText={resolved.config.infoText}
        onClose={() => setSheetVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
    paddingHorizontal: 16,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.36)",
    gap: 14,
  },
  divider: {
    width: 1,
    height: 26,
    backgroundColor: "rgba(255, 255, 255, 0.14)",
  },
  textBlock: {
    justifyContent: "center",
  },
  labelText: {
    color: "#94A3B8",
    fontSize: 11.5,
    fontWeight: "500",
    marginBottom: 1,
  },
  timeText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    letterSpacing: 0.3,
  },

  /* Draggable Dark Bottom Sheet */
  sheetRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
  },
  sheetContainer: {
    backgroundColor: "#0D1117",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.22)",
    paddingHorizontal: 22,
    paddingTop: 10,
    maxHeight: SCREEN_HEIGHT * 0.65,
    ...Platform.select({
      ios: {
        shadowColor: "#00D2B4",
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.14,
        shadowRadius: 16,
      },
      android: {
        elevation: 18,
      },
    }),
  },
  handleWrap: {
    alignItems: "center",
    paddingVertical: 6,
    marginBottom: 12,
  },
  handleBar: {
    width: 42,
    height: 4.5,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.22)",
  },
  sheetHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: "rgba(0, 210, 180, 0.08)",
    borderColor: "rgba(0, 210, 180, 0.24)",
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
  },
  sheetIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  sheetTitleWrap: {
    flex: 1,
  },
  sheetLabel: {
    color: "#94A3B8",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 2,
  },
  sheetTimer: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  sheetBodyScroll: {
    maxHeight: SCREEN_HEIGHT * 0.32,
    marginBottom: 18,
  },
  sheetInfoText: {
    color: "#E2E8F0",
    fontSize: 14.5,
    lineHeight: 22,
  },
  sheetCloseBtn: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
  },
  sheetCloseBtnText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "600",
  },
});
