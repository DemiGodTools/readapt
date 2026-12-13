import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import {
  getCachedThoughtReaction,
  hydrateThoughtReaction,
  lockThoughtReaction,
  PERSIST_THOUGHT_REACTION,
  THOUGHT_REACTIONS,
  type ThoughtReaction,
} from "../../lib/thoughtStorage";

interface ThoughtReactionDockProps {
  thoughtId: string;
}

interface ParticleConfig {
  id: number;
  dx: number;
  dy: number;
  delay: number;
  duration: number;
  rotateDeg: number;
  startScale: number;
}

// Distinct, expressive labels per reaction (dynamic mapping + safe fallback)
const REACTION_LABELS: Record<string, string> = {
  "🔥": "Fired up",
  "💡": "Insightful",
  "❤️": "Felt deeply",
  "👏": "Spot on",
  "🤯": "Mind blown",
  "✨": "Pure gold",
  "🙌": "Resonates",
  "💯": "100% this",
};

const FALLBACK_LABELS = [
  "Resonates",
  "Sharp take",
  "Felt deeply",
  "Spot on",
  "Mind blown",
  "Pure gold",
];

const getReactionLabel = (emoji: ThoughtReaction, index = 0): string => {
  if (REACTION_LABELS[emoji]) return REACTION_LABELS[emoji];
  return FALLBACK_LABELS[Math.abs(index) % FALLBACK_LABELS.length];
};

// Lightweight particle trajectories (GPU-friendly transform + opacity only)
const PARTICLE_CONFIGS: readonly ParticleConfig[] = [
  { id: 0, dx: -18, dy: -46, delay: 0, duration: 360, rotateDeg: -10, startScale: 0.75 },
  { id: 1, dx: 0, dy: -56, delay: 25, duration: 400, rotateDeg: 6, startScale: 0.85 },
  { id: 2, dx: 18, dy: -44, delay: 40, duration: 360, rotateDeg: 10, startScale: 0.72 },
];

const PARTICLE_CLEANUP_MS = 480;
const TIMING_SNAP = { duration: 150, easing: Easing.out(Easing.cubic) };
const TIMING_POP_IN = { duration: 180, easing: Easing.out(Easing.cubic) };
const TIMING_MORPH = { duration: 210, easing: Easing.out(Easing.cubic) };

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const FloatingParticle = memo(
  ({ emoji, config }: { emoji: ThoughtReaction; config: ParticleConfig }) => {
    const progress = useSharedValue(0);

    useEffect(() => {
      progress.value = 0;
      progress.value = withDelay(
        config.delay,
        withTiming(1, {
          duration: config.duration,
          easing: Easing.out(Easing.cubic),
        })
      );
    }, [config.delay, config.duration, progress]);

    const animatedStyle = useAnimatedStyle(() => {
      const p = progress.value;
      const opacity = p < 0.25 ? p / 0.25 : Math.max(0, 1 - (p - 0.25) / 0.75);
      const scale =
        p < 0.3
          ? config.startScale + (1.08 - config.startScale) * (p / 0.3)
          : 1.08 - 0.28 * ((p - 0.3) / 0.7);

      return {
        opacity,
        transform: [
          { translateX: config.dx * p },
          { translateY: config.dy * p },
          { scale },
          { rotate: `${config.rotateDeg * p}deg` },
        ],
      };
    });

    return (
      <Animated.Text
        pointerEvents="none"
        style={[styles.particleEmoji, animatedStyle]}
      >
        {emoji}
      </Animated.Text>
    );
  }
);

FloatingParticle.displayName = "FloatingParticle";

interface ReactionOptionProps {
  emoji: ThoughtReaction;
  isSelected: boolean;
  isLocked: boolean;
  onSelect: (emoji: ThoughtReaction) => void;
}

const ReactionOption = memo(
  ({ emoji, isSelected, isLocked, onSelect }: ReactionOptionProps) => {
    const scaleSV = useSharedValue(1);

    useEffect(() => {
      if (isSelected) {
        scaleSV.value = 0.88;
        scaleSV.value = withTiming(1.06, TIMING_POP_IN);
      } else {
        scaleSV.value = withTiming(1, TIMING_SNAP);
      }
    }, [isSelected, scaleSV]);

    const handlePressIn = useCallback(() => {
      "worklet";
      if (isLocked) return;
      scaleSV.value = withTiming(0.86, TIMING_SNAP);
    }, [isLocked, scaleSV]);

    const handlePressOut = useCallback(() => {
      "worklet";
      if (isLocked) return;
      scaleSV.value = withTiming(1, TIMING_SNAP);
    }, [isLocked, scaleSV]);

    const handlePress = useCallback(() => {
      if (isLocked) return;
      onSelect(emoji);
    }, [emoji, isLocked, onSelect]);

    const animatedStyle = useAnimatedStyle(() => ({
      transform: [{ scale: scaleSV.value }],
    }));

    return (
      <AnimatedPressable
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={handlePress}
        disabled={isLocked}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={`React with ${emoji}`}
        accessibilityState={{ selected: isSelected, disabled: isLocked }}
        style={[
          styles.emojiButton,
          isSelected && styles.emojiButtonSelected,
          animatedStyle,
        ]}
      >
        <Text style={styles.emojiText}>{emoji}</Text>
      </AnimatedPressable>
    );
  }
);

ReactionOption.displayName = "ReactionOption";

const ThoughtReactionDock: React.FC<ThoughtReactionDockProps> = ({
  thoughtId,
}) => {
  const [selectedReaction, setSelectedReaction] =
    useState<ThoughtReaction | null>(() => getCachedThoughtReaction(thoughtId) ?? null);
  const [burstEmoji, setBurstEmoji] = useState<ThoughtReaction | null>(null);

  const isLockedRef = useRef<boolean>(selectedReaction !== null);
  const cleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockProgress = useSharedValue(selectedReaction ? 1 : 0);
  const labelOpacity = useSharedValue(selectedReaction ? 1 : 0);

  useEffect(() => {
    let active = true;
    const cached = getCachedThoughtReaction(thoughtId);

    if (cached !== undefined) {
      setSelectedReaction(cached);
      isLockedRef.current = cached !== null;
      lockProgress.value = cached ? 1 : 0;
      labelOpacity.value = cached ? 1 : 0;
      setBurstEmoji(null);
      return;
    }

    hydrateThoughtReaction(thoughtId).then((persisted) => {
      if (!active) return;
      setSelectedReaction(persisted);
      isLockedRef.current = persisted !== null;
      lockProgress.value = persisted ? 1 : 0;
      labelOpacity.value = persisted ? 1 : 0;
      setBurstEmoji(null);
    });

    return () => {
      active = false;
    };
  }, [thoughtId, lockProgress, labelOpacity]);

  useEffect(() => {
    return () => {
      if (cleanupTimerRef.current) {
        clearTimeout(cleanupTimerRef.current);
      }
    };
  }, []);

  const handleSelect = useCallback(
    (emoji: ThoughtReaction) => {
      if (isLockedRef.current || !thoughtId) return;
      isLockedRef.current = true;

      const locked = lockThoughtReaction(thoughtId, emoji);
      setSelectedReaction(locked);

      // Crisp iOS-style two-step tactile feedback without blocking UI thread
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        .then(() => {
          setTimeout(() => {
            Haptics.selectionAsync().catch(() => {});
          }, 55);
        })
        .catch(() => {});

      lockProgress.value = withTiming(1, TIMING_MORPH);
      labelOpacity.value = 0;
      labelOpacity.value = withDelay(50, withTiming(1, TIMING_POP_IN));

      setBurstEmoji(locked);
      if (cleanupTimerRef.current) {
        clearTimeout(cleanupTimerRef.current);
      }
      cleanupTimerRef.current = setTimeout(() => {
        setBurstEmoji(null);
        cleanupTimerRef.current = null;
      }, PARTICLE_CLEANUP_MS);
    },
    [thoughtId, lockProgress, labelOpacity]
  );

  const handleResetForTesting = useCallback(() => {
    if (PERSIST_THOUGHT_REACTION) return;
    isLockedRef.current = false;
    setSelectedReaction(null);
    setBurstEmoji(null);
    labelOpacity.value = withTiming(0, TIMING_SNAP);
    lockProgress.value = withTiming(0, TIMING_MORPH);
  }, [lockProgress, labelOpacity]);

  const pillAnimatedStyle = useAnimatedStyle(() => {
    const backgroundColor = interpolateColor(
      lockProgress.value,
      [0, 1],
      ["rgba(255, 255, 255, 0.07)", "rgba(0, 210, 180, 0.16)"]
    );
    const borderColor = interpolateColor(
      lockProgress.value,
      [0, 1],
      ["rgba(255, 255, 255, 0.14)", "rgba(0, 210, 180, 0.55)"]
    );

    return {
      backgroundColor,
      borderColor,
    };
  });

  const labelAnimatedStyle = useAnimatedStyle(() => ({
    opacity: labelOpacity.value,
    transform: [
      { translateX: (1 - labelOpacity.value) * 6 },
    ],
  }));

  const isLocked = selectedReaction !== null;
  const visibleReactions = isLocked
    ? THOUGHT_REACTIONS.filter((r) => r === selectedReaction)
    : THOUGHT_REACTIONS;

  const reactionLabel = useMemo(() => {
    if (!selectedReaction) return "";
    const idx = THOUGHT_REACTIONS.indexOf(selectedReaction);
    return getReactionLabel(selectedReaction, idx);
  }, [selectedReaction]);

  return (
    <View style={styles.outerWrapper}>
      {burstEmoji && (
        <View pointerEvents="none" style={styles.particleLayer}>
          {PARTICLE_CONFIGS.map((config) => (
            <FloatingParticle
              key={config.id}
              emoji={burstEmoji}
              config={config}
            />
          ))}
        </View>
      )}

      <Animated.View
        style={[
          styles.pill,
          isLocked && styles.pillLocked,
          pillAnimatedStyle,
        ]}
      >
        {/* Subtle top iOS glass specular highlight */}
        <View pointerEvents="none" style={styles.glassHighlight} />

        {visibleReactions.map((emoji) => (
          <ReactionOption
            key={emoji}
            emoji={emoji}
            isSelected={selectedReaction === emoji}
            isLocked={isLocked}
            onSelect={handleSelect}
          />
        ))}

        {isLocked && (
          <Animated.Text
            onPress={!PERSIST_THOUGHT_REACTION ? handleResetForTesting : undefined}
            style={[styles.lockedLabel, labelAnimatedStyle]}
          >
            {reactionLabel}
          </Animated.Text>
        )}
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  outerWrapper: {
    height: 40,
    marginTop: 14,
    alignSelf: "flex-start",
    justifyContent: "center",
    overflow: "visible",
  },
  particleLayer: {
    position: "absolute",
    left: 18,
    top: 6,
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 20,
    overflow: "visible",
  },
  particleEmoji: {
    position: "absolute",
    fontSize: 15,
  },
  pill: {
    height: 40,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 6,
    gap: 2,
    overflow: "hidden",
    backgroundColor: "rgba(255, 255, 255, 0.07)",
  },
  pillLocked: {
    paddingLeft: 6,
    paddingRight: 14,
  },
  glassHighlight: {
    position: "absolute",
    top: 0,
    left: 10,
    right: 10,
    height: 1,
    backgroundColor: "rgba(255, 255, 255, 0.16)",
  },
  emojiButton: {
    width: 32,
    height: 32,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  emojiButtonSelected: {
    width: 28,
    height: 28,
    backgroundColor: "rgba(0, 210, 180, 0.14)",
  },
  emojiText: {
    fontSize: 17,
    lineHeight: 20,
  },
  lockedLabel: {
    marginLeft: 6,
    fontSize: 12.5,
    fontWeight: "700",
    color: "#E6FFFA",
    letterSpacing: 0.25,
  },
});

export default memo(ThoughtReactionDock);