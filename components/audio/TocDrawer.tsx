import React, { useEffect, useMemo, useCallback, memo } from "react";
import { View, Text, Pressable, TouchableOpacity, ScrollView, Dimensions, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import { parseAnyDurationToSec } from "../../hooks/useGlobalAudio";
import { triggerTactileHaptic } from "../props/SmoothAudioSlider";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const TOC_WIDTH = Math.min(SCREEN_WIDTH * 0.84, 340);

interface TocDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  toc?: { title: string; cut: string }[];
  onSelectDuration: (durationSec: number) => void;
}

export const TocDrawer = memo(
  ({ isOpen, onClose, toc, onSelectDuration }: TocDrawerProps) => {
    const insets = useSafeAreaInsets();
    const translateX = useSharedValue(TOC_WIDTH);

    useEffect(() => {
      if (isOpen) {
        translateX.value = withTiming(0, { duration: 200 });
      } else {
        translateX.value = withTiming(TOC_WIDTH, { duration: 180 });
      }
    }, [isOpen, translateX]);

    const handleClose = useCallback(() => {
      translateX.value = withTiming(TOC_WIDTH, { duration: 180 }, () => {
        runOnJS(onClose)();
      });
    }, [onClose, translateX]);

    const panGesture = useMemo(
      () =>
        Gesture.Pan()
          .onChange((event) => {
            if (event.translationX > 0) {
              translateX.value = event.translationX;
            }
          })
          .onEnd((event) => {
            if (event.translationX > 60 || event.velocityX > 350) {
              runOnJS(handleClose)();
            } else {
              translateX.value = withTiming(0, { duration: 140 });
            }
          }),
      [handleClose, translateX]
    );

    const animatedDrawerStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: translateX.value }],
    }));

    if (!isOpen) return null;

    const items =
      Array.isArray(toc) && toc.length > 0
        ? toc.map((t) => ({ name: t.title, duration: t.cut }))
        : [];

    return (
      <View
        style={[StyleSheet.absoluteFillObject, { zIndex: 9999, elevation: 9999 }]}
        pointerEvents="box-none"
      >
        <TouchableOpacity
          style={styles.tocBackdrop}
          activeOpacity={1}
          onPress={handleClose}
        />
        <GestureDetector gesture={panGesture}>
          <Reanimated.View
            style={[
              styles.tocSideSheet,
              {
                paddingTop: insets.top + 20,
                paddingBottom: insets.bottom + 20,
                width: TOC_WIDTH,
              },
              animatedDrawerStyle,
            ]}
          >
            <View style={styles.tocDragIndicator} />
            <Text style={styles.tocHeader}>TABLE OF CONTENTS</Text>
            <ScrollView
              style={styles.tocScrollView}
              contentContainerStyle={styles.tocChipsList}
              showsVerticalScrollIndicator={false}
            >
              {items.length === 0 ? (
                <Text style={styles.emptyLyricsSub}>
                  No chapters or timestamps available for this audio.
                </Text>
              ) : (
                items.map((ch, i) => (
                  <Pressable
                    key={i}
                    style={styles.tocChipCard}
                    onPress={() => {
                      triggerTactileHaptic("selection");
                      onSelectDuration(parseAnyDurationToSec(ch.duration));
                      handleClose();
                    }}
                  >
                    <Text style={styles.chipChapterName} numberOfLines={2}>
                      {ch.name}
                    </Text>
                    <Text style={styles.chipDurationIndex}>{ch.duration}</Text>
                  </Pressable>
                ))
              )}
            </ScrollView>
          </Reanimated.View>
        </GestureDetector>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  tocBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.65)",
    zIndex: 9999,
    elevation: 9999,
  },
  tocSideSheet: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(15,15,18,0.98)",
    paddingHorizontal: 20,
    borderLeftWidth: 1,
    borderLeftColor: "rgba(255,255,255,0.12)",
    zIndex: 10000,
    elevation: 10000,
  },
  tocDragIndicator: {
    width: 4,
    height: 40,
    backgroundColor: "rgba(255,255,255,0.2)",
    borderRadius: 2,
    position: "absolute",
    left: 8,
    top: "45%",
  },
  tocHeader: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 1,
    color: "#01796F",
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    marginBottom: 16,
  },
  tocScrollView: { flex: 1 },
  tocChipsList: { gap: 10 },
  tocChipCard: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    borderRadius: 12,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  chipChapterName: {
    fontSize: 13,
    fontWeight: "500",
    color: "#e5e7eb",
    flex: 1,
    marginRight: 8,
  },
  chipDurationIndex: {
    fontSize: 11,
    fontWeight: "700",
    color: "#01796F",
    backgroundColor: "rgba(1,121,111,0.15)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  emptyLyricsSub: {
    fontSize: 12,
    color: "#9ca3af",
    textAlign: "center",
    lineHeight: 18,
  },
});

export default TocDrawer;
