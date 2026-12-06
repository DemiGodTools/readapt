import React, { memo, useEffect, useMemo, useCallback } from "react";
import { View, StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import pallete from "../../lib/Colors";
import { SLIDER_TRACK_HEIGHT } from "../../types/Reader";

interface VerticalSizeSliderProps {
  visible: boolean;
  minSize: number;
  maxSize: number;
  currentSize: number;
  color: string;
  onChangeSize: (newSize: number) => void;
  bottomOffset: number;
}

export const VerticalSizeSlider = memo(
  ({
    visible,
    minSize,
    maxSize,
    currentSize,
    color,
    onChangeSize,
    bottomOffset,
  }: VerticalSizeSliderProps) => {
    const initialRatio = Math.max(
      0,
      Math.min(1, (currentSize - minSize) / (maxSize - minSize))
    );
    const ratio = useSharedValue(initialRatio);
    const startRatio = useSharedValue(initialRatio);
    const thumbScale = useSharedValue(1);

    useEffect(() => {
      const nextRatio = Math.max(
        0,
        Math.min(1, (currentSize - minSize) / (maxSize - minSize))
      );
      ratio.value = withTiming(nextRatio, { duration: 90 });
    }, [currentSize, minSize, maxSize, ratio]);

    const commitSizeToJS = useCallback(
      (r: number) => {
        const computed = minSize + r * (maxSize - minSize);
        const rounded = Math.round(computed * 2) / 2;
        onChangeSize(rounded);
      },
      [minSize, maxSize, onChangeSize]
    );

    const panGesture = useMemo(
      () =>
        Gesture.Pan()
          .minDistance(0)
          .onBegin((e) => {
            "worklet";
            const clampedY = Math.max(0, Math.min(SLIDER_TRACK_HEIGHT, e.y));
            const newR = 1 - clampedY / SLIDER_TRACK_HEIGHT;
            ratio.value = newR;
            startRatio.value = newR;
            thumbScale.value = withTiming(1.22, { duration: 100 });
          })
          .onUpdate((e) => {
            "worklet";
            const deltaRatio = -e.translationY / SLIDER_TRACK_HEIGHT;
            const nextR = Math.max(
              0,
              Math.min(1, startRatio.value + deltaRatio)
            );
            ratio.value = nextR;
          })
          .onFinalize(() => {
            "worklet";
            thumbScale.value = withTiming(1, { duration: 120 });
            runOnJS(commitSizeToJS)(ratio.value);
          }),
      [commitSizeToJS, ratio, startRatio, thumbScale]
    );

    const fillAnimatedStyle = useAnimatedStyle(() => ({
      height: ratio.value * SLIDER_TRACK_HEIGHT,
    }));

    const thumbAnimatedStyle = useAnimatedStyle(() => {
      const topPos = (1 - ratio.value) * SLIDER_TRACK_HEIGHT;
      return {
        transform: [{ translateY: topPos - 10 }, { scale: thumbScale.value }],
      };
    });

    const previewDotAnimatedStyle = useAnimatedStyle(() => {
      const size = minSize + ratio.value * (maxSize - minSize);
      const clampedPreview = Math.max(4, Math.min(28, size));
      return {
        width: clampedPreview,
        height: clampedPreview,
        borderRadius: clampedPreview / 2,
      };
    });

    if (!visible) return null;

    return (
      <View style={[styles.verticalSliderCard, { bottom: bottomOffset }]}>
        <View style={styles.sliderPreviewBox}>
          <Reanimated.View
            style={[
              { backgroundColor: color === "#000000" ? "#ffffff" : color },
              previewDotAnimatedStyle,
            ]}
          />
        </View>
        <GestureDetector gesture={panGesture}>
          <View style={styles.sliderGestureArea}>
            <View style={styles.sliderTrackBg}>
              <Reanimated.View
                style={[
                  styles.sliderTrackFill,
                  { backgroundColor: pallete.accent },
                  fillAnimatedStyle,
                ]}
              />
            </View>
            <Reanimated.View
              style={[
                styles.sliderThumb,
                { borderColor: pallete.accent },
                thumbAnimatedStyle,
              ]}
            />
          </View>
        </GestureDetector>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  verticalSliderCard: {
    position: "absolute",
    right: 16,
    width: 52,
    backgroundColor: "rgba(18, 18, 26, 0.96)",
    borderRadius: 26,
    paddingVertical: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 25,
  },
  sliderPreviewBox: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  sliderGestureArea: {
    width: 44,
    height: SLIDER_TRACK_HEIGHT,
    alignItems: "center",
    justifyContent: "flex-start",
  },
  sliderTrackBg: {
    width: 6,
    height: SLIDER_TRACK_HEIGHT,
    borderRadius: 3,
    backgroundColor: "rgba(255,255,255,0.14)",
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  sliderTrackFill: {
    width: "100%",
    borderRadius: 3,
  },
  sliderThumb: {
    position: "absolute",
    top: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#ffffff",
    borderWidth: 3,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 5,
  },
});
