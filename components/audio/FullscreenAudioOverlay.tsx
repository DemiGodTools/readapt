import React, { useState, useEffect, useCallback, useMemo, memo } from "react";
import { View, Text, Pressable, FlatList, ActivityIndicator, StyleSheet, Dimensions, Modal } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, Line, Circle, Polyline } from "react-native-svg";
import { LinearGradient } from "expo-linear-gradient";
import Reanimated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  runOnJS,
  Easing,
} from "react-native-reanimated";
import { IChapter } from "../../types/Chapter";
import {
  subscribeToPlaybackTime,
  useAudioIsSeeking,
  useAudioIsBuffering,
  useAudioBufferedAheadSec,
} from "../../hooks/useGlobalAudio";
import SmoothAudioSlider, { triggerTactileHaptic } from "../props/SmoothAudioSlider";
import Interactive3DCoverCard from "./Interactive3DCoverCard";
import PlaybackButtons from "./PlaybackButtons";
import SpeedSheetContainer, { SpeedControlButton } from "./SpeedSheet";
import TocDrawer from "./TocDrawer";
import { useAudioLyrics, LyricLine } from "../../hooks/audio/useAudioLyrics";

const { height: OVERLAY_SCREEN_HEIGHT } = Dimensions.get("window");

const colors = {
  accent: "#01796F",
  textGray: "#9ca3af",
  surfaceVariant: "rgba(255, 255, 255, 0.08)",
};

const LyricRow = memo(
  ({
    line,
    index,
    isActive,
    isPast,
    onSelectLine,
  }: {
    line: LyricLine;
    index: number;
    isActive: boolean;
    isPast: boolean;
    onSelectLine: (time: number, index: number) => void;
  }) => {
    const isClickable = line.time >= 0;
    const targetOpacity = isActive ? 1 : isPast ? 0.24 : 0.44;
    const targetScale = isActive ? 1.06 : 0.98;

    const opacityAnim = useSharedValue(targetOpacity);
    const scaleAnim = useSharedValue(targetScale);

    useEffect(() => {
      opacityAnim.value = withTiming(targetOpacity, {
        duration: 180,
        easing: Easing.out(Easing.cubic),
      });
      scaleAnim.value = withTiming(targetScale, {
        duration: 180,
        easing: Easing.out(Easing.cubic),
      });
    }, [targetOpacity, targetScale, opacityAnim, scaleAnim]);

    const animStyle = useAnimatedStyle(() => ({
      opacity: opacityAnim.value,
      transform: [{ scale: scaleAnim.value }],
    }));

    return (
      <Pressable
        disabled={!isClickable}
        onPress={() => onSelectLine(line.time, index)}
        style={({ pressed }) => [
          styles.lyricRowWrap,
          pressed && isClickable && styles.lyricRowPressed,
        ]}
      >
        <Reanimated.Text
          style={[
            styles.lyricsLine,
            isActive && styles.lyricsLineActive,
            animStyle,
          ]}
        >
          {line.text}
        </Reanimated.Text>
      </Pressable>
    );
  }
);

// Isolated LyricsCard: line-by-line updates ONLY re-render this card, never the fullscreen player
const LyricsCard = memo(
  ({
    book,
    isBookLoading,
    isCurrentBookTrack,
    showLyrics,
    hasOpenedLyrics,
    seekToSec,
    currentTimeRef,
  }: {
    book: IChapter | null;
    isBookLoading: boolean;
    isCurrentBookTrack: boolean;
    showLyrics: boolean;
    hasOpenedLyrics: boolean;
    seekToSec: (sec: number) => void;
    currentTimeRef: React.MutableRefObject<number>;
  }) => {
    const [lyricsContainerHeight, setLyricsContainerHeight] = useState(320);

    const {
      transcriptions,
      isLyricsLoading,
      lyricsError,
      hasRawLyrics,
      retryLyrics,
      hasTimedLyrics,
      activeTranscriptionIndex,
      isDetached,
      setIsDetached,
      isUserScrollingRef,
      lyricsListRef,
      handleSelectLyricLine,
      reSyncLyrics,
    } = useAudioLyrics({
      book,
      isCurrentBookTrack,
      showLyrics,
      enabled: hasOpenedLyrics,
      seekTo: seekToSec,
      currentTimeRef,
    });

    const renderLyricItem = useCallback(
      ({ item, index }: { item: LyricLine; index: number }) => (
        <LyricRow
          line={item}
          index={index}
          isActive={item.time !== -1 && index === activeTranscriptionIndex}
          isPast={item.time !== -1 && activeTranscriptionIndex > -1 && index < activeTranscriptionIndex}
          onSelectLine={handleSelectLyricLine}
        />
      ),
      [activeTranscriptionIndex, handleSelectLyricLine]
    );

    const keyExtractor = useCallback((item: LyricLine, i: number) => `${item.time}-${i}`, []);

    return (
      <View
        style={styles.lyricsCardInner}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (h > 0 && Math.abs(h - lyricsContainerHeight) > 4) {
            setLyricsContainerHeight(h);
          }
        }}
      >
        <View style={styles.lyricsCardHeader}>
          <Text style={styles.lyricsCardTitle}>LYRICS</Text>
        </View>

        {!hasOpenedLyrics ? null : isLyricsLoading || (isBookLoading && !hasRawLyrics) ? (
          <View style={styles.emptyLyricsContainer}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={styles.emptyLyricsSub}>Loading lyrics...</Text>
          </View>
        ) : lyricsError ? (
          <View style={styles.emptyLyricsContainer}>
            <Svg
              width={36}
              height={36}
              viewBox="0 0 24 24"
              fill="none"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1.6"
            >
              <Path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2" />
            </Svg>
            <Text style={styles.emptyLyricsTitle}>Couldn't Load Lyrics</Text>
            <Text style={styles.emptyLyricsSub}>
              Please check your connection and try again.
            </Text>
            <Pressable
              style={styles.retryLyricsBtn}
              onPress={() => {
                triggerTactileHaptic("light");
                retryLyrics();
              }}
            >
              <Text style={styles.retryLyricsText}>Retry</Text>
            </Pressable>
          </View>
        ) : transcriptions.length === 0 ? (
          <View style={styles.emptyLyricsContainer}>
            <Svg
              width={36}
              height={36}
              viewBox="0 0 24 24"
              fill="none"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1.6"
            >
              <Path d="M9 18V5l12-2v13" />
              <Circle cx="6" cy="18" r="3" />
              <Circle cx="18" cy="16" r="3" />
            </Svg>
            <Text style={styles.emptyLyricsTitle}>No Lyrics Available</Text>
            <Text style={styles.emptyLyricsSub}>
              No synchronized lyrics or transcriptions have been added for this chapter yet.
            </Text>
          </View>
        ) : (
          <View style={styles.lyricsListStage}>
            <FlatList
              ref={lyricsListRef}
              data={transcriptions}
              keyExtractor={keyExtractor}
              renderItem={renderLyricItem}
              style={styles.lyricsScroll}
              contentContainerStyle={[
                styles.lyricsScrollContent,
                {
                  paddingTop: Math.max(40, Math.floor(lyricsContainerHeight / 2 - 44)),
                  paddingBottom: Math.max(40, Math.floor(lyricsContainerHeight / 2 - 44)),
                },
              ]}
              extraData={activeTranscriptionIndex}
              showsVerticalScrollIndicator={false}
              windowSize={7}
              initialNumToRender={14}
              maxToRenderPerBatch={10}
              removeClippedSubviews={false}
              onScrollToIndexFailed={(info) => {
                const offset = Math.max(0, info.averageItemLength * info.index);
                lyricsListRef.current?.scrollToOffset({ offset, animated: false });
                setTimeout(() => {
                  try {
                    lyricsListRef.current?.scrollToIndex({
                      index: info.index,
                      animated: true,
                      viewPosition: 0.45,
                    });
                  } catch (_) {}
                }, 100);
              }}
              onScrollBeginDrag={() => {
                isUserScrollingRef.current = true;
                if (hasTimedLyrics) setIsDetached(true);
              }}
              onScrollEndDrag={() => {
                isUserScrollingRef.current = false;
              }}
              onMomentumScrollEnd={() => {
                isUserScrollingRef.current = false;
              }}
            />

            {/* TOP FADE EDGE */}
            <LinearGradient
              pointerEvents="none"
              colors={["#100c1c", "rgba(16, 12, 28, 0)"]}
              style={styles.lyricsFadeTop}
            />

            {/* BOTTOM FADE EDGE */}
            <LinearGradient
              pointerEvents="none"
              colors={["rgba(16, 12, 28, 0)", "#100c1c"]}
              style={styles.lyricsFadeBottom}
            />
          </View>
        )}

        {isDetached && hasTimedLyrics && transcriptions.length > 0 && (
          <View style={styles.floatingSyncContainer} pointerEvents="box-none">
            <Pressable style={styles.floatingSyncBtn} onPress={reSyncLyrics}>
              <Svg
                width={14}
                height={14}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#0D1313"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <Path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2" />
              </Svg>
              <Text style={styles.floatingSyncText}>Sync to Audio</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }
);

interface FullscreenAudioOverlayProps {
  isFullscreenMounted: boolean;
  showFullscreen: boolean;
  fullscreenAnim: any;
  fullscreenAnimStyle: any;
  flipAnim: any;
  showLyrics: boolean;
  hasOpenedLyrics: boolean;
  onFlipToCover: () => void;
  onCloseFullscreen: () => void;
  onToggleLyricsFlip: () => void;
  showToc: boolean;
  onOpenToc: () => void;
  onCloseToc: () => void;
  showSpeedSheet: boolean;
  onOpenSpeedSheet: () => void;
  onCloseSpeedSheet: () => void;
  book: IChapter | null;
  isLoading: boolean;
  isCurrentBookTrack: boolean;
  currentTimeRef: React.MutableRefObject<number>;
  durationSec: number;
  canSeek: boolean;
  seekToSec: (sec: number) => void;
  skipBy: (delta: number) => void;
}

export const FullscreenAudioOverlay = memo(
  ({
    isFullscreenMounted,
    showFullscreen,
    fullscreenAnim,
    fullscreenAnimStyle,
    flipAnim,
    showLyrics,
    hasOpenedLyrics,
    onFlipToCover,
    onCloseFullscreen,
    onToggleLyricsFlip,
    showToc,
    onOpenToc,
    onCloseToc,
    showSpeedSheet,
    onOpenSpeedSheet,
    onCloseSpeedSheet,
    book,
    isLoading,
    isCurrentBookTrack,
    currentTimeRef,
    durationSec,
    canSeek,
    seekToSec,
    skipBy,
  }: FullscreenAudioOverlayProps) => {
    const insets = useSafeAreaInsets();
    const seekTrackId = String((book as any)?._id || "");
    const isAudioSeeking = useAudioIsSeeking(seekTrackId || undefined);
    const isAudioBuffering = useAudioIsBuffering(seekTrackId || undefined);
    const bufferedAheadSec = useAudioBufferedAheadSec(seekTrackId || undefined);
    const [isFullscreenSettled, setIsFullscreenSettled] = useState(false);

    useEffect(() => {
      if (!showFullscreen) {
        setIsFullscreenSettled(false);
        return;
      }
      const t = setTimeout(() => setIsFullscreenSettled(true), 250);
      return () => clearTimeout(t);
    }, [showFullscreen]);

    // Lightweight ref-only time sync (keeps skipBy & updateRecentReads accurate even when fullscreen is closed)
    useEffect(() => {
      if (!isCurrentBookTrack) return;
      return subscribeToPlaybackTime((liveTime) => {
        currentTimeRef.current = liveTime;
      });
    }, [isCurrentBookTrack, currentTimeRef]);

    const frontCardStyle = useAnimatedStyle(() => {
      const rotateY = flipAnim.value;
      return {
        transform: [{ perspective: 1200 }, { rotateY: `${rotateY}deg` }],
        opacity: rotateY >= 90 ? 0 : 1,
        zIndex: rotateY < 90 ? 2 : 1,
      };
    });

    const backCardStyle = useAnimatedStyle(() => {
      const rotateY = flipAnim.value - 180;
      return {
        transform: [{ perspective: 1200 }, { rotateY: `${rotateY}deg` }],
        opacity: flipAnim.value < 90 ? 0 : 1,
        zIndex: flipAnim.value >= 90 ? 2 : 1,
      };
    });

    const swipeDownGesture = useMemo(
      () =>
        Gesture.Pan()
          .activeOffsetY([18, 9999])
          .failOffsetX([-20, 20])
          .onUpdate((e) => {
            "worklet";
            if (!fullscreenAnim || showLyrics || showToc || showSpeedSheet) return;
            if (e.translationY > 0) {
              fullscreenAnim.value = Math.max(0, Math.min(1, 1 - e.translationY / OVERLAY_SCREEN_HEIGHT));
            }
          })
          .onFinalize((e) => {
            "worklet";
            if (!fullscreenAnim || showLyrics || showToc || showSpeedSheet) return;
            if (e.translationY > 110 || e.velocityY > 550) {
              runOnJS(onCloseFullscreen)();
            } else {
              fullscreenAnim.value = withTiming(1, {
                duration: 160,
                easing: Easing.out(Easing.cubic),
              });
            }
          }),
      [fullscreenAnim, showLyrics, showToc, showSpeedSheet, onCloseFullscreen]
    );

    if (!isFullscreenMounted) return null;

    return (
      <Modal
        visible={isFullscreenMounted}
        transparent
        statusBarTranslucent
        animationType="none"
        onRequestClose={onCloseFullscreen}
      >
        <GestureHandlerRootView style={{ flex: 1 }}>
          <GestureDetector gesture={swipeDownGesture}>
            <Reanimated.View
              pointerEvents={showFullscreen ? "auto" : "none"}
              style={[styles.fullscreenOverlayWrapper, fullscreenAnimStyle]}
            >
        <View style={styles.fullscreenOverlay}>
          <Pressable
            style={[styles.fsCloseTrigger, { top: Math.max(insets.top + 10, 24) }]}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={() => {
              triggerTactileHaptic("light");
              if (showLyrics) {
                onFlipToCover();
              } else {
                onCloseFullscreen();
              }
            }}
          >
            {showLyrics ? (
              <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5">
                <Line x1="19" y1="12" x2="5" y2="12" />
                <Polyline points="12 19 5 12 12 5" />
              </Svg>
            ) : (
              <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5">
                <Line x1="18" y1="6" x2="6" y2="18" />
                <Line x1="6" y1="6" x2="18" y2="18" />
              </Svg>
            )}
          </Pressable>

          <Pressable
            style={[styles.fsTocTrigger, { top: Math.max(insets.top + 10, 24) }]}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={() => {
              triggerTactileHaptic("light");
              onOpenToc();
            }}
          >
            <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2">
              <Line x1="8" y1="6" x2="21" y2="6" />
              <Line x1="8" y1="12" x2="21" y2="12" />
              <Line x1="8" y1="18" x2="21" y2="18" />
              <Circle cx="3" cy="6" r="1" fill="#fff" />
              <Path d="M3 10 v4" stroke="#fff" />
              <Circle cx="3" cy="18" r="1" fill="#fff" />
            </Svg>
          </Pressable>

          <View style={styles.fullscreenCardStage}>
            <Reanimated.View
              pointerEvents={showLyrics ? "none" : "auto"}
              style={[styles.flipCardFace, frontCardStyle]}
            >
              <Interactive3DCoverCard
                coverUri={book?.cover}
                isLoading={isLoading}
                style={styles.fullscreenImage}
              />
            </Reanimated.View>

            {(isFullscreenSettled || showLyrics || hasOpenedLyrics) && (
              <Reanimated.View
                pointerEvents={showLyrics ? "auto" : "none"}
                style={[styles.flipCardFace, styles.lyricsCardBack, backCardStyle]}
              >
                <LyricsCard
                  book={book}
                  isBookLoading={isLoading}
                  isCurrentBookTrack={isCurrentBookTrack}
                  showLyrics={showLyrics}
                  hasOpenedLyrics={hasOpenedLyrics}
                  seekToSec={seekToSec}
                  currentTimeRef={currentTimeRef}
                />
              </Reanimated.View>
            )}
          </View>

          <View style={styles.fullscreenControls} pointerEvents="box-none">
            <View style={styles.timelineContainer}>
              <SmoothAudioSlider
                currentTime={isCurrentBookTrack ? currentTimeRef.current : 0}
                duration={durationSec}
                onSeek={seekToSec}
                disabled={!canSeek}
                minimumTrackTintColor="#FFFFFF"
                maximumTrackTintColor="rgba(255, 255, 255, 0.24)"
                thumbTintColor="#FFFFFF"
                active={showFullscreen}
                toc={book?.toc}
                seeking={isAudioSeeking}
                isBuffering={isAudioBuffering}
                bufferedSeconds={bufferedAheadSec}
              />
            </View>

            <PlaybackButtons skipBy={skipBy} source={book} canSeek={canSeek} />

            <View style={styles.fsUtilitiesRow}>
              <SpeedControlButton
                onPress={() => {
                  triggerTactileHaptic("light");
                  onOpenSpeedSheet();
                }}
              />

              <Pressable
                style={[styles.lyricsBtn, showLyrics && styles.lyricsBtnActive]}
                onPress={onToggleLyricsFlip}
              >
                <Svg
                  width={22}
                  height={22}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke={showLyrics ? "#ffffff" : colors.textGray}
                  strokeWidth="2"
                >
                  <Line x1="4" y1="6" x2="20" y2="6" />
                  <Line x1="4" y1="12" x2="14" y2="12" />
                  <Line x1="4" y1="18" x2="18" y2="18" />
                </Svg>
              </Pressable>
            </View>
          </View>

          {(isFullscreenSettled || showSpeedSheet) && (
            <SpeedSheetContainer visible={showSpeedSheet} onClose={onCloseSpeedSheet} />
          )}

          {(isFullscreenSettled || showToc) && (
            <TocDrawer
              isOpen={showToc}
              onClose={onCloseToc}
              toc={book?.toc}
              onSelectDuration={seekToSec}
            />
          )}
        </View>
            </Reanimated.View>
          </GestureDetector>
        </GestureHandlerRootView>
      </Modal>
    );
  }
);

const styles = StyleSheet.create({
  fullscreenOverlayWrapper: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#050614",
    zIndex: 9999,
    elevation: 9999,
  },
  fullscreenOverlay: {
    flex: 1,
    backgroundColor: "#000",
    paddingTop: 80,
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  fsCloseTrigger: {
    position: "absolute",
    top: 50,
    left: 24,
    backgroundColor: colors.surfaceVariant,
    borderRadius: 50,
    padding: 10,
    zIndex: 9999,
  },
  fsTocTrigger: {
    position: "absolute",
    top: 50,
    right: 24,
    backgroundColor: "rgba(5,5,5,0.9)",
    borderRadius: 50,
    padding: 10,
    zIndex: 9999,
  },
  fullscreenCardStage: {
    width: "100%",
    maxWidth: 320,
    aspectRatio: 1,
    marginTop: 50,
    alignSelf: "center",
    position: "relative",
  },
  flipCardFace: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  fullscreenImage: {
    width: "100%",
    height: "100%",
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#100c1c",
  },
  lyricsCardBack: {
    backgroundColor: "#100c1c",
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    padding: 18,
    overflow: "hidden",
  },
  lyricsCardInner: {
    flex: 1,
  },
  lyricsCardHeader: {
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    paddingBottom: 8,
    marginBottom: 8,
  },
  lyricsCardTitle: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.2,
    color: colors.accent,
    textAlign: "center",
  },
  lyricsListStage: {
    flex: 1,
    position: "relative",
  },
  lyricsFadeTop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 36,
    zIndex: 10,
  },
  lyricsFadeBottom: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 44,
    zIndex: 10,
  },
  lyricsScroll: { flex: 1 },
  lyricsScrollContent: { paddingHorizontal: 4 },
  lyricRowWrap: {
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: "center",
  },
  lyricRowPressed: {
    opacity: 0.7,
  },
  lyricsLine: {
    fontSize: 18,
    fontWeight: "600",
    color: "#ffffff",
    lineHeight: 26,
    textAlign: "center",
  },
  lyricsLineActive: {
    fontWeight: "800",
  },
  emptyLyricsContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    gap: 8,
  },
  emptyLyricsTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#ffffff",
  },
  emptyLyricsSub: {
    fontSize: 12,
    color: colors.textGray,
    textAlign: "center",
    lineHeight: 18,
  },
  retryLyricsBtn: {
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.accent,
  },
  retryLyricsText: {
    color: "#ffffff",
    fontSize: 12.5,
    fontWeight: "700",
  },
  floatingSyncContainer: {
    position: "absolute",
    bottom: 10,
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 50,
    elevation: 50,
  },
  floatingSyncBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F4F6F6",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 24,
    gap: 7,
    elevation: 6,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.2)",
  },
  floatingSyncText: {
    color: "#0D1313",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  fullscreenControls: {
    width: "100%",
    marginTop: "auto",
    paddingBottom: 10,
    zIndex: 10,
    elevation: 10,
  },
  timelineContainer: { width: "100%", marginBottom: 16 },
  fsUtilitiesRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    marginTop: 20,
  },
  lyricsBtn: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  lyricsBtnActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
});

export default FullscreenAudioOverlay;