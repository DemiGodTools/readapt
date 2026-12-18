import React, { useEffect, useState, memo } from "react";
import { View, StyleSheet, StyleProp, ViewStyle, LayoutChangeEvent } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  Easing,
  cancelAnimation,
} from "react-native-reanimated";

export interface ShimmerProps {
  shimmerColors?: string[];
  style?: StyleProp<ViewStyle>;
  width?: number;
  height?: number;
  duration?: number;
  visible?: boolean;
  children?: React.ReactNode;
  LinearGradient?: any;
  shimmerStyle?: StyleProp<ViewStyle>;
  [key: string]: any;
}

const DEFAULT_COLORS = ["#1a1a1a", "#262626", "#1a1a1a"];

/**
 * Drop-in Reanimated replacement for `react-native-shimmer-placeholder`.
 * Preserves the exact sweeping LinearGradient shimmer look without using
 * RN's legacy `Animated` native driver (which crashes on Android RN 0.81.5
 * with FrameBasedAnimationDriver "frame index < 0").
 */
const Shimmer = memo(
  ({
    shimmerColors = DEFAULT_COLORS,
    style,
    width,
    height,
    duration = 1200,
    visible = false,
    children,
  }: ShimmerProps) => {
    const [layoutWidth, setLayoutWidth] = useState<number>(
      typeof width === "number" && width > 0 ? width : 220
    );
    const translateX = useSharedValue(-layoutWidth);

    useEffect(() => {
      if (visible) return;
      const span = Math.max(layoutWidth, 80);
      translateX.value = -span;
      translateX.value = withRepeat(
        withTiming(span, {
          duration,
          easing: Easing.linear,
        }),
        -1,
        false
      );
      return () => {
        cancelAnimation(translateX);
      };
    }, [visible, layoutWidth, duration, translateX]);

    const sweepStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: translateX.value }],
    }));

    const handleLayout = (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      if (w > 0 && Math.abs(w - layoutWidth) > 2) {
        setLayoutWidth(w);
      }
    };

    if (visible && children) {
      return <>{children}</>;
    }

    const baseColor = shimmerColors[0] || DEFAULT_COLORS[0];
    const gradColors =
      shimmerColors.length >= 2
        ? (shimmerColors as [string, string, ...string[]])
        : (DEFAULT_COLORS as [string, string, ...string[]]);

    return (
      <View
        onLayout={handleLayout}
        style={[
          styles.container,
          { backgroundColor: baseColor },
          width !== undefined ? { width } : null,
          height !== undefined ? { height } : null,
          style,
        ]}
      >
        <Animated.View style={[StyleSheet.absoluteFillObject, sweepStyle]}>
          <LinearGradient
            colors={gradColors}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFillObject}
          />
        </Animated.View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  container: {
    overflow: "hidden",
  },
});

export default Shimmer;
