import React, { useEffect, useCallback, useMemo, useRef, useState, memo } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  Linking,
  useWindowDimensions,
  LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GestureDetector, Gesture } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
  interpolate,
  interpolateColor,
  Extrapolation,
  Easing,
} from "react-native-reanimated";
import * as WebBrowser from "expo-web-browser";
import * as Clipboard from "expo-clipboard";
import { IChapter } from "../../types/Chapter";

const formatDurationStats = (totalSec: number): string => {
  if (!totalSec || isNaN(totalSec) || totalSec <= 0) return "--:--";
  const m = Math.floor(totalSec / 60);
  const s = Math.floor(totalSec % 60);
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const remM = m % 60;
    return `${h}h ${remM}m`;
  }
  return `${m}:${s < 10 ? "0" : ""}${s}`;
};

type SourceSegment =
  | { type: "text"; value: string }
  | { type: "link"; label: string; url: string };

const URL_REGEX = /(https?:\/\/[^\s<>"{}|\\^`[\]]+|www\.[^\s<>"{}|\\^`[\]]+)/gi;
const TRAILING_PUNCT_REGEX = /[.,;:!?)]+$/;

/** Split a line of source text into plain prose and clickable URL segments. */
const parseSourceLine = (line: string): SourceSegment[] => {
  const segments: SourceSegment[] = [];
  let lastIndex = 0;

  for (const match of line.matchAll(URL_REGEX)) {
    const rawMatch = match[0];
    const startIndex = match.index ?? 0;

    if (startIndex > lastIndex) {
      segments.push({ type: "text", value: line.slice(lastIndex, startIndex) });
    }

    const trailingMatch = rawMatch.match(TRAILING_PUNCT_REGEX);
    const trailing = trailingMatch ? trailingMatch[0] : "";
    const cleanDisplay = trailing ? rawMatch.slice(0, -trailing.length) : rawMatch;
    const normalizedUrl = /^https?:\/\//i.test(cleanDisplay)
      ? cleanDisplay
      : `https://${cleanDisplay}`;

    if (cleanDisplay) {
      segments.push({ type: "link", label: cleanDisplay, url: normalizedUrl });
    }
    if (trailing) {
      segments.push({ type: "text", value: trailing });
    }

    lastIndex = startIndex + rawMatch.length;
  }

  if (lastIndex < line.length) {
    segments.push({ type: "text", value: line.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: "text", value: line }];
};

export type ChapterDetailsBook =
  | (Omit<Partial<IChapter>, "comments" | "likes" | "createdAt" | "updatedAt"> & {
      comments?: number | unknown[];
      likes?: number | unknown[];
      createdAt?: Date | string;
      updatedAt?: Date | string;
      [key: string]: any;
    })
  | null;

export interface ChapterDetailsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  book: ChapterDetailsBook;
  durationSec?: number;
  totalPages?: number;
}

export const ChapterDetailsPanel = memo(
  ({ isOpen, onClose, book, durationSec = 0, totalPages }: ChapterDetailsPanelProps) => {
    const insets = useSafeAreaInsets();
    const { width: screenWidth, height: screenHeight } = useWindowDimensions();

    const sheetHeight = Math.min(screenHeight * 0.64, 530);
    const tabBodyHeight = Math.min(Math.max(screenHeight * 0.24, 180), 220);

    const [isRendered, setIsRendered] = useState(isOpen);
    const isRenderedRef = useRef(isOpen);
    isRenderedRef.current = isRendered;

    const [pagerWidth, setPagerWidth] = useState(() => Math.max(screenWidth - 40, 240));
    const [activeTab, setActiveTab] = useState<0 | 1>(0);
    const [copiedLink, setCopiedLink] = useState<string | null>(null);

    const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isClosingRef = useRef(false);

    const translateY = useSharedValue(sheetHeight);
    // Normalized tab progress: 0 = Overview, 1 = Source (100% UI-thread driven)
    const tabProgress = useSharedValue(0);
    const dragStartProgress = useSharedValue(0);
    const pagerWidthShared = useSharedValue(pagerWidth);

    useEffect(() => {
      pagerWidthShared.value = pagerWidth;
    }, [pagerWidth, pagerWidthShared]);

    useEffect(() => {
      return () => {
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      };
    }, []);

    // Clean single-fire open/close animation (no double-trigger bug)
    useEffect(() => {
      if (isOpen) {
        isClosingRef.current = false;
        setIsRendered(true);
        setActiveTab(0);
        tabProgress.value = 0;
        translateY.value = withTiming(0, {
          duration: 220,
          easing: Easing.out(Easing.cubic),
        });
      } else if (isRenderedRef.current && !isClosingRef.current) {
        isClosingRef.current = true;
        translateY.value = withTiming(
          sheetHeight,
          { duration: 170, easing: Easing.in(Easing.quad) },
          (finished) => {
            if (finished) {
              runOnJS(setIsRendered)(false);
            }
          }
        );
      }
    }, [isOpen, sheetHeight, translateY, tabProgress]);

    const finishClose = useCallback(() => {
      isClosingRef.current = false;
      setIsRendered(false);
      onClose();
    }, [onClose]);

    const handleClose = useCallback(() => {
      if (isClosingRef.current) return;
      isClosingRef.current = true;
      translateY.value = withTiming(
        sheetHeight,
        { duration: 170, easing: Easing.in(Easing.quad) },
        (finished) => {
          if (finished) {
            runOnJS(finishClose)();
          }
        }
      );
    }, [sheetHeight, translateY, finishClose]);

    // Smooth vertical sheet drag-to-close on header/stats/tabs area
    const sheetDragGesture = useMemo(
      () =>
        Gesture.Pan()
          .activeOffsetY(6)
          .onUpdate((e) => {
            "worklet";
            if (e.translationY > 0) {
              translateY.value = e.translationY;
            } else {
              translateY.value = e.translationY * 0.12;
            }
          })
          .onEnd((e) => {
            "worklet";
            if (e.translationY > 55 || e.velocityY > 300) {
              runOnJS(handleClose)();
            } else {
              translateY.value = withTiming(0, {
                duration: 160,
                easing: Easing.out(Easing.cubic),
              });
            }
          }),
      [handleClose, translateY]
    );

    // 120fps pure UI-thread horizontal tab swipe (never fights vertical ScrollViews)
    const tabSwipeGesture = useMemo(
      () =>
        Gesture.Pan()
          .activeOffsetX([-10, 10])
          .failOffsetY([-14, 14])
          .onBegin(() => {
            "worklet";
            dragStartProgress.value = tabProgress.value;
          })
          .onUpdate((e) => {
            "worklet";
            const w = pagerWidthShared.value > 0 ? pagerWidthShared.value : 1;
            const next = dragStartProgress.value - e.translationX / w;
            tabProgress.value = Math.max(0, Math.min(1, next));
          })
          .onEnd((e) => {
            "worklet";
            const shouldGoSource =
              e.velocityX < -250 ||
              (Math.abs(e.velocityX) <= 250 && tabProgress.value >= 0.45);
            const target: 0 | 1 = shouldGoSource ? 1 : 0;
            tabProgress.value = withTiming(target, {
              duration: 180,
              easing: Easing.out(Easing.cubic),
            });
            runOnJS(setActiveTab)(target);
          }),
      [dragStartProgress, tabProgress, pagerWidthShared]
    );

    const handleTabPress = useCallback(
      (index: 0 | 1) => {
        setActiveTab(index);
        tabProgress.value = withTiming(index, {
          duration: 180,
          easing: Easing.out(Easing.cubic),
        });
      },
      [tabProgress]
    );

    const handlePagerLayout = useCallback((e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      if (w > 0) {
        setPagerWidth((prev) => (Math.abs(w - prev) > 1 ? w : prev));
      }
    }, []);

    const backdropAnimatedStyle = useAnimatedStyle(() => ({
      opacity: interpolate(
        translateY.value,
        [0, sheetHeight],
        [1, 0],
        Extrapolation.CLAMP
      ),
    }));

    const sheetAnimatedStyle = useAnimatedStyle(() => ({
      transform: [{ translateY: translateY.value }],
    }));

    const pagerTrackStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: -tabProgress.value * pagerWidthShared.value }],
    }));

    const tabWidth = pagerWidth / 2;
    const indicatorWidth = tabWidth * 0.58;
    const indicatorOffset = (tabWidth - indicatorWidth) / 2;

    // GPU-only translateX (width is static, zero Yoga layout thrashing)
    const indicatorAnimatedStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: tabProgress.value * (pagerWidthShared.value / 2) + indicatorOffset }],
    }));

    const overviewLabelStyle = useAnimatedStyle(() => ({
      color: interpolateColor(tabProgress.value, [0, 1], ["#ffffff", "#9ca3af"]),
    }));

    const sourceLabelStyle = useAnimatedStyle(() => ({
      color: interpolateColor(tabProgress.value, [0, 1], ["#9ca3af", "#ffffff"]),
    }));

    const handleOpenLink = useCallback(async (url: string) => {
      try {
        await WebBrowser.openBrowserAsync(url);
      } catch {
        try {
          const canOpen = await Linking.canOpenURL(url);
          if (canOpen) await Linking.openURL(url);
        } catch {}
      }
    }, []);

    const handleCopyLink = useCallback(async (url: string) => {
      try {
        await Clipboard.setStringAsync(url);
        setCopiedLink(url);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopiedLink(null), 1600);
      } catch {}
    }, []);

    // Lazy regex parsing: only runs when panel is actually rendered
    const sourceLines = useMemo(() => {
      if (!isRendered) return [];
      const raw = typeof book?.sources === "string" ? book.sources.trim() : "";
      if (!raw) return [];
      return raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => parseSourceLine(line));
    }, [isRendered, book?.sources]);

    if (!isRendered) return null;

    const publishedDate = book?.createdAt
      ? new Date(book.createdAt).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "Recent";

    const authorName =
      book?.author && String(book.author).trim() !== "" ? book.author : "Readapt Creator";

    const likesCount =
      typeof book?.likes === "number"
        ? book.likes
        : Array.isArray(book?.likes)
        ? book.likes.length
        : 0;

    const commentsCount =
      typeof book?.comments === "number"
        ? book.comments
        : Array.isArray(book?.comments)
        ? book.comments.length
        : 0;

    const isPdf = totalPages !== undefined || book?.type === "pdf";
    const firstMetricVal = isPdf
      ? String(totalPages || book?.total || 1)
      : formatDurationStats(durationSec);
    const firstMetricLabel = isPdf ? "Pages" : "Duration";

    const descriptionText =
      book?.details ||
      book?.shortDescription ||
      "No detailed description has been added for this chapter yet.";

    return (
      <View style={[StyleSheet.absoluteFillObject, styles.overlayRoot]} pointerEvents="box-none">
        <Reanimated.View style={[styles.detailsBackdrop, backdropAnimatedStyle]}>
          <Pressable style={StyleSheet.absoluteFillObject} onPress={handleClose} />
        </Reanimated.View>

        <Reanimated.View
          style={[
            styles.detailsPanel,
            { maxHeight: sheetHeight, paddingBottom: insets.bottom + 20 },
            sheetAnimatedStyle,
          ]}
        >
          {/* DRAGGABLE TOP HEADER + STATS + TABS ZONE (Never fights inner ScrollViews) */}
          <GestureDetector gesture={sheetDragGesture}>
            <View>
              <View style={styles.dragHandleWrap}>
                <View style={styles.dragHandle} />
              </View>

              <Text style={styles.panelHeading} numberOfLines={1}>
                {book?.title || "Chapter Overview"}
              </Text>
              <View style={styles.authorRow}>
                <Text style={styles.authorLabel}>By</Text>
                <Text style={styles.authorNameVal}>{authorName}</Text>
              </View>

              <View style={styles.panelSRow}>
                <View style={styles.pItem}>
                  <Text style={styles.pVal}>{firstMetricVal}</Text>
                  <Text style={styles.pLabel}>{firstMetricLabel}</Text>
                </View>
                <View style={styles.pDivider} />
                <View style={styles.pItem}>
                  <Text style={styles.pVal}>{likesCount}</Text>
                  <Text style={styles.pLabel}>Likes</Text>
                </View>
                <View style={styles.pDivider} />
                <View style={styles.pItem}>
                  <Text style={styles.pVal}>{commentsCount}</Text>
                  <Text style={styles.pLabel}>Comments</Text>
                </View>
                <View style={styles.pDivider} />
                <View style={styles.pItem}>
                  <Text style={styles.pVal}>{publishedDate}</Text>
                  <Text style={styles.pLabel}>Published</Text>
                </View>
              </View>

              {/* Two-Tab Switcher */}
              <View style={styles.tabBar}>
                <Pressable
                  style={styles.tabButton}
                  onPress={() => handleTabPress(0)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeTab === 0 }}
                >
                  <Reanimated.Text style={[styles.tabLabel, overviewLabelStyle]}>
                    Overview
                  </Reanimated.Text>
                </Pressable>

                <Pressable
                  style={styles.tabButton}
                  onPress={() => handleTabPress(1)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeTab === 1 }}
                >
                  <View style={styles.tabLabelRow}>
                    <Reanimated.Text style={[styles.tabLabel, sourceLabelStyle]}>
                      Source
                    </Reanimated.Text>
                    {sourceLines.length > 0 && <View style={styles.sourceDot} />}
                  </View>
                </Pressable>

                <Reanimated.View
                  style={[
                    styles.tabIndicator,
                    { width: indicatorWidth },
                    indicatorAnimatedStyle,
                  ]}
                />
              </View>
            </View>
          </GestureDetector>

          {/* 120 FPS GPU-DRIVEN HORIZONTAL TAB PAGER */}
          <GestureDetector gesture={tabSwipeGesture}>
            <View
              style={[styles.pagerWrap, { height: tabBodyHeight }]}
              onLayout={handlePagerLayout}
            >
              <Reanimated.View
                style={[
                  styles.pagerTrack,
                  { width: pagerWidth * 2, height: tabBodyHeight },
                  pagerTrackStyle,
                ]}
              >
                {/* Page 0: Overview */}
                <ScrollView
                  style={{ width: pagerWidth, height: tabBodyHeight }}
                  contentContainerStyle={styles.tabPageContent}
                  showsVerticalScrollIndicator={false}
                >
                  <Text style={styles.descTitle}>About this Chapter</Text>
                  <Text style={styles.panelDescription}>{descriptionText}</Text>
                </ScrollView>

                {/* Page 1: Source */}
                <ScrollView
                  style={{ width: pagerWidth, height: tabBodyHeight }}
                  contentContainerStyle={styles.tabPageContent}
                  showsVerticalScrollIndicator={false}
                >
                  <View style={styles.sourceHeaderRow}>
                    <Text style={styles.descTitle}>Sources & References</Text>
                    {copiedLink && <Text style={styles.copiedBadge}>Link copied</Text>}
                  </View>

                  {sourceLines.length === 0 ? (
                    <Text style={styles.emptySourcesText}>
                      No sources or reference links have been added for this chapter yet.
                    </Text>
                  ) : (
                    <View style={styles.sourceList}>
                      {sourceLines.map((segments, lineIdx) => (
                        <View key={lineIdx} style={styles.sourceLineItem}>
                          <Text style={styles.sourceBullet}>•</Text>
                          <Text style={styles.sourceLineText}>
                            {segments.map((seg, segIdx) =>
                              seg.type === "link" ? (
                                <Text
                                  key={segIdx}
                                  style={styles.sourceLink}
                                  onPress={() => handleOpenLink(seg.url)}
                                  onLongPress={() => handleCopyLink(seg.url)}
                                >
                                  {seg.label}
                                </Text>
                              ) : (
                                <Text key={segIdx}>{seg.value}</Text>
                              )
                            )}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                </ScrollView>
              </Reanimated.View>
            </View>
          </GestureDetector>
        </Reanimated.View>
      </View>
    );
  }
);

export default ChapterDetailsPanel;

const styles = StyleSheet.create({
  overlayRoot: {
    zIndex: 9999,
    elevation: 9999,
  },
  detailsBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    zIndex: 9999,
    elevation: 9999,
  },
  detailsPanel: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(18, 18, 24, 0.98)",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.12)",
    elevation: 10000,
    zIndex: 10000,
  },
  dragHandleWrap: {
    alignItems: "center",
    paddingTop: 2,
    paddingBottom: 12,
  },
  dragHandle: {
    width: 40,
    height: 4.5,
    backgroundColor: "rgba(255, 255, 255, 0.28)",
    borderRadius: 10,
  },
  panelHeading: {
    fontSize: 18,
    fontWeight: "700",
    color: "#ffffff",
    textAlign: "center",
    marginBottom: 6,
  },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginBottom: 14,
  },
  authorLabel: { fontSize: 12, color: "#9ca3af" },
  authorNameVal: { fontSize: 13, fontWeight: "600", color: "#01796F" },
  panelSRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255, 255, 255, 0.08)",
    paddingBottom: 12,
  },
  pItem: { flexDirection: "column", alignItems: "center", gap: 4 },
  pVal: { fontSize: 14, fontWeight: "700", color: "#ffffff" },
  pLabel: {
    fontSize: 10,
    color: "#9ca3af",
    textTransform: "uppercase",
  },
  pDivider: {
    width: 1,
    height: 20,
    backgroundColor: "rgba(255, 255, 255, 0.1)",
  },
  tabBar: {
    flexDirection: "row",
    position: "relative",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255, 255, 255, 0.08)",
    marginBottom: 12,
  },
  tabButton: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
  },
  tabLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  tabLabel: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.3,
  },
  sourceDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "#00D2B4",
  },
  tabIndicator: {
    position: "absolute",
    bottom: 0,
    left: 0,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: "#00D2B4",
  },
  pagerWrap: {
    width: "100%",
    overflow: "hidden",
  },
  pagerTrack: {
    flexDirection: "row",
  },
  tabPageContent: {
    paddingBottom: 16,
  },
  descTitle: {
    fontSize: 12,
    fontWeight: "600",
    color: "#01796F",
    textTransform: "uppercase",
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  panelDescription: {
    fontSize: 13,
    lineHeight: 20,
    color: "#d1d5db",
  },
  sourceHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  copiedBadge: {
    fontSize: 11,
    fontWeight: "600",
    color: "#00D2B4",
    marginBottom: 8,
  },
  emptySourcesText: {
    fontSize: 13,
    lineHeight: 20,
    color: "#9ca3af",
  },
  sourceList: {
    gap: 10,
  },
  sourceLineItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  sourceBullet: {
    fontSize: 14,
    lineHeight: 20,
    color: "#00D2B4",
    fontWeight: "700",
  },
  sourceLineText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 20,
    color: "#d1d5db",
  },
  sourceLink: {
    color: "#60a5fa",
    textDecorationLine: "underline",
    fontWeight: "500",
  },
});