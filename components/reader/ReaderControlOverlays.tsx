import React, { memo, useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  View,
  Text,
  Pressable,
  Animated,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import Svg, { Path, Line, Circle, Polyline } from "react-native-svg";
import Feather from "react-native-vector-icons/Feather";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import * as Haptics from "expo-haptics";
import Reanimated, {
  Easing,
  SharedValue,
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import pallete from "../../lib/Colors";
import { CanvasTheme } from "../../types/Reader";

const DIM_BAR_WIDTH = 160;
const MIN_DIM_OPACITY = 0.08;
const MAX_DIM_OPACITY = 0.7;

const opacityToSliderRatio = (opacity: number) =>
  Math.max(
    0,
    Math.min(1, (opacity - MIN_DIM_OPACITY) / (MAX_DIM_OPACITY - MIN_DIM_OPACITY))
  );

const sliderRatioToOpacity = (ratio: number) => {
  "worklet";
  const r = Math.max(0, Math.min(1, ratio));
  return MIN_DIM_OPACITY + r * (MAX_DIM_OPACITY - MIN_DIM_OPACITY);
};

interface DimIntensityControlProps {
  visible: boolean;
  isDarkChrome: boolean;
  controlIconColor: string;
  controlButtonBg: string;
  topOffset: number;
  dimOpacityShared: SharedValue<number>;
  onCommitDimOpacity: (val: number) => void;
}

const DimIntensityControl = memo(
  ({
    visible,
    isDarkChrome,
    controlIconColor,
    controlButtonBg,
    topOffset,
    dimOpacityShared,
    onCommitDimOpacity,
  }: DimIntensityControlProps) => {
    const [isOpen, setIsOpen] = useState(false);
    const [isRendered, setIsRendered] = useState(false);
    const isRenderedRef = useRef(false);
    isRenderedRef.current = isRendered;

    const initialRatio = opacityToSliderRatio(dimOpacityShared.value);
    const [dimPct, setDimPct] = useState<number>(() => Math.round(initialRatio * 100));
    const sliderRatio = useSharedValue(initialRatio);
    const thumbScale = useSharedValue(1);
    const lastPctWorklet = useSharedValue(Math.round(initialRatio * 100));
    const popProgress = useSharedValue(0);

    // Sync slider position if theme toggles or dim value loads from storage
    useEffect(() => {
      const r = opacityToSliderRatio(dimOpacityShared.value);
      sliderRatio.value = r;
      const pct = Math.round(r * 100);
      lastPctWorklet.value = pct;
      setDimPct(pct);
    }, [visible, dimOpacityShared, sliderRatio, lastPctWorklet]);

    // Auto-close immediately when switching to Light mode (no double-trigger bug)
    useEffect(() => {
      if (!visible && (isOpen || isRenderedRef.current)) {
        setIsOpen(false);
        popProgress.value = withTiming(
          0,
          { duration: 110, easing: Easing.in(Easing.cubic) },
          (finished) => {
            if (finished) runOnJS(setIsRendered)(false);
          }
        );
      }
    }, [visible, isOpen, popProgress]);

    const togglePop = useCallback(() => {
      void Haptics.selectionAsync().catch(() => {});
      if (!isOpen) {
        const r = opacityToSliderRatio(dimOpacityShared.value);
        sliderRatio.value = r;
        const pct = Math.round(r * 100);
        lastPctWorklet.value = pct;
        setDimPct(pct);
        setIsRendered(true);
        setIsOpen(true);
        popProgress.value = withTiming(1, {
          duration: 140,
          easing: Easing.out(Easing.cubic),
        });
      } else {
        setIsOpen(false);
        popProgress.value = withTiming(
          0,
          { duration: 115, easing: Easing.in(Easing.cubic) },
          (finished) => {
            if (finished) runOnJS(setIsRendered)(false);
          }
        );
      }
    }, [isOpen, dimOpacityShared, sliderRatio, lastPctWorklet, popProgress]);

    const updatePctState = useCallback((pct: number) => {
      setDimPct(pct);
    }, []);

    const dimGesture = useMemo(
      () =>
        Gesture.Pan()
          .minDistance(0)
          .maxPointers(1)
          .hitSlop({ top: 14, bottom: 14, left: 10, right: 10 })
          .onBegin((e) => {
            "worklet";
            thumbScale.value = withTiming(1.22, { duration: 80 });
            const r = Math.max(0, Math.min(1, e.x / DIM_BAR_WIDTH));
            sliderRatio.value = r;
            dimOpacityShared.value = sliderRatioToOpacity(r);
            const pct = Math.round(r * 100);
            lastPctWorklet.value = pct;
            runOnJS(updatePctState)(pct);
          })
          .onUpdate((e) => {
            "worklet";
            const r = Math.max(0, Math.min(1, e.x / DIM_BAR_WIDTH));
            sliderRatio.value = r;
            dimOpacityShared.value = sliderRatioToOpacity(r);
            const pct = Math.round(r * 100);
            if (pct !== lastPctWorklet.value) {
              lastPctWorklet.value = pct;
              runOnJS(updatePctState)(pct);
            }
          })
          .onFinalize(() => {
            "worklet";
            thumbScale.value = withTiming(1, { duration: 100 });
            runOnJS(onCommitDimOpacity)(dimOpacityShared.value);
          }),
      [
        thumbScale,
        sliderRatio,
        dimOpacityShared,
        lastPctWorklet,
        updatePctState,
        onCommitDimOpacity,
      ]
    );

    // GPU-only translateX (zero Yoga layout thrashing)
    const dimFillStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: (sliderRatio.value - 1) * DIM_BAR_WIDTH }],
    }));

    const dimThumbStyle = useAnimatedStyle(() => ({
      transform: [
        { translateX: sliderRatio.value * DIM_BAR_WIDTH - 7 },
        { scale: thumbScale.value },
      ],
    }));

    const popoverAnimStyle = useAnimatedStyle(() => ({
      opacity: popProgress.value,
      transform: [
        { translateY: (1 - popProgress.value) * -8 },
        { scale: 0.94 + popProgress.value * 0.06 },
      ],
    }));

    if (!visible && !isRendered) return null;

    return (
      <>
        {visible && (
          <Pressable
            style={({ pressed }) => [
              styles.circleBtn,
              { backgroundColor: controlButtonBg },
              pressed && styles.btnPressed,
            ]}
            onPress={togglePop}
            hitSlop={6}
          >
            <Feather
              name="sliders"
              size={16}
              color={isOpen ? pallete.accent : controlIconColor}
            />
          </Pressable>
        )}

        {isRendered && (
          <Reanimated.View
            pointerEvents={isOpen ? "auto" : "none"}
            style={[
              styles.dimCard,
              {
                top: topOffset,
                backgroundColor: isDarkChrome
                  ? "rgba(18, 18, 26, 0.97)"
                  : "rgba(255, 255, 255, 0.97)",
                borderColor: isDarkChrome
                  ? "rgba(255,255,255,0.14)"
                  : "rgba(0,0,0,0.12)",
              },
              popoverAnimStyle,
            ]}
          >
            <Feather name="moon" size={13} color={controlIconColor} />
            <GestureDetector gesture={dimGesture}>
              <View style={styles.dimTrackWrap}>
                <View style={styles.dimTrackBg}>
                  <Reanimated.View
                    style={[
                      styles.dimTrackFill,
                      { backgroundColor: pallete.accent },
                      dimFillStyle,
                    ]}
                  />
                </View>
                <Reanimated.View
                  pointerEvents="none"
                  style={[
                    styles.dimThumb,
                    { borderColor: pallete.accent },
                    dimThumbStyle,
                  ]}
                />
              </View>
            </GestureDetector>
            <Text style={[styles.dimPct, { color: controlIconColor }]}>
              {dimPct}%
            </Text>
          </Reanimated.View>
        )}
      </>
    );
  }
);

interface BottomScrubberBarProps {
  isDarkChrome: boolean;
  controlIconColor: string;
  bottomInset: number;
  currentPage: number;
  totalPages: number;
  pageCountLabel: string;
  canAnnotate: boolean;
  onJumpToPage: (page: number) => void;
  onPressAnnotate: () => void;
  onOpenToc: () => void;
}

const BottomScrubberBar = memo(
  ({
    isDarkChrome,
    controlIconColor,
    bottomInset,
    currentPage,
    totalPages,
    pageCountLabel,
    canAnnotate,
    onJumpToPage,
    onPressAnnotate,
    onOpenToc,
  }: BottomScrubberBarProps) => {
    const { width: screenWidth } = useWindowDimensions();
    const scrubberWidth = Math.max(160, screenWidth - 48);

    const [isScrubbing, setIsScrubbing] = useState(false);
    const [scrubPreviewPage, setScrubPreviewPage] = useState(currentPage);
    const safeTotal = Math.max(1, totalPages || currentPage || 1);
    const initialRatio = Math.max(
      0,
      Math.min(1, safeTotal > 1 ? (currentPage - 1) / (safeTotal - 1) : 0)
    );

    const scrubRatio = useSharedValue(initialRatio);
    const thumbScale = useSharedValue(1);
    const bubbleProgress = useSharedValue(0);
    const lastWorkletPage = useSharedValue(currentPage);

    useEffect(() => {
      if (!isScrubbing) {
        const r = Math.max(
          0,
          Math.min(1, safeTotal > 1 ? (currentPage - 1) / (safeTotal - 1) : 0)
        );
        scrubRatio.value = withTiming(r, {
          duration: 120,
          easing: Easing.out(Easing.cubic),
        });
        lastWorkletPage.value = currentPage;
        setScrubPreviewPage(currentPage);
      }
    }, [currentPage, safeTotal, isScrubbing, scrubRatio, lastWorkletPage]);

    const handleScrubStart = useCallback((target: number) => {
      setIsScrubbing(true);
      setScrubPreviewPage(target);
      void Haptics.selectionAsync().catch(() => {});
    }, []);

    const handleScrubPageTick = useCallback((target: number) => {
      setScrubPreviewPage(target);
      void Haptics.selectionAsync().catch(() => {});
    }, []);

    const handleScrubCommit = useCallback(
      (target: number) => {
        setIsScrubbing(false);
        if (target !== currentPage) {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
            () => {}
          );
          onJumpToPage(target);
        }
      },
      [currentPage, onJumpToPage]
    );

    const scrubGesture = useMemo(
      () =>
        Gesture.Pan()
          .minDistance(0)
          .maxPointers(1)
          .hitSlop({ top: 14, bottom: 10, left: 12, right: 12 })
          .onBegin((e) => {
            "worklet";
            thumbScale.value = withTiming(1.24, { duration: 80 });
            bubbleProgress.value = withTiming(1, {
              duration: 110,
              easing: Easing.out(Easing.cubic),
            });
            const r = Math.max(0, Math.min(1, e.x / scrubberWidth));
            scrubRatio.value = r;
            const target = Math.max(
              1,
              Math.min(safeTotal, Math.round(1 + r * (safeTotal - 1)))
            );
            lastWorkletPage.value = target;
            runOnJS(handleScrubStart)(target);
          })
          .onUpdate((e) => {
            "worklet";
            const r = Math.max(0, Math.min(1, e.x / scrubberWidth));
            scrubRatio.value = r;
            const target = Math.max(
              1,
              Math.min(safeTotal, Math.round(1 + r * (safeTotal - 1)))
            );
            if (target !== lastWorkletPage.value) {
              lastWorkletPage.value = target;
              runOnJS(handleScrubPageTick)(target);
            }
          })
          .onFinalize(() => {
            "worklet";
            thumbScale.value = withTiming(1, { duration: 100 });
            bubbleProgress.value = withTiming(0, { duration: 110 });
            const r = scrubRatio.value;
            const target = Math.max(
              1,
              Math.min(safeTotal, Math.round(1 + r * (safeTotal - 1)))
            );
            runOnJS(handleScrubCommit)(target);
          }),
      [
        scrubberWidth,
        safeTotal,
        scrubRatio,
        thumbScale,
        bubbleProgress,
        lastWorkletPage,
        handleScrubStart,
        handleScrubPageTick,
        handleScrubCommit,
      ]
    );

    // GPU-only translateX (zero layout reflow)
    const scrubFillStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: (scrubRatio.value - 1) * scrubberWidth }],
    }));

    const scrubThumbStyle = useAnimatedStyle(() => ({
      transform: [
        { translateX: scrubRatio.value * scrubberWidth - 8 },
        { scale: thumbScale.value },
      ],
    }));

    const scrubBubbleAnimStyle = useAnimatedStyle(() => ({
      opacity: bubbleProgress.value,
      transform: [
        { translateY: (1 - bubbleProgress.value) * 8 },
        { scale: 0.92 + bubbleProgress.value * 0.08 },
      ],
    }));

    return (
      <>
        <Reanimated.View
          pointerEvents="none"
          style={[
            styles.scrubBubble,
            { bottom: bottomInset + 104 },
            scrubBubbleAnimStyle,
          ]}
        >
          <Text style={styles.scrubBubbleText}>
            Page {scrubPreviewPage} of {safeTotal}
          </Text>
        </Reanimated.View>

        <View
          style={[
            styles.bottomReadBar,
            {
              paddingBottom: Math.max(bottomInset + 10, 14),
              backgroundColor: isDarkChrome ? "rgb(15, 15, 17)" : "#ffffff",
              borderTopWidth: 1,
              borderTopColor: isDarkChrome
                ? "rgba(255,255,255,0.08)"
                : "rgba(0,0,0,0.08)",
            },
          ]}
        >
          {safeTotal > 1 && (
            <GestureDetector gesture={scrubGesture}>
              <View style={[styles.scrubberHitArea, { width: scrubberWidth }]}>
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
                      { width: scrubberWidth, backgroundColor: pallete.accent },
                      scrubFillStyle,
                    ]}
                  />
                </View>
                <Reanimated.View
                  pointerEvents="none"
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

            <View style={styles.bottomRightActions}>
              <Pressable
                style={({ pressed }) => [
                  styles.annotateButton,
                  {
                    backgroundColor: isDarkChrome
                      ? "rgba(255,255,255,0.08)"
                      : "rgba(0,0,0,0.06)",
                    borderColor: isDarkChrome
                      ? "rgba(255,255,255,0.15)"
                      : "rgba(0,0,0,0.12)",
                    opacity: canAnnotate ? (pressed ? 0.72 : 1) : 0.45,
                  },
                ]}
                onPress={onPressAnnotate}
                hitSlop={6}
              >
                {!canAnnotate ? (
                  <Feather name="lock" size={16} color={controlIconColor} />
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
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.tocButton,
                  pressed && styles.btnPressed,
                ]}
                onPress={onOpenToc}
                hitSlop={6}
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
              </Pressable>
            </View>
          </View>
        </View>
      </>
    );
  }
);

interface ReaderControlOverlaysProps {
  showFullscreenControls: boolean;
  overlayControlsOpacity: number | Animated.Value | Animated.AnimatedInterpolation<string | number>;
  canvasTheme: CanvasTheme;
  dimOpacityShared: SharedValue<number>;
  onCommitDimOpacity: (val: number) => void;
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
    dimOpacityShared,
    onCommitDimOpacity,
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
    const isDimAdjustAvailable = canvasTheme === "dim" || canvasTheme === "dark";
    const controlIconColor = isDarkChrome ? "#ffffff" : "#1f2937";
    const controlButtonBg = isDarkChrome
      ? "rgba(22,22,30,0.88)"
      : "rgba(255,255,255,0.94)";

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
            <Pressable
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
            </Pressable>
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
            {/* Top-Left: 3-Mode Theme Toggle + Dim Slider (ONLY in Dim / Dark modes) */}
            <View style={[styles.topLeftRow, { top: insets.top + 16 }]}>
              <Pressable
                style={({ pressed }) => [
                  styles.themePillBtn,
                  { backgroundColor: controlButtonBg },
                  pressed && styles.btnPressed,
                ]}
                onPress={onCycleTheme}
                hitSlop={6}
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
              </Pressable>

              <DimIntensityControl
                visible={isDimAdjustAvailable}
                isDarkChrome={isDarkChrome}
                controlIconColor={controlIconColor}
                controlButtonBg={controlButtonBg}
                topOffset={48}
                dimOpacityShared={dimOpacityShared}
                onCommitDimOpacity={onCommitDimOpacity}
              />
            </View>

            {/* Top-Right: Solid Yellow Filled Bookmark + Close */}
            <View style={[styles.topRightRow, { top: insets.top + 16 }]}>
              <Pressable
                style={({ pressed }) => [
                  styles.circleBtn,
                  { backgroundColor: controlButtonBg },
                  pressed && styles.btnPressed,
                ]}
                onPress={onToggleBookmark}
                hitSlop={6}
              >
                <Svg
                  width={18}
                  height={18}
                  viewBox="0 0 24 24"
                  fill={isBookmarked ? "#f59e0b" : "none"}
                  stroke={isBookmarked ? "#f59e0b" : controlIconColor}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <Path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                </Svg>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.circleBtn,
                  { backgroundColor: controlButtonBg },
                  pressed && styles.btnPressed,
                ]}
                onPress={onCollapseReader}
                hitSlop={6}
              >
                <Text style={[styles.closeText, { color: controlIconColor }]}>
                  ×
                </Text>
              </Pressable>
            </View>

            <BottomScrubberBar
              isDarkChrome={isDarkChrome}
              controlIconColor={controlIconColor}
              bottomInset={insets.bottom}
              currentPage={currentPage}
              totalPages={totalPages}
              pageCountLabel={pageCountLabel}
              canAnnotate={canAnnotate}
              onJumpToPage={onJumpToPage}
              onPressAnnotate={onPressAnnotate}
              onOpenToc={onOpenToc}
            />
          </Animated.View>
        )}

        {resumeBanner.visible && (
          <View
            style={[
              styles.resumeBanner,
              { paddingBottom: Math.max(insets.bottom + 12, 20) },
            ]}
          >
            <Text style={styles.resumeBannerText}>
              Continue from page {resumeBanner.page}?
            </Text>

            <Pressable
              onPress={onAcceptResume}
              style={({ pressed }) => [
                styles.resumeBannerIconBtn,
                pressed && styles.btnPressed,
              ]}
              hitSlop={6}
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
            </Pressable>

            <Pressable
              onPress={onDismissResume}
              style={({ pressed }) => [
                styles.resumeBannerIconBtn,
                pressed && styles.btnPressed,
              ]}
              hitSlop={6}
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
            </Pressable>
          </View>
        )}
      </>
    );
  }
);

export default ReaderControlOverlays;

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
    borderWidth: 1,
    borderColor: "rgba(150, 150, 165, 0.16)",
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
    borderWidth: 1,
    borderColor: "rgba(150, 150, 165, 0.16)",
  },
  btnPressed: {
    opacity: 0.72,
  },
  dimCard: {
    position: "absolute",
    left: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    elevation: 8,
  },
  dimTrackWrap: {
    width: DIM_BAR_WIDTH,
    height: 24,
    justifyContent: "center",
  },
  dimTrackBg: {
    width: DIM_BAR_WIDTH,
    height: 5,
    borderRadius: 3,
    backgroundColor: "rgba(150,150,160,0.3)",
    overflow: "hidden",
  },
  dimTrackFill: {
    width: DIM_BAR_WIDTH,
    height: "100%",
    borderRadius: 3,
  },
  dimThumb: {
    position: "absolute",
    left: 0,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: "#ffffff",
    borderWidth: 2.5,
    elevation: 4,
  },
  dimPct: {
    fontSize: 11,
    fontWeight: "700",
    minWidth: 34,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  scrubBubble: {
    position: "absolute",
    alignSelf: "center",
    backgroundColor: "rgba(15, 15, 22, 0.94)",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    elevation: 8,
  },
  scrubBubbleText: {
    color: "#ffffff",
    fontSize: 12.5,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  bottomReadBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 8,
    elevation: 8,
  },
  scrubberHitArea: {
    alignSelf: "center",
    height: 28,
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
  bottomRightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  bottomReadBarText: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.5,
    fontVariant: ["tabular-nums"],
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
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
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