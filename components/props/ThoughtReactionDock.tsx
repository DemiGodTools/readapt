import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { MaterialIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import * as Haptics from "expo-haptics";
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";

const THOUGHT_REACTION_DISCOVERED_KEY = "@thought_reaction_discovered_v1";
let cachedHasDiscoveredReaction: boolean | null = null;

const DEFAULT_EMOJIS = ["🔥", "💡", "❤️", "👏", "🤯", "✨", "🤔"] as const;

const REACTION_LABEL_POOLS: Record<string, readonly string[]> = {
  "🔥": [
    "Pure fire",
    "Hits hard",
    "So true",
    "Straight heat",
    "Needed this",
    "Real talk",
    "Big facts",
    "Zero misses",
    "Heavy truth",
    "Bold take",
    "On point",
    "Dead on",
  ],
  "💡": [
    "Aha moment",
    "Click!",
    "New lens",
    "Clever angle",
    "Smart point",
    "Makes sense",
    "Eye-opener",
    "Good catch",
    "Sharp insight",
    "Clearer now",
    "Note taken",
    "Fresh angle",
  ],
  "❤️": [
    "Felt that",
    "Hits home",
    "Love this",
    "Deeply felt",
    "So real",
    "My favorite",
    "Heartfelt",
    "Means a lot",
    "Warm truth",
    "Close to heart",
    "Needed to hear",
    "Pure heart",
  ],
  "👏": [
    "Well said",
    "Spot on",
    "Nailed it",
    "Take a bow",
    "Respect",
    "Cleanly put",
    "Said it best",
    "Props",
    "Bravo",
    "Fair point",
    "Deserved",
    "100% this",
  ],
  "🤯": [
    "Mind blown",
    "Wait, what?!",
    "Wild take",
    "Whoa",
    "Shook",
    "Next level",
    "Unreal",
    "Brain melted",
    "Plot twist",
    "Stunned",
    "Insane point",
    "Didn't see that",
  ],
  "✨": [
    "Pure gold",
    "Timeless",
    "Saved this",
    "Rare gem",
    "Chef's kiss",
    "Magic",
    "Golden line",
    "Keep this",
    "Poetic",
    "Standout",
    "Clean",
    "Quietly brilliant",
  ],
  "🤔": [
    "Deep",
    "Mind-bending",
    "Fresh angle",
    "Food for thought",
    "Perspective shift",
    "Brain fuel",
    "Eye-opening",
    "Brilliant take",
    "Makes you think",
    "Pure insight",
    "Genius angle",
    "Next-level",
  ],
};


const FALLBACK_LABELS = [
  "Resonates",
  "Sharp take",
  "Felt deeply",
  "Spot on",
  "Mind blown",
  "Pure gold",
] as const;

const pickNextReactionLabel = (
  emoji: string,
  prevLabel: string | null,
  index = 0
): string => {
  const pool = REACTION_LABEL_POOLS[emoji];
  if (!pool || pool.length === 0) {
    return FALLBACK_LABELS[Math.abs(index) % FALLBACK_LABELS.length];
  }
  if (pool.length === 1) return pool[0];

  const prevIdx = prevLabel ? pool.indexOf(prevLabel) : -1;
  if (prevIdx === -1) {
    return pool[Math.floor(Math.random() * pool.length)];
  }
  const offset = 1 + Math.floor(Math.random() * (pool.length - 1));
  return pool[(prevIdx + offset) % pool.length];
};

interface BurstSpec {
  id: number;
  tx: number;
  ty: number;
  start: number;
  span: number;
  rot: number;
  scaleFrom: number;
  scaleTo: number;
}

// Normalized [0..1] timeline windows driven by a single 480ms UI-thread SharedValue
const BURST_SPECS: readonly BurstSpec[] = [
  { id: 0, tx: -22, ty: -34, start: 0.0, span: 0.75, rot: -14, scaleFrom: 0.55, scaleTo: 1.0 },
  { id: 1, tx: -6, ty: -48, start: 0.04, span: 0.84, rot: -4, scaleFrom: 0.6, scaleTo: 1.08 },
  { id: 2, tx: 12, ty: -44, start: 0.06, span: 0.82, rot: 8, scaleFrom: 0.58, scaleTo: 1.04 },
  { id: 3, tx: 26, ty: -30, start: 0.09, span: 0.74, rot: 16, scaleFrom: 0.5, scaleTo: 0.92 },
  { id: 4, tx: 0, ty: -26, start: 0.02, span: 0.68, rot: 0, scaleFrom: 0.45, scaleTo: 0.85 },
];

const BURST_DURATION_MS = 480;
const BURST_CLEANUP_MS = 520;

// Strictly non-bouncy fluid easing curves (exponential ease-out & clean ease-in)
const EASE_OUT_FLUID = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_IN_FLUID = Easing.bezier(0.4, 0, 1, 1);
const EASE_PRESS = Easing.out(Easing.cubic);

const TIMING_DOCK_OPEN = { duration: 220, easing: EASE_OUT_FLUID };
const TIMING_DOCK_CLOSE = { duration: 145, easing: EASE_IN_FLUID };
const TIMING_CHIP_ENTER = { duration: 220, easing: EASE_OUT_FLUID };
const TIMING_PRESS_IN = { duration: 85, easing: EASE_PRESS };
const TIMING_PRESS_OUT = { duration: 115, easing: EASE_PRESS };

const EMOJI_BTN_SIZE = 38;
const EMOJI_BTN_GAP = 4;
const DOCK_PADDING_H = 8;
const DOCK_HEIGHT = 50;

const triggerSelectionHaptic = () => {};

/**
 * Dual concentric ripple rings + soft center glow driven by a single SharedValue (zero bounce)
 */
const GratificationRing = memo(
  ({ burstProgress }: { burstProgress: SharedValue<number> }) => {
    const glowStyle = useAnimatedStyle(() => {
      "worklet";
      const raw = Math.min(1, Math.max(0, burstProgress.value / 0.5));
      const p = 1 - Math.pow(1 - raw, 3);
      const opacity =
        p < 0.25 ? (p / 0.25) * 0.5 : Math.max(0, (1 - (p - 0.25) / 0.75) * 0.5);
      return {
        opacity,
        transform: [{ scale: 0.55 + p * 0.9 }],
      };
    });

    const ring1Style = useAnimatedStyle(() => {
      "worklet";
      const raw = Math.min(1, Math.max(0, burstProgress.value / 0.79));
      const p = 1 - Math.pow(1 - raw, 3);
      const opacity =
        p < 0.16 ? (p / 0.16) * 0.85 : Math.max(0, (1 - (p - 0.16) / 0.84) * 0.85);
      return {
        opacity,
        transform: [{ scale: 0.55 + p * 1.4 }],
      };
    });

    const ring2Style = useAnimatedStyle(() => {
      "worklet";
      const raw = Math.min(1, Math.max(0, (burstProgress.value - 0.135) / 0.865));
      const p = 1 - Math.pow(1 - raw, 3);
      const opacity =
        p < 0.18 ? (p / 0.18) * 0.55 : Math.max(0, (1 - (p - 0.18) / 0.82) * 0.55);
      return {
        opacity,
        transform: [{ scale: 0.45 + p * 1.85 }],
      };
    });

    return (
      <>
        <Animated.View pointerEvents="none" style={[styles.gratificationGlow, glowStyle]} />
        <Animated.View pointerEvents="none" style={[styles.gratificationRing, ring1Style]} />
        <Animated.View pointerEvents="none" style={[styles.gratificationRingEcho, ring2Style]} />
      </>
    );
  }
);

GratificationRing.displayName = "GratificationRing";

const MicroBurstEmoji = memo(
  ({
    emoji,
    spec,
    burstProgress,
  }: {
    emoji: string;
    spec: BurstSpec;
    burstProgress: SharedValue<number>;
  }) => {
    const animStyle = useAnimatedStyle(() => {
      "worklet";
      const raw = Math.min(1, Math.max(0, (burstProgress.value - spec.start) / spec.span));
      const p = 1 - Math.pow(1 - raw, 3);
      const opacity =
        p <= 0
          ? 0
          : p < 0.15
          ? p / 0.15
          : p < 0.45
          ? 1
          : Math.max(0, 1 - (p - 0.45) / 0.55);
      const scale = spec.scaleFrom + (spec.scaleTo - spec.scaleFrom) * p;
      return {
        opacity,
        transform: [
          { translateX: spec.tx * p },
          { translateY: spec.ty * p },
          { scale },
          { rotate: `${spec.rot * p}deg` },
        ],
      };
    });

    return (
      <Animated.Text pointerEvents="none" style={[styles.burstEmoji, animStyle]}>
        {emoji}
      </Animated.Text>
    );
  }
);

MicroBurstEmoji.displayName = "MicroBurstEmoji";

const FloatingEmojiItem = memo(
  ({
    emoji,
    index,
    dockProgress,
    isCurrent,
    onPick,
  }: {
    emoji: string;
    index: number;
    dockProgress: SharedValue<number>;
    isCurrent: boolean;
    onPick: (emoji: string) => void;
  }) => {
    const pressProgress = useSharedValue(0);

    const handlePress = useCallback(() => {
      onPick(emoji);
    }, [emoji, onPick]);

    // Native UI-thread gesture handling (no JS responder round-trip)
    const tapGesture = useMemo(
      () =>
        Gesture.Tap()
          .maxDuration(400)
          .onBegin(() => {
            "worklet";
            pressProgress.value = withTiming(1, TIMING_PRESS_IN);
            runOnJS(triggerSelectionHaptic)();
          })
          .onFinalize(() => {
            "worklet";
            pressProgress.value = withTiming(0, TIMING_PRESS_OUT);
          })
          .onEnd((_e, success) => {
            "worklet";
            if (success) {
              runOnJS(handlePress)();
            }
          }),
      [pressProgress, handlePress]
    );

    const start = index * 0.055;
    const end = Math.min(1, start + 0.65);

    const animStyle = useAnimatedStyle(() => {
      "worklet";
      const ep = interpolate(dockProgress.value, [start, end], [0, 1], Extrapolation.CLAMP);
      const pp = pressProgress.value;
      const enterScale = 0.8 + ep * 0.2;
      const pressScale = 1 + pp * 0.14;
      return {
        opacity: ep,
        transform: [
          { translateY: (1 - ep) * 7 - pp * 3 },
          { scale: enterScale * pressScale },
        ],
      };
    });

    const hoverHaloStyle = useAnimatedStyle(() => ({
      opacity: pressProgress.value,
      transform: [{ scale: 0.85 + pressProgress.value * 0.15 }],
    }));

    return (
      <GestureDetector gesture={tapGesture}>
        <Animated.View
          style={[
            styles.floatingEmojiBtn,
            isCurrent && styles.floatingEmojiBtnCurrent,
            animStyle,
          ]}
        >
          <Animated.View
            pointerEvents="none"
            style={[styles.floatingEmojiPressHalo, hoverHaloStyle]}
          />
          <Text style={styles.floatingEmojiText}>{emoji}</Text>
          {isCurrent && <View pointerEvents="none" style={styles.currentEmojiDot} />}
        </Animated.View>
      </GestureDetector>
    );
  }
);

FloatingEmojiItem.displayName = "FloatingEmojiItem";

/**
 * 1. Selected Reaction Pill rendered cleanly below the Thought text
 */
export interface ThoughtSelectedBadgeProps {
  selectedEmoji: string | null;
  burstKey: number;
  emojis?: readonly string[];
  onPress?: (e: any) => void;
}

export const ThoughtSelectedBadge = memo(
  ({ selectedEmoji, burstKey, emojis = DEFAULT_EMOJIS, onPress }: ThoughtSelectedBadgeProps) => {
    const [activeBurstEmoji, setActiveBurstEmoji] = useState<string | null>(null);
    const burstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const prevEmojiRef = useRef<string | null>(selectedEmoji);
    const lastLabelByEmojiRef = useRef<Record<string, string>>({});
    const [hasDiscovered, setHasDiscovered] = useState<boolean>(
      () => cachedHasDiscoveredReaction === true
    );
    const [reactionLabel, setReactionLabel] = useState<string>(() => {
      if (!selectedEmoji) return "";
      const initial = pickNextReactionLabel(
        selectedEmoji,
        null,
        emojis.indexOf(selectedEmoji)
      );
      lastLabelByEmojiRef.current[selectedEmoji] = initial;
      return initial;
    });

    const pillProgress = useSharedValue(selectedEmoji ? 1 : 0);
    const switchPulse = useSharedValue(1);
    const emojiPop = useSharedValue(1);
    const burstProgress = useSharedValue(0);
    const shineProgress = useSharedValue(0);
    const pillWidth = useSharedValue(140);
    const pressScale = useSharedValue(1);

    useEffect(() => {
      if (cachedHasDiscoveredReaction !== null) return;
      let cancelled = false;
      AsyncStorage.getItem(THOUGHT_REACTION_DISCOVERED_KEY)
        .then((val) => {
          if (cancelled) return;
          const discovered = val === "1";
          cachedHasDiscoveredReaction = discovered;
          if (discovered) setHasDiscovered(true);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, []);

    useEffect(() => {
      if (selectedEmoji && !hasDiscovered) {
        cachedHasDiscoveredReaction = true;
        setHasDiscovered(true);
        AsyncStorage.setItem(THOUGHT_REACTION_DISCOVERED_KEY, "1").catch(() => {});
      }
    }, [selectedEmoji, hasDiscovered]);

    useEffect(() => {
      return () => {
        if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
      };
    }, []);

    useEffect(() => {
      if (!selectedEmoji) {
        prevEmojiRef.current = null;
        pillProgress.value = 0;
        burstProgress.value = 0;
        shineProgress.value = 0;
        setActiveBurstEmoji(null);
        setReactionLabel("");
        return;
      }

      const wasEmpty = prevEmojiRef.current === null;
      const emojiChanged = prevEmojiRef.current !== selectedEmoji;
      prevEmojiRef.current = selectedEmoji;

      if (emojiChanged || burstKey > 0) {
        const prevForEmoji = lastLabelByEmojiRef.current[selectedEmoji] ?? null;
        const nextLabel = pickNextReactionLabel(
          selectedEmoji,
          prevForEmoji,
          emojis.indexOf(selectedEmoji)
        );
        lastLabelByEmojiRef.current[selectedEmoji] = nextLabel;
        setReactionLabel(nextLabel);
      }

      if (wasEmpty) {
        pillProgress.value = 0;
        pillProgress.value = withTiming(1, TIMING_CHIP_ENTER);
      } else {
        pillProgress.value = 1;
        switchPulse.value = 0.95;
        switchPulse.value = withTiming(1, { duration: 190, easing: EASE_OUT_FLUID });
      }

      emojiPop.value = 0.74;
      emojiPop.value = withTiming(1, { duration: 200, easing: EASE_OUT_FLUID });

      if (burstKey > 0) {
        burstProgress.value = 0;
        burstProgress.value = withTiming(1, {
          duration: BURST_DURATION_MS,
          easing: Easing.linear,
        });

        shineProgress.value = 0;
        shineProgress.value = withDelay(
          45,
          withTiming(1, {
            duration: 640,
            easing: Easing.bezier(0.25, 0.8, 0.25, 1),
          })
        );

        setActiveBurstEmoji(selectedEmoji);
        if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
        burstTimerRef.current = setTimeout(() => {
          setActiveBurstEmoji(null);
          burstTimerRef.current = null;
        }, BURST_CLEANUP_MS);
      }
    }, [selectedEmoji, burstKey, pillProgress, switchPulse, emojiPop, burstProgress, shineProgress]);

    const handlePressIn = useCallback(() => {
      "worklet";
      if (!onPress) return;
      pressScale.value = withTiming(0.96, TIMING_PRESS_IN);
    }, [onPress, pressScale]);

    const handlePressOut = useCallback(() => {
      "worklet";
      if (!onPress) return;
      pressScale.value = withTiming(1, TIMING_PRESS_OUT);
    }, [onPress, pressScale]);

    const pillAnimatedStyle = useAnimatedStyle(() => {
      "worklet";
      const p = pillProgress.value;
      return {
        opacity: p,
        transform: [
          { translateY: (1 - p) * 8 },
          { scale: (0.93 + p * 0.07) * switchPulse.value * pressScale.value },
        ],
      };
    });

    const emojiAnimatedStyle = useAnimatedStyle(() => ({
      transform: [{ scale: emojiPop.value }],
    }));

    const shimmerStyle = useAnimatedStyle(() => {
      "worklet";
      const s = shineProgress.value;
      if (s <= 0 || s >= 1) {
        return {
          opacity: 0,
          transform: [{ translateX: -76 }, { rotate: "20deg" }],
        };
      }
      const opacity = interpolate(
        s,
        [0, 0.16, 0.8, 1],
        [0, 0.85, 0.85, 0],
        Extrapolation.CLAMP
      );
      const startX = -76;
      const endX = pillWidth.value + 24;
      return {
        opacity,
        transform: [
          { translateX: startX + s * (endX - startX) },
          { rotate: "20deg" },
        ],
      };
    });

    const ghostAnimatedStyle = useAnimatedStyle(() => ({
      transform: [{ scale: pressScale.value }],
    }));

    if (!selectedEmoji) {
      if (!onPress) return null;
      return (
        <View style={styles.selectedPillRow}>
          <Pressable
            onPress={onPress}
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 12 }}
            accessibilityLabel="React to thought"
          >
            <Animated.View style={[styles.ghostPill, ghostAnimatedStyle]}>
              <MaterialIcons name="add-reaction" size={14} color="#94A3B8" />
              <Text style={styles.ghostPillText}>
                {hasDiscovered ? "React" : "x2 tap to react"}
              </Text>
            </Animated.View>
          </Pressable>
        </View>
      );
    }

    return (
      <View style={styles.selectedPillRow}>
        {activeBurstEmoji && (
          <View pointerEvents="none" style={styles.burstLayer}>
            <GratificationRing burstProgress={burstProgress} />
            {BURST_SPECS.map((spec) => (
              <MicroBurstEmoji
                key={spec.id}
                emoji={activeBurstEmoji}
                spec={spec}
                burstProgress={burstProgress}
              />
            ))}
          </View>
        )}

        <Pressable
          disabled={!onPress}
          onPress={onPress}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
        >
          <Animated.View
            renderToHardwareTextureAndroid
            shouldRasterizeIOS
            onLayout={(e) => {
              pillWidth.value = e.nativeEvent.layout.width;
            }}
            style={[styles.selectedPill, pillAnimatedStyle]}
          >
            <LinearGradient
              colors={["rgba(28, 34, 52, 0.94)", "rgba(14, 18, 28, 0.97)"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            <View pointerEvents="none" style={styles.glassInnerBorder} />
            <LinearGradient
              pointerEvents="none"
              colors={[
                "rgba(255, 255, 255, 0)",
                "rgba(255, 255, 255, 0.28)",
                "rgba(255, 255, 255, 0)",
              ]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.glassTopSheen}
            />
            <Animated.View pointerEvents="none" style={[styles.pillShimmer, shimmerStyle]}>
              <LinearGradient
                colors={[
                  "rgba(255, 255, 255, 0)",
                  "rgba(255, 255, 255, 0.14)",
                  "rgba(255, 255, 255, 0.34)",
                  "rgba(255, 255, 255, 0.14)",
                  "rgba(255, 255, 255, 0)",
                ]}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>

            <Animated.View style={[styles.selectedPillEmojiWrap, emojiAnimatedStyle]}>
              <Text style={styles.selectedPillEmoji}>{selectedEmoji}</Text>
            </Animated.View>
            <Text style={styles.selectedPillText}>{reactionLabel}</Text>
          </Animated.View>
        </Pressable>
      </View>
    );
  }
);

ThoughtSelectedBadge.displayName = "ThoughtSelectedBadge";

/**
 * 2. Root-level Floating Glass Dock Overlay (Pre-mounted for zero-jank UI-thread open)
 */
export interface ThoughtReactionOverlayProps {
  visible: boolean;
  anchorX: number;
  anchorY: number;
  selectedEmoji: string | null;
  onSelectEmoji: (emoji: string) => void;
  onClose: () => void;
  emojis?: readonly string[];
}

export const ThoughtReactionOverlay = memo(
  ({
    visible,
    anchorX,
    anchorY,
    selectedEmoji,
    onSelectEmoji,
    onClose,
    emojis = DEFAULT_EMOJIS,
  }: ThoughtReactionOverlayProps) => {
    const { width: screenWidth, height: screenHeight } = useWindowDimensions();
    const dockProgress = useSharedValue(0);

    useEffect(() => {
      if (visible) {
        dockProgress.value = withTiming(1, TIMING_DOCK_OPEN);
      } else {
        dockProgress.value = withTiming(0, TIMING_DOCK_CLOSE);
      }
    }, [visible, dockProgress]);

    const dockWidth =
      emojis.length * EMOJI_BTN_SIZE +
      Math.max(0, emojis.length - 1) * EMOJI_BTN_GAP +
      DOCK_PADDING_H * 2;

    // Exact screen-space clamping right above the finger hold point
    const clampedLeft = useMemo(() => {
      const margin = 16;
      const maxX = Math.max(margin, screenWidth - dockWidth - margin);
      return Math.max(margin, Math.min(maxX, anchorX - dockWidth / 2));
    }, [anchorX, screenWidth, dockWidth]);

    const { clampedTop, isBelowFinger } = useMemo(() => {
      const minTop = 54;
      const maxTop = Math.max(minTop + 20, screenHeight - DOCK_HEIGHT - 90);
      const aboveFinger = anchorY - DOCK_HEIGHT - 16;
      if (aboveFinger < minTop) {
        return {
          clampedTop: Math.min(maxTop, anchorY + 20),
          isBelowFinger: true,
        };
      }
      return {
        clampedTop: Math.max(minTop, Math.min(maxTop, aboveFinger)),
        isBelowFinger: false,
      };
    }, [anchorY, screenHeight]);

    const scrimAnimatedStyle = useAnimatedStyle(() => ({
      opacity: dockProgress.value,
    }));

    const dockAnimatedStyle = useAnimatedStyle(() => {
      "worklet";
      const p = dockProgress.value;
      const dir = isBelowFinger ? -1 : 1;
      return {
        opacity: p,
        transform: [
          { translateY: (1 - p) * 10 * dir },
          { scale: 0.92 + p * 0.08 },
        ],
      };
    });

    const triggerGratification = useCallback(() => {}, []);

    const handlePick = useCallback(
      (emoji: string) => {
        triggerGratification();
        onSelectEmoji(emoji);
        onClose();
      },
      [triggerGratification, onSelectEmoji, onClose]
    );

    return (
      <View
        style={styles.rootOverlay}
        pointerEvents={visible ? "box-none" : "none"}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? "yes" : "no-hide-descendants"}
      >
        {/* Subtle scrim + outside tap catcher */}
        <Pressable
          style={StyleSheet.absoluteFill}
          pointerEvents={visible ? "auto" : "none"}
          onPress={onClose}
        >
          <Animated.View
            pointerEvents="none"
            style={[styles.scrimOverlay, scrimAnimatedStyle]}
          />
        </Pressable>

        <Animated.View
          pointerEvents={visible ? "auto" : "none"}
          renderToHardwareTextureAndroid
          shouldRasterizeIOS
          style={[
            styles.floatingDock,
            { left: clampedLeft, top: clampedTop, height: DOCK_HEIGHT },
            dockAnimatedStyle,
          ]}
        >
          <LinearGradient
            colors={["rgba(28, 34, 52, 0.94)", "rgba(14, 18, 28, 0.97)"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={styles.glassTopSheen} />
          <View pointerEvents="none" style={styles.glassInnerBorder} />

          {emojis.map((emoji, index) => (
            <FloatingEmojiItem
              key={emoji}
              emoji={emoji}
              index={index}
              dockProgress={dockProgress}
              isCurrent={selectedEmoji === emoji}
              onPick={handlePick}
            />
          ))}
        </Animated.View>
      </View>
    );
  }
);

ThoughtReactionOverlay.displayName = "ThoughtReactionOverlay";

const styles = StyleSheet.create({
  rootOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 999,
    elevation: 999,
  },
  scrimOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(4, 6, 12, 0.28)",
  },
  selectedPillRow: {
    marginTop: 12,
    alignSelf: "flex-start",
    position: "relative",
    overflow: "visible",
  },
  ghostPill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.09)",
  },
  ghostPillText: {
    fontSize: 12,
    fontWeight: "500",
    color: "#94A3B8",
    letterSpacing: 0.15,
  },
  selectedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingLeft: 7,
    paddingRight: 13,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(18, 22, 34, 0.94)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.16)",
    overflow: "hidden",
    ...(Platform.OS === "ios"
      ? {
          shadowColor: "#000000",
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.38,
          shadowRadius: 12,
        }
      : {
          elevation: 5,
        }),
  },
  pillShimmer: {
    position: "absolute",
    top: -16,
    bottom: -16,
    width: 72,
  },
  selectedPillEmojiWrap: {
    width: 24,
    height: 24,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  selectedPillEmoji: {
    fontSize: 14,
    lineHeight: 17,
  },
  selectedPillText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "#F8FAFC",
    letterSpacing: 0.25,
  },
  burstLayer: {
    position: "absolute",
    left: 19,
    top: 17,
    width: 1,
    height: 1,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 25,
    overflow: "visible",
  },
  gratificationGlow: {
    position: "absolute",
    width: 34,
    height: 34,
    borderRadius: 999,
    backgroundColor: "rgba(0, 210, 180, 0.36)",
  },
  gratificationRing: {
    position: "absolute",
    width: 32,
    height: 32,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: "#00D2B4",
    backgroundColor: "rgba(0, 210, 180, 0.08)",
  },
  gratificationRingEcho: {
    position: "absolute",
    width: 32,
    height: 32,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(153, 246, 228, 0.72)",
  },
  burstEmoji: {
    position: "absolute",
    fontSize: 15,
  },
  floatingDock: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    gap: EMOJI_BTN_GAP,
    paddingHorizontal: DOCK_PADDING_H,
    borderRadius: 999,
    backgroundColor: "rgba(18, 22, 34, 0.94)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.16)",
    overflow: "hidden",
    ...(Platform.OS === "ios"
      ? {
          shadowColor: "#000000",
          shadowOffset: { width: 0, height: 10 },
          shadowOpacity: 0.45,
          shadowRadius: 18,
        }
      : {
          elevation: 8,
        }),
  },
  glassTopSheen: {
    position: "absolute",
    top: 0,
    left: 14,
    right: 14,
    height: 1,
    backgroundColor: "rgba(255, 255, 255, 0.24)",
  },
  glassInnerBorder: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.05)",
  },
  floatingEmojiBtn: {
    width: EMOJI_BTN_SIZE,
    height: EMOJI_BTN_SIZE,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  floatingEmojiBtnCurrent: {
    backgroundColor: "rgba(0, 210, 180, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.48)",
  },
  floatingEmojiPressHalo: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.14)",
  },
  floatingEmojiText: {
    fontSize: 19,
    lineHeight: 22,
  },
  currentEmojiDot: {
    position: "absolute",
    bottom: 2,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#00D2B4",
  },
});

export default ThoughtReactionOverlay;
