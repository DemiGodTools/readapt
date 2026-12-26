import React, { useCallback, memo } from "react";
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from "react-native";
import Svg, { Rect, Polygon } from "react-native-svg";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  interpolate,
} from "react-native-reanimated";
import { IChapter } from "../../types/Chapter";
import {
  useGlobalAudioActions,
  useAudioIsPlaying,
  useAudioIsBuffering,
  useAudioCurrentTrackId,
  useAudioError,
  getTrackId,
} from "../../hooks/useGlobalAudio";
import { triggerTactileHaptic } from "../props/SmoothAudioSlider";
import {
  DEFAULT_AUDIO_THEME,
  type AudioControlTheme,
} from "../../lib/coverPalette";

const colors = {
  ctlPillBg: "#F4F6F6",
  ctlPillIcon: "#0D1313",
  ctlSkipBg: "#1E2626",
  ctlSkipIcon: "#E2E8E8",
};

interface PlaybackButtonsProps {
  skipBy: (amount: number) => void;
  canSeek: boolean;
  source: IChapter | null;
  initialPositionSec?: number;
  theme?: AudioControlTheme;
}

export const PlaybackButtons = memo(
  ({
    skipBy,
    canSeek,
    source,
    initialPositionSec = 0,
    theme = DEFAULT_AUDIO_THEME,
  }: PlaybackButtonsProps) => {
    const sourceId = getTrackId(source);
    const currentTrackId = useAudioCurrentTrackId();
    const isPlaying = useAudioIsPlaying(sourceId);
    const isBuffering = useAudioIsBuffering(sourceId);
    const audioError = useAudioError(sourceId);
    const { playTrack, togglePlay, retryCurrentTrack } = useGlobalAudioActions();

    const playPressAnim = useSharedValue(0);
    const leftSkipAnim = useSharedValue(0);
    const rightSkipAnim = useSharedValue(0);
    const playRippleScale = useSharedValue(0.2);
    const playRippleOpacity = useSharedValue(0);

    const triggerRipple = useCallback(() => {
      playRippleScale.value = 0.2;
      playRippleOpacity.value = 0.24;
      playRippleScale.value = withTiming(2.3, { duration: 320 });
      playRippleOpacity.value = withTiming(0, { duration: 320 });
    }, [playRippleScale, playRippleOpacity]);

    const handlePlayAction = useCallback(() => {
      if (!source) return;
      triggerTactileHaptic("medium");
      triggerRipple();
      const isSameTrack = currentTrackId !== "" && currentTrackId === sourceId;
      if (isSameTrack) {
        if (audioError) {
          retryCurrentTrack();
        } else {
          togglePlay();
        }
      } else {
        playTrack(source, initialPositionSec);
      }
    }, [
      source,
      sourceId,
      currentTrackId,
      audioError,
      togglePlay,
      retryCurrentTrack,
      playTrack,
      initialPositionSec,
      triggerRipple,
    ]);

    const onPlayPressIn = useCallback(() => {
      playPressAnim.value = withTiming(1, { duration: 65 });
    }, [playPressAnim]);
    const onPlayPressOut = useCallback(() => {
      playPressAnim.value = withSpring(0, { damping: 16, stiffness: 480, mass: 0.45 });
    }, [playPressAnim]);
    const onLeftPressIn = useCallback(() => {
      triggerTactileHaptic("light");
      leftSkipAnim.value = withTiming(1, { duration: 65 });
    }, [leftSkipAnim]);
    const onLeftPressOut = useCallback(() => {
      leftSkipAnim.value = withSpring(0, { damping: 16, stiffness: 480, mass: 0.45 });
    }, [leftSkipAnim]);
    const onRightPressIn = useCallback(() => {
      triggerTactileHaptic("light");
      rightSkipAnim.value = withTiming(1, { duration: 65 });
    }, [rightSkipAnim]);
    const onRightPressOut = useCallback(() => {
      rightSkipAnim.value = withSpring(0, { damping: 16, stiffness: 480, mass: 0.45 });
    }, [rightSkipAnim]);

    const leftBtnAnimStyle = useAnimatedStyle(() => ({
      transform: [
        { translateX: interpolate(playPressAnim.value, [0, 1], [0, -6]) },
        { scaleX: interpolate(leftSkipAnim.value, [0, 1], [1, 1.1]) },
        { scaleY: interpolate(leftSkipAnim.value, [0, 1], [1, 0.94]) },
      ],
    }));

    const rightBtnAnimStyle = useAnimatedStyle(() => ({
      transform: [
        { translateX: interpolate(playPressAnim.value, [0, 1], [0, 6]) },
        { scaleX: interpolate(rightSkipAnim.value, [0, 1], [1, 1.1]) },
        { scaleY: interpolate(rightSkipAnim.value, [0, 1], [1, 0.94]) },
      ],
    }));

    const mainPlayAnimStyle = useAnimatedStyle(() => ({
      transform: [
        { scaleX: interpolate(playPressAnim.value, [0, 1], [1, 1.08]) },
        { scaleY: interpolate(playPressAnim.value, [0, 1], [1, 0.95]) },
      ],
    }));

    const mainPlayInnerStyle = useAnimatedStyle(() => ({
      transform: [{ scaleX: interpolate(playPressAnim.value, [0, 1], [1, 0.92]) }],
    }));

    const rippleAnimStyle = useAnimatedStyle(() => ({
      opacity: playRippleOpacity.value,
      transform: [{ scale: playRippleScale.value }],
    }));

    const iconStroke = canSeek ? colors.ctlSkipIcon : "rgba(255,255,255,0.25)";
    const showLoadingSpinner = isBuffering && isPlaying;

    return (
      <View style={styles.playbackButtonsRow}>
        <Pressable
          onPress={() => skipBy(-15)}
          onPressIn={onLeftPressIn}
          onPressOut={onLeftPressOut}
          hitSlop={8}
          disabled={!canSeek}
        >
          <Reanimated.View style={[styles.circleSkipBtn, leftBtnAnimStyle]}>
            <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
              <Polygon points="11,19 2,12 11,5" stroke={iconStroke} strokeWidth="2" strokeLinejoin="round" fill="none" />
              <Polygon points="22,19 13,12 22,5" stroke={iconStroke} strokeWidth="2" strokeLinejoin="round" fill="none" />
            </Svg>
          </Reanimated.View>
        </Pressable>

        <Pressable
          onPress={handlePlayAction}
          onPressIn={onPlayPressIn}
          onPressOut={onPlayPressOut}
          hitSlop={8}
          disabled={!source}
        >
          <Reanimated.View
            style={[
              styles.mainPlayBtn,
              { backgroundColor: theme.pillBg },
              mainPlayAnimStyle,
            ]}
          >
            <Reanimated.View
              pointerEvents="none"
              style={[
                styles.playRippleCircle,
                { backgroundColor: theme.rippleBg },
                rippleAnimStyle,
              ]}
            />
            <Reanimated.View style={[styles.mainPlayInner, mainPlayInnerStyle]}>
              {showLoadingSpinner ? (
                <ActivityIndicator size="small" color={theme.pillIcon} />
              ) : isPlaying ? (
                <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                  <Rect x="6" y="5" width="4.2" height="14" rx="1" stroke={theme.pillIcon} strokeWidth="2.2" />
                  <Rect x="13.8" y="5" width="4.2" height="14" rx="1" stroke={theme.pillIcon} strokeWidth="2.2" />
                </Svg>
              ) : (
                <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                  <Polygon points="7,5 19,12 7,19" stroke={theme.pillIcon} strokeWidth="2.2" strokeLinejoin="round" fill="none" />
                </Svg>
              )}
              <Text style={[styles.playBtnText, { color: theme.pillIcon }]}>
                {audioError ? "Retry" : showLoadingSpinner ? "Loading" : isPlaying ? "Pause" : "Play"}
              </Text>
            </Reanimated.View>
          </Reanimated.View>
        </Pressable>

        <Pressable
          onPress={() => skipBy(15)}
          onPressIn={onRightPressIn}
          onPressOut={onRightPressOut}
          hitSlop={8}
          disabled={!canSeek}
        >
          <Reanimated.View style={[styles.circleSkipBtn, rightBtnAnimStyle]}>
            <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
              <Polygon points="2,19 11,12 2,5" stroke={iconStroke} strokeWidth="2" strokeLinejoin="round" fill="none" />
              <Polygon points="13,19 22,12 13,5" stroke={iconStroke} strokeWidth="2" strokeLinejoin="round" fill="none" />
            </Svg>
          </Reanimated.View>
        </Pressable>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  playbackButtonsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    height: 64,
  },
  circleSkipBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.ctlSkipBg,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  mainPlayBtn: {
    width: 158,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.ctlPillBg,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  mainPlayInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
  },
  playRippleCircle: {
    position: "absolute",
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "rgba(13, 19, 19, 0.2)",
  },
  playBtnText: {
    fontWeight: "700",
    fontSize: 16,
    color: colors.ctlPillIcon,
  },
});

export default PlaybackButtons;
