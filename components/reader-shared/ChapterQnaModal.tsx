import React, { useState, useRef, memo } from "react";
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  FlatList,
  ScrollView,
  ActivityIndicator,
  Dimensions,
  StyleSheet,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Polyline } from "react-native-svg";
import QuestionCard from "../props/QuestionCard";
import CommentsDrawer from "../props/Comments";
import { resolveQnaCommentsCount } from "../../lib/chapterStats";

const { width: SCREEN_WIDTH } = Dimensions.get("window");

interface ChapterQnaModalProps {
  visible: boolean;
  onClose: () => void;
  onRequestClose: () => boolean;
  questions: any[] | null;
  isQnaLoading: boolean;
  solvedIds: Set<string>;
  userAnswersMap: Record<string, { selectedIndex: number; isCorrect: boolean }>;
  onAttempted: (qId: string, isCorrect: boolean, selectedIndex?: number) => void;
  resolvedChapterId: string;
  book: any;
  reloadChapter: () => void;
  showQnaComments: boolean;
  onOpenQnaComments: (qId: string) => void;
  onCloseQnaComments: () => void;
  onQnaCommentCountChange: (nextTotal: number) => void;
  onOpenCompletionModal?: () => void;
}

export const ChapterQnaModal = memo(
  ({
    visible,
    onClose,
    onRequestClose,
    questions,
    isQnaLoading,
    solvedIds,
    userAnswersMap,
    onAttempted,
    resolvedChapterId,
    book,
    reloadChapter,
    showQnaComments,
    onOpenQnaComments,
    onCloseQnaComments,
    onQnaCommentCountChange,
    onOpenCompletionModal,
  }: ChapterQnaModalProps) => {
    const insets = useSafeAreaInsets();
    const [currentQnaIndex, setCurrentQnaIndex] = useState(0);
    const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 }).current;
    const onViewableItemsChanged = useRef(({ viewableItems }: any) => {
      if (viewableItems && viewableItems.length > 0) {
        setCurrentQnaIndex(viewableItems[0].index);
      }
    }).current;

    const allCompleted = Boolean(
      Array.isArray(questions) &&
        questions.length > 0 &&
        questions.every((q) => q?._id && solvedIds.has(String(q._id)))
    );

    if (!visible) return null;

    return (
      <Modal
        visible={visible}
        animationType="slide"
        transparent={false}
        onRequestClose={onRequestClose}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#08090a",
            paddingTop: insets.top + 8,
            paddingBottom: insets.bottom,
          }}
        >
          <View style={styles.qnaHeader}>
            <TouchableOpacity
              onPress={onClose}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Svg
                width={28}
                height={28}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <Polyline points="6 9 12 15 18 9" />
              </Svg>
            </TouchableOpacity>

            {allCompleted && onOpenCompletionModal ? (
              <TouchableOpacity
                onPress={onOpenCompletionModal}
                activeOpacity={0.8}
                style={styles.viewResultsBtn}
              >
                <Text style={styles.viewResultsBtnText}>View Results →</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {questions && questions.length > 0 && (
            <View style={styles.segmentedProgressContainer}>
              <View style={styles.progressTextRow}>
                <Text style={styles.progressTitle}>Question progress</Text>
                <Text style={styles.progressCount}>
                  {currentQnaIndex + 1} of {questions.length}
                </Text>
              </View>

              <View style={styles.segmentsRow}>
                {questions.map((q, i) => {
                  const isSolved = solvedIds.has(String(q?._id));
                  const isCurrent = i === currentQnaIndex;

                  let bgColor = "#374151";
                  if (isSolved) bgColor = "#34d399";
                  else if (isCurrent) bgColor = "#60a5fa";

                  return (
                    <View
                      key={`seg_${i}`}
                      style={[styles.segmentPill, { backgroundColor: bgColor }]}
                    />
                  );
                })}
              </View>

              <View style={styles.progressLegendsRow}>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: "#34d399" }]} />
                  <Text style={styles.legendText}>Submitted {solvedIds.size}</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: "#60a5fa" }]} />
                  <Text style={styles.legendText}>Current {currentQnaIndex + 1}</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: "#374151" }]} />
                  <Text style={styles.legendText}>
                    Unanswered {Math.max(0, questions.length - solvedIds.size)}
                  </Text>
                </View>
              </View>
            </View>
          )}

          <View style={{ flex: 1, justifyContent: "center" }}>
            {questions && questions.length > 0 ? (
              <FlatList
                data={questions}
                keyExtractor={(item: any, index: number) =>
                  item?._id ? String(item._id) : `q_${index}`
                }
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                viewabilityConfig={viewabilityConfig}
                onViewableItemsChanged={onViewableItemsChanged}
                renderItem={({ item, index }: { item: any; index: number }) => {
                  if (
                    !item ||
                    typeof item !== "object" ||
                    !item._id ||
                    !item.question ||
                    !Array.isArray(item.options) ||
                    item.options.length === 0
                  ) {
                    return null;
                  }

                  return (
                    <View
                      style={{
                        width: SCREEN_WIDTH,
                        paddingHorizontal: 20,
                        justifyContent: "center",
                        alignItems: "center",
                      }}
                    >
                      <ScrollView
                        showsVerticalScrollIndicator={false}
                        contentContainerStyle={{ paddingVertical: 10, width: "100%" }}
                        style={{ width: "100%" }}
                      >
                        <QuestionCard
                          question={item}
                          index={index}
                          total={questions.length}
                          qnaCommentCount={resolveQnaCommentsCount(book)}
                          initialAnswer={userAnswersMap[String(item._id)]}
                          onCommentClick={() => onOpenQnaComments(item._id)}
                          onAttempted={(isCorrect: boolean, selectedIndex?: number) =>
                            onAttempted(String(item._id), isCorrect, selectedIndex)
                          }
                        />
                      </ScrollView>
                    </View>
                  );
                }}
              />
            ) : isQnaLoading ? (
              <View style={styles.emptyQnaState}>
                <ActivityIndicator size="large" color="#01796F" />
                <Text style={[styles.emptyQnaSub, { marginTop: 12 }]}>
                  Loading questions...
                </Text>
              </View>
            ) : (
              <View style={styles.emptyQnaState}>
                <Text style={styles.emptyQnaSub}>
                  No Q&A available for this chapter.
                </Text>
              </View>
            )}
          </View>
        </View>

        <CommentsDrawer
          visible={showQnaComments}
          reload={reloadChapter}
          onClose={onCloseQnaComments}
          chapterId={resolvedChapterId}
          initialComments={
            Array.isArray(book?.qnaComments) ? (book.qnaComments as any) : []
          }
          initialTotalCount={resolveQnaCommentsCount(book)}
          bottomInset={insets.bottom}
          onCommentCountChange={onQnaCommentCountChange}
          isQuestion={true}
        />
      </Modal>
    );
  }
);

const styles = StyleSheet.create({
  qnaHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  viewResultsBtn: {
    backgroundColor: "#10B981",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  viewResultsBtnText: {
    color: "#06101D",
    fontSize: 13,
    fontWeight: "700",
  },
  segmentedProgressContainer: {
    paddingHorizontal: 20,
    marginBottom: 16,
  },
  progressTextRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  progressTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: "#ffffff",
  },
  progressCount: {
    fontSize: 12,
    fontWeight: "600",
    color: "#01796F",
  },
  segmentsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginBottom: 10,
  },
  segmentPill: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  progressLegendsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  legendDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  legendText: {
    fontSize: 11,
    color: "#9ca3af",
  },
  emptyQnaState: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    gap: 10,
  },
  emptyQnaSub: {
    fontSize: 13,
    color: "#9ca3af",
    textAlign: "center",
  },
});

export default ChapterQnaModal;
