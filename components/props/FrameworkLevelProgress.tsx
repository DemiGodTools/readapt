import React, { useEffect, useState, useMemo, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  DeviceEventEmitter,
} from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "../../lib/api";
import { useUser } from "../../hooks/useUser";
import { useToast } from "../../hooks/useToast";
import { ISeries } from "../../types/Series";
import CachedImage from "./CachedImage";

const COMPLETED_QNA_KEY_PREFIX = "@completed_qna_chapters_";

const ACCENT_BLUE = "#38bdf8";
const ACCENT_BLUE_SOFT = "rgba(56, 189, 248, 0.14)";
const ACCENT_BLUE_BORDER = "rgba(56, 189, 248, 0.35)";
const SUCCESS_GREEN = "#10b981";
const SUCCESS_GREEN_SOFT = "rgba(16, 185, 129, 0.15)";
const SUCCESS_GREEN_BORDER = "rgba(16, 185, 129, 0.4)";

// --- SVG Icons (Pure Native Paths) ---
const CheckmarkIcon = ({ size = 16, color = "#ffffff" }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M20 6L9 17L4 12"
      stroke={color}
      strokeWidth={3}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const LockIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Rect
      x={3}
      y={11}
      width={18}
      height={11}
      rx={2}
      ry={2}
      stroke="#94a3b8"
      strokeWidth={2}
    />
    <Path
      d="M7 11V7a5 5 0 0 1 10 0v4"
      stroke="#94a3b8"
      strokeWidth={2}
      strokeLinecap="round"
    />
  </Svg>
);

const UnlockedLockIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Rect
      x={3}
      y={11}
      width={18}
      height={11}
      rx={2}
      ry={2}
      stroke={SUCCESS_GREEN}
      strokeWidth={2}
    />
    <Path
      d="M7 11V7a5 5 0 0 1 9.9-1"
      stroke={SUCCESS_GREEN}
      strokeWidth={2}
      strokeLinecap="round"
    />
  </Svg>
);

const QnaBubbleIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Path
      d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
      stroke={ACCENT_BLUE}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M12 8v4M12 16h.01"
      stroke={ACCENT_BLUE}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const ChevronRightIcon = ({ color = ACCENT_BLUE, size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9 18L15 12L9 6"
      stroke={color}
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const TrophyIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 2l2.9 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l7.1-1.01L12 2z"
      stroke={SUCCESS_GREEN}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const getSortedChapterItems = (seriesObj: any): any[] => {
  const rawList =
    Array.isArray(seriesObj?.items) && seriesObj.items.length > 0
      ? seriesObj.items
      : Array.isArray(seriesObj?.chapters)
      ? seriesObj.chapters
      : [];
  if (rawList.length === 0) return [];

  return rawList
    .filter((item: any) => {
      if (!item) return false;
      const model =
        typeof item.contentModel === "string"
          ? item.contentModel.trim().toLowerCase()
          : "";
      return model !== "question";
    })
    .sort((a: any, b: any) => (Number(a?.order) || 0) - (Number(b?.order) || 0));
};

interface FrameworkLevelProgressProps {
  currentChapter: any;
  seriesData?: ISeries | null;
  seriesId?: string;
  onOpenQna?: () => void;
  onOpenNextLevel?: () => void;
  questions?: any[];
  userAnswersMap?: Record<string, any>;
}

export default function FrameworkLevelProgress({
  currentChapter,
  seriesData: propSeriesData,
  seriesId: propSeriesId,
  onOpenQna,
  onOpenNextLevel,
  questions: propQuestions,
  userAnswersMap,
}: FrameworkLevelProgressProps) {
  const { user } = useUser();
  const { showToast } = useToast();
  const [internalSeries, setInternalSeries] = useState<ISeries | null>(
    propSeriesData || null
  );
  const [completedChapterId, setCompletedChapterId] = useState<string>("");
  const [seriesError, setSeriesError] = useState(false);

  const currentChapterId = String(currentChapter?._id || currentChapter?.id || "").trim();

  // Safely resolve series ID (never blindly fall back to unrelated user.joinedSeries)
  const cleanSeriesId = useMemo(() => {
    let raw: any = propSeriesId;
    if (!raw || raw === "undefined" || raw === "null") {
      raw = propSeriesData?._id;
    }
    if (!raw || raw === "undefined" || raw === "null") {
      const seriesObj = currentChapter?.series;
      if (seriesObj) {
        raw = typeof seriesObj === "object" ? seriesObj._id || seriesObj.id : seriesObj;
      }
    }

    const str = String(raw || "").trim();
    if (
      str &&
      str !== "undefined" &&
      str !== "null" &&
      str !== "[object Object]" &&
      str.length >= 10
    ) {
      return str;
    }
    return null;
  }, [propSeriesId, propSeriesData?._id, currentChapter?.series]);

  // Sync / fetch series details if not provided
  useEffect(() => {
    let cancel = false;
    if (propSeriesData) {
      setInternalSeries(propSeriesData);
      setSeriesError(false);
      return;
    }
    if (!cleanSeriesId) {
      setInternalSeries(null);
      return;
    }

    const fetchSeries = async () => {
      try {
        setSeriesError(false);
        const res = await api.get(`/series/${cleanSeriesId}`);
        if (res?.data?.data && !cancel) {
          setInternalSeries(res.data.data);
        }
      } catch {
        if (!cancel) setSeriesError(true);
      }
    };

    void fetchSeries();
    return () => {
      cancel = true;
    };
  }, [cleanSeriesId, propSeriesData]);

  // Check completion in AsyncStorage (reset strictly when chapter changes) & live event
  useEffect(() => {
    if (!currentChapterId) {
      setCompletedChapterId("");
      return;
    }

    let active = true;
    const storageKey = `${COMPLETED_QNA_KEY_PREFIX}${user?._id || user?.userId || "guest"}`;

    const checkCompletion = async () => {
      try {
        const raw = await AsyncStorage.getItem(storageKey);
        if (!active) return;
        if (raw) {
          const list: string[] = JSON.parse(raw);
          setCompletedChapterId(
            Array.isArray(list) && list.map(String).includes(currentChapterId)
              ? currentChapterId
              : ""
          );
        } else {
          setCompletedChapterId("");
        }
      } catch {
        if (active) setCompletedChapterId("");
      }
    };

    void checkCompletion();

    const sub = DeviceEventEmitter.addListener("CHAPTER_QNA_COMPLETED", (payload: any) => {
      const doneId = String(payload?.chapterId || "").trim();
      if (doneId && doneId === currentChapterId) {
        setCompletedChapterId(currentChapterId);
      }
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, [currentChapterId, user?._id, user?.userId]);

  const isCompletedInStorage = Boolean(
    currentChapterId && completedChapterId === currentChapterId
  );

  // Ordered chapter levels list
  const chapterItems = useMemo(
    () => getSortedChapterItems(internalSeries),
    [internalSeries]
  );

  // Find index of current chapter in the framework
  const matchedIndex = useMemo(() => {
    if (chapterItems.length === 0 || !currentChapterId) return -1;
    return chapterItems.findIndex((item) => {
      const raw = item?.content as any;
      const id =
        raw && typeof raw === "object"
          ? String(raw._id || raw.id || "")
          : String(raw || "");
      return Boolean(id && id === currentChapterId);
    });
  }, [chapterItems, currentChapterId]);

  const currentIndex = matchedIndex >= 0 ? matchedIndex : 0;
  const currentLevelNumber = currentIndex + 1;
  const currentLevelTitle =
    (typeof chapterItems[currentIndex]?.content === "object"
      ? (chapterItems[currentIndex]?.content as any)?.title
      : null) ||
    currentChapter?.title ||
    "Current Level";

  // Next level info (only show if matched accurately inside chapterItems)
  const nextItem = matchedIndex >= 0 ? chapterItems[matchedIndex + 1] : undefined;
  const hasNextLevel = Boolean(nextItem);
  const nextLevelNumber = currentLevelNumber + 1;
  const nextLevelRaw = nextItem?.content;
  const nextLevelData: any =
    nextLevelRaw && typeof nextLevelRaw === "object" ? nextLevelRaw : null;
  const nextLevelTitle = nextLevelData?.title || `Level ${nextLevelNumber}`;
  const nextLevelCover = nextLevelData?.cover || null;

  // Real question count (never fake a hardcoded 5 that traps users on 0-question chapters)
  const totalQuestions = useMemo(() => {
    if (Array.isArray(propQuestions) && propQuestions.length > 0) {
      return propQuestions.length;
    }
    if (
      typeof currentChapter?.questionsCount === "number" &&
      currentChapter.questionsCount > 0
    ) {
      return currentChapter.questionsCount;
    }
    if (Array.isArray(currentChapter?.questions)) {
      return currentChapter.questions.length;
    }
    return 0;
  }, [propQuestions, currentChapter?.questions, currentChapter?.questionsCount]);

  // Combine live userAnswersMap + persisted user.questionsAttempted
  const answeredQuestions = useMemo(() => {
    if (totalQuestions === 0) return 0;
    if (isCompletedInStorage) return totalQuestions;

    const qList =
      Array.isArray(propQuestions) && propQuestions.length > 0
        ? propQuestions
        : Array.isArray(currentChapter?.questions)
        ? currentChapter.questions
        : [];
    const userAttempts = Array.isArray(user?.questionsAttempted)
      ? user.questionsAttempted
      : [];

    let count = 0;
    qList.forEach((q: any, idx: number) => {
      const qId =
        q && typeof q === "object" ? String(q._id || q.id || idx) : String(q || idx);
      const qText = q && typeof q === "object" ? q.question || q.title : "";

      const answeredInLiveMap = Boolean(
        userAnswersMap && (userAnswersMap[qId] || userAnswersMap[String(idx)])
      );
      if (answeredInLiveMap) {
        count++;
        return;
      }

      if (
        userAttempts.some((att: any) => {
          const attId = String(
            att?.questionId ||
              (typeof att?.question === "object" ? att?.question?._id : att?.question) ||
              ""
          );
          return (qId && attId === qId) || (qText && att?.question === qText);
        })
      ) {
        count++;
      }
    });

    return Math.min(totalQuestions, count);
  }, [
    totalQuestions,
    isCompletedInStorage,
    propQuestions,
    currentChapter?.questions,
    user?.questionsAttempted,
    userAnswersMap,
  ]);

  const remainingQuestions = Math.max(0, totalQuestions - answeredQuestions);
  const isCurrentLevelDone =
    totalQuestions === 0 ||
    isCompletedInStorage ||
    (totalQuestions > 0 && answeredQuestions >= totalQuestions);

  // Circular progress math (Safe, integer-rounded values)
  const size = 66;
  const strokeWidth = 5;
  const radius = 28;
  const circumference = Math.round(2 * Math.PI * radius); // ~176
  const progressRatio = isCurrentLevelDone
    ? 1
    : totalQuestions > 0
    ? Math.max(0, Math.min(1, answeredQuestions / totalQuestions))
    : 0;
  const strokeDashoffset = Math.round(circumference * (1 - progressRatio));

  const ringColor = isCurrentLevelDone ? SUCCESS_GREEN : ACCENT_BLUE;

  const handleNextLevelPress = useCallback(() => {
    if (isCurrentLevelDone) {
      // Persist 0-question completed levels so SeriesOverview immediately unlocks Level N+1
      if (totalQuestions === 0 && currentChapterId && !isCompletedInStorage) {
        const storageKey = `${COMPLETED_QNA_KEY_PREFIX}${user?._id || user?.userId || "guest"}`;
        AsyncStorage.getItem(storageKey)
          .then((raw) => {
            const list: string[] = raw ? JSON.parse(raw) : [];
            if (!list.map(String).includes(currentChapterId)) {
              list.push(currentChapterId);
              return AsyncStorage.setItem(storageKey, JSON.stringify(list));
            }
          })
          .then(() => {
            setCompletedChapterId(currentChapterId);
            DeviceEventEmitter.emit("CHAPTER_QNA_COMPLETED", {
              chapterId: currentChapterId,
            });
          })
          .catch(() => {});
      }
      onOpenNextLevel?.();
      return;
    }
    showToast({
      title: `Complete ${remainingQuestions} more ${
        remainingQuestions === 1 ? "question" : "questions"
      } to unlock Level ${nextLevelNumber}.`,
    });
    onOpenQna?.();
  }, [
    isCurrentLevelDone,
    totalQuestions,
    currentChapterId,
    isCompletedInStorage,
    user?._id,
    user?.userId,
    onOpenNextLevel,
    remainingQuestions,
    nextLevelNumber,
    showToast,
    onOpenQna,
  ]);

  return (
    <View style={styles.container}>
      {/* 1. CURRENT LEVEL PROGRESS CARD */}
      <View
        style={[
          styles.currentLevelCard,
          isCurrentLevelDone && styles.currentLevelCardDone,
        ]}
      >
        <View style={styles.cardTopRow}>
          <View style={styles.circleWrap}>
            <View style={styles.svgRotator}>
              <Svg width={size} height={size}>
                <Circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  stroke="rgba(255, 255, 255, 0.08)"
                  strokeWidth={strokeWidth}
                  fill="none"
                />
                <Circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  stroke={ringColor}
                  strokeWidth={strokeWidth}
                  strokeDasharray={[circumference, circumference]}
                  strokeDashoffset={strokeDashoffset}
                  strokeLinecap="round"
                  fill="none"
                />
              </Svg>
            </View>

            <View style={styles.circleInnerContent}>
              {isCurrentLevelDone ? (
                <View style={styles.checkBadge}>
                  <CheckmarkIcon size={16} color="#ffffff" />
                </View>
              ) : (
                <Text style={styles.ratioText}>
                  {answeredQuestions}/{totalQuestions}
                </Text>
              )}
            </View>
          </View>

          <View style={styles.levelInfoCol}>
            <Text style={styles.levelSmallTag}>
              {matchedIndex >= 0 ? `LEVEL ${currentLevelNumber}` : "FRAMEWORK LEVEL"}
            </Text>
            <Text style={styles.levelHeadingTitle} numberOfLines={1}>
              {currentLevelTitle}
            </Text>
            <Text style={styles.levelUnlockSub}>
              {totalQuestions === 0
                ? hasNextLevel
                  ? `No quiz required — Level ${nextLevelNumber} is ready.`
                  : "You've reached the final level of this framework."
                : hasNextLevel
                ? isCurrentLevelDone
                  ? `Level ${nextLevelNumber} is unlocked! Continue whenever you're ready.`
                  : `${remainingQuestions} ${
                      remainingQuestions === 1 ? "question" : "questions"
                    } left to unlock Level ${nextLevelNumber}.`
                : isCurrentLevelDone
                ? "All questions completed — framework mastered!"
                : `${remainingQuestions} ${
                    remainingQuestions === 1 ? "question" : "questions"
                  } left to finish this framework.`}
            </Text>
          </View>
        </View>

        {totalQuestions > 0 && (
          <>
            <View style={styles.cardDivider} />

            <TouchableOpacity
              style={styles.qnaProgressRow}
              activeOpacity={0.7}
              onPress={onOpenQna}
            >
              <View style={styles.qnaLeft}>
                <View style={styles.qnaIconCircle}>
                  <QnaBubbleIcon />
                </View>
                <View style={styles.qnaTextCol}>
                  <Text style={styles.qnaTitle}>Q&A Progress</Text>
                  <Text style={styles.qnaCountSub}>
                    {answeredQuestions} / {totalQuestions} completed
                  </Text>
                </View>
              </View>

              <ChevronRightIcon color={ACCENT_BLUE} size={18} />
            </TouchableOpacity>
          </>
        )}
      </View>

      {/* 2. NEXT LEVEL DYNAMIC STATUS CARD */}
      {hasNextLevel ? (
        <View style={styles.nextLevelSection}>
          <Text style={styles.nextLevelHeading}>Next Level</Text>

          <TouchableOpacity
            style={[
              styles.nextLevelCard,
              isCurrentLevelDone && styles.nextLevelCardUnlocked,
            ]}
            activeOpacity={0.78}
            onPress={handleNextLevelPress}
          >
            {nextLevelCover ? (
              <CachedImage
                uri={nextLevelCover}
                style={styles.nextLevelCoverBackdrop}
                transition={0}
                showInitial={false}
              />
            ) : null}
            <View style={styles.nextLevelBackdropOverlay} />

            <View
              style={[
                styles.lockIconCircle,
                isCurrentLevelDone && styles.unlockedIconCircle,
              ]}
            >
              {isCurrentLevelDone ? <UnlockedLockIcon /> : <LockIcon />}
            </View>

            <View style={styles.nextLevelInfo}>
              <Text style={styles.nextLevelName}>Level {nextLevelNumber}</Text>
              <Text style={styles.nextLevelSubtitle} numberOfLines={1}>
                {nextLevelTitle}
              </Text>
              <Text
                style={[
                  styles.nextLevelRequirement,
                  isCurrentLevelDone && styles.nextLevelRequirementUnlocked,
                ]}
              >
                {isCurrentLevelDone
                  ? "Unlocked • Tap to start"
                  : `${remainingQuestions} ${
                      remainingQuestions === 1 ? "question" : "questions"
                    } left • Tap to answer Q&A`}
              </Text>
            </View>

            <ChevronRightIcon
              color={isCurrentLevelDone ? SUCCESS_GREEN : "#64748b"}
              size={18}
            />
          </TouchableOpacity>
        </View>
      ) : isCurrentLevelDone && matchedIndex >= 0 && chapterItems.length > 0 ? (
        <View style={styles.nextLevelSection}>
          <View style={styles.masteredCard}>
            <View style={styles.unlockedIconCircle}>
              <TrophyIcon />
            </View>
            <View style={styles.nextLevelInfo}>
              <Text style={styles.nextLevelName}>Framework Complete</Text>
              <Text style={styles.nextLevelRequirementUnlocked}>
                You've finished all {chapterItems.length} levels.
              </Text>
            </View>
          </View>
        </View>
      ) : seriesError ? (
        <Text style={styles.errorHint}>
          Couldn't load the next level right now. Please check your connection.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 20,
    marginTop: 18,
    marginBottom: 24,
  },
  currentLevelCard: {
    backgroundColor: "#0d1720",
    borderRadius: 16,
    padding: 18,
    borderWidth: 1.5,
    borderColor: ACCENT_BLUE_BORDER,
  },
  currentLevelCardDone: {
    borderColor: SUCCESS_GREEN_BORDER,
  },
  cardTopRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  circleWrap: {
    width: 66,
    height: 66,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  svgRotator: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 66,
    height: 66,
    transform: [{ rotate: "-90deg" }],
  },
  circleInnerContent: {
    alignItems: "center",
    justifyContent: "center",
  },
  checkBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: SUCCESS_GREEN,
    alignItems: "center",
    justifyContent: "center",
  },
  ratioText: {
    fontSize: 15,
    fontWeight: "800",
    color: "#ffffff",
    letterSpacing: 0.5,
  },
  levelInfoCol: {
    flex: 1,
    marginLeft: 16,
  },
  levelSmallTag: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#94a3b8",
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  levelHeadingTitle: {
    fontSize: 19,
    fontWeight: "700",
    color: "#ffffff",
    marginTop: 2,
  },
  levelUnlockSub: {
    fontSize: 12.5,
    color: "#94a3b8",
    marginTop: 3,
    lineHeight: 17,
  },
  cardDivider: {
    height: 1,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    marginVertical: 14,
  },
  qnaProgressRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  qnaLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  qnaIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: ACCENT_BLUE_SOFT,
    alignItems: "center",
    justifyContent: "center",
  },
  qnaTextCol: {
    justifyContent: "center",
  },
  qnaTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#ffffff",
  },
  qnaCountSub: {
    fontSize: 12,
    color: "#94a3b8",
    marginTop: 2,
  },

  nextLevelSection: {
    marginTop: 22,
  },
  nextLevelHeading: {
    fontSize: 15,
    fontWeight: "600",
    color: "#ffffff",
    marginBottom: 10,
  },
  nextLevelCard: {
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    position: "relative",
    overflow: "hidden",
  },
  nextLevelCoverBackdrop: {
    ...StyleSheet.absoluteFillObject,
    width: "100%",
    height: "100%",
    opacity: 0.16,
    resizeMode: "cover",
  },
  nextLevelBackdropOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(10, 16, 24, 0.78)",
  },
  lockIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    alignItems: "center",
    justifyContent: "center",
  },
  nextLevelInfo: {
    flex: 1,
    marginLeft: 14,
    marginRight: 8,
  },
  nextLevelName: {
    fontSize: 14,
    fontWeight: "600",
    color: "#ffffff",
  },
  nextLevelSubtitle: {
    fontSize: 13,
    color: "#cbd5e1",
    marginTop: 2,
  },
  nextLevelRequirement: {
    fontSize: 12,
    color: "#94a3b8",
    marginTop: 2,
  },
  nextLevelCardUnlocked: {
    borderColor: SUCCESS_GREEN_BORDER,
    backgroundColor: "rgba(16, 185, 129, 0.06)",
  },
  unlockedIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: SUCCESS_GREEN_SOFT,
    alignItems: "center",
    justifyContent: "center",
  },
  nextLevelRequirementUnlocked: {
    color: SUCCESS_GREEN,
    fontWeight: "600",
    fontSize: 12,
    marginTop: 2,
  },
  masteredCard: {
    backgroundColor: "rgba(16, 185, 129, 0.06)",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: SUCCESS_GREEN_BORDER,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
  },
  errorHint: {
    color: "#94a3b8",
    fontSize: 12,
    marginTop: 12,
    textAlign: "center",
  },
});
