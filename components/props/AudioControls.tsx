import React, { useRef, useEffect, useState, useCallback, useMemo, memo } from "react";
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import Svg, { Polygon, Rect, Path, Line } from "react-native-svg";
import {
  useGlobalAudioActions,
  useAudioCurrentTrack,
  useAudioCurrentTrackId,
  useAudioIsPlaying,
  useAudioIsBuffering,
  useAudioDuration,
  useAudioIsLoaded,
  useAudioError,
  useAudioIsSeeking,
  parseAnyDurationToSec,
  subscribeToPlaybackTime,
} from "../../hooks/useGlobalAudio";
import { navigationRef } from "../nav/MainNavigation";
import { safeNavigate } from "../../lib/safeNav";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import SmoothAudioSlider, { triggerTactileHaptic } from "./SmoothAudioSlider";
import CachedImage from "./CachedImage";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
  runOnJS,
} from "react-native-reanimated";

const colors = {
  bg: "rgba(17, 21, 32, 0.97)",
  surfacePlaceholder: "#131722",
  pillWhite: "#F4F6F6",
  pillDark: "#090C14",
  skipBg: "rgba(255, 255, 255, 0.08)",
  closeBg: "rgba(255, 255, 255, 0.06)",
  text: "#FFFFFF",
  textMuted: "#94A3B8",
  errorText: "#F87171",
  border: "rgba(255, 255, 255, 0.09)",
};

const TAB_ROUTES = new Set(["Home", "Categories", "Search", "Downloads", "Profile"]);

/* --- Memoized Icons --- */
const PauseIcon = memo(() => (
  <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
    <Rect x="6" y="5" width="4" height="14" rx="1" stroke={colors.pillDark} strokeWidth="2.2" />
    <Rect x="14" y="5" width="4" height="14" rx="1" stroke={colors.pillDark} strokeWidth="2.2" />
  </Svg>
));

const PlayIcon = memo(() => (
  <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
    <Polygon points="7,5 19,12 7,19" stroke={colors.pillDark} strokeWidth="2.2" fill="none" />
  </Svg>
));

const RetryIcon = memo(() => (
  <Svg
    width={16}
    height={16}
    viewBox="0 0 24 24"
    fill="none"
    stroke={colors.pillDark}
    strokeWidth="2.3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <Path d="M21 3v6h-6" />
  </Svg>
));

const RewindIcon = memo(() => (
  <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
    <Polygon points="11,19 2,12 11,5" stroke="#E2E8F0" strokeWidth="2" strokeLinejoin="round" fill="none" />
    <Polygon points="22,19 13,12 22,5" stroke="#E2E8F0" strokeWidth="2" strokeLinejoin="round" fill="none" />
  </Svg>
));

const ForwardIcon = memo(() => (
  <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
    <Polygon points="2,19 11,12 2,5" stroke="#E2E8F0" strokeWidth="2" strokeLinejoin="round" fill="none" />
    <Polygon points="13,19 22,12 13,5" stroke="#E2E8F0" strokeWidth="2" strokeLinejoin="round" fill="none" />
  </Svg>
));

const CloseXIcon = memo(() => (
  <Svg
    width={15}
    height={15}
    viewBox="0 0 24 24"
    fill="none"
    stroke={colors.textMuted}
    strokeWidth="2.4"
    strokeLinecap="round"
  >
    <Line x1="18" y1="6" x2="6" y2="18" />
    <Line x1="6" y1="6" x2="18" y2="18" />
  </Svg>
));

const MiniPlayButton = memo(
  ({
    playing,
    buffering,
    hasError,
    onToggle,
  }: {
    playing: boolean;
    buffering?: boolean;
    hasError?: boolean;
    onToggle: () => void;
  }) => {
    const handlePress = useCallback(() => {
      triggerTactileHaptic("medium");
      onToggle();
    }, [onToggle]);

    return (
      <Pressable
        onPress={handlePress}
        style={({ pressed }) => [
          styles.playBtn,
          hasError && styles.playBtnError,
          pressed && styles.btnPressed,
        ]}
        hitSlop={6}
        accessibilityLabel={hasError ? "Retry audio" : playing ? "Pause audio" : "Play audio"}
      >
        {buffering ? (
          <ActivityIndicator size="small" color={colors.pillDark} />
        ) : hasError ? (
          <RetryIcon />
        ) : playing ? (
          <PauseIcon />
        ) : (
          <PlayIcon />
        )}
      </Pressable>
    );
  }
);

export default memo(function AudioControls() {
  const currentTrackId = useAudioCurrentTrackId();
  const [currentScreen, setCurrentScreen] = useState<string>("");

  // Reliable route tracking including cold-start before navigationRef is ready
  useEffect(() => {
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const updateRoute = () => {
      try {
        if (navigationRef?.isReady?.()) {
          const route = navigationRef.getCurrentRoute();
          const name = (route as any)?.name ?? "";
          setCurrentScreen((prev) => (prev !== name ? name : prev));
          return true;
        }
      } catch {}
      return false;
    };

    const pollUntilReady = () => {
      if (!updateRoute() && attempts < 10) {
        attempts += 1;
        retryTimer = setTimeout(pollUntilReady, 150);
      }
    };

    pollUntilReady();
    const unsubState = navigationRef?.addListener?.("state", updateRoute);
    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      unsubState?.();
    };
  }, []);

  if (!currentTrackId || currentScreen === "Splash" || currentScreen === "AudioRdr") {
    return null;
  }

  return <MiniPlayerBody currentScreen={currentScreen} />;
});

const MiniPlayerBody = memo(function MiniPlayerBody({
  currentScreen,
}: {
  currentScreen: string;
}) {
  const currentTrack = useAudioCurrentTrack();
  const isPlaying = useAudioIsPlaying();
  const isBuffering = useAudioIsBuffering();
  const liveDuration = useAudioDuration();
  const isLoaded = useAudioIsLoaded();
  const audioError = useAudioError();
  const isSeeking = useAudioIsSeeking();
  const { togglePlay, seekTo, removeAllTracks, retryCurrentTrack } = useGlobalAudioActions();
  const insets = useSafeAreaInsets();

  const panY = useSharedValue(0);
  const enterAnim = useSharedValue(0);
  const hasTriggeredOpen = useSharedValue(false);
  const isDismissingRef = useRef(false);
  const currentTimeRef = useRef(0);
  const lastOpenTapRef = useRef(0);

  useEffect(() => {
    const unsub = subscribeToPlaybackTime((liveTime: number) => {
      currentTimeRef.current = liveTime;
    });
    return unsub;
  }, []);

  // Default to tab-screen offset on unresolved cold-start so mini-player never overlaps tab bar
  const isTabScreen = currentScreen === "" || TAB_ROUTES.has(currentScreen);

  // Smooth GPU entrance when MiniPlayerBody mounts
  useEffect(() => {
    enterAnim.value = 0;
    enterAnim.value = withTiming(1, {
      duration: 220,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    });
  }, [enterAnim]);

  // Reset gesture translation cleanly whenever track changes
  useEffect(() => {
    isDismissingRef.current = false;
    hasTriggeredOpen.value = false;
    panY.value = 0;
  }, [currentTrack, panY, hasTriggeredOpen]);

  const effectiveDuration =
    liveDuration > 0
      ? liveDuration
      : parseAnyDurationToSec((currentTrack as any)?.duration) ||
        parseAnyDurationToSec((currentTrack as any)?.total);

  const handleOpenFullPlayer = useCallback(() => {
    const now = Date.now();
    if (now - lastOpenTapRef.current < 450) return;
    if (!currentTrack || !navigationRef?.isReady?.()) return;
    const trackId = (currentTrack as any)?._id || (currentTrack as any)?.id;
    if (!trackId) return;

    lastOpenTapRef.current = now;
    triggerTactileHaptic("light");
    safeNavigate(navigationRef as any, "AudioRdr", {
      bookId: String(trackId),
      initialBookData: currentTrack,
    });
  }, [currentTrack]);

  // Keep panY off-screen until removeAllTracks unmounts the bar — eliminates 1-frame flash
  const finishDismiss = useCallback(() => {
    isDismissingRef.current = false;
    removeAllTracks();
  }, [removeAllTracks]);

  const dismissPlayer = useCallback(() => {
    if (isDismissingRef.current) return;
    isDismissingRef.current = true;
    triggerTactileHaptic("medium");

    panY.value = withTiming(
      260,
      { duration: 160, easing: Easing.in(Easing.cubic) },
      () => {
        runOnJS(finishDismiss)();
      }
    );
  }, [panY, finishDismiss]);

  const panGesture = useMemo(() => {
    return Gesture.Pan()
      .activeOffsetY([-12, 12])
      .failOffsetX([-20, 20])
      .onBegin(() => {
        "worklet";
        hasTriggeredOpen.value = false;
      })
      .onUpdate((e) => {
        "worklet";
        if (e.translationY > 0) {
          panY.value = e.translationY;
        } else if (e.translationY < 0) {
          panY.value = Math.max(-44, e.translationY * 0.55);
          if (e.translationY < -28 && !hasTriggeredOpen.value) {
            hasTriggeredOpen.value = true;
            runOnJS(handleOpenFullPlayer)();
            panY.value = withTiming(0, {
              duration: 160,
              easing: Easing.out(Easing.cubic),
            });
          }
        }
      })
      .onFinalize((e) => {
        "worklet";
        if (e.translationY > 34 || e.velocityY > 260) {
          runOnJS(dismissPlayer)();
        } else if (
          !hasTriggeredOpen.value &&
          (e.translationY < -20 || e.velocityY < -260)
        ) {
          hasTriggeredOpen.value = true;
          runOnJS(handleOpenFullPlayer)();
          panY.value = withTiming(0, {
            duration: 120,
            easing: Easing.out(Easing.cubic),
          });
        } else {
          panY.value = withTiming(0, {
            duration: 150,
            easing: Easing.out(Easing.cubic),
          });
        }
      });
  }, [panY, hasTriggeredOpen, dismissPlayer, handleOpenFullPlayer]);

  const seekRelative = useCallback(
    (delta: number) => {
      const maxDur =
        effectiveDuration > 0 ? effectiveDuration : Number.MAX_SAFE_INTEGER;
      triggerTactileHaptic("light");
      const next = Math.max(0, Math.min(maxDur, currentTimeRef.current + delta));
      currentTimeRef.current = next;
      seekTo(next);
    },
    [effectiveDuration, seekTo]
  );

  const handleSeekBack = useCallback(() => seekRelative(-10), [seekRelative]);
  const handleSeekForward = useCallback(() => seekRelative(10), [seekRelative]);

  const handleClosePress = useCallback(
    (e: any) => {
      e?.stopPropagation?.();
      dismissPlayer();
    },
    [dismissPlayer]
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: enterAnim.value,
    transform: [{ translateY: (1 - enterAnim.value) * 24 + panY.value }],
  }));

  const handleToggleOrRetry = useCallback(() => {
    if (audioError) {
      retryCurrentTrack();
    } else {
      togglePlay();
    }
  }, [audioError, retryCurrentTrack, togglePlay]);

  if (!currentTrack) {
    return null;
  }

  return (
    <Reanimated.View
      style={[
        styles.wrapper,
        { bottom: isTabScreen ? insets.bottom + 75 : insets.bottom + 12 },
        animatedStyle,
      ]}
    >
      {/* Pan gesture scoped to handle + main row so SmoothAudioSlider is never hijacked */}
      <GestureDetector gesture={panGesture}>
        <View>
          <View style={styles.handleContainer}>
            <View style={styles.swipeHandle} />
          </View>
          <View style={styles.innerContent}>
            <Pressable
              style={({ pressed }) => [
                styles.trackInfoPressable,
                pressed && styles.btnPressed,
              ]}
              onPress={handleOpenFullPlayer}
            >
              <View style={styles.coverWrap}>
                {currentTrack.cover ? (
                  <CachedImage
                    uri={currentTrack.cover}
                    label={currentTrack.title}
                    style={styles.cover}
                    transition={0}
                    letterSize={14}
                  />
                ) : (
                  <View style={[styles.cover, styles.coverPlaceholder]} />
                )}
              </View>
              <View style={styles.trackDetails}>
                <Text style={styles.trackTitle} numberOfLines={1}>
                  {currentTrack.title || "Audio"}
                </Text>
                <Text
                  style={[
                    styles.trackAuthor,
                    Boolean(audioError) && styles.trackErrorText,
                  ]}
                  numberOfLines={1}
                >
                  {audioError
                    ? "Playback error • Tap to retry"
                    : currentTrack.author || "Readapt"}
                </Text>
              </View>
            </Pressable>

            <View style={styles.controlsRow}>
              <Pressable
                onPress={handleSeekBack}
                style={({ pressed }) => [
                  styles.controlBtn,
                  pressed && styles.btnPressed,
                ]}
                hitSlop={6}
                accessibilityLabel="Rewind 10 seconds"
              >
                <RewindIcon />
              </Pressable>

              <MiniPlayButton
                playing={isPlaying}
                buffering={isBuffering && isPlaying}
                hasError={Boolean(audioError)}
                onToggle={handleToggleOrRetry}
              />

              <Pressable
                onPress={handleSeekForward}
                style={({ pressed }) => [
                  styles.controlBtn,
                  pressed && styles.btnPressed,
                ]}
                hitSlop={6}
                accessibilityLabel="Forward 10 seconds"
              >
                <ForwardIcon />
              </Pressable>

              <Pressable
                onPress={handleClosePress}
                style={({ pressed }) => [
                  styles.closeBtn,
                  pressed && styles.btnPressed,
                ]}
                hitSlop={{ top: 12, bottom: 12, left: 10, right: 12 }}
                accessibilityLabel="Close audio player"
              >
                <CloseXIcon />
              </Pressable>
            </View>
          </View>
        </View>
      </GestureDetector>

      <View style={styles.sliderWrapper}>
        <SmoothAudioSlider
          currentTime={currentTimeRef.current}
          duration={effectiveDuration}
          onSeek={seekTo}
          showTimeLabels={false}
          mini
          active
          minimumTrackTintColor="#FFFFFF"
          maximumTrackTintColor="rgba(255, 255, 255, 0.2)"
          thumbTintColor="#FFFFFF"
          disabled={effectiveDuration <= 0 && !isLoaded}
          toc={currentTrack?.toc}
          seeking={isSeeking}
          isBuffering={isBuffering}
        />
      </View>
    </Reanimated.View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: colors.bg,
    position: "absolute",
    left: 14,
    right: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
    zIndex: 1500,
    paddingTop: 6,
    paddingBottom: 6,
  },
  handleContainer: { alignItems: "center", paddingBottom: 4 },
  swipeHandle: {
    width: 34,
    height: 3.5,
    borderRadius: 2,
    backgroundColor: "rgba(255, 255, 255, 0.24)",
  },
  innerContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingBottom: 6,
  },
  trackInfoPressable: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    marginRight: 8,
  },
  coverWrap: { width: 44, height: 44, borderRadius: 11, overflow: "hidden" },
  cover: { width: "100%", height: "100%" },
  coverPlaceholder: { backgroundColor: colors.surfacePlaceholder },
  trackDetails: { flex: 1, marginLeft: 10 },
  trackTitle: { fontSize: 13.5, fontWeight: "700", color: colors.text },
  trackAuthor: { fontSize: 11.5, color: colors.textMuted, marginTop: 2 },
  trackErrorText: { color: colors.errorText, fontWeight: "600" },
  controlsRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  controlBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.skipBg,
    alignItems: "center",
    justifyContent: "center",
  },
  playBtn: {
    width: 46,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.pillWhite,
    alignItems: "center",
    justifyContent: "center",
  },
  playBtnError: {
    backgroundColor: "#FCA5A5",
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.closeBg,
    alignItems: "center",
    justifyContent: "center",
  },
  btnPressed: {
    opacity: 0.72,
  },
  sliderWrapper: { paddingHorizontal: 12 },
});