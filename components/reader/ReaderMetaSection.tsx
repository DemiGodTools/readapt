import React, { memo } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Animated,
  StyleSheet,
} from "react-native";
import Svg, { Path, Circle, Line, Polyline } from "react-native-svg";
import Feather from "react-native-vector-icons/Feather";
import pallete from "../../lib/Colors";
import PopButton from "../props/PopButton";
import FrameworkLevelProgress from "../props/FrameworkLevelProgress";
import NextChapter from "../props/NextChapter";
import RelatedContentSkelly from "../props/RelatedContentSkelly";
import ContentCard from "../props/ContentCard";
import { getChapterStats, resolveCommentsCount } from "../../lib/chapterStats";
import {
  BookPopulated,
  CARD_HORIZONTAL_MARGIN,
  CARD_RADIUS,
  CARD_WIDTH,
  PDF_FRAME_MARGIN_TOP,
  PLAYER_CONTAINER_PADDING,
} from "../../types/Reader";
import { IQuestion } from "../../types/Question";
import { ISeries } from "../../types/Series";

const ControlButton = ({
  icon,
  filled = "none",
  strokeColor = "#9ca3af",
  strokeWidth = 2,
}: {
  icon: "heart" | "message" | "share" | "download";
  filled?: string;
  strokeColor?: string;
  strokeWidth?: number;
}) => (
  <View style={styles.controlItem}>
    <Svg
      width={22}
      height={22}
      viewBox="0 0 24 24"
      fill={filled}
      stroke={strokeColor}
      strokeWidth={strokeWidth}
    >
      {icon === "heart" && (
        <Path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
      )}
      {icon === "message" && (
        <Path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
      )}
      {icon === "share" && (
        <>
          <Circle cx="18" cy="5" r="3" />
          <Circle cx="6" cy="12" r="3" />
          <Circle cx="18" cy="19" r="3" />
          <Line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
          <Line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
        </>
      )}
      {icon === "download" && (
        <>
          <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <Polyline points="7 10 12 15 17 10" />
          <Line x1="12" y1="15" x2="12" y2="3" />
        </>
      )}
    </Svg>
  </View>
);

interface ReaderMetaSectionProps {
  activeChapterId: string;
  book: BookPopulated | null;
  resolvedSeriesBook: any;
  seriesData: ISeries | null;
  routeSeriesId?: string;
  cardHeight: number;
  currentBgColor: string;
  currentBorderColor: string;
  isLiked: boolean;
  heartScale: Animated.Value;
  particleAnim: Animated.Value;
  onLike: () => void;
  onOpenComments: () => void;
  onShare: () => void;
  onDownload: () => void;
  isDownloading: boolean;
  downloadProgress: number;
  isDownloadedRecently: boolean;
  onOpenDetails: () => void;
  onOpenQna: () => void;
  questions: IQuestion[] | null;
  isFrameworkSeries: boolean;
  isSeriesContent: boolean;
  showStandaloneRelated: boolean;
  isRelatedLoading: boolean;
  relatedStandaloneBooks: any[];
  onOpenNextLevel: () => void;
  onOpenRelatedOrNext: (targetBook: any) => void;
}

export const ReaderMetaSection = memo(
  ({
    activeChapterId,
    book,
    resolvedSeriesBook,
    seriesData,
    routeSeriesId,
    cardHeight,
    currentBgColor,
    currentBorderColor,
    isLiked,
    heartScale,
    particleAnim,
    onLike,
    onOpenComments,
    onShare,
    onDownload,
    isDownloading,
    downloadProgress,
    isDownloadedRecently,
    onOpenDetails,
    onOpenQna,
    questions,
    isFrameworkSeries,
    isSeriesContent,
    showStandaloneRelated,
    isRelatedLoading,
    relatedStandaloneBooks,
    onOpenNextLevel,
    onOpenRelatedOrNext,
  }: ReaderMetaSectionProps) => {
    const displayAuthor =
      book?.author && book.author.trim() !== ""
        ? book.author
        : "Readapt Creator";

    return (
      <>
        <View style={styles.playerContainer}>
          <View
            style={[
              styles.pdfFramePlaceholder,
              {
                height: cardHeight,
                backgroundColor: currentBgColor,
                borderColor: currentBorderColor,
                borderWidth: 1,
                borderRadius: CARD_RADIUS,
              },
            ]}
          />

          <View style={styles.bookDetails}>
            <Text style={styles.bookTitle}>{book?.title}</Text>
            <View style={styles.row}>
              <Text style={styles.bookAuthor}>{displayAuthor}</Text>
              <View style={styles.divider} />
              <Text style={styles.statItem}>
                {typeof book?.likes === "number"
                  ? Math.max(0, book.likes)
                  : (getChapterStats(activeChapterId)?.likes ?? 0)}{" "}
                likes
              </Text>
              <View style={styles.divider} />
              <Text style={styles.statItem}>
                {resolveCommentsCount(
                  book,
                  getChapterStats(activeChapterId)?.commentsCount ?? 0
                )}{" "}
                comments
              </Text>
            </View>

            <View style={styles.controlStatsBar}>
              <View style={styles.leftControls}>
                <PopButton onPress={onLike}>
                  <Animated.View
                    style={{
                      transform: [{ scale: heartScale }],
                      position: "relative",
                    }}
                  >
                    <ControlButton
                      icon="heart"
                      strokeColor={isLiked ? "#eb4040" : "#9ca3af"}
                      strokeWidth={2}
                      filled={isLiked ? "#eb4040" : "none"}
                    />
                    {[-1, 0, 1].map((spread) => (
                      <Animated.View
                        key={spread}
                        pointerEvents="none"
                        style={{
                          position: "absolute",
                          left: 9 + spread * 8,
                          top: 8,
                          width: 4,
                          height: 4,
                          borderRadius: 2,
                          backgroundColor:
                            spread === 0 ? "#ffffff" : "#fb7185",
                          opacity: particleAnim.interpolate({
                            inputRange: [0, 0.15, 0.75, 1],
                            outputRange: [0, 1, 1, 0],
                          }),
                          transform: [
                            {
                              translateY: particleAnim.interpolate({
                                inputRange: [0, 1],
                                outputRange: [0, -32 + spread * 8],
                              }),
                            },
                            {
                              translateX: particleAnim.interpolate({
                                inputRange: [0, 1],
                                outputRange: [0, spread * 6],
                              }),
                            },
                            {
                              scale: particleAnim.interpolate({
                                inputRange: [0, 1],
                                outputRange: [0.4, 1.3],
                              }),
                            },
                          ],
                        }}
                      />
                    ))}
                  </Animated.View>
                </PopButton>

                <PopButton onPress={onOpenComments}>
                  <ControlButton icon="message" />
                </PopButton>

                <PopButton onPress={onShare}>
                  <ControlButton icon="share" />
                </PopButton>

                <PopButton onPress={onDownload}>
                  {isDownloading ? (
                    <View style={styles.circularProgressWrapper}>
                      <Svg width={24} height={24} viewBox="0 0 24 24">
                        <Circle
                          cx="12"
                          cy="12"
                          r="9"
                          stroke="rgba(255,255,255,0.15)"
                          strokeWidth="2.5"
                          fill="none"
                        />
                        <Circle
                          cx="12"
                          cy="12"
                          r="9"
                          stroke={pallete.accent}
                          strokeWidth="2.5"
                          fill="none"
                          strokeDasharray={56.54}
                          strokeDashoffset={56.54 * (1 - downloadProgress)}
                          strokeLinecap="round"
                        />
                      </Svg>
                    </View>
                  ) : isDownloadedRecently ? (
                    <View style={styles.circularProgressWrapper}>
                      <Svg
                        width={22}
                        height={22}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#00D2B4"
                        strokeWidth="2.5"
                      >
                        <Polyline points="20 6 9 17 4 12" />
                      </Svg>
                    </View>
                  ) : (
                    <ControlButton icon="download" />
                  )}
                </PopButton>
              </View>

              <PopButton onPress={onOpenDetails}>
                <View style={styles.controlItem}>
                  <Feather name="info" size={22} color="#9ca3af" />
                </View>
              </PopButton>

              <PopButton onPress={onOpenQna}>
                <View style={styles.controlItem}>
                  <Feather name="help-circle" size={22} color="#e5e7eb" />
                  {questions && questions.length > 0 ? (
                    <View style={styles.qnaCountBadge}>
                      <Text style={styles.qnaCountBadgeText}>
                        {questions.length}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </PopButton>
            </View>
          </View>
        </View>

        {isFrameworkSeries ? (
          <FrameworkLevelProgress
            currentChapter={resolvedSeriesBook || book}
            seriesData={seriesData}
            seriesId={
              typeof resolvedSeriesBook?.series === "object"
                ? resolvedSeriesBook?.series?._id
                : typeof resolvedSeriesBook?.series === "string"
                  ? resolvedSeriesBook.series
                  : routeSeriesId || undefined
            }
            questions={questions || undefined}
            onOpenQna={onOpenQna}
            onOpenNextLevel={onOpenNextLevel}
          />
        ) : isSeriesContent ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Next Chapters</Text>
            </View>
            {resolvedSeriesBook && (
              <NextChapter
                book={resolvedSeriesBook as any}
                onOpen={onOpenRelatedOrNext}
                viewer="pdf"
              />
            )}
          </View>
        ) : showStandaloneRelated ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Related Content</Text>
            </View>
            <View style={styles.relatedGrid}>
              {isRelatedLoading && relatedStandaloneBooks.length === 0 ? (
                <RelatedContentSkelly count={2} />
              ) : (
                relatedStandaloneBooks.map((relBook, idx) => (
                  <TouchableOpacity
                    key={relBook._id || idx}
                    style={styles.relatedGridCardWrapper}
                    activeOpacity={0.88}
                    onPress={() => onOpenRelatedOrNext(relBook)}
                  >
                    <View pointerEvents="none">
                      <ContentCard
                        book={relBook}
                        index={-1}
                        seriesType={"standalone" as any}
                      />
                    </View>
                  </TouchableOpacity>
                ))
              )}
            </View>
          </View>
        ) : null}
      </>
    );
  }
);

const styles = StyleSheet.create({
  playerContainer: { padding: PLAYER_CONTAINER_PADDING },
  pdfFramePlaceholder: {
    width: CARD_WIDTH,
    marginHorizontal: CARD_HORIZONTAL_MARGIN,
    marginTop: PDF_FRAME_MARGIN_TOP,
  },
  bookDetails: { marginTop: 16 },
  bookTitle: {
    fontFamily: "Playfair Display",
    fontSize: 22,
    fontWeight: "600",
    color: pallete.textwhite,
    marginBottom: 6,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 14 },
  bookAuthor: { fontSize: 13, color: pallete.textgray },
  divider: {
    width: 4,
    height: 4,
    backgroundColor: pallete.textgray,
    borderRadius: 50,
    opacity: 0.4,
  },
  statItem: { fontSize: 12, fontWeight: "600", color: pallete.accent },
  controlStatsBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
  },
  leftControls: { flexDirection: "row", gap: 24 },
  controlItem: { padding: 4 },
  circularProgressWrapper: {
    padding: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  qnaCountBadge: {
    position: "absolute",
    top: -6,
    right: -10,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    backgroundColor: "#eb4040",
    alignItems: "center",
    justifyContent: "center",
  },
  qnaCountBadgeText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "700",
  },
  section: {
    marginBottom: 40,
    marginTop: 10,
  },
  sectionHeader: {
    paddingHorizontal: 20,
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.8,
    color: "#e5e7eb",
  },
  relatedGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    gap: 12,
  },
  relatedGridCardWrapper: {
    width: "48%",
    marginBottom: 8,
  },
});
