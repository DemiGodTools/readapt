import React, { useEffect, useCallback, useMemo, useRef, useState, memo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  ScrollView,
  Dimensions,
  Linking,
  NativeSyntheticEvent,
  NativeScrollEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GestureDetector, Gesture } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedScrollHandler,
  withTiming,
  runOnJS,
  interpolateColor,
} from "react-native-reanimated";
import * as WebBrowser from "expo-web-browser";
import * as Clipboard from "expo-clipboard";
import { IChapter } from "../../types/Chapter";

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get("window");
const DETAILS_SHEET_HEIGHT = Math.min(SCREEN_HEIGHT * 0.64, 530);
const TAB_BODY_HEIGHT = Math.min(Math.max(SCREEN_HEIGHT * 0.24, 180), 220);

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
    const translateY = useSharedValue(DETAILS_SHEET_HEIGHT);
    const scrollX = useSharedValue(0);
    const initialPagerWidth = Math.max(SCREEN_WIDTH - 40, 240);
    const [pagerWidth, setPagerWidth] = useState(initialPagerWidth);
    const pagerWidthShared = useSharedValue(initialPagerWidth);
    const pagerRef = useRef<any>(null);

    const [isRendered, setIsRendered] = useState(isOpen);
    const [activeTab, setActiveTab] = useState<0 | 1>(0);
    const [copiedLink, setCopiedLink] = useState<string | null>(null);
    const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      return () => {
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      };
    }, []);

    useEffect(() => {
      if (isOpen) {
        setIsRendered(true);
        translateY.value = withTiming(0, { duration: 200 });
        setActiveTab(0);
        scrollX.value = 0;
        requestAnimationFrame(() => {
          pagerRef.current?.scrollTo?.({ x: 0, animated: false });
        });
      } else if (isRendered) {
        translateY.value = withTiming(DETAILS_SHEET_HEIGHT, { duration: 160 }, (finished) => {
          if (finished) {
            runOnJS(setIsRendered)(false);
          }
        });
      }
    }, [isOpen, isRendered, book?._id, translateY, scrollX]);

    const handleClose = useCallback(() => {
      translateY.value = withTiming(DETAILS_SHEET_HEIGHT, { duration: 160 }, () => {
        runOnJS(setIsRendered)(false);
        runOnJS(onClose)();
      });
    }, [onClose, translateY]);

    // Require clear downward drag and yield to horizontal tab swipes
    const dragGesture = useMemo(
      () =>
        Gesture.Pan()
          .activeOffsetY(12)
          .failOffsetX([-12, 12])
          .onChange((event) => {
            if (event.translationY > 0) {
              translateY.value = event.translationY;
            }
          })
          .onEnd((event) => {
            if (event.translationY > 60 || event.velocityY > 400) {
              runOnJS(handleClose)();
            } else {
              translateY.value = withTiming(0, { duration: 140 });
            }
          }),
      [handleClose, translateY]
    );

    const animatedStyles = useAnimatedStyle(() => ({
      transform: [{ translateY: translateY.value }],
    }));

    const horizontalScrollHandler = useAnimatedScrollHandler({
      onScroll: (event) => {
        scrollX.value = event.contentOffset.x;
      },
    });

    const indicatorAnimatedStyle = useAnimatedStyle(() => {
      const w = pagerWidthShared.value > 0 ? pagerWidthShared.value : 1;
      const tabWidth = w / 2;
      const progress = Math.max(0, Math.min(1, scrollX.value / w));
      const indicatorWidth = tabWidth * 0.62;
      const startOffset = (tabWidth - indicatorWidth) / 2;
      return {
        width: indicatorWidth,
        transform: [{ translateX: progress * tabWidth + startOffset }],
      };
    });

    const overviewLabelStyle = useAnimatedStyle(() => {
      const w = pagerWidthShared.value > 0 ? pagerWidthShared.value : 1;
      const progress = Math.max(0, Math.min(1, scrollX.value / w));
      return {
        color: interpolateColor(progress, [0, 1], ["#ffffff", "#9ca3af"]),
      };
    });

    const sourceLabelStyle = useAnimatedStyle(() => {
      const w = pagerWidthShared.value > 0 ? pagerWidthShared.value : 1;
      const progress = Math.max(0, Math.min(1, scrollX.value / w));
      return {
        color: interpolateColor(progress, [0, 1], ["#9ca3af", "#ffffff"]),
      };
    });

    const handleTabPress = useCallback(
      (index: 0 | 1) => {
        setActiveTab(index);
        pagerRef.current?.scrollTo?.({ x: index * pagerWidth, animated: true });
      },
      [pagerWidth]
    );

    const handlePagerMomentumEnd = useCallback(
      (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const x = event.nativeEvent.contentOffset.x;
        const w = pagerWidth > 0 ? pagerWidth : 1;
        const nextTab: 0 | 1 = Math.round(x / w) >= 1 ? 1 : 0;
        setActiveTab(nextTab);
      },
      [pagerWidth]
    );

    const handlePagerLayout = useCallback(
      (width: number) => {
        if (width > 0 && Math.abs(width - pagerWidth) > 1) {
          setPagerWidth(width);
          pagerWidthShared.value = width;
          pagerRef.current?.scrollTo?.({ x: activeTab * width, animated: false });
        }
      },
      [pagerWidth, pagerWidthShared, activeTab]
    );

    const handleOpenLink = useCallback(async (url: string) => {
      try {
        await WebBrowser.openBrowserAsync(url);
      } catch {
        try {
          const canOpen = await Linking.canOpenURL(url);
          if (canOpen) await Linking.openURL(url);
        } catch {
          // Ignore malformed or unopenable URLs
        }
      }
    }, []);

    const handleCopyLink = useCallback(async (url: string) => {
      try {
        await Clipboard.setStringAsync(url);
        setCopiedLink(url);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopiedLink(null), 1600);
      } catch {
        // Ignore clipboard failure
      }
    }, []);

    const rawSources = useMemo(() => {
      const val = book?.sources;
      return typeof val === "string" ? val.trim() : "";
    }, [book?.sources]);

    const sourceLines = useMemo(() => {
      if (!rawSources) return [];
      return rawSources
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => parseSourceLine(line));
    }, [rawSources]);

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
        <TouchableOpacity
          style={styles.detailsBackdrop}
          activeOpacity={1}
          onPress={handleClose}
        />
        <GestureDetector gesture={dragGesture}>
          <Reanimated.View
            style={[
              styles.detailsPanel,
              { paddingBottom: insets.bottom + 20 },
              animatedStyles,
            ]}
          >
            <View style={styles.dragHandle} />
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

            {/* Two-Tab Switcher directly below stats row */}
            <View style={styles.tabBar}>
              <Pressable
                style={styles.tabButton}
                onPress={() => handleTabPress(0)}
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === 0 }}
              >
                <Reanimated.Text
                  style={[
                    styles.tabLabel,
                    activeTab === 0 && styles.tabLabelActive,
                    overviewLabelStyle,
                  ]}
                >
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
                  <Reanimated.Text
                    style={[
                      styles.tabLabel,
                      activeTab === 1 && styles.tabLabelActive,
                      sourceLabelStyle,
                    ]}
                  >
                    Source
                  </Reanimated.Text>
                  {sourceLines.length > 0 && <View style={styles.sourceDot} />}
                </View>
              </Pressable>

              <Reanimated.View style={[styles.tabIndicator, indicatorAnimatedStyle]} />
            </View>

            {/* Smooth Horizontally Swipable Tab Pages */}
            <View
              style={styles.pagerWrap}
              onLayout={(e) => handlePagerLayout(e.nativeEvent.layout.width)}
            >
              <Reanimated.ScrollView
                ref={pagerRef}
                horizontal
                pagingEnabled
                bounces={false}
                nestedScrollEnabled
                directionalLockEnabled
                showsHorizontalScrollIndicator={false}
                scrollEventThrottle={16}
                onScroll={horizontalScrollHandler}
                onMomentumScrollEnd={handlePagerMomentumEnd}
              >
                {/* Page 0: Overview */}
                <ScrollView
                  style={[styles.tabPage, { width: pagerWidth }]}
                  contentContainerStyle={styles.tabPageContent}
                  showsVerticalScrollIndicator={false}
                  nestedScrollEnabled
                >
                  <Text style={styles.descTitle}>About this Chapter</Text>
                  <Text style={styles.panelDescription}>{descriptionText}</Text>
                </ScrollView>

                {/* Page 1: Source */}
                <ScrollView
                  style={[styles.tabPage, { width: pagerWidth }]}
                  contentContainerStyle={styles.tabPageContent}
                  showsVerticalScrollIndicator={false}
                  nestedScrollEnabled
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
              </Reanimated.ScrollView>
            </View>
          </Reanimated.View>
        </GestureDetector>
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
    maxHeight: DETAILS_SHEET_HEIGHT,
    backgroundColor: "rgba(18, 18, 24, 0.98)",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 24,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.12)",
    elevation: 10000,
    zIndex: 10000,
  },
  dragHandle: {
    width: 40,
    height: 5,
    backgroundColor: "rgba(255, 255, 255, 0.25)",
    borderRadius: 10,
    alignSelf: "center",
    position: "absolute",
    top: 10,
  },
  panelHeading: {
    fontSize: 18,
    fontWeight: "700",
    color: "#ffffff",
    textAlign: "center",
    marginTop: 6,
    marginBottom: 8,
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
    fontWeight: "600",
    letterSpacing: 0.3,
  },
  tabLabelActive: {
    fontWeight: "700",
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
    height: TAB_BODY_HEIGHT,
    width: "100%",
  },
  tabPage: {
    height: TAB_BODY_HEIGHT,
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
