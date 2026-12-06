import React, { memo, useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Animated,
  Platform,
  StyleSheet,
} from "react-native";
import Svg, { Path, Line, Circle, Polyline } from "react-native-svg";
import Feather from "react-native-vector-icons/Feather";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import * as Haptics from "expo-haptics";
import * as Brightness from "expo-brightness";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  runOnJS,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import pallete from "../../lib/Colors";
import { CanvasTheme, SCREEN_WIDTH } from "../../types/Reader";

const SCRUBBER_WIDTH = SCREEN_WIDTH - 48;
const BRIGHTNESS_BAR_WIDTH = 160;

interface ReaderControlOverlaysProps {
  showFullscreenControls: boolean;
  overlayControlsOpacity: Animated.AnimatedInterpolation<string | number>;
  canvasTheme: CanvasTheme;
  onCycleTheme: () => void;
  onCollapseReader: () => void;
  currentPage: number;
  totalPages: number;
  pageCountLabel: string;
  onJumpToPage: (page: number) => void;
  isBookmarked: boolean;
  onToggleBookmark: () => void;
  canAnnotate: boolean;
  onPressAnnotate: () => void;
  onOpenToc: () => void;
  resumeBanner: { visible: boolean; page: number };
  onAcceptResume: () => void;
  onDismissResume: () => void;
  showQnaNoticeToast: boolean;
  qnaToastAnimStyle: any;
  onDismissQnaToast: () => void;
}

export const ReaderControlOverlays = memo(
  ({
    showFullscreenControls,
    overlayControlsOpacity,
    canvasTheme,
    onCycleTheme,
    onCollapseReader,
    currentPage,
    totalPages,
    pageCountLabel,
    onJumpToPage,
    isBookmarked,
    onToggleBookmark,
    canAnnotate,
    onPressAnnotate,
    onOpenToc,
    resumeBanner,
    onAcceptResume,
    onDismissResume,
    showQnaNoticeToast,
    qnaToastAnimStyle,
    onDismissQnaToast,
  }: ReaderControlOverlaysProps) => {
    const insets = useSafeAreaInsets();
    const isDarkChrome = canvasTheme === "dark";
    const controlIconColor = isDarkChrome ? "#ffffff" : "#1f2937";
    const controlButtonBg = isDarkChrome
      ? "rgba(0,0,0,0.68)"
      : "rgba(255,255,255,0.94)";

    // Scrubber state
    const [isScrubbing, setIsScrubbing] = useState(false);
    const [scrubPreviewPage, setScrubPreviewPage] = useState(currentPage);
    const lastTickPageRef = useRef(currentPage);
    const safeTotal = Math.max(1, totalPages || currentPage || 1);
    const initialRatio = Math.max(
      0,
      Math.min(1, safeTotal > 1 ? (currentPage - 1) / (safeTotal - 1) : 0)
    );
    const scrubRatio = useSharedValue(initialRatio);

    useEffect(() => {
      if (!isScrubbing) {
        const r = Math.max(
          0,
          Math.min(1, safeTotal > 1 ? (currentPage - 1) / (safeTotal - 1) : 0)
        );
        scrubRatio.value = r;
        setScrubPreviewPage(currentPage);
      }
    }, [currentPage, safeTotal, isScrubbing, scrubRatio]);

    const updatePreviewFromRatio = useCallback(
      (r: number) => {
        const target = Math.max(1, Math.min(safeTotal, Math.round(1 + r * (safeTotal - 1))));
        setScrubPreviewPage(target);
        if (target !== lastTickPageRef.current) {
          lastTickPageRef.current = target;
          void Haptics.selectionAsync().catch(() => {});
        }
      },
      [safeTotal]
    );

    const commitScrubRatio = useCallback(
      (r: number) => {
        setIsScrubbing(false);
        const target = Math.max(1, Math.min(safeTotal, Math.round(1 + r * (safeTotal - 1))));
        if (target !== currentPage) {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          onJumpToPage(target);
        }
      },
      [safeTotal, currentPage, onJumpToPage]
    );

    const scrubGesture = useMemo(
      () =>
        Gesture.Pan()
          .minDistance(0)
          .onBegin((e) => {
            "worklet";
            const r = Math.max(0, Math.min(1, e.x / SCRUBBER_WIDTH));
            scrubRatio.value = r;
            runOnJS(setIsScrubbing)(true);
            runOnJS(updatePreviewFromRatio)(r);
          })
          .onUpdate((e) => {
            "worklet";
            const r = Math.max(0, Math.min(1, e.x / SCRUBBER_WIDTH));
            scrubRatio.value = r;
            runOnJS(updatePreviewFromRatio)(r);
          })
          .onFinalize(() => {
            "worklet";
            runOnJS(commitScrubRatio)(scrubRatio.value);
          }),
      [scrubRatio, updatePreviewFromRatio, commitScrubRatio]
    );

    const scrubFillStyle = useAnimatedStyle(() => ({
      width: `${scrubRatio.value * 100}%`,
    }));

    const scrubThumbStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: scrubRatio.value * SCRUBBER_WIDTH - 8 }],
    }));

    // In-Reader Brightness Control (restores original system brightness on unmount)
    const [showBrightnessPop, setShowBrightnessPop] = useState(false);
    const [brightnessVal, setBrightnessVal] = useState<number>(0.7);
    const originalBrightnessRef = useRef<number | null>(null);
    const brightnessRatio = useSharedValue(0.7);

    useEffect(() => {
      Brightness.getBrightnessAsync()
        .then((val) => {
          if (typeof val === "number" && val >= 0 && val <= 1) {
            originalBrightnessRef.current = val;
            setBrightnessVal(val);
            brightnessRatio.value = val;
          }
        })
        .catch(() => {});
      return () => {
        if (Platform.OS === "android" && typeof (Brightness as any).restoreSystemBrightnessAsync === "function") {
          (Brightness as any).restoreSystemBrightnessAsync().catch(() => {});
        } else if (originalBrightnessRef.current !== null) {
          Brightness.setBrightnessAsync(originalBrightnessRef.current).catch(() => {});
        }
      };
    }, [brightnessRatio]);

    const applyBrightness = useCallback((val: number) => {
      const clamped = Math.max(0.05, Math.min(1, val));
      setBrightnessVal(clamped);
      Brightness.setBrightnessAsync(clamped).catch(() => {});
    }, []);

    const brightnessGesture = useMemo(
      () =>
        Gesture.Pan()
          .minDistance(0)
          .onBegin((e) => {
            "worklet";
            const r = Math.max(0.05, Math.min(1, e.x / BRIGHTNESS_BAR_WIDTH));
            brightnessRatio.value = r;
            runOnJS(applyBrightness)(r);
          })
          .onUpdate((e) => {
            "worklet";
            const r = Math.max(0.05, Math.min(1, e.x / BRIGHTNESS_BAR_WIDTH));
            brightnessRatio.value = r;
            runOnJS(applyBrightness)(r);
          }),
      [brightnessRatio, applyBrightness]
    );

    const brightnessFillStyle = useAnimatedStyle(() => ({
      width: `${brightnessRatio.value * 100}%`,
    }));

    const themeLabel =
      canvasTheme === "light" ? "Light" : canvasTheme === "dim" ? "Dim" : "Dark";

    return (
      <>
        {showQnaNoticeToast && (
          <Reanimated.View
            style={[
              styles.qnaRequirementBanner,
              { bottom: insets.bottom + 16 },
              qnaToastAnimStyle,
            ]}
          >
            <View style={styles.qnaBannerIconWrap}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Circle
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="#2dd4bf"
                  strokeWidth={2}
                />
                <Line
                  x1="12"
                  y1="16"
                  x2="12"
                  y2="12"
                  stroke="#2dd4bf"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
                <Circle cx="12" cy="8" r="1" fill="#2dd4bf" />
              </Svg>
            </View>
            <Text style={styles.qnaBannerText}>
              Note: This chapter will only be marked as completed once you finish
              all the questions and answers (Q&A) at the end.
            </Text>
            <TouchableOpacity
              style={styles.qnaBannerCloseBtn}
              onPress={onDismissQnaToast}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M18 6L6 18M6 6L18 18"
                  stroke="#94a3b8"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              </Svg>
            </TouchableOpacity>
          </Reanimated.View>
        )}

        {showFullscreenControls && (
          <Animated.View
            pointerEvents="box-none"
            style={[
              StyleSheet.absoluteFillObject,
              {
                zIndex: 500,
                elevation: 500,
                opacity: overlayControlsOpacity,
              },
            ]}
          >
            {/* Top-Left: 3-Mode Theme Toggle + Brightness Toggle */}
            <View style={[styles.topLeftRow, { top: insets.top + 16 }]}>
              <TouchableOpacity
                style={[styles.themePillBtn, { backgroundColor: controlButtonBg }]}
                onPress={onCycleTheme}
                activeOpacity={0.8}
              >
                <Feather
                  name={
                    canvasTheme === "light"
                      ? "sun"
                      : canvasTheme === "dim"
                        ? "eye"
                        : "moon"
                  }
                  size={16}
                  color={controlIconColor}
                />
                <Text style={[styles.themePillText, { color: controlIconColor }]}>
                  {themeLabel}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.circleBtn, { backgroundColor: controlButtonBg }]}
                onPress={() => setShowBrightnessPop((p) => !p)}
                activeOpacity={0.8}
              >
                <Feather
                  name="sliders"
                  size={16}
                  color={showBrightnessPop ? pallete.accent : controlIconColor}
                />
              </TouchableOpacity>
            </View>

            {/* Brightness Popover */}
            {showBrightnessPop && (
              <View
                style={[
                  styles.brightnessCard,
                  {
                    top: insets.top + 66,
                    backgroundColor: isDarkChrome
                      ? "rgba(18, 18, 26, 0.96)"
                      : "rgba(255, 255, 255, 0.96)",
                    borderColor: isDarkChrome
                      ? "rgba(255,255,255,0.14)"
                      : "rgba(0,0,0,0.12)",
                  },
                ]}
              >
                <Feather name="sun" size={14} color={controlIconColor} />
                <GestureDetector gesture={brightnessGesture}>
                  <View style={styles.brightnessTrackWrap}>
                    <View style={styles.brightnessTrackBg}>
                      <Reanimated.View
                        style={[
                          styles.brightnessTrackFill,
                          { backgroundColor: pallete.accent },
                          brightnessFillStyle,
                        ]}
                      />
                    </View>
                  </View>
                </GestureDetector>
                <Text style={[styles.brightnessPct, { color: controlIconColor }]}>
                  {Math.round(brightnessVal * 100)}%
                </Text>
              </View>
            )}

            {/* Top-Right: Bookmark + Close */}
            <View style={[styles.topRightRow, { top: insets.top + 16 }]}>
              <TouchableOpacity
                style={[styles.circleBtn, { backgroundColor: controlButtonBg }]}
                onPress={onToggleBookmark}
                activeOpacity={0.8}
              >
                <Feather
                  name="bookmark"
                  size={18}
                  color={isBookmarked ? "#f59e0b" : controlIconColor}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.circleBtn, { backgroundColor: controlButtonBg }]}
                onPress={onCollapseReader}
                activeOpacity={0.8}
              >
                <Text style={[styles.closeText, { color: controlIconColor }]}>
                  ×
                </Text>
              </TouchableOpacity>
            </View>

            {/* Floating Scrubber Preview Bubble */}
            {isScrubbing && (
              <View
                style={[
                  styles.scrubBubble,
                  { bottom: insets.bottom + 104 },
                ]}
              >
                <Text style={styles.scrubBubbleText}>
                  Page {scrubPreviewPage} of {safeTotal}
                </Text>
              </View>
            )}

            {/* Bottom Read Bar with Interactive Page Scrubber */}
            <View
              style={[
                styles.bottomReadBar,
                {
                  paddingBottom: insets.bottom + 10,
                  backgroundColor: isDarkChrome ? "rgb(15, 15, 17)" : "#ffffff",
                  borderTopWidth: isDarkChrome ? 0 : 1,
                  borderTopColor: isDarkChrome
                    ? "transparent"
                    : "rgba(0,0,0,0.08)",
                },
              ]}
            >
              {safeTotal > 1 && (
                <GestureDetector gesture={scrubGesture}>
                  <View style={styles.scrubberHitArea}>
                    <View
                      style={[
                        styles.scrubberTrackBg,
                        {
                          backgroundColor: isDarkChrome
                            ? "rgba(255,255,255,0.14)"
                            : "rgba(0,0,0,0.12)",
                        },
                      ]}
                    >
                      <Reanimated.View
                        style={[
                          styles.scrubberTrackFill,
                          { backgroundColor: pallete.accent },
                          scrubFillStyle,
                        ]}
                      />
                    </View>
                    <Reanimated.View
                      style={[
                        styles.scrubberThumb,
                        { borderColor: pallete.accent },
                        scrubThumbStyle,
                      ]}
                    />
                  </View>
                </GestureDetector>
              )}

              <View style={styles.bottomActionRow}>
                <Text
                  style={[
                    styles.bottomReadBarText,
                    { color: isDarkChrome ? pallete.textwhite : "#1f2937" },
                  ]}
                >
                  {isScrubbing ? `${scrubPreviewPage} / ${safeTotal}` : pageCountLabel}
                </Text>

                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <TouchableOpacity
                    style={[
                      styles.annotateButton,
                      {
                        backgroundColor: isDarkChrome
                          ? "rgba(255,255,255,0.08)"
                          : "rgba(0,0,0,0.06)",
                        borderColor: isDarkChrome
                          ? "rgba(255,255,255,0.15)"
                          : "rgba(0,0,0,0.12)",
                        opacity: canAnnotate ? 1 : 0.5,
                      },
                    ]}
                    onPress={onPressAnnotate}
                    activeOpacity={0.85}
                  >
                    {!canAnnotate ? (
                      <Feather
                        name="lock"
                        size={16}
                        color={controlIconColor}
                      />
                    ) : (
                      <Svg
                        width={16}
                        height={16}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke={controlIconColor}
                        strokeWidth="2"
                      >
                        <Path d="M12 20h9" />
                        <Path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                      </Svg>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.tocButton}
                    onPress={onOpenToc}
                    activeOpacity={0.9}
                  >
                    <Svg
                      width={22}
                      height={22}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#fff"
                      strokeWidth="2"
                    >
                      <Line x1="8" y1="6" x2="21" y2="6" />
                      <Line x1="8" y1="12" x2="21" y2="12" />
                      <Line x1="8" y1="18" x2="21" y2="18" />
                      <Circle cx="3" cy="6" r="1" fill="#fff" />
                      <Path d="M3 10 v4" stroke="#fff" />
                      <Circle cx="3" cy="18" r="1" fill="#fff" />
                    </Svg>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Animated.View>
        )}

        {resumeBanner.visible && (
          <View style={styles.resumeBanner}>
            <Text style={styles.resumeBannerText}>
              Continue from page {resumeBanner.page}?
            </Text>

            <TouchableOpacity
              onPress={onAcceptResume}
              style={styles.resumeBannerIconBtn}
              activeOpacity={0.8}
            >
              <Svg
                width={20}
                height={20}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#4ade80"
                strokeWidth="2.5"
              >
                <Polyline points="20 6 9 17 4 12" />
              </Svg>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={onDismissResume}
              style={styles.resumeBannerIconBtn}
              activeOpacity={0.8}
            >
              <Svg
                width={20}
                height={20}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#9ca3af"
                strokeWidth="2.5"
              >
                <Line x1="18" y1="6" x2="6" y2="18" />
                <Line x1="6" y1="6" x2="18" y2="18" />
              </Svg>
            </TouchableOpacity>
          </View>
        )}
      </>
    );
  }
);

const styles = StyleSheet.create({
  topLeftRow: {
    position: "absolute",
    left: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  topRightRow: {
    position: "absolute",
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  themePillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 20,
  },
  themePillText: {
    fontSize: 12,
    fontWeight: "700",
  },
  circleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  brightnessCard: {
    position: "absolute",
    left: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    elevation: 10,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 10,
  },
  brightnessTrackWrap: {
    width: BRIGHTNESS_BAR_WIDTH,
    height: 24,
    justifyContent: "center",
  },
  brightnessTrackBg: {
    width: BRIGHTNESS_BAR_WIDTH,
    height: 5,
    borderRadius: 3,
    backgroundColor: "rgba(150,150,160,0.3)",
    overflow: "hidden",
  },
  brightnessTrackFill: {
    height: "100%",
    borderRadius: 3,
  },
  brightnessPct: {
    fontSize: 11,
    fontWeight: "700",
    minWidth: 32,
    textAlign: "right",
  },
  scrubBubble: {
    position: "absolute",
    alignSelf: "center",
    backgroundColor: "rgba(15, 15, 22, 0.92)",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
  },
  scrubBubbleText: {
    color: "#ffffff",
    fontSize: 12.5,
    fontWeight: "700",
  },
  bottomReadBar: {
    position: "absolute",
    bottom: 0,
    margin: 0,
    width: SCREEN_WIDTH,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 8,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  scrubberHitArea: {
    width: SCRUBBER_WIDTH,
    alignSelf: "center",
    height: 26,
    justifyContent: "center",
    marginBottom: 4,
  },
  scrubberTrackBg: {
    width: "100%",
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
  },
  scrubberTrackFill: {
    height: "100%",
    borderRadius: 2,
  },
  scrubberThumb: {
    position: "absolute",
    left: 0,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#ffffff",
    borderWidth: 2.5,
    elevation: 4,
  },
  bottomActionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  bottomReadBarText: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  annotateButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  tocButton: {
    backgroundColor: pallete.accent,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: {
    fontSize: 28,
    fontWeight: "300",
    lineHeight: 30,
  },
  resumeBanner: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(15, 15, 17, 0.98)",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.14)",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
    zIndex: 9999,
    elevation: 12,
  },
  resumeBannerText: {
    flex: 1,
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "600",
  },
  resumeBannerIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  qnaRequirementBanner: {
    position: "absolute",
    left: 16,
    right: 16,
    backgroundColor: "#161d2d",
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.35)",
    borderLeftWidth: 4,
    borderLeftColor: "#2dd4bf",
    zIndex: 99999,
    elevation: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
  },
  qnaBannerIconWrap: {
    marginRight: 10,
  },
  qnaBannerText: {
    flex: 1,
    color: "#ffffff",
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: "500",
  },
  qnaBannerCloseBtn: {
    padding: 4,
    marginLeft: 8,
  },
});
