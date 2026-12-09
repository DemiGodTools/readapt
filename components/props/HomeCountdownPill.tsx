import React, { memo, useCallback, useEffect, useState } from "react";
import {
  AppState,
  Dimensions,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextStyle,
  TouchableOpacity,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Line, Path, Rect } from "react-native-svg";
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
import {
  CountdownConfig,
  subscribeForegroundRemoteConfig,
} from "../../lib/remoteConfig";

const { height: SCREEN_HEIGHT } = Dimensions.get("window");

const HourglassTealIcon = memo(({ size = 24 }: { size?: number }) => (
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
    <Path d="M5 22h14" />
    <Path d="M5 2h14" />
    <Path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22" />
    <Path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2" />
  </Svg>
));

interface CountdownTextProps {
  config: CountdownConfig;
  serverTimeOffsetMs: number;
  active: boolean;
  style: TextStyle;
  onExpire?: () => void;
}

/**
 * Isolated leaf timer component: only this <Text> node updates every second,
 * keeping Home.tsx, gradients, icons, and sheet completely free of per-second re-renders.
 * Uses wall-clock alignment so seconds tick accurately with zero drift.
 */
const CountdownText = memo(
  ({ config, serverTimeOffsetMs, active, style, onExpire }: CountdownTextProps) => {
    const [formatted, setFormatted] = useState(
      () => computeRemaining(config, serverTimeOffsetMs, Date.now()).formatted
    );

    useEffect(() => {
      const syncNow = () => {
        const res = computeRemaining(config, serverTimeOffsetMs, Date.now());
        if (!res.isActive) {
          setFormatted("");
          onExpire?.();
          return false;
        }
        setFormatted(res.formatted);
        return true;
      };

      if (!syncNow() || !active) return;

      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      let cancelled = false;

      const scheduleNext = () => {
        if (cancelled) return;
        const delay = Math.max(50, 1000 - (Date.now() % 1000) + 10);
        timeoutId = setTimeout(() => {
          if (cancelled) return;
          if (syncNow()) {
            scheduleNext();
          }
        }, delay);
      };

      scheduleNext();

      return () => {
        cancelled = true;
        if (timeoutId) clearTimeout(timeoutId);
      };
    }, [config, serverTimeOffsetMs, active, onExpire]);

    if (!formatted) return null;
    return <Text style={style}>{formatted}</Text>;
  }
);

interface CountdownInfoSheetProps {
  visible: boolean;
  config: CountdownConfig;
  serverTimeOffsetMs: number;
  active: boolean;
  onClose: () => void;
  onExpire: () => void;
}

function CountdownInfoSheet({
  visible,
  config,
  serverTimeOffsetMs,
  active,
  onClose,
  onExpire,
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
    .activeOffsetY([-8, 8])
    .onStart(() => {
      startY.value = translateY.value;
    })
    .onUpdate((e) => {
      const next = startY.value + e.translationY;
      translateY.value = next < 0 ? Math.max(-28, next * 0.2) : next;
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
              {
                paddingBottom: Math.max(insets.bottom + 18, 28) + 36,
                marginBottom: -36,
              },
            ]}
          >
            {/* Drag Handle */}
            <View style={styles.handleWrap}>
              <View style={styles.handleBar} />
            </View>

            {/* Compact Header Pill */}
            <View style={styles.sheetHeaderRow}>
              <View style={styles.sheetIconCircle}>
                <HourglassTealIcon size={20} />
              </View>
              <View style={styles.sheetTitleWrap}>
                <Text style={styles.sheetLabel}>{config.label || "Launching in"}</Text>
                <CountdownText
                  config={config}
                  serverTimeOffsetMs={serverTimeOffsetMs}
                  active={active && visible}
                  style={styles.sheetTimer}
                  onExpire={onExpire}
                />
              </View>
            </View>

            {/* Info Text Body */}
            <ScrollView
              style={styles.sheetBodyScroll}
              bounces={false}
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.sheetInfoText}>
                {config.infoText ||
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
 * - Isolated per-second leaf timer (zero lag, zero parent re-renders)
 * - Foreground-only real-time Firebase Remote Config listener (zero background battery drain)
 * - Automatically hides once expired
 */
export default function HomeCountdownPill() {
  const isFocused = useIsFocused();
  const [resolved, setResolved] = useState<ResolvedCountdownState | null>(null);
  const [expired, setExpired] = useState(false);
  const [sheetVisible, setSheetVisible] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");

  const applyResolved = useCallback((next: ResolvedCountdownState | null) => {
    if (!next) return;
    const check = computeRemaining(next.config, next.serverTimeOffsetMs, Date.now());
    setResolved(next);
    setExpired(!check.isActive);
  }, []);

  const refreshState = useCallback(async () => {
    const fresh = await loadCountdownConfig(false);
    applyResolved(fresh);
  }, [applyResolved]);

  // Load instant cache first, then sync Remote Config / fallback
  useEffect(() => {
    let mounted = true;
    readCachedCountdown().then((cached) => {
      if (mounted && cached) applyResolved(cached);
    });
    void refreshState();
    return () => {
      mounted = false;
    };
  }, [applyResolved, refreshState]);

  // Track AppState for foreground-only ticks and foreground refresh
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      const active = nextState === "active";
      setAppActive(active);
      if (active) {
        void refreshState();
      }
    });
    return () => sub.remove();
  }, [refreshState]);

  // Foreground-only real-time Firebase Remote Config listener (unsubscribes in background)
  useEffect(() => {
    if (!appActive) return;
    const unsubscribe = subscribeForegroundRemoteConfig((values) => {
      applyResolved({
        config: values.countdown,
        serverTimeOffsetMs: 0,
      });
    });
    return () => unsubscribe();
  }, [appActive, applyResolved]);

  const handleExpire = useCallback(() => {
    setExpired(true);
    setSheetVisible(false);
  }, []);

  const remaining = resolved?.config
    ? computeRemaining(resolved.config, resolved.serverTimeOffsetMs, Date.now())
    : null;

  const isVisible = Boolean(!expired && resolved?.config && remaining?.isActive);

  if (!isVisible || !resolved?.config || !remaining) {
    return null;
  }

  // Smooth progress ratio (clamped between 8% and 96% so bar always looks balanced)
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const progressRatio = Math.max(
    0.08,
    Math.min(0.96, 1 - remaining.remainingMs / sevenDaysMs)
  );

  return (
    <View style={styles.wrapper}>
      <TouchableOpacity
        activeOpacity={0.86}
        onPress={() => setSheetVisible(true)}
        accessibilityRole="button"
        accessibilityLabel={resolved.config.label || "Until Something New"}
      >
        <View style={styles.pillCard}>
          <View style={styles.pillTopRow}>
            <HourglassTealIcon size={24} />
            <View style={styles.divider} />
            <View style={styles.textBlock}>
              <CountdownText
                config={resolved.config}
                serverTimeOffsetMs={resolved.serverTimeOffsetMs}
                active={isFocused && appActive}
                style={styles.timeText}
                onExpire={handleExpire}
              />
              <Text style={styles.labelText} numberOfLines={1}>
                {resolved.config.label || "Until Something New"}
              </Text>
            </View>
          </View>

          <View style={styles.progressTrack}>
            <LinearGradient
              colors={["#00E5C4", "#0D9488"]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={[styles.progressFill, { width: `${Math.round(progressRatio * 100)}%` }]}
            />
          </View>
        </View>
      </TouchableOpacity>

      <CountdownInfoSheet
        visible={sheetVisible}
        config={resolved.config}
        serverTimeOffsetMs={resolved.serverTimeOffsetMs}
        active={isFocused && appActive}
        onClose={() => setSheetVisible(false)}
        onExpire={handleExpire}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginHorizontal: 24,
    marginBottom: 16,
  },
  pillCard: {
    backgroundColor: "#0B0D14",
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.06)",
    gap: 12,
  },
  pillTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  divider: {
    width: 1,
    height: 32,
    backgroundColor: "rgba(148, 163, 184, 0.25)",
  },
  textBlock: {
    flex: 1,
    justifyContent: "center",
  },
  timeText: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    letterSpacing: 0.3,
    marginBottom: 2,
  },
  labelText: {
    color: "#94A3B8",
    fontSize: 13,
    fontWeight: "500",
  },
  progressTrack: {
    width: "100%",
    height: 3.5,
    borderRadius: 999,
    backgroundColor: "rgba(148, 163, 184, 0.16)",
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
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
