import React, { memo, useCallback } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

interface AnimatedLikeButtonProps {
  isLiked: boolean;
  onPress: () => void;
  size?: number;
  inactiveColor?: string;
  activeColor?: string;
  style?: StyleProp<ViewStyle>;
}

const SPREADS = [-1, 0, 1] as const;

const BurstDot = ({
  spread,
  burst,
}: {
  spread: -1 | 0 | 1;
  burst: { value: number };
}) => {
  const dotStyle = useAnimatedStyle(() => {
    const p = burst.value;
    const opacity =
      p <= 0 || p >= 1
        ? 0
        : p < 0.2
          ? p / 0.2
          : p > 0.75
            ? (1 - p) / 0.25
            : 1;
    return {
      opacity,
      transform: [
        { translateY: interpolate(p, [0, 1], [0, -24 + spread * 5]) },
        { translateX: interpolate(p, [0, 1], [0, spread * 7]) },
        { scale: interpolate(p, [0, 1], [0.5, 1.15]) },
      ],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.particleDot,
        {
          left: 10 + spread * 7,
          backgroundColor: spread === 0 ? "#ffffff" : "#fb7185",
        },
        dotStyle,
      ]}
    />
  );
};

export const AnimatedLikeButton = memo(
  ({
    isLiked,
    onPress,
    size = 21,
    inactiveColor = "#9ca3af",
    activeColor = "#eb4040",
    style,
  }: AnimatedLikeButtonProps) => {
    const scale = useSharedValue(1);
    const burst = useSharedValue(0);

    const heartAnimStyle = useAnimatedStyle(() => ({
      transform: [{ scale: scale.value }],
    }));

    const handlePress = useCallback(() => {
      const willLike = !isLiked;
      cancelAnimation(scale);
      cancelAnimation(burst);

      if (willLike) {
        scale.value = withSequence(
          withTiming(0.84, { duration: 55, easing: Easing.out(Easing.quad) }),
          withSpring(1.22, { damping: 12, stiffness: 340, mass: 0.7 }),
          withSpring(1, { damping: 15, stiffness: 280, mass: 0.7 })
        );
        burst.value = 0;
        burst.value = withTiming(1, {
          duration: 400,
          easing: Easing.out(Easing.cubic),
        });
      } else {
        burst.value = 0;
        scale.value = withSequence(
          withTiming(0.86, { duration: 65, easing: Easing.out(Easing.quad) }),
          withSpring(1, { damping: 16, stiffness: 300, mass: 0.7 })
        );
      }

      onPress();
    }, [isLiked, onPress, scale, burst]);

    return (
      <Pressable
        onPress={handlePress}
        hitSlop={10}
        style={[styles.buttonWrap, style]}
      >
        <View style={styles.iconContainer}>
          <Animated.View style={heartAnimStyle}>
            <Svg
              width={size}
              height={size}
              viewBox="0 0 24 24"
              fill={isLiked ? activeColor : "none"}
              stroke={isLiked ? activeColor : inactiveColor}
              strokeWidth={2}
            >
              <Path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
            </Svg>
          </Animated.View>
          {SPREADS.map((spread) => (
            <BurstDot key={spread} spread={spread} burst={burst} />
          ))}
        </View>
      </Pressable>
    );
  }
);

const styles = StyleSheet.create({
  buttonWrap: {
    padding: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  iconContainer: {
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  particleDot: {
    position: "absolute",
    top: 4,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
});

export default AnimatedLikeButton;
