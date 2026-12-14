import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from "react";
import {
  View,
  TextInput,
  StyleSheet,
  ViewStyle,
  TextStyle,
  LayoutChangeEvent,
  Vibration,
  Dimensions,
} from "react-native";
import {
  subscribeToPlaybackTime,
  parseAnyDurationToSec,
  setUserScrubbingActive,
} from "../../hooks/useGlobalAudio";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withRepeat,
  cancelAnimation,
  runOnJS,
  clamp,
  Easing,
} from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const DEFAULT_TRACK_WIDTH = Math.max(100, SCREEN_WIDTH - 48);

let Haptics: any = null;
try {
  Haptics = require("expo-haptics");
} catch (_) {}

export const triggerTactileHaptic = (type: "light" | "medium" | "selection" = "light") => {
  try {
    if (Haptics) {
      if (type === "selection") Haptics.selectionAsync();
      else if (type === "medium") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      else Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      return;
    }
    // Skip high-frequency selection buzz on Android when native expo-haptics isn't linked
    if (type === "selection") return;
    Vibration.vibrate(type === "medium" ? 8 : 4);
  } catch (_) {}
};

export const formatTime = (sec = 0) => {
  if (isNaN(sec) || sec < 0 || !isFinite(sec)) return "0:00";
  const totalSec = Math.floor(sec);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
};

interface SmoothAudioSliderProps {
  currentTime: number;
  duration: number;
  onSeek: (seconds: number) => void;
  disabled?: boolean;
  minimumTrackTintColor?: string;
  maximumTrackTintColor?: string;
  thumbTintColor?: string;
  style?: ViewStyle;
  sliderStyle?: ViewStyle;
  showTimeLabels?: boolean;
  timeTextStyle?: TextStyle;
  timeRowStyle?: ViewStyle;
  mini?: boolean;
  active?: boolean;
  toc?: any;
  // True while the player is moving to a new position.
  seeking?: boolean;
  // Measured seconds that are already available after currentTime.
  bufferedSeconds?: number;
  onScrubbingChange?: (isScrubbing: boolean) => void;
}

export const SmoothAudioSlider = memo(
  ({
    currentTime,
    duration,
    onSeek,
    disabled = false,
    minimumTrackTintColor = "#FFFFFF",
    maximumTrackTintColor = "rgba(255, 255, 255, 0.24)",
    thumbTintColor = "#FFFFFF",
    style,
    sliderStyle,
    showTimeLabels = true,
    timeTextStyle,
    timeRowStyle,
    mini = false,
    active = true,
    toc,
    seeking = false,
    bufferedSeconds = 0,
    onScrubbingChange,
  }: SmoothAudioSliderProps) => {
    const [liveDuration, setLiveDuration] = useState<number>(duration > 0 ? duration : 0);
    const liveDurationRef = useRef(liveDuration);
    liveDurationRef.current = liveDuration;

    useEffect(() => {
      if (duration > 0 && Math.abs(duration - liveDurationRef.current) > 0.5) {
        setLiveDuration(duration);
      }
    }, [duration]);

    const parsedTocList = useMemo(() => {
      if (!toc) return [];
      if (Array.isArray(toc)) return toc;
      if (typeof toc === "string" && toc.trim().length > 0) {
        try {
          const parsed = JSON.parse(toc.trim());
          if (Array.isArray(parsed)) return parsed;
        } catch (_) {}
      }
      return [];
    }, [toc]);

    const maxTocSec = useMemo(() => {
      let maxS = 0;
      for (const item of parsedTocList) {
        if (!item || typeof item !== "object") continue;
        const rawCut =
          item.cut !== undefined
            ? item.cut
            : item.time !== undefined
            ? item.time
            : item.timestamp !== undefined
            ? item.timestamp
            : item.start !== undefined
            ? item.start
            : item.duration;
        if (rawCut !== undefined && rawCut !== null) {
          const s = parseAnyDurationToSec(rawCut);
          if (!isNaN(s) && s > maxS) maxS = s;
        }
      }
      return maxS;
    }, [parsedTocList]);

    const effDuration = useMemo(() => {
      const rawDur = liveDuration > 0 ? liveDuration : duration > 0 ? duration : 0;
      if (rawDur > 0) {
        return Math.max(rawDur, maxTocSec > 0 ? maxTocSec * 1.02 : 0);
      }
      return Math.max(currentTime || 0, maxTocSec > 0 ? maxTocSec * 1.05 : 0);
    }, [liveDuration, duration, maxTocSec, currentTime]);

    const safeCurrentTime = Math.max(0, Math.min(currentTime || 0, effDuration));

    const bufferedEndSec = Math.min(
      effDuration > 0 ? effDuration : Number.MAX_SAFE_INTEGER,
      safeCurrentTime + Math.max(0, bufferedSeconds || 0)
    );
    const bufferRatio =
      effDuration > 0 ? Math.max(0, Math.min(1, bufferedEndSec / effDuration)) : 0;

    const tocPoints = useMemo(() => {
      if (!parsedTocList || parsedTocList.length === 0 || effDuration <= 0) return [];
      return parsedTocList
        .map((item: any) => {
          if (!item || typeof item !== "object") return null;
          const rawCut =
            item.cut !== undefined
              ? item.cut
              : item.time !== undefined
              ? item.time
              : item.timestamp !== undefined
              ? item.timestamp
              : item.start !== undefined
              ? item.start
              : item.duration;
          if (rawCut === undefined || rawCut === null) return null;
          const sec = parseAnyDurationToSec(rawCut);
          if (isNaN(sec) || sec < 0) return null;
          const ratio = Math.max(0.002, Math.min(0.998, sec / effDuration));
          return {
            ratio,
            title: String(item.title || item.name || ""),
            cut: String(rawCut),
          };
        })
        .filter((x): x is { ratio: number; title: string; cut: string } => x !== null);
    }, [parsedTocList, effDuration]);

    const trackWidth = useSharedValue(DEFAULT_TRACK_WIDTH);
    const ratioAnim = useSharedValue(effDuration > 0 ? safeCurrentTime / effDuration : 0);
    const isSeekingShared = useSharedValue(false);
    const thumbScaleAnim = useSharedValue(1);
    const rippleScaleAnim = useSharedValue(0.3);
    const rippleOpacityAnim = useSharedValue(0);
    const durationShared = useSharedValue(effDuration);
    const lastReportedSec = useSharedValue(-1);

    const isSeekingRef = useRef(false);
    const durationRef = useRef(effDuration);
    const lastLiveTimeRef = useRef(safeCurrentTime);
    const pendingSeekGuardRef = useRef<{ sec: number; until: number } | null>(null);
    const disabledShared = useSharedValue(disabled);
    const seekingShared = useSharedValue(seeking ? 1 : 0);
    const seekPulseAnim = useSharedValue(0);

    // Clear, non-blocking feedback that the player is moving to the tapped point.
    useEffect(() => {
      seekingShared.value = withTiming(seeking ? 1 : 0, { duration: 140 });
      if (seeking) {
        seekPulseAnim.value = 0;
        seekPulseAnim.value = withRepeat(
          withTiming(1, { duration: 850, easing: Easing.out(Easing.quad) }),
          -1,
          false
        );
      } else {
        cancelAnimation(seekPulseAnim);
        seekPulseAnim.value = 0;
      }
    }, [seeking, seekingShared, seekPulseAnim]);

    useEffect(() => {
      durationRef.current = effDuration;
      durationShared.value = effDuration;
    }, [effDuration, durationShared]);

    useEffect(() => {
      disabledShared.value = disabled;
    }, [disabled, disabledShared]);

    const lastFormattedTimeRef = useRef(formatTime(currentTime || 0));
    const lastFormattedDurRef = useRef(formatTime(duration || 0));
    const currentTimeInputRef = useRef<TextInput>(null);
    const durationTextInputRef = useRef<TextInput>(null);

    const syncLiveTimeLabel = useCallback((sec: number) => {
      const formatted = formatTime(sec);
      if (formatted !== lastFormattedTimeRef.current) {
        lastFormattedTimeRef.current = formatted;
        currentTimeInputRef.current?.setNativeProps({ text: formatted });
      }
    }, []);

    useEffect(() => {
      if (!isSeekingRef.current && !isSeekingShared.value) {
        syncLiveTimeLabel(safeCurrentTime);
      }
    }, [safeCurrentTime, syncLiveTimeLabel, isSeekingShared]);

    // Stable single subscription: never tears down on parent re-renders
    useEffect(() => {
      if (!active) return;
      const unsubscribe = subscribeToPlaybackTime((liveTime: number, liveDur: number) => {
        const effDur =
          liveDur > 0 ? liveDur : durationRef.current > 0 ? durationRef.current : 0;
        durationRef.current = effDur;
        durationShared.value = effDur;

        if (liveDur > 0 && Math.abs(liveDur - liveDurationRef.current) > 0.5) {
          setLiveDuration(liveDur);
        }

        const formattedDur = formatTime(effDur);
        if (formattedDur !== lastFormattedDurRef.current) {
          lastFormattedDurRef.current = formattedDur;
          durationTextInputRef.current?.setNativeProps({ text: formattedDur });
        }

        if (!isSeekingRef.current && !isSeekingShared.value) {
          const safeLive = Number.isFinite(liveTime) ? liveTime : 0;

          // Prevent stale pre-seek native ticks from flickering the handle back to old time
          const guard = pendingSeekGuardRef.current;
          if (guard) {
            if (Date.now() < guard.until && Math.abs(safeLive - guard.sec) > 1.5) {
              return;
            }
            if (Math.abs(safeLive - guard.sec) <= 1.5 || Date.now() >= guard.until) {
              pendingSeekGuardRef.current = null;
            }
          }

          const nextRatio = effDur > 0 ? Math.max(0, Math.min(1, safeLive / effDur)) : 0;
          const safeRatio = Number.isFinite(nextRatio) ? nextRatio : 0;

          // Smooth 60fps linear glide between 250ms native ticks; avoid hard backward jitter on tiny keyframe snaps
          const delta = safeLive - lastLiveTimeRef.current;
          lastLiveTimeRef.current = safeLive;
          if (delta > 0 && delta < 1.2) {
            ratioAnim.value = withTiming(safeRatio, {
              duration: 240,
              easing: Easing.linear,
            });
          } else if (Math.abs(delta) < 1.2) {
            ratioAnim.value = withTiming(safeRatio, {
              duration: 120,
              easing: Easing.out(Easing.quad),
            });
          } else {
            cancelAnimation(ratioAnim);
            ratioAnim.value = safeRatio;
          }

          syncLiveTimeLabel(safeLive);
        }
      });
      return unsubscribe;
    }, [active, ratioAnim, durationShared, isSeekingShared, syncLiveTimeLabel]);

    const onScrubStart = useCallback(
      (sec: number) => {
        isSeekingRef.current = true;
        setUserScrubbingActive(true);
        onScrubbingChange?.(true);
        triggerTactileHaptic("light");
        syncLiveTimeLabel(sec);
      },
      [onScrubbingChange, syncLiveTimeLabel]
    );

    const onLiveScrubSec = useCallback(
      (sec: number) => {
        syncLiveTimeLabel(sec);
      },
      [syncLiveTimeLabel]
    );

    const onScrubCommit = useCallback(
      (finalRatio: number) => {
        isSeekingRef.current = false;
        setUserScrubbingActive(false);
        onScrubbingChange?.(false);
        const finalSec = finalRatio * durationRef.current;
        pendingSeekGuardRef.current = { sec: finalSec, until: Date.now() + 1200 };
        lastLiveTimeRef.current = finalSec;
        syncLiveTimeLabel(finalSec);
        triggerTactileHaptic("medium");
        onSeek(finalSec);
      },
      [onSeek, onScrubbingChange, syncLiveTimeLabel]
    );

    const onScrubCancel = useCallback(() => {
      isSeekingRef.current = false;
      setUserScrubbingActive(false);
      onScrubbingChange?.(false);
      const liveSec = lastLiveTimeRef.current;
      const dur = durationRef.current;
      if (dur > 0) {
        ratioAnim.value = Math.max(0, Math.min(1, liveSec / dur));
      }
      syncLiveTimeLabel(liveSec);
    }, [onScrubbingChange, ratioAnim, syncLiveTimeLabel]);

    const didStartPan = useSharedValue(false);

    const panGesture = useMemo(
      () =>
        Gesture.Pan()
          .minDistance(0)
          .activeOffsetX([-3, 3])
          .failOffsetY([-14, 14])
          .shouldCancelWhenOutside(false)
          .hitSlop({ top: 20, bottom: 20, left: 16, right: 16 })
          .onBegin(() => {
            "worklet";
            if (disabledShared.value) return;
            didStartPan.value = false;
            thumbScaleAnim.value = withTiming(1.25, { duration: 60 });
          })
          .onStart((e) => {
            "worklet";
            if (disabledShared.value) return;
            didStartPan.value = true;
            cancelAnimation(ratioAnim);
            isSeekingShared.value = true;
            rippleScaleAnim.value = withTiming(1, { duration: 100 });
            rippleOpacityAnim.value = withTiming(0.8, { duration: 100 });

            const w = trackWidth.value > 0 ? trackWidth.value : DEFAULT_TRACK_WIDTH;
            const safeX = Number.isFinite(e.x) ? e.x : 0;
            const initialR = clamp(safeX / w, 0, 1);
            const safeR = Number.isFinite(initialR) ? initialR : 0;
            ratioAnim.value = safeR;

            const sec = Math.floor(safeR * durationShared.value);
            lastReportedSec.value = sec;
            runOnJS(onScrubStart)(sec);
          })
          .onUpdate((e) => {
            "worklet";
            if (disabledShared.value || !didStartPan.value) return;
            const w = trackWidth.value > 0 ? trackWidth.value : DEFAULT_TRACK_WIDTH;
            const safeX = Number.isFinite(e.x) ? e.x : 0;
            const r = clamp(safeX / w, 0, 1);
            const safeR = Number.isFinite(r) ? r : 0;
            ratioAnim.value = safeR;

            // Only cross JS bridge when the displayed second actually changes (1x/sec vs 120x/sec)
            const sec = Math.floor(safeR * durationShared.value);
            if (sec !== lastReportedSec.value) {
              lastReportedSec.value = sec;
              runOnJS(onLiveScrubSec)(sec);
            }
          })
          .onFinalize((e, success) => {
            "worklet";
            const wasActive = didStartPan.value;
            didStartPan.value = false;
            isSeekingShared.value = false;
            lastReportedSec.value = -1;
            thumbScaleAnim.value = withTiming(1.0, { duration: 80 });
            rippleScaleAnim.value = withTiming(0.3, { duration: 120 });
            rippleOpacityAnim.value = withTiming(0, { duration: 120 });
            if (!wasActive || disabledShared.value) return;

            if (!success) {
              runOnJS(onScrubCancel)();
              return;
            }

            const w = trackWidth.value > 0 ? trackWidth.value : DEFAULT_TRACK_WIDTH;
            const safeX = Number.isFinite(e.x) ? e.x : 0;
            const finalRatio = clamp(safeX / w, 0, 1);
            const safeFinal = Number.isFinite(finalRatio) ? finalRatio : 0;
            ratioAnim.value = safeFinal;
            runOnJS(onScrubCommit)(safeFinal);
          }),
      [
        disabledShared,
        didStartPan,
        onScrubStart,
        onLiveScrubSec,
        onScrubCommit,
        onScrubCancel,
        isSeekingShared,
        thumbScaleAnim,
        rippleScaleAnim,
        rippleOpacityAnim,
        trackWidth,
        ratioAnim,
        durationShared,
        lastReportedSec,
      ]
    );

    const tapGesture = useMemo(
      () =>
        Gesture.Tap()
          .maxDistance(12)
          .hitSlop({ top: 20, bottom: 20, left: 16, right: 16 })
          .onEnd((e, success) => {
            "worklet";
            if (!success || disabledShared.value) return;
            cancelAnimation(ratioAnim);
            const w = trackWidth.value > 0 ? trackWidth.value : DEFAULT_TRACK_WIDTH;
            const safeX = Number.isFinite(e.x) ? e.x : 0;
            const finalRatio = clamp(safeX / w, 0, 1);
            const safeFinal = Number.isFinite(finalRatio) ? finalRatio : 0;
            ratioAnim.value = safeFinal;
            runOnJS(onScrubCommit)(safeFinal);
          }),
      [disabledShared, trackWidth, ratioAnim, onScrubCommit]
    );

    const composedGesture = useMemo(
      () => Gesture.Race(panGesture, tapGesture),
      [panGesture, tapGesture]
    );

    const handleLayout = useCallback(
      (e: LayoutChangeEvent) => {
        trackWidth.value = e.nativeEvent.layout.width;
      },
      [trackWidth]
    );

    const isMini = mini || !showTimeLabels;
    const thumbWidth = isMini ? 3.5 : 5;
    const thumbHeight = isMini ? 14 : 36;
    const trackHeight = isMini ? 6 : 14;
    const gapCutoutWidth = isMini ? 9 : 15;

    const fillStyle = useAnimatedStyle(() => {
      const w = trackWidth.value > 0 ? trackWidth.value : 1;
      return { width: w, transform: [{ translateX: (ratioAnim.value - 1) * w }] };
    });

    const thumbAnchorStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: ratioAnim.value * (trackWidth.value > 0 ? trackWidth.value : 1) }],
    }));

    const thumbActiveStyle = useAnimatedStyle(() => ({
      transform: [{ scaleX: thumbScaleAnim.value }, { scaleY: thumbScaleAnim.value }],
    }));

    const rippleActiveStyle = useAnimatedStyle(() => ({
      opacity: rippleOpacityAnim.value,
      transform: [{ scale: rippleScaleAnim.value }],
    }));

    const fillSeekStyle = useAnimatedStyle(() => ({
      opacity: 1 - 0.45 * seekingShared.value,
    }));

    const seekRingStyle = useAnimatedStyle(() => ({
      opacity: (1 - seekPulseAnim.value) * 0.55 * seekingShared.value,
      transform: [{ scale: 0.4 + seekPulseAnim.value * 1.3 }],
    }));

    return (
      <View style={[styles.container, style]}>
        <GestureDetector gesture={composedGesture}>
          <View
            onLayout={handleLayout}
            style={[styles.touchArea, isMini ? styles.touchAreaMini : styles.touchAreaFull, sliderStyle]}
          >
            <View pointerEvents="none" style={[styles.trackStage, { height: thumbHeight }]}>
              <View
                style={[
                  styles.trackBase,
                  {
                    height: trackHeight,
                    borderRadius: trackHeight / 2,
                    backgroundColor: maximumTrackTintColor,
                  },
                ]}
              >
                {bufferRatio > 0.001 && (
                  <View
                    style={[
                      styles.bufferBar,
                      {
                        height: trackHeight,
                        width: `${(bufferRatio * 100).toFixed(2)}%` as any,
                      },
                    ]}
                  />
                )}
                <Reanimated.View
                  style={[
                    styles.fillBar,
                    { height: trackHeight, backgroundColor: minimumTrackTintColor },
                    fillStyle,
                    fillSeekStyle,
                  ]}
                />
                {tocPoints.map((pt, i) => (
                  <View
                    key={i}
                    style={[
                      styles.tocPointDot,
                      {
                        left: `${(pt.ratio * 100).toFixed(2)}%` as any,
                        height: isMini ? 5 : 7,
                        width: isMini ? 5 : 7,
                        borderRadius: isMini ? 2.5 : 3.5,
                        marginTop: isMini ? -2.5 : -3.5,
                        marginLeft: isMini ? -2.5 : -3.5,
                      },
                    ]}
                  />
                ))}
                <View
                  style={[
                    styles.endStopDot,
                    {
                      width: isMini ? 3 : 4.5,
                      height: isMini ? 3 : 4.5,
                      borderRadius: 3,
                      backgroundColor: minimumTrackTintColor,
                    },
                  ]}
                />
              </View>
              <Reanimated.View
                style={[
                  styles.thumbAnchor,
                  {
                    height: thumbHeight,
                    width: gapCutoutWidth,
                    marginLeft: -gapCutoutWidth / 2,
                  },
                  thumbAnchorStyle,
                ]}
              >
                {!isMini && <Reanimated.View style={[styles.rippleHalo, rippleActiveStyle]} />}
                {seeking && (
                  <Reanimated.View style={[styles.seekRing, seekRingStyle]} />
                )}
                <Reanimated.View
                  style={[
                    styles.verticalThumb,
                    {
                      width: thumbWidth,
                      height: thumbHeight,
                      backgroundColor: thumbTintColor,
                    },
                    thumbActiveStyle,
                  ]}
                />
              </Reanimated.View>
            </View>
          </View>
        </GestureDetector>
        {showTimeLabels && (
          <View pointerEvents="none" style={[styles.timeRow, timeRowStyle]}>
            <TextInput
              ref={currentTimeInputRef}
              editable={false}
              defaultValue={formatTime(safeCurrentTime)}
              style={[
                styles.timeTextInput,
                timeTextStyle,
                seeking && styles.timeTextSeeking,
              ]}
            />
            <TextInput
              ref={durationTextInputRef}
              editable={false}
              defaultValue={formatTime(effDuration)}
              style={[styles.timeTextInputRight, timeTextStyle]}
            />
          </View>
        )}
      </View>
    );
  }
);

const styles = StyleSheet.create({
  container: { width: "100%" },
  touchArea: { width: "100%", justifyContent: "center" },
  touchAreaFull: { height: 44 },
  touchAreaMini: { height: 22 },
  trackStage: { width: "100%", justifyContent: "center", position: "relative" },
  trackBase: { width: "100%", overflow: "hidden", justifyContent: "center" },
  fillBar: { position: "absolute", left: 0, top: 0 },
  bufferBar: { position: "absolute", left: 0, top: 0, backgroundColor: "rgba(255, 255, 255, 0.22)" },
  seekRing: {
    position: "absolute",
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: "rgba(255, 255, 255, 0.85)",
  },
  timeTextSeeking: { color: "#9CA3AF" },
  endStopDot: { position: "absolute", right: 6, opacity: 0.9 },
  tocPointDot: {
    position: "absolute",
    top: "50%",
    backgroundColor: "#00D2B4",
    borderWidth: 1.2,
    borderColor: "#050614",
    zIndex: 4,
    opacity: 0.98,
  },
  thumbAnchor: {
    position: "absolute",
    left: 0,
    top: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  rippleHalo: {
    position: "absolute",
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(255, 255, 255, 0.18)",
  },
  verticalThumb: {
    borderRadius: 999,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.55,
    shadowRadius: 3,
    elevation: 4,
  },
  timeRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 4,
  },
  timeTextInput: {
    fontSize: 13,
    fontWeight: "600",
    color: "#E5E7EB",
    fontVariant: ["tabular-nums"],
    padding: 0,
    margin: 0,
    minWidth: 54,
    textAlign: "left",
  },
  timeTextInputRight: {
    fontSize: 13,
    fontWeight: "600",
    color: "#E5E7EB",
    fontVariant: ["tabular-nums"],
    padding: 0,
    margin: 0,
    minWidth: 54,
    textAlign: "right",
  },
});

export default SmoothAudioSlider;