import React, { useEffect, useMemo, useCallback, useState, useRef, memo } from "react";
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
  interpolate,
  Extrapolation,
  Easing,
} from "react-native-reanimated";
import {
  useAudioPlaybackRate,
  useGlobalAudioActions,
  useSleepTimerMode,
  useSleepTimerRemainingSec,
  type SleepTimerMode,
} from "../../hooks/useGlobalAudio";
import { triggerTactileHaptic } from "../props/SmoothAudioSlider";

const SPEED_SHEET_HEIGHT = 480;
const HERO_ROW_HEIGHT = 58;
const SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
const PRESET_OPTIONS = [0.75, 1.0, 1.25, 1.5, 2.0];
const SLEEP_OPTIONS: { label: string; value: SleepTimerMode }[] = [
  { label: "Off", value: null },
  { label: "15m", value: 15 },
  { label: "30m", value: 30 },
  { label: "45m", value: 45 },
  { label: "60m", value: 60 },
  { label: "End", value: "end_of_chapter" },
];

const formatSleepCountdown = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
};

const TRACK_INSET = 14;
const PILL_GAP = 8;

const ACCENT_BRIGHT = "#00D2B4";
const ACCENT_FILL = "#009E88";

export const formatSpeedLabel = (rate: number): string =>
  rate % 1 === 0 ? `${rate.toFixed(1)}×` : `${rate}×`;

const formatHeroNumber = (rate: number): string =>
  rate % 1 === 0 ? rate.toFixed(1) : `${rate}`;

export const SpeedControlButton = memo(({ onPress }: { onPress: () => void }) => {
  const rate = useAudioPlaybackRate();
  const sleepMode = useSleepTimerMode();
  const remainingSec = useSleepTimerRemainingSec();
  const sleepLabel =
    sleepMode === "end_of_chapter"
      ? " • End"
      : remainingSec !== null && remainingSec > 0
      ? ` • ${formatSleepCountdown(remainingSec)}`
      : "";
  return (
    <Pressable style={[styles.speedBtn, sleepMode !== null && styles.speedBtnTimerActive]} onPress={onPress}>
      <Text style={[styles.speedBtnText, sleepMode !== null && styles.speedBtnTextTimerActive]}>
        {formatSpeedLabel(rate)}
        {sleepLabel}
      </Text>
    </Pressable>
  );
});

interface SpeedSheetProps {
  visible: boolean;
  onClose: () => void;
  currentRate: number;
  onSelectRate: (rate: number) => void;
  sleepTimerMode: SleepTimerMode;
  sleepTimerRemainingSec: number | null;
  onSelectSleepTimer: (mode: SleepTimerMode) => void;
}

const SpeedSheet = memo(
  ({
    visible,
    onClose,
    currentRate,
    onSelectRate,
    sleepTimerMode,
    sleepTimerRemainingSec,
    onSelectSleepTimer,
  }: SpeedSheetProps) => {
    const insets = useSafeAreaInsets();
    const { width: screenWidth } = useWindowDimensions();
    const trackWidth = Math.min(screenWidth - 48, 340);
    const usableTrackWidth = trackWidth - TRACK_INSET * 2;

    const [isMounted, setIsMounted] = useState(visible);
    const [pillsRowWidth, setPillsRowWidth] = useState(screenWidth - 44);

    const translateY = useSharedValue(SPEED_SHEET_HEIGHT);
    const thumbScale = useSharedValue(1);

    const activeIndex = useMemo(() => {
      let closest = 2; // 1.0x
      let minD = 999;
      for (let i = 0; i < SPEED_OPTIONS.length; i++) {
        const d = Math.abs(SPEED_OPTIONS[i] - currentRate);
        if (d < minD) {
          minD = d;
          closest = i;
        }
      }
      return closest;
    }, [currentRate]);

    const presetIndex = useMemo(
      () => PRESET_OPTIONS.findIndex((r) => Math.abs(r - currentRate) < 0.05),
      [currentRate]
    );

    const getPosForIndex = useCallback(
      (idx: number) =>
        TRACK_INSET + (idx / (SPEED_OPTIONS.length - 1)) * usableTrackWidth,
      [usableTrackWidth]
    );

    const thumbX = useSharedValue(getPosForIndex(activeIndex));
    const isSliderDragging = useSharedValue(false);
    const lastSnappedIdx = useSharedValue(activeIndex);

    // True Odometer / Slot-Roller shared value
    const rollerIndex = useSharedValue(activeIndex);

    // Sliding active preset pill shared values
    const pillX = useSharedValue(0);
    const pillOpacity = useSharedValue(0);
    const pillInitializedRef = useRef(false);

    // Open / close animation
    useEffect(() => {
      if (visible) {
        setIsMounted(true);
        translateY.value = withTiming(0, {
          duration: 220,
          easing: Easing.out(Easing.cubic),
        });
      } else if (isMounted) {
        translateY.value = withTiming(
          SPEED_SHEET_HEIGHT,
          { duration: 170, easing: Easing.in(Easing.quad) },
          (finished) => {
            if (finished) runOnJS(setIsMounted)(false);
          }
        );
      }
    }, [visible, isMounted, translateY]);

    // Sync slider thumb & hero slot-roller
    useEffect(() => {
      lastSnappedIdx.value = activeIndex;
      rollerIndex.value = withTiming(activeIndex, {
        duration: 130,
        easing: Easing.out(Easing.cubic),
      });
      if (!isSliderDragging.value) {
        thumbX.value = withTiming(getPosForIndex(activeIndex), {
          duration: 110,
          easing: Easing.out(Easing.cubic),
        });
      }
    }, [activeIndex, getPosForIndex, thumbX, rollerIndex, isSliderDragging, lastSnappedIdx]);

    // Fast, smooth sliding active pill indicator
    const singlePillWidth = useMemo(
      () =>
        Math.max(
          0,
          (pillsRowWidth - PILL_GAP * (PRESET_OPTIONS.length - 1)) /
            PRESET_OPTIONS.length
        ),
      [pillsRowWidth]
    );

    useEffect(() => {
      if (singlePillWidth <= 0) return;
      if (presetIndex >= 0) {
        const targetX = presetIndex * (singlePillWidth + PILL_GAP);
        if (!pillInitializedRef.current || pillOpacity.value < 0.05) {
          pillInitializedRef.current = true;
          pillX.value = targetX;
        } else {
          pillX.value = withTiming(targetX, {
            duration: 110,
            easing: Easing.out(Easing.cubic),
          });
        }
        pillOpacity.value = withTiming(1, { duration: 90 });
      } else {
        pillOpacity.value = withTiming(0, { duration: 90 });
      }
    }, [presetIndex, singlePillWidth, pillX, pillOpacity]);

    const handlePillsLayout = useCallback((e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      if (w > 0) setPillsRowWidth(w);
    }, []);

    const handleClose = useCallback(() => {
      translateY.value = withTiming(
        SPEED_SHEET_HEIGHT,
        { duration: 170, easing: Easing.in(Easing.quad) },
        (finished) => {
          if (finished) {
            runOnJS(setIsMounted)(false);
            runOnJS(onClose)();
          }
        }
      );
    }, [onClose, translateY]);

    const selectRateByIndex = useCallback(
      (idx: number) => {
        const chosenRate = SPEED_OPTIONS[idx];
        if (chosenRate !== undefined) {
          triggerTactileHaptic("selection");
          onSelectRate(chosenRate);
        }
      },
      [onSelectRate]
    );

    // Effortless whole-panel drag-to-close (fixed: single positive activeOffsetY)
    const sheetPanGesture = useMemo(
      () =>
        Gesture.Pan()
          .activeOffsetY(6)
          .onUpdate((e) => {
            "worklet";
            if (e.translationY > 0) {
              translateY.value = e.translationY;
            } else {
              translateY.value = e.translationY * 0.1;
            }
          })
          .onEnd((e) => {
            "worklet";
            if (e.translationY > 55 || e.velocityY > 280) {
              runOnJS(handleClose)();
            } else {
              translateY.value = withTiming(0, {
                duration: 150,
                easing: Easing.out(Easing.cubic),
              });
            }
          }),
      [handleClose, translateY]
    );

    // Horizontal 120fps slider gesture
    const sliderPanGesture = useMemo(
      () =>
        Gesture.Pan()
          .minDistance(0)
          .activeOffsetX([-3, 3])
          .failOffsetY([-22, 22])
          .hitSlop({ top: 18, bottom: 18, left: 12, right: 12 })
          .onBegin((e) => {
            "worklet";
            isSliderDragging.value = true;
            thumbScale.value = withTiming(1.18, { duration: 75 });
            const clamped = Math.max(
              TRACK_INSET,
              Math.min(trackWidth - TRACK_INSET, e.x)
            );
            thumbX.value = clamped;
            const ratio = (clamped - TRACK_INSET) / usableTrackWidth;
            const idx = Math.round(ratio * (SPEED_OPTIONS.length - 1));
            if (idx !== lastSnappedIdx.value) {
              lastSnappedIdx.value = idx;
              rollerIndex.value = withTiming(idx, {
                duration: 120,
                easing: Easing.out(Easing.cubic),
              });
              runOnJS(selectRateByIndex)(idx);
            }
          })
          .onUpdate((e) => {
            "worklet";
            const clamped = Math.max(
              TRACK_INSET,
              Math.min(trackWidth - TRACK_INSET, e.x)
            );
            thumbX.value = clamped;
            const ratio = (clamped - TRACK_INSET) / usableTrackWidth;
            const idx = Math.round(ratio * (SPEED_OPTIONS.length - 1));
            if (idx !== lastSnappedIdx.value) {
              lastSnappedIdx.value = idx;
              rollerIndex.value = withTiming(idx, {
                duration: 120,
                easing: Easing.out(Easing.cubic),
              });
              runOnJS(selectRateByIndex)(idx);
            }
          })
          .onFinalize(() => {
            "worklet";
            isSliderDragging.value = false;
            thumbScale.value = withTiming(1, { duration: 90 });
            const snappedX =
              TRACK_INSET +
              (lastSnappedIdx.value / (SPEED_OPTIONS.length - 1)) *
                usableTrackWidth;
            thumbX.value = withTiming(snappedX, {
              duration: 100,
              easing: Easing.out(Easing.cubic),
            });
          }),
      [
        trackWidth,
        usableTrackWidth,
        thumbX,
        thumbScale,
        rollerIndex,
        isSliderDragging,
        lastSnappedIdx,
        selectRateByIndex,
      ]
    );

    const animatedBackdropStyle = useAnimatedStyle(() => ({
      opacity: interpolate(
        translateY.value,
        [0, SPEED_SHEET_HEIGHT],
        [1, 0],
        Extrapolation.CLAMP
      ),
    }));

    const animatedCardStyle = useAnimatedStyle(() => ({
      transform: [{ translateY: translateY.value }],
    }));

    const animatedRollerStyle = useAnimatedStyle(() => ({
      transform: [{ translateY: -rollerIndex.value * HERO_ROW_HEIGHT }],
    }));

    const animatedThumbStyle = useAnimatedStyle(() => ({
      transform: [
        { translateX: thumbX.value - 12 },
        { scale: thumbScale.value },
      ],
    }));

    const animatedActiveTrackStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: thumbX.value - trackWidth }],
    }));

    const animatedSlidingPillStyle = useAnimatedStyle(() => ({
      opacity: pillOpacity.value,
      transform: [{ translateX: pillX.value }],
    }));

    if (!isMounted) return null;

    return (
      <View
        style={[StyleSheet.absoluteFillObject, { zIndex: 9999, elevation: 9999 }]}
        pointerEvents="box-none"
      >
        <Reanimated.View style={[styles.speedBackdrop, animatedBackdropStyle]}>
          <Pressable style={StyleSheet.absoluteFillObject} onPress={handleClose} />
        </Reanimated.View>

        <GestureDetector gesture={sheetPanGesture}>
          <Reanimated.View
            style={[
              styles.speedSheetCard,
              { paddingBottom: Math.max(insets.bottom + 20, 26) },
              animatedCardStyle,
            ]}
          >
            {/* CLEAN DRAG HANDLE */}
            <View style={styles.dragHandle} />

            {/* ROCK-SOLID ODOMETER HERO READOUT (ZERO SHAKE / ZERO JUMP) */}
            <View style={styles.heroRollerMask}>
              <Reanimated.View style={animatedRollerStyle}>
                {SPEED_OPTIONS.map((rate) => (
                  <View key={`hero_${rate}`} style={styles.heroRollerRow}>
                    <Text style={styles.heroSpeedValue}>
                      {formatHeroNumber(rate)}
                    </Text>
                    <Text style={styles.heroSpeedCross}>×</Text>
                  </View>
                ))}
              </Reanimated.View>
            </View>

            {/* MD3 SLIDER + ALIGNED TICKS & LABELS */}
            <View style={[styles.md3Container, { width: trackWidth }]}>
              <GestureDetector gesture={sliderPanGesture}>
                <View style={[styles.md3TrackWrap, { width: trackWidth }]}>
                  <View
                    style={[
                      styles.md3InactiveTrack,
                      { width: trackWidth, overflow: "hidden" },
                    ]}
                  >
                    <Reanimated.View
                      style={[
                        styles.md3ActiveTrack,
                        { width: trackWidth },
                        animatedActiveTrackStyle,
                      ]}
                    />
                  </View>

                  {SPEED_OPTIONS.map((_, i) => {
                    const leftPos =
                      TRACK_INSET +
                      (i / (SPEED_OPTIONS.length - 1)) * usableTrackWidth;
                    const isPassed = i <= activeIndex;
                    return (
                      <View
                        key={`dot_${i}`}
                        pointerEvents="none"
                        style={[
                          styles.md3StopperDot,
                          { left: leftPos - 2 },
                          isPassed && styles.md3StopperDotPassed,
                        ]}
                      />
                    );
                  })}

                  <Reanimated.View
                    pointerEvents="none"
                    style={[styles.md3Thumb, animatedThumbStyle]}
                  />
                </View>
              </GestureDetector>

              <View
                style={[
                  styles.ticksRow,
                  { width: trackWidth, paddingHorizontal: TRACK_INSET - 0.75 },
                ]}
              >
                {SPEED_OPTIONS.map((_, i) => (
                  <View
                    key={`tick_${i}`}
                    style={[
                      styles.tickMark,
                      i === activeIndex && styles.tickMarkActive,
                    ]}
                  />
                ))}
              </View>

              <View style={[styles.md3LabelsRow, { width: trackWidth }]}>
                {SPEED_OPTIONS.map((rate, i) => {
                  const isActive = i === activeIndex;
                  return (
                    <Pressable
                      key={`lbl_${i}`}
                      style={styles.labelHitBox}
                      hitSlop={6}
                      onPress={() => {
                        triggerTactileHaptic("selection");
                        onSelectRate(rate);
                      }}
                    >
                      <Text
                        style={[
                          styles.md3LabelText,
                          isActive && styles.md3LabelTextActive,
                        ]}
                      >
                        {formatSpeedLabel(rate)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* QUICK PRESET PILLS WITH SMOOTH SLIDING ACTIVE INDICATOR */}
            <View style={styles.speedOptionsGrid} onLayout={handlePillsLayout}>
              {singlePillWidth > 0 && (
                <Reanimated.View
                  pointerEvents="none"
                  style={[
                    styles.slidingActivePill,
                    { width: singlePillWidth },
                    animatedSlidingPillStyle,
                  ]}
                />
              )}

              {PRESET_OPTIONS.map((rate, idx) => {
                const isSelected = idx === presetIndex;
                return (
                  <Pressable
                    key={rate}
                    style={styles.speedOptionPill}
                    onPress={() => {
                      triggerTactileHaptic("selection");
                      onSelectRate(rate);
                    }}
                  >
                    <Text
                      style={[
                        styles.speedOptionText,
                        isSelected && styles.speedOptionTextActive,
                      ]}
                    >
                      {rate === 1.0 ? "Normal" : `${rate}×`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* SLEEP TIMER ROW */}
            <View style={styles.sleepSection}>
              <View style={styles.sleepHeaderRow}>
                <Text style={styles.sleepTitle}>SLEEP TIMER</Text>
                {sleepTimerMode !== null && (
                  <Text style={styles.sleepCountdownText}>
                    {sleepTimerMode === "end_of_chapter"
                      ? "Stops at end of chapter"
                      : sleepTimerRemainingSec !== null
                      ? `${formatSleepCountdown(sleepTimerRemainingSec)} left`
                      : ""}
                  </Text>
                )}
              </View>
              <View style={styles.sleepPillsRow}>
                {SLEEP_OPTIONS.map((opt) => {
                  const isActive = sleepTimerMode === opt.value;
                  return (
                    <Pressable
                      key={String(opt.value)}
                      style={[
                        styles.sleepPill,
                        isActive && styles.sleepPillActive,
                      ]}
                      onPress={() => {
                        triggerTactileHaptic("selection");
                        onSelectSleepTimer(opt.value);
                      }}
                    >
                      <Text
                        style={[
                          styles.sleepPillText,
                          isActive && styles.sleepPillTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* FULL-WIDTH DONE BUTTON */}
            <Pressable
              style={({ pressed }) => [
                styles.speedDoneBtn,
                pressed && styles.speedDoneBtnPressed,
              ]}
              onPress={() => {
                triggerTactileHaptic("light");
                handleClose();
              }}
            >
              <Text style={styles.speedDoneBtnText}>Done</Text>
            </Pressable>
          </Reanimated.View>
        </GestureDetector>
      </View>
    );
  }
);

export const SpeedSheetContainer = memo(
  ({ visible, onClose }: { visible: boolean; onClose: () => void }) => {
    const rate = useAudioPlaybackRate();
    const sleepTimerMode = useSleepTimerMode();
    const sleepTimerRemainingSec = useSleepTimerRemainingSec();
    const { setPlaybackRate, setSleepTimer } = useGlobalAudioActions();
    return (
      <SpeedSheet
        visible={visible}
        onClose={onClose}
        currentRate={rate}
        onSelectRate={setPlaybackRate}
        sleepTimerMode={sleepTimerMode}
        sleepTimerRemainingSec={sleepTimerRemainingSec}
        onSelectSleepTimer={setSleepTimer}
      />
    );
  }
);

const styles = StyleSheet.create({
  speedBtn: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    minWidth: 44,
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  speedBtnText: {
    color: "#9ca3af",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  speedBtnTimerActive: {
    borderColor: "rgba(0, 210, 180, 0.55)",
    backgroundColor: "rgba(0, 158, 136, 0.16)",
  },
  speedBtnTextTimerActive: {
    color: ACCENT_BRIGHT,
  },
  sleepSection: {
    marginBottom: 18,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.07)",
  },
  sleepHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  sleepTitle: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1,
    color: "#94A3B8",
  },
  sleepCountdownText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: ACCENT_BRIGHT,
    fontVariant: ["tabular-nums"],
  },
  sleepPillsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 6,
  },
  sleepPill: {
    flex: 1,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.07)",
    alignItems: "center",
    justifyContent: "center",
  },
  sleepPillActive: {
    backgroundColor: "rgba(0, 158, 136, 0.25)",
    borderColor: ACCENT_BRIGHT,
  },
  sleepPillText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: "#CBD5E1",
  },
  sleepPillTextActive: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  speedBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.68)",
    zIndex: 9999,
    elevation: 9999,
  },
  speedSheetCard: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "#0E131A",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 22,
    paddingTop: 28,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.09)",
    zIndex: 10000,
    elevation: 10000,
  },
  dragHandle: {
    width: 40,
    height: 4,
    backgroundColor: "rgba(255, 255, 255, 0.28)",
    borderRadius: 2,
    alignSelf: "center",
    position: "absolute",
    top: 12,
  },
  heroRollerMask: {
    height: HERO_ROW_HEIGHT,
    overflow: "hidden",
    alignSelf: "center",
    marginTop: 4,
    marginBottom: 22,
  },
  heroRollerRow: {
    height: HERO_ROW_HEIGHT,
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "center",
    gap: 3,
  },
  heroSpeedValue: {
    fontSize: 48,
    fontWeight: "700",
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.5,
    lineHeight: HERO_ROW_HEIGHT,
  },
  heroSpeedCross: {
    fontSize: 30,
    fontWeight: "500",
    color: "#94A3B8",
    lineHeight: HERO_ROW_HEIGHT,
  },
  md3Container: {
    alignSelf: "center",
    alignItems: "center",
    marginBottom: 24,
  },
  md3TrackWrap: {
    height: 34,
    justifyContent: "center",
    position: "relative",
  },
  md3InactiveTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: "rgba(255, 255, 255, 0.13)",
  },
  md3ActiveTrack: {
    position: "absolute",
    left: 0,
    height: 10,
    borderRadius: 5,
    backgroundColor: ACCENT_BRIGHT,
  },
  md3StopperDot: {
    position: "absolute",
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255, 255, 255, 0.3)",
    top: 15,
  },
  md3StopperDotPassed: {
    backgroundColor: "#FFFFFF",
  },
  md3Thumb: {
    position: "absolute",
    left: 0,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "#FFFFFF",
    elevation: 4,
  },
  ticksRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
  },
  tickMark: {
    width: 1.5,
    height: 5,
    borderRadius: 1,
    backgroundColor: "rgba(255, 255, 255, 0.22)",
  },
  tickMarkActive: {
    backgroundColor: "rgba(255, 255, 255, 0.7)",
  },
  md3LabelsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 8,
  },
  labelHitBox: {
    alignItems: "center",
    minWidth: 34,
  },
  md3LabelText: {
    fontSize: 11.5,
    color: "#8A94A6",
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  md3LabelTextActive: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  speedOptionsGrid: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: PILL_GAP,
    marginBottom: 22,
    position: "relative",
  },
  slidingActivePill: {
    position: "absolute",
    left: 0,
    top: 0,
    height: 40,
    borderRadius: 20,
    backgroundColor: ACCENT_FILL,
    borderWidth: 1,
    borderColor: ACCENT_BRIGHT,
    zIndex: 1,
  },
  speedOptionPill: {
    flex: 1,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.07)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },
  speedOptionText: {
    fontSize: 13,
    fontWeight: "500",
    color: "#D1D5DB",
    fontVariant: ["tabular-nums"],
  },
  speedOptionTextActive: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  speedDoneBtn: {
    height: 50,
    borderRadius: 14,
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  speedDoneBtnPressed: {
    backgroundColor: "rgba(255, 255, 255, 0.12)",
  },
  speedDoneBtnText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
});

export default SpeedSheetContainer;