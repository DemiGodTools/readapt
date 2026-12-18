// File: components/props/QuestionCard.tsx
import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Animated,
  Easing,
} from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import Svg, { Path } from "react-native-svg";
import useAuth from "../../hooks/useAuth";
import pallete from "../../lib/Colors";
import { IQuestion } from "../../types/Question";
import { api } from "../../lib/api";
import { useToast } from "../../hooks/useToast";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { submitQuestionAttempt } from "../../lib/questionUtils";

type Props = {
  question: any;
  index?: number;
  total?: number;
  qnaCommentCount?: number;
  initialAnswer?: { selectedIndex: number; isCorrect: boolean } | null;
  onAttempted?: (isCorrect: boolean, selectedIndex?: number) => void;
  onCommentClick: () => void;
};

const OPTION_LABELS = ["A", "B", "C", "D", "E", "F"];

const QuestionCard = ({
  question: rawQuestion,
  index,
  total,
  qnaCommentCount = 0,
  initialAnswer,
  onAttempted,
  onCommentClick,
}: Props) => {
  const question: IQuestion =
    rawQuestion?.content && typeof rawQuestion.content === "object"
      ? rawQuestion.content
      : typeof rawQuestion === "object" && rawQuestion !== null
      ? rawQuestion
      : ({} as any);

  const safeOptions: string[] = Array.isArray(question?.options)
    ? question.options
    : [];

  const { accessToken } = useAuth();
  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();

  const [selectedIndex, setSelectedIndex] = useState<number | null>(
    typeof initialAnswer?.selectedIndex === "number" ? initialAnswer.selectedIndex : null
  );
  const [isCorrect, setIsCorrect] = useState<boolean | null>(
    typeof initialAnswer?.isCorrect === "boolean" ? initialAnswer.isCorrect : null
  );
  const [showExplanation, setShowExplanation] = useState(
    initialAnswer !== undefined && initialAnswer !== null
  );
  const [submitting, setSubmitting] = useState(false);

  // Animation values
  const explanationOpacity = useRef(
    new Animated.Value(initialAnswer !== undefined && initialAnswer !== null ? 1 : 0)
  ).current;
  const explanationTranslateY = useRef(
    new Animated.Value(initialAnswer !== undefined && initialAnswer !== null ? 0 : 15)
  ).current;

  useEffect(() => {
    if (initialAnswer && typeof initialAnswer.selectedIndex === "number") {
      setSelectedIndex(initialAnswer.selectedIndex);
      setIsCorrect(initialAnswer.isCorrect);
      setShowExplanation(true);
      explanationOpacity.setValue(1);
      explanationTranslateY.setValue(0);
    } else {
      setSelectedIndex(null);
      setIsCorrect(null);
      setShowExplanation(false);
      explanationOpacity.setValue(0);
      explanationTranslateY.setValue(15);
    }
  }, [initialAnswer]);

  const handleSelect = async (optIndex: number, isForce: boolean = false) => {
    if (!isConnected && !isForce) {
      showToast({ title: "Please connect to the Internet." });
      return;
    }
    if (selectedIndex !== null || submitting) return;

    const correctIdx = Number(question?.correct);
    const hasValidCorrect =
      Number.isInteger(correctIdx) && correctIdx >= 0 && correctIdx < safeOptions.length;
    const correct = hasValidCorrect ? optIndex === correctIdx : false;

    setSelectedIndex(optIndex);
    setIsCorrect(correct);
    setSubmitting(true);
    setShowExplanation(true);

    Animated.parallel([
      Animated.timing(explanationOpacity, {
        toValue: 1,
        duration: 350,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(explanationTranslateY, {
        toValue: 0,
        duration: 350,
        easing: Easing.out(Easing.back(1.2)),
        useNativeDriver: true,
      }),
    ]).start();

    if (isForce) {
      setSubmitting(false);
      onAttempted?.(correct, optIndex);
      return;
    }

    try {
      if (accessToken && question?._id) {
        await submitQuestionAttempt(String(question._id), optIndex, correct);
      }
    } catch (err) {
      console.log("Question attempt error:", err);
    } finally {
      setSubmitting(false);
      onAttempted?.(correct, optIndex);
    }
  };

  const getOptionStyle = (optIndex: number) => {
    if (selectedIndex === null) return styles.optionBox;

    const isSelected = selectedIndex === optIndex;
    const isRightAnswer = optIndex === Number(question.correct);

    if (isSelected && isCorrect) return [styles.optionBox, styles.optionBoxTrue];
    if (isSelected && !isCorrect) return [styles.optionBox, styles.optionBoxFalse];
    if (!isSelected && isRightAnswer) return [styles.optionBox, styles.optionBoxTrue];

    return [styles.optionBox, { opacity: 0.42 }];
  };

  const formattedCommentCount =
    qnaCommentCount > 0
      ? qnaCommentCount >= 1000
        ? `${(qnaCommentCount / 1000).toFixed(1)}k`
        : String(qnaCommentCount)
      : "0";

  return (
    <View style={styles.pollBox}>
      {typeof index === "number" ? (
        <View style={styles.cardMetaRow}>
          <View style={styles.questionIndexPill}>
            <Text style={styles.questionIndexText}>
              Q{index + 1}
            </Text>
          </View>

          {selectedIndex !== null ? (
            <View
              style={[
                styles.statusBadgePill,
                {
                  backgroundColor: isCorrect
                    ? "rgba(16, 185, 129, 0.14)"
                    : "rgba(239, 68, 68, 0.14)",
                },
              ]}
            >
              <MaterialIcons
                name={isCorrect ? "check-circle" : "cancel"}
                size={13}
                color={isCorrect ? "#34D399" : "#FB7185"}
              />
              <Text
                style={[
                  styles.statusBadgeText,
                  { color: isCorrect ? "#34D399" : "#FB7185" },
                ]}
              >
                {isCorrect ? "Correct" : "Incorrect"}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <Text style={styles.pollQuestion}>
        {question.question || "What is your answer?"}
      </Text>

      <View style={styles.pollOptions}>
        {safeOptions.map((opt, optIdx) => {
          const isSelected = selectedIndex === optIdx;
          const isRight = optIdx === Number(question.correct);
          const showResult = selectedIndex !== null && (isSelected || isRight);
          const accentColor = isRight ? "#34D399" : "#FB7185";
          const badgeBg = isRight
            ? "rgba(16, 185, 129, 0.16)"
            : "rgba(239, 68, 68, 0.16)";

          return (
            <TouchableOpacity
              key={`opt_${optIdx}`}
              disabled={selectedIndex !== null}
              onPress={() => handleSelect(optIdx)}
              activeOpacity={0.75}
              style={getOptionStyle(optIdx)}
            >
              <View style={styles.optionContentRow}>
                <View
                  style={[
                    styles.letterCircle,
                    showResult && {
                      backgroundColor: badgeBg,
                      borderColor: isRight
                        ? "rgba(52, 211, 153, 0.45)"
                        : "rgba(251, 113, 133, 0.45)",
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.letterCircleText,
                      showResult && { color: accentColor },
                    ]}
                  >
                    {OPTION_LABELS[optIdx] || optIdx + 1}
                  </Text>
                </View>

                <Text
                  style={[
                    styles.optionLabel,
                    (isSelected || (selectedIndex !== null && isRight)) && {
                      color: "#F8FAFC",
                      fontWeight: "600",
                    },
                  ]}
                >
                  {opt}
                </Text>

                {showResult ? (
                  <MaterialIcons
                    name={isRight ? "check-circle" : "cancel"}
                    size={18}
                    color={accentColor}
                    style={styles.optionResultIcon}
                  />
                ) : null}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {showExplanation ? (
        <Animated.View
          style={[
            styles.explanationBox,
            {
              opacity: explanationOpacity,
              transform: [{ translateY: explanationTranslateY }],
            },
          ]}
        >
          <View style={styles.explanationHeaderRow}>
            <MaterialIcons
              name="lightbulb-outline"
              size={14}
              color={isCorrect ? "#34D399" : "#94A3B8"}
            />
            <Text
              style={[
                styles.explanationLabel,
                { color: isCorrect ? "#34D399" : "#94A3B8" },
              ]}
            >
              Explanation
            </Text>
          </View>
          <Text style={styles.explanationText}>
            {question.explanation && String(question.explanation).trim().length > 0
              ? question.explanation
              : isCorrect
              ? "Great job! You selected the right answer."
              : "Review the highlighted correct option above."}
          </Text>
        </Animated.View>
      ) : null}

      <View style={styles.pollFooter}>
        <TouchableOpacity
          style={styles.pollCommentBtn}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          onPress={onCommentClick}
          activeOpacity={0.75}
        >
          <Svg
            width={18}
            height={18}
            viewBox="0 0 24 24"
            fill="none"
            stroke="#94A3B8"
            strokeWidth="2"
          >
            <Path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
          </Svg>
          <Text style={styles.commentCount}>{formattedCommentCount}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  pollBox: {
    width: "100%",
    backgroundColor: "#111625",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: 20,
    padding: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 6,
  },
  cardMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  questionIndexPill: {
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  questionIndexText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#94A3B8",
    letterSpacing: 0.3,
  },
  statusBadgePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusBadgeText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  pollQuestion: {
    fontSize: 16.5,
    fontWeight: "600",
    lineHeight: 24,
    color: "#F8FAFC",
    letterSpacing: -0.15,
    marginBottom: 18,
  },
  pollOptions: {
    gap: 10,
  },
  optionBox: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    backgroundColor: "rgba(255, 255, 255, 0.03)",
  },
  optionBoxTrue: {
    borderColor: "rgba(52, 211, 153, 0.45)",
    backgroundColor: "rgba(16, 185, 129, 0.1)",
  },
  optionBoxFalse: {
    borderColor: "rgba(251, 113, 133, 0.45)",
    backgroundColor: "rgba(239, 68, 68, 0.1)",
  },
  optionContentRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  letterCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    alignItems: "center",
    justifyContent: "center",
  },
  letterCircleText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#CBD5E1",
  },
  optionLabel: {
    flex: 1,
    fontSize: 14.5,
    color: "#CBD5E1",
    lineHeight: 21,
    fontWeight: "500",
  },
  optionResultIcon: {
    marginLeft: 4,
  },
  explanationBox: {
    marginTop: 16,
    padding: 13,
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.035)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.07)",
  },
  explanationHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 5,
  },
  explanationLabel: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  explanationText: {
    fontSize: 13.5,
    lineHeight: 20,
    color: "#CBD5E1",
  },
  pollFooter: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.06)",
  },
  pollCommentBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.07)",
  },
  commentCount: {
    fontSize: 12.5,
    color: "#94A3B8",
    fontWeight: "600",
  },
});

export default QuestionCard;