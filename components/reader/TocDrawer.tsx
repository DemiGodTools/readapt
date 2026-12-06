import React, { memo, useState, useEffect, useCallback, useMemo } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import PopButton from "../props/PopButton";
import pallete from "../../lib/Colors";
import { TOC_WIDTH } from "../../types/Reader";

interface TocDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  toc: { cut: string; title: string }[] | undefined;
  onSelectPage: (page: number) => void;
}

export const TocDrawer = memo(
  ({ isOpen, onClose, toc, onSelectPage }: TocDrawerProps) => {
    const insets = useSafeAreaInsets();
    const [isRendered, setIsRendered] = useState(isOpen);
    const translateX = useSharedValue(TOC_WIDTH);

    useEffect(() => {
      if (isOpen) {
        setIsRendered(true);
        translateX.value = withTiming(0, { duration: 190 });
      } else if (isRendered) {
        translateX.value = withTiming(TOC_WIDTH, { duration: 170 }, (finished) => {
          if (finished) {
            runOnJS(setIsRendered)(false);
          }
        });
      }
    }, [isOpen, isRendered, translateX]);

    const handleClose = useCallback(() => {
      translateX.value = withTiming(TOC_WIDTH, { duration: 170 }, () => {
        runOnJS(setIsRendered)(false);
        runOnJS(onClose)();
      });
    }, [onClose, translateX]);

    // Require clear horizontal rightward swipe and yield to vertical TOC scroll
    const panGesture = useMemo(
      () =>
        Gesture.Pan()
          .activeOffsetX(14)
          .failOffsetY([-12, 12])
          .onChange((event) => {
            if (event.translationX > 0) {
              translateX.value = event.translationX;
            }
          })
          .onEnd((event) => {
            if (event.translationX > 60 || event.velocityX > 350) {
              runOnJS(handleClose)();
            } else {
              translateX.value = withTiming(0, { duration: 120 });
            }
          }),
      [handleClose, translateX]
    );

    const animatedDrawerStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: translateX.value }],
    }));

    if (!isRendered) return null;

    return (
      <View style={styles.overlayRootContainer} pointerEvents="box-none">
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
                paddingTop: insets.top + 16,
                paddingBottom: insets.bottom + 16,
              },
              animatedDrawerStyle,
            ]}
          >
            <View style={styles.tocDragIndicator} />
            <Text style={styles.tocHeader}>TABLE OF CONTENTS</Text>
            <ScrollView
              style={styles.tocScrollContainer}
              contentContainerStyle={styles.tocListContent}
              showsVerticalScrollIndicator={false}
              nestedScrollEnabled
            >
              {toc && toc.length > 0 ? (
                toc.map((ch, i) => (
                  <PopButton
                    key={i}
                    styles={styles.tocChip}
                    onPress={() => {
                      const target = Number(ch.cut);
                      if (!isNaN(target)) onSelectPage(target);
                      handleClose();
                    }}
                  >
                    <Text style={styles.chipName} numberOfLines={2}>
                      {ch.title}
                    </Text>
                    <View style={styles.chipPageWrapper}>
                      <Text style={styles.chipPage}>P. {String(ch.cut)}</Text>
                    </View>
                  </PopButton>
                ))
              ) : (
                <Text style={styles.emptyTocText}>No chapters listed</Text>
              )}
            </ScrollView>
          </Reanimated.View>
        </GestureDetector>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  overlayRootContainer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 2000,
    elevation: 50,
  },
  tocBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.65)",
  },
  tocSideSheet: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    width: TOC_WIDTH,
    backgroundColor: "rgba(18, 18, 24, 0.98)",
    paddingHorizontal: 20,
    borderLeftWidth: 1,
    borderLeftColor: "rgba(255,255,255,0.12)",
    shadowColor: "#000",
    shadowOpacity: 0.8,
    shadowRadius: 24,
    elevation: 35,
  },
  tocDragIndicator: {
    width: 4,
    height: 38,
    backgroundColor: "rgba(255,255,255,0.25)",
    borderRadius: 3,
    position: "absolute",
    left: 8,
    top: "48%",
  },
  tocHeader: {
    fontSize: 12,
    marginTop: 12,
    fontWeight: "700",
    color: pallete.accent,
    textAlign: "center",
    textTransform: "uppercase",
    letterSpacing: 1.2,
    marginBottom: 18,
  },
  tocScrollContainer: {
    flex: 1,
  },
  tocListContent: {
    paddingBottom: 24,
    gap: 10,
  },
  tocChip: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    padding: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  chipName: {
    color: "#e5e7eb",
    fontSize: 13,
    fontWeight: "500",
    flex: 1,
    marginRight: 12,
    lineHeight: 18,
  },
  chipPageWrapper: {
    flexShrink: 0,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  chipPage: {
    fontSize: 11,
    fontWeight: "700",
    color: pallete.accent,
    backgroundColor: "rgba(1,121,111,0.15)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  emptyTocText: {
    color: pallete.textgray,
    textAlign: "center",
    marginTop: 24,
  },
});
