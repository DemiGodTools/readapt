import React, { memo, useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  View,
  Text,
  Pressable,
  FlatList,
  StyleSheet,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Svg, { Path } from "react-native-svg";
import Feather from "react-native-vector-icons/Feather";
import Reanimated, {
  Easing,
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
  interpolate,
  interpolateColor,
  Extrapolation,
} from "react-native-reanimated";
import pallete from "../../lib/Colors";
import { BookmarkItem, TOC_WIDTH } from "../../types/Reader";

const DRAWER_INNER_WIDTH = TOC_WIDTH - 40; // paddingHorizontal: 20 * 2
const TAB_PILL_GAP = 8;
const TAB_ROW_PADDING = 4;
const SINGLE_TAB_WIDTH =
  (DRAWER_INNER_WIDTH - TAB_ROW_PADDING * 2 - TAB_PILL_GAP) / 2;

type TocItem = { cut: string; title: string };

interface TocDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  toc: TocItem[] | undefined;
  bookmarks: BookmarkItem[];
  onRemoveBookmark: (page: number) => void;
  onSelectPage: (page: number) => void;
}

const TocRow = memo(
  ({
    item,
    onPress,
  }: {
    item: TocItem;
    onPress: (cut: string) => void;
  }) => (
    <Pressable
      style={({ pressed }) => [styles.tocChip, pressed && styles.tocChipPressed]}
      onPress={() => onPress(item.cut)}
    >
      <Text style={styles.chipName} numberOfLines={2}>
        {item.title}
      </Text>
      <View style={styles.chipPageWrapper}>
        <Text style={styles.chipPage}>P. {String(item.cut)}</Text>
      </View>
    </Pressable>
  )
);

const BookmarkRow = memo(
  ({
    item,
    onJump,
    onRemove,
  }: {
    item: BookmarkItem;
    onJump: (page: number) => void;
    onRemove: (page: number) => void;
  }) => (
    <View style={styles.tocChip}>
      <Pressable
        style={({ pressed }) => [styles.bmJumpArea, pressed && styles.bmJumpPressed]}
        onPress={() => onJump(item.page)}
      >
        <Svg
          width={16}
          height={16}
          viewBox="0 0 24 24"
          fill="#f59e0b"
          stroke="#f59e0b"
          strokeWidth={2}
        >
          <Path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
        </Svg>
        <Text style={styles.chipName}>Page {item.page}</Text>
      </Pressable>
      <Pressable
        onPress={() => onRemove(item.page)}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        style={({ pressed }) => pressed && styles.bmJumpPressed}
      >
        <Feather name="trash-2" size={15} color="#9ca3af" />
      </Pressable>
    </View>
  )
);

export const TocDrawer = memo(
  ({
    isOpen,
    onClose,
    toc,
    bookmarks,
    onRemoveBookmark,
    onSelectPage,
  }: TocDrawerProps) => {
    const insets = useSafeAreaInsets();
    const [isRendered, setIsRendered] = useState(isOpen);
    const isRenderedRef = useRef(isOpen);
    isRenderedRef.current = isRendered;
    const isClosingRef = useRef(false);

    const [activeTab, setActiveTab] = useState<"chapters" | "bookmarks">("chapters");
    const translateX = useSharedValue(TOC_WIDTH);
    const tabProgress = useSharedValue(0);

    // Single-fire open/close animation (no double-trigger bug)
    useEffect(() => {
      if (isOpen) {
        isClosingRef.current = false;
        setIsRendered(true);
        translateX.value = withTiming(0, {
          duration: 190,
          easing: Easing.out(Easing.cubic),
        });
      } else if (isRenderedRef.current && !isClosingRef.current) {
        isClosingRef.current = true;
        translateX.value = withTiming(
          TOC_WIDTH,
          { duration: 165, easing: Easing.in(Easing.cubic) },
          (finished) => {
            if (finished) {
              runOnJS(setIsRendered)(false);
            }
          }
        );
      }
    }, [isOpen, translateX]);

    const finishClose = useCallback(() => {
      isClosingRef.current = false;
      setIsRendered(false);
      onClose();
    }, [onClose]);

    const handleClose = useCallback(() => {
      if (isClosingRef.current) return;
      isClosingRef.current = true;
      translateX.value = withTiming(
        TOC_WIDTH,
        { duration: 160, easing: Easing.in(Easing.cubic) },
        (finished) => {
          if (finished) {
            runOnJS(finishClose)();
          }
        }
      );
    }, [finishClose, translateX]);

    const switchTab = useCallback(
      (tab: "chapters" | "bookmarks") => {
        setActiveTab(tab);
        tabProgress.value = withTiming(tab === "chapters" ? 0 : 1, {
          duration: 160,
          easing: Easing.out(Easing.cubic),
        });
      },
      [tabProgress]
    );

    const handleSelectChapter = useCallback(
      (cut: string) => {
        const target = Number(cut);
        if (!isNaN(target)) onSelectPage(target);
        handleClose();
      },
      [onSelectPage, handleClose]
    );

    const handleJumpBookmark = useCallback(
      (page: number) => {
        onSelectPage(page);
        handleClose();
      },
      [onSelectPage, handleClose]
    );

    const panGesture = useMemo(
      () =>
        Gesture.Pan()
          .activeOffsetX(8)
          .failOffsetY([-14, 14])
          .onUpdate((event) => {
            "worklet";
            if (event.translationX > 0) {
              translateX.value = event.translationX;
            }
          })
          .onEnd((event) => {
            "worklet";
            if (event.translationX > 55 || event.velocityX > 300) {
              runOnJS(handleClose)();
            } else {
              translateX.value = withTiming(0, {
                duration: 140,
                easing: Easing.out(Easing.cubic),
              });
            }
          }),
      [handleClose, translateX]
    );

    const backdropAnimatedStyle = useAnimatedStyle(() => ({
      opacity: interpolate(
        translateX.value,
        [0, TOC_WIDTH],
        [1, 0],
        Extrapolation.CLAMP
      ),
    }));

    const animatedDrawerStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: translateX.value }],
    }));

    const tabIndicatorStyle = useAnimatedStyle(() => ({
      transform: [
        {
          translateX: tabProgress.value * (SINGLE_TAB_WIDTH + TAB_PILL_GAP),
        },
      ],
    }));

    const tabContentSlideStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: -tabProgress.value * DRAWER_INNER_WIDTH }],
    }));

    const chaptersLabelStyle = useAnimatedStyle(() => ({
      color: interpolateColor(tabProgress.value, [0, 1], ["#ffffff", "#9ca3af"]),
    }));

    const bookmarksLabelStyle = useAnimatedStyle(() => ({
      color: interpolateColor(tabProgress.value, [0, 1], ["#9ca3af", "#ffffff"]),
    }));

    const renderTocItem = useCallback(
      ({ item }: { item: TocItem }) => (
        <TocRow item={item} onPress={handleSelectChapter} />
      ),
      [handleSelectChapter]
    );

    const renderBookmarkItem = useCallback(
      ({ item }: { item: BookmarkItem }) => (
        <BookmarkRow
          item={item}
          onJump={handleJumpBookmark}
          onRemove={onRemoveBookmark}
        />
      ),
      [handleJumpBookmark, onRemoveBookmark]
    );

    const tocKeyExtractor = useCallback(
      (item: TocItem, idx: number) => `${item.cut}_${idx}`,
      []
    );

    const bookmarkKeyExtractor = useCallback(
      (item: BookmarkItem) => String(item.page),
      []
    );

    if (!isRendered) return null;

    const tocData = Array.isArray(toc) ? toc : [];

    return (
      <View style={styles.overlayRootContainer} pointerEvents="box-none">
        <Reanimated.View style={[styles.tocBackdrop, backdropAnimatedStyle]}>
          <Pressable style={StyleSheet.absoluteFillObject} onPress={handleClose} />
        </Reanimated.View>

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

            <View style={styles.tabRow}>
              <Reanimated.View
                pointerEvents="none"
                style={[styles.tabActiveIndicator, tabIndicatorStyle]}
              />
              <Pressable
                style={styles.tabPill}
                onPress={() => switchTab("chapters")}
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === "chapters" }}
              >
                <Reanimated.Text style={[styles.tabLabel, chaptersLabelStyle]}>
                  Chapters
                </Reanimated.Text>
              </Pressable>
              <Pressable
                style={styles.tabPill}
                onPress={() => switchTab("bookmarks")}
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === "bookmarks" }}
              >
                <Reanimated.Text style={[styles.tabLabel, bookmarksLabelStyle]}>
                  Bookmarks ({bookmarks.length})
                </Reanimated.Text>
              </Pressable>
            </View>

            <View style={styles.tabPagerViewport}>
              <Reanimated.View
                style={[styles.tabPagerTrack, tabContentSlideStyle]}
              >
                <FlatList
                  data={tocData}
                  keyExtractor={tocKeyExtractor}
                  renderItem={renderTocItem}
                  style={styles.tabPagePane}
                  contentContainerStyle={styles.tocListContent}
                  showsVerticalScrollIndicator={false}
                  initialNumToRender={12}
                  maxToRenderPerBatch={10}
                  windowSize={5}
                  removeClippedSubviews
                  ListEmptyComponent={
                    <Text style={styles.emptyTocText}>No chapters listed</Text>
                  }
                />

                <FlatList
                  data={bookmarks}
                  keyExtractor={bookmarkKeyExtractor}
                  renderItem={renderBookmarkItem}
                  style={styles.tabPagePane}
                  contentContainerStyle={styles.tocListContent}
                  showsVerticalScrollIndicator={false}
                  initialNumToRender={12}
                  maxToRenderPerBatch={10}
                  windowSize={5}
                  removeClippedSubviews
                  ListEmptyComponent={
                    <Text style={styles.emptyTocText}>
                      No bookmarks yet. Tap the bookmark icon while reading to pin a page.
                    </Text>
                  }
                />
              </Reanimated.View>
            </View>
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
    elevation: 16,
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
  tabRow: {
    position: "relative",
    flexDirection: "row",
    gap: TAB_PILL_GAP,
    marginTop: 8,
    marginBottom: 16,
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: TAB_ROW_PADDING,
    borderRadius: 12,
  },
  tabActiveIndicator: {
    position: "absolute",
    top: TAB_ROW_PADDING,
    bottom: TAB_ROW_PADDING,
    left: TAB_ROW_PADDING,
    width: SINGLE_TAB_WIDTH,
    borderRadius: 9,
    backgroundColor: pallete.accent,
  },
  tabPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: "center",
    zIndex: 1,
  },
  tabLabel: {
    fontSize: 12,
    fontWeight: "700",
  },
  tabPagerViewport: {
    flex: 1,
    width: DRAWER_INNER_WIDTH,
    overflow: "hidden",
  },
  tabPagerTrack: {
    flex: 1,
    flexDirection: "row",
    width: DRAWER_INNER_WIDTH * 2,
  },
  tabPagePane: {
    width: DRAWER_INNER_WIDTH,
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
  tocChipPressed: {
    backgroundColor: "rgba(255,255,255,0.09)",
  },
  bmJumpArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  bmJumpPressed: {
    opacity: 0.7,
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
    fontSize: 13,
    lineHeight: 20,
  },
});

export default TocDrawer;