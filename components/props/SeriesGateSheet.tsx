import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Dimensions,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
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
import { Ionicons } from "@expo/vector-icons";
import pallete from "../../lib/Colors";
import {
  closeSeriesGateSheet,
  SeriesGatePayload,
  subscribeSeriesGate,
} from "../../lib/seriesAccessGuard";
import { navigationRef } from "../nav/MainNavigation";
import CachedImage from "./CachedImage";

const { height: SCREEN_HEIGHT } = Dimensions.get("window");

/**
 * Global draggable bottom sheet shown when a user attempts to open
 * a chapter belonging to a series they are not currently a member of.
 */
const SeriesGateSheet = () => {
  const insets = useSafeAreaInsets();
  const [payload, setPayload] = useState<SeriesGatePayload | null>(null);
  const [activeData, setActiveData] = useState<SeriesGatePayload | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [showInfo, setShowInfo] = useState(false);

  const sheetOpenRef = useRef(false);
  const mountedRef = useRef(true);
  const pendingSeriesNavRef = useRef<string | null>(null);

  const translateY = useSharedValue(SCREEN_HEIGHT);
  const startY = useSharedValue(0);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = subscribeSeriesGate((nextPayload) => {
      if (!mountedRef.current) return;
      setPayload(nextPayload);
      if (nextPayload) {
        setActiveData(nextPayload);
      }
    });
    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, []);

  const visible = Boolean(payload);

  useEffect(() => {
    const hideSheet = () => {
      if (!mountedRef.current) return;
      sheetOpenRef.current = false;
      setSheetOpen(false);
      setActiveData(null);

      const targetSeriesId = pendingSeriesNavRef.current;
      pendingSeriesNavRef.current = null;
      if (targetSeriesId && navigationRef.isReady()) {
        (navigationRef as any).navigate("SeriesOverview", {
          seriesId: targetSeriesId,
        });
      }
    };

    if (visible) {
      sheetOpenRef.current = true;
      setSheetOpen(true);
      translateY.value = SCREEN_HEIGHT;
      translateY.value = withSpring(0, { damping: 26, stiffness: 280, mass: 0.8 });
    } else if (sheetOpenRef.current) {
      translateY.value = withTiming(SCREEN_HEIGHT, { duration: 200 }, (finished) => {
        if (finished) runOnJS(hideSheet)();
      });
    }
  }, [visible, translateY]);

  const handleDismiss = () => {
    setShowInfo(false);
    pendingSeriesNavRef.current = null;
    closeSeriesGateSheet();
  };

  const handleJoinPress = () => {
    setShowInfo(false);
    if (activeData?.seriesId) {
      pendingSeriesNavRef.current = activeData.seriesId;
    }
    closeSeriesGateSheet();
  };

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(8)
        .onStart(() => {
          startY.value = translateY.value;
        })
        .onUpdate((event) => {
          const newY = startY.value + event.translationY;
          translateY.value = Math.min(SCREEN_HEIGHT, Math.max(0, newY));
        })
        .onEnd((event) => {
          if (translateY.value > 90 || event.velocityY > 600) {
            runOnJS(handleDismiss)();
          } else {
            translateY.value = withSpring(0, { damping: 26, stiffness: 280, mass: 0.8 });
          }
        }),
    [translateY, startY]
  );

  const panelAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateY.value,
      [0, SCREEN_HEIGHT * 0.5],
      [1, 0],
      Extrapolation.CLAMP
    ),
  }));

  if (!sheetOpen && !visible) return null;

  const seriesLabel =
    activeData?.seriesType === "framework" ? "framework" : "series";
  const seriesTitleText = activeData?.seriesTitle
    ? `"${activeData.seriesTitle}"`
    : `this ${seriesLabel}`;
  const chapterTitleText = activeData?.chapterTitle
    ? `"${activeData.chapterTitle}"`
    : "This content";

  return (
    <Modal
      visible={sheetOpen}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={handleDismiss}
    >
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropAnimatedStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={handleDismiss} />
        </Animated.View>

        <GestureDetector gesture={panGesture}>
          <Animated.View
            style={[
              styles.panel,
              panelAnimatedStyle,
              { paddingBottom: Math.max(insets.bottom, 16) + 10 },
            ]}
          >
            <View style={styles.dragArea}>
              <View style={styles.handlePill} />
            </View>

            <View style={styles.headerRow}>
              {activeData?.seriesCover ? (
                <CachedImage
                  uri={activeData.seriesCover}
                  style={styles.coverThumb}
                  contentFit="cover"
                />
              ) : (
                <View style={styles.iconBadge}>
                  <Ionicons name="layers-outline" size={22} color="#14B8A6" />
                </View>
              )}

              <View style={styles.headerTextWrap}>
                <View style={styles.titleRow}>
                  <Text style={styles.title} numberOfLines={2}>
                    {activeData?.seriesTitle || `Join this ${seriesLabel}`}
                  </Text>
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() => setShowInfo(true)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    style={styles.infoBtn}
                  >
                    <Ionicons name="help-circle-outline" size={18} color="#94A3B8" />
                  </TouchableOpacity>
                </View>
                <Text style={styles.description} numberOfLines={2}>
                  Join this {seriesLabel} to open {chapterTitleText}.
                </Text>
              </View>
            </View>

            <View style={styles.actionsRow}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleDismiss}
                style={styles.dismissBtn}
              >
                <Text style={styles.dismissText}>Dismiss</Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.85}
                onPress={handleJoinPress}
                style={styles.joinBtn}
              >
                <Text style={styles.joinText}>
                  {activeData?.seriesType === "framework" ? "Join Framework" : "Join Series"}
                </Text>
                <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </Animated.View>
        </GestureDetector>

        {showInfo ? (
          <Pressable
            style={styles.infoOverlay}
            onPress={() => setShowInfo(false)}
          >
            <Pressable style={styles.infoCard} onPress={(e) => e.stopPropagation()}>
              <View style={styles.infoCardHeader}>
                <Ionicons name="information-circle-outline" size={18} color="#94A3B8" />
                <Text style={styles.infoCardTitle}>
                  About {activeData?.seriesType === "framework" ? "Frameworks" : "Series"}
                </Text>
              </View>
              <Text style={styles.infoCardBody}>
                You are not currently a member of {seriesTitleText}. Joining this{" "}
                {seriesLabel} unlocks access to read and listen to all chapters
                included in it.
              </Text>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => setShowInfo(false)}
                style={styles.infoCardBtn}
              >
                <Text style={styles.infoCardBtnText}>Got it</Text>
              </TouchableOpacity>
            </Pressable>
          </Pressable>
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  infoBtn: {
    padding: 2,
  },
  infoOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 28,
    zIndex: 20,
  },
  infoCard: {
    width: "100%",
    backgroundColor: "#141A1E",
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
  },
  infoCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  infoCardTitle: {
    color: "#F8FAFC",
    fontSize: 15,
    fontWeight: "700",
  },
  infoCardBody: {
    color: "#CBD5E1",
    fontSize: 13.5,
    lineHeight: 20,
    marginBottom: 16,
  },
  infoCardBtn: {
    width: "100%",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.09)",
    paddingVertical: 10,
    borderRadius: 10,
  },
  infoCardBtnText: {
    color: "#F8FAFC",
    fontSize: 13.5,
    fontWeight: "600",
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.7)",
  },
  panel: {
    backgroundColor: "#0D1316",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.08)",
    paddingHorizontal: 20,
    paddingTop: 10,
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOffset: { width: 0, height: -6 },
        shadowOpacity: 0.4,
        shadowRadius: 16,
      },
      android: {
        elevation: 18,
      },
    }),
  },
  dragArea: {
    alignItems: "center",
    paddingVertical: 8,
    marginBottom: 8,
  },
  handlePill: {
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.25)",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginBottom: 14,
  },
  iconBadge: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: "rgba(1, 121, 111, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(52, 211, 153, 0.3)",
    alignItems: "center",
    justifyContent: "center",
  },
  coverThumb: {
    width: 52,
    height: 52,
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
  },
  headerTextWrap: {
    flex: 1,
  },
  pillRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginBottom: 4,
  },
  pillText: {
    color: "#34d399",
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.9,
  },
  title: {
    color: pallete.textwhite,
    fontSize: 18,
    fontWeight: "700",
    lineHeight: 23,
  },
  description: {
    color: "#b4b9c7",
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 22,
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  dismissBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    backgroundColor: "rgba(255, 255, 255, 0.07)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  dismissText: {
    color: "#e5e7eb",
    fontSize: 15,
    fontWeight: "600",
  },
  joinBtn: {
    flex: 1.4,
    height: 48,
    borderRadius: 14,
    backgroundColor: pallete.accent,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  joinText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
});

export default SeriesGateSheet;
