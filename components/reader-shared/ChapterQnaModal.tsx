import React, { useState, useRef, useEffect, useCallback, memo } from "react";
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
  Animated,
  Easing,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Polyline } from "react-native-svg";
import { MaterialIcons } from "@expo/vector-icons";
import QuestionCard from "../props/QuestionCard";
import CommentsDrawer from "../props/Comments";
import { resolveQnaCommentsCount } from "../../lib/chapterStats";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const FINISHED_QNA_PREFIX = "@qna_finished_";
const finishedQnaMemorySet = new Set<string>();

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
  onOpenCompletionModal?: (reviewOnly?: boolean) => void;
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
    const flatListRef = useRef<FlatList<any>>(null);
    const [currentQnaIndex, setCurrentQnaIndex] = useState(0);
    const [hasFinishedQna, setHasFinishedQna] = useState(() =>
      Boolean(resolvedChapterId && finishedQnaMemorySet.has(resolvedChapterId))
    );
    const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 }).current;
    const onViewableItemsChanged = useRef(({ viewableItems }: any) => {
      if (viewableItems && viewableItems.length > 0) {
        setCurrentQnaIndex(viewableItems[0].index);
      }
    }).current;

    useEffect(() => {
      if (!resolvedChapterId) {
        setHasFinishedQna(false);
        return;
      }
      if (finishedQnaMemorySet.has(resolvedChapterId)) {
        setHasFinishedQna(true);
        return;
      }
      let cancelled = false;
      AsyncStorage.getItem(`${FINISHED_QNA_PREFIX}${resolvedChapterId}`)
        .then((val) => {
          if (cancelled) return;
          const done = val === "1";
          if (done) finishedQnaMemorySet.add(resolvedChapterId);
          setHasFinishedQna(done);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [resolvedChapterId, visible]);

    const handleFinishOrViewResult = useCallback(() => {
      if (!onOpenCompletionModal) return;
      if (!hasFinishedQna) {
        if (resolvedChapterId) {
          finishedQnaMemorySet.add(resolvedChapterId);
          AsyncStorage.setItem(`${FINISHED_QNA_PREFIX}${resolvedChapterId}`, "1").catch(() => {});
        }
        setHasFinishedQna(true);
        onOpenCompletionModal(false);
      } else {
        onOpenCompletionModal(true);
      }
    }, [hasFinishedQna, resolvedChapterId, onOpenCompletionModal]);

    const allCompleted = Boolean(
      Array.isArray(questions) &&
        questions.length > 0 &&
        questions.every((q) => q?._id && solvedIds.has(String(q._id)))
    );

    const showBottomCta = Boolean(allCompleted && onOpenCompletionModal);
    const ctaAnim = useRef(new Animated.Value(showBottomCta ? 1 : 0)).current;

    useEffect(() => {
      if (showBottomCta) {
        Animated.timing(ctaAnim, {
          toValue: 1,
          duration: 280,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      } else {
        ctaAnim.setValue(0);
      }
    }, [showBottomCta, ctaAnim]);

    if (!visible) return null;

    return (
      <Modal
        visible={visible}
        animationType="slide"
        transparent={false}
        onRequestClose={() => {
          if (showQnaComments) {
            onCloseQnaComments();
            return;
          }
          onRequestClose();
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#0B0F17",
            paddingTop: insets.top + 8,
            paddingBottom: insets.bottom,
          }}
        >
          <View style={styles.qnaHeader}>
            <TouchableOpacity
              onPress={onClose}
              activeOpacity={0.75}
              style={styles.headerCloseBtn}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityLabel="Close Q&A"
            >
              <Svg
                width={22}
                height={22}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#F8FAFC"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <Polyline points="6 9 12 15 18 9" />
              </Svg>
            </TouchableOpacity>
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

                  let bgColor = "rgba(255, 255, 255, 0.14)";
                  if (isSolved) bgColor = "#10B981";
                  else if (isCurrent) bgColor = "#38BDF8";

                  return (
                    <TouchableOpacity
                      key={`seg_${i}`}
                      activeOpacity={0.75}
                      onPress={() => {
                        flatListRef.current?.scrollToIndex({
                          index: i,
                          animated: true,
                        });
                      }}
                      style={[
                        styles.segmentPill,
                        { backgroundColor: bgColor },
                        isCurrent && styles.segmentPillActive,
                      ]}
                    />
                  );
                })}
              </View>

              <View style={styles.progressLegendsRow}>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: "#10B981" }]} />
                  <Text style={styles.legendText}>Answered {solvedIds.size}</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: "#38BDF8" }]} />
                  <Text style={styles.legendText}>Current {currentQnaIndex + 1}</Text>
                </View>
                <View style={styles.legendItem}>
                  <View
                    style={[
                      styles.legendDot,
                      { backgroundColor: "rgba(255, 255, 255, 0.24)" },
                    ]}
                  />
                  <Text style={styles.legendText}>
                    Remaining {Math.max(0, questions.length - solvedIds.size)}
                  </Text>
                </View>
              </View>
            </View>
          )}

          <View style={{ flex: 1, justifyContent: "center" }}>
            {questions && questions.length > 0 ? (
              <FlatList
                ref={flatListRef}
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

          {showBottomCta && (
            <Animated.View
              style={[
                styles.bottomCtaWrap,
                {
                  opacity: ctaAnim,
                  transform: [
                    {
                      translateY: ctaAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [22, 0],
                      }),
                    },
                  ],
                },
              ]}
            >
              <TouchableOpacity
                onPress={handleFinishOrViewResult}
                activeOpacity={0.85}
                style={[
                  styles.bottomPillBtn,
                  hasFinishedQna
                    ? styles.bottomViewResultBtn
                    : styles.bottomFinishBtn,
                ]}
              >
                <MaterialIcons
                  name={hasFinishedQna ? "insights" : "task-alt"}
                  size={18}
                  color={hasFinishedQna ? "#38BDF8" : "#04211d"}
                />
                <Text
                  style={[
                    styles.bottomPillText,
                    hasFinishedQna
                      ? styles.bottomViewResultText
                      : styles.bottomFinishText,
                  ]}
                >
                  {hasFinishedQna ? "View Result" : "Finish"}
                </Text>
                {hasFinishedQna ? (
                  <MaterialIcons
                    name="chevron-right"
                    size={18}
                    color="#38BDF8"
                    style={styles.viewResultChevron}
                  />
                ) : null}
              </TouchableOpacity>
            </Animated.View>
          )}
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
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  headerCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
  },
  bottomCtaWrap: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 14,
  },
  bottomPillBtn: {
    width: "100%",
    height: 46,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  bottomFinishBtn: {
    backgroundColor: "#10B981",
  },
  bottomViewResultBtn: {
    backgroundColor: "rgba(56, 189, 248, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(56, 189, 248, 0.35)",
  },
  bottomPillText: {
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  bottomFinishText: {
    color: "#04211d",
  },
  bottomViewResultText: {
    color: "#F8FAFC",
  },
  viewResultChevron: {
    marginLeft: -4,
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
    color: "#F8FAFC",
  },
  progressCount: {
    fontSize: 12,
    fontWeight: "600",
    color: "#38BDF8",
  },
  segmentsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginBottom: 10,
  },
  segmentPill: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  segmentPillActive: {
    height: 5,
    borderRadius: 2.5,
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
    fontSize: 11.5,
    color: "#94A3B8",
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
