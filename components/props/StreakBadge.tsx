import React, { useRef, useMemo, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Image,
  Animated,
  Easing,
  StyleProp,
  ViewStyle,
  Platform,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import { useStreak } from "../../hooks/useStreak";

interface StreakBadgeProps {
  streak?: number;
  isCompletedToday?: boolean;
  onPress?: () => void;
  size?: "small" | "medium" | "large";
  style?: StyleProp<ViewStyle>;
}

interface ParticleConfig {
  id: number;
  leftPct: number;
  topPct: number;
  size: number;
  color: string;
  driftX: number;
  riseY: number;
  duration: number;
  delay: number;
}

const PARTICLE_CONFIGS: ParticleConfig[] = [
  { id: 1, leftPct: 54, topPct: 68, size: 2.5, color: "#FFD166", driftX: -3, riseY: -13, duration: 2200, delay: 0 },
  { id: 2, leftPct: 76, topPct: 72, size: 2, color: "#FFA200", driftX: 4, riseY: -15, duration: 2600, delay: 450 },
  { id: 3, leftPct: 88, topPct: 58, size: 2.2, color: "#FFE599", driftX: 2.5, riseY: -12, duration: 2000, delay: 900 },
  { id: 4, leftPct: 64, topPct: 45, size: 1.8, color: "#FF7B00", driftX: -2, riseY: -14, duration: 2400, delay: 1300 },
  { id: 5, leftPct: 42, topPct: 65, size: 2.2, color: "#FFB703", driftX: -3.5, riseY: -11, duration: 2300, delay: 700 },
  { id: 6, leftPct: 82, topPct: 40, size: 1.6, color: "#FFF3B0", driftX: 3, riseY: -12, duration: 2100, delay: 1650 },
];

const EmberParticle: React.FC<{ config: ParticleConfig }> = ({ config }) => {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let anim: Animated.CompositeAnimation | null = null;
    const timeout = setTimeout(() => {
      anim = Animated.loop(
        Animated.sequence([
          Animated.timing(progress, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
          Animated.timing(progress, {
            toValue: 1,
            duration: config.duration,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
        ])
      );
      anim.start();
    }, config.delay);

    return () => {
      clearTimeout(timeout);
      if (anim) anim.stop();
    };
  }, [config.delay, config.duration, progress]);

  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, config.riseY],
  });

  const translateX = progress.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, config.driftX * 0.6, config.driftX],
  });

  const opacity = progress.interpolate({
    inputRange: [0, 0.2, 0.75, 1],
    outputRange: [0, 0.85, 0.55, 0],
  });

  const scale = progress.interpolate({
    inputRange: [0, 0.35, 1],
    outputRange: [0.5, 1.15, 0.35],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: `${config.leftPct}%`,
        top: `${config.topPct}%`,
        width: config.size,
        height: config.size,
        borderRadius: config.size / 2,
        backgroundColor: config.color,
        opacity,
        transform: [{ translateX }, { translateY }, { scale }],
      }}
    />
  );
};

export const StreakBadge: React.FC<StreakBadgeProps> = ({
  streak: propStreak,
  isCompletedToday: propIsCompleted,
  onPress,
  size = "medium",
  style,
}) => {
  const { streak: hookStreak, isCompletedToday: hookIsCompleted } = useStreak();
  const navigation = useNavigation<any>();
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const aliveAnim = useRef(new Animated.Value(1)).current;

  // Prioritize explicit prop, otherwise use reactive hook streak
  const effectiveStreak =
    propStreak !== undefined
      ? propStreak
      : hookStreak;

  const effectiveCompleted =
    propIsCompleted !== undefined ? propIsCompleted : hookIsCompleted;

  // Active if streak > 0 OR completed today
  const isActive = effectiveStreak > 0 || effectiveCompleted;
  const displayCount = Math.max(0, effectiveStreak);

  useEffect(() => {
    if (!isActive) {
      aliveAnim.setValue(1);
      return;
    }
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(aliveAnim, {
          toValue: 1.035,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(aliveAnim, {
          toValue: 1,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, [isActive, aliveAnim]);

  const handlePressIn = () => {
    Animated.spring(scaleAnim, {
      toValue: 0.92,
      useNativeDriver: true,
      speed: 25,
      bounciness: 4,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scaleAnim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 25,
      bounciness: 4,
    }).start();
  };

  const handlePress = () => {
    if (onPress) {
      onPress();
    } else {
      try {
        navigation.navigate("DailyRewards");
      } catch (_) {}
    }
  };

  const dimensions = useMemo(() => {
    if (size === "small") return { width: 64, height: 27, fontSize: 13 };
    if (size === "large") return { width: 92, height: 39, fontSize: 19 };
    return { width: 76, height: 32, fontSize: 16 };
  }, [size]);

  return (
    <Pressable
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      style={[style]}
    >
      <Animated.View
        style={[
          styles.container,
          { width: dimensions.width, height: dimensions.height },
          { transform: [{ scale: scaleAnim }] },
        ]}
      >
        {/*
          Both plates remain permanently mounted to guarantee 0ms instant transition,
          zero texture unmount/re-decode latency, and zero visual flicker.
        */}
        <Image
          source={require("../../assets/streakoff.png")}
          style={[styles.plateImage, { opacity: isActive ? 0 : 1 }]}
          resizeMode="contain"
          fadeDuration={0}
        />
        <Image
          source={require("../../assets/streakon.png")}
          style={[styles.plateImage, { opacity: isActive ? 1 : 0 }]}
          resizeMode="contain"
          fadeDuration={0}
        />

        {/* Dynamic native text rendered only when streak is active (>0). streakoff.png already has the pristine metallic 0. */}
        {isActive && (
          <>
            <Animated.View
              style={[
                styles.numberSlot,
                { transform: [{ scale: aliveAnim }] },
              ]}
              pointerEvents="none"
            >
              <Text
                style={[
                  styles.streakNumber,
                  styles.streakNumberActive,
                  { fontSize: dimensions.fontSize },
                ]}
                numberOfLines={1}
              >
                {displayCount}
              </Text>
            </Animated.View>
            {displayCount > 0 &&
              PARTICLE_CONFIGS.map((p) => (
                <EmberParticle key={p.id} config={p} />
              ))}
          </>
        )}
      </Animated.View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  container: {
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
  },
  plateImage: {
    position: "absolute",
    left: 0,
    top: 0,
    width: "100%",
    height: "100%",
  },
  numberSlot: {
    position: "absolute",
    left: "48%",
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: "center",
    alignItems: "center",
  },
  streakNumber: {
    fontStyle: "italic",
    fontWeight: "900",
    textAlign: "center",
    includeFontPadding: false,
    letterSpacing: -0.5,
    paddingRight: 2,
    ...Platform.select({
      ios: {
        fontFamily: "System",
      },
      android: {
        fontFamily: "sans-serif",
      },
    }),
  },
  streakNumberActive: {
    color: "#FFA200", // Glowing fiery amber-gold matching the flame artwork
    textShadowColor: "rgba(255, 140, 0, 0.55)",
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 1 },
  },
  streakNumberInactive: {
    color: "#7A7880", // Muted silver-zinc matching the off flame
  },
});

export default StreakBadge;
