import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "./api";
import { IQuestion } from "../types/Question";

const PENDING_ATTEMPTS_KEY = "@pending_question_attempts";
const MAX_PENDING_ATTEMPTS = 100;

interface PendingAttempt {
  questionId: string;
  answerIndex: number;
  isCorrect: boolean;
  queuedAt: number;
}

let flushInFlight: Promise<void> | null = null;

async function readPendingAttempts(): Promise<PendingAttempt[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_ATTEMPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writePendingAttempts(list: PendingAttempt[]): Promise<void> {
  try {
    if (list.length === 0) {
      await AsyncStorage.removeItem(PENDING_ATTEMPTS_KEY);
    } else {
      await AsyncStorage.setItem(
        PENDING_ATTEMPTS_KEY,
        JSON.stringify(list.slice(-MAX_PENDING_ATTEMPTS))
      );
    }
  } catch {}
}

async function enqueuePendingAttempt(entry: PendingAttempt): Promise<void> {
  const existing = await readPendingAttempts();
  const deduped = existing.filter((item) => item.questionId !== entry.questionId);
  deduped.push(entry);
  await writePendingAttempts(deduped);
}

/**
 * Submits a question attempt to the backend and queues it for retry if
 * a transient/network error occurs so answers are never silently lost.
 */
export async function submitQuestionAttempt(
  questionId: string,
  answerIndex: number,
  isCorrect: boolean
): Promise<{ synced: boolean; queued: boolean }> {
  if (!questionId) return { synced: false, queued: false };
  try {
    await api.post(
      "/question/attempt",
      {
        questionId,
        Answer: answerIndex,
        iscorrect: isCorrect,
      },
      { timeout: 15000 }
    );
    return { synced: true, queued: false };
  } catch (err: any) {
    const status = err?.response?.status;
    // Permanent 4xx errors (except 429 rate-limit / 408 timeout) should not retry forever
    const isPermanentClientError =
      typeof status === "number" &&
      status >= 400 &&
      status < 500 &&
      status !== 408 &&
      status !== 429;
    if (!isPermanentClientError) {
      await enqueuePendingAttempt({
        questionId,
        answerIndex,
        isCorrect,
        queuedAt: Date.now(),
      });
      return { synced: false, queued: true };
    }
    console.warn("Question attempt rejected:", status, err?.message || err);
    return { synced: false, queued: false };
  }
}

/**
 * Flushes any queued question attempts back to the server.
 * Safe to call multiple times; backend /question/attempt is idempotent.
 */
export async function flushPendingQuestionAttempts(): Promise<void> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    try {
      const pending = await readPendingAttempts();
      if (pending.length === 0) return;

      const remaining: PendingAttempt[] = [];
      for (const item of pending) {
        try {
          await api.post(
            "/question/attempt",
            {
              questionId: item.questionId,
              Answer: item.answerIndex,
              iscorrect: item.isCorrect,
            },
            { timeout: 15000 }
          );
        } catch (err: any) {
          const status = err?.response?.status;
          const isPermanentClientError =
            typeof status === "number" &&
            status >= 400 &&
            status < 500 &&
            status !== 408 &&
            status !== 429;
          if (!isPermanentClientError) {
            remaining.push(item);
          }
        }
      }
      await writePendingAttempts(remaining);
    } finally {
      flushInFlight = null;
    }
  })();
  return flushInFlight;
}

/**
 * Merges server-side `user.questionsAttempted` with local `userAnswersMap`
 * so QnA progress persists across devices and app reinstalls.
 */
export function hydrateChapterAnswersFromUser(
  questions: any[] | null | undefined,
  userAttempts: any[] | null | undefined,
  existingMap: Record<string, { selectedIndex: number; isCorrect: boolean }>
): {
  mergedMap: Record<string, { selectedIndex: number; isCorrect: boolean }>;
  mergedSolvedIds: string[];
  changed: boolean;
} {
  if (!Array.isArray(questions) || questions.length === 0 || !Array.isArray(userAttempts) || userAttempts.length === 0) {
    return {
      mergedMap: existingMap,
      mergedSolvedIds: Object.keys(existingMap),
      changed: false,
    };
  }

  const attemptByQId = new Map<string, number>();
  for (const att of userAttempts) {
    if (!att) continue;
    const rawId = att.questionId || (typeof att.question === "object" ? att.question?._id : att.question);
    const qId = rawId ? String(rawId) : "";
    const ansIdx = Number(att.answered);
    if (qId && Number.isInteger(ansIdx) && ansIdx >= 0) {
      attemptByQId.set(qId, ansIdx);
    }
  }

  let changed = false;
  const mergedMap = { ...existingMap };
  for (const q of questions) {
    const qId = q?._id ? String(q._id) : "";
    if (!qId || mergedMap[qId]) continue;
    const ansIdx = attemptByQId.get(qId);
    if (ansIdx !== undefined) {
      const correctIdx = Number(q.correct);
      const isCorrect = Number.isInteger(correctIdx) && ansIdx === correctIdx;
      mergedMap[qId] = { selectedIndex: ansIdx, isCorrect };
      changed = true;
    }
  }

  return {
    mergedMap,
    mergedSolvedIds: Object.keys(mergedMap),
    changed,
  };
}

export interface FrameworkLevelSummaryItem {
  levelNumber: number;
  title: string;
  totalQuestions: number;
  correctCount: number;
  accuracy: number;
}

/**
 * Builds an honest per-level summary for framework completion without
 * fabricating 100% scores for prior levels.
 */
export function buildFrameworkLevelsSummary(
  frameworkChapterList: any[],
  currentChapterIdx: number,
  currentQuestions: any[] | null | undefined,
  userAnswersMap: Record<string, { selectedIndex: number; isCorrect: boolean }>,
  userAttempts: any[] | null | undefined
): FrameworkLevelSummaryItem[] {
  if (!Array.isArray(frameworkChapterList) || frameworkChapterList.length === 0) {
    return [];
  }

  const attemptByQId = new Map<string, number>();
  if (Array.isArray(userAttempts)) {
    for (const att of userAttempts) {
      if (!att) continue;
      const rawId = att.questionId || (typeof att.question === "object" ? att.question?._id : att.question);
      const qId = rawId ? String(rawId) : "";
      const ansIdx = Number(att.answered);
      if (qId && Number.isInteger(ansIdx) && ansIdx >= 0) {
        attemptByQId.set(qId, ansIdx);
      }
    }
  }

  return frameworkChapterList.map((item: any, idx: number) => {
    const c = typeof item?.content === "object" ? item.content : null;
    const isCurrent = idx === currentChapterIdx;
    let qCount = 0;
    let correct = 0;

    if (isCurrent && Array.isArray(currentQuestions) && currentQuestions.length > 0) {
      qCount = currentQuestions.length;
      correct = currentQuestions.reduce((acc: number, q: any) => {
        const userAns = userAnswersMap[String(q?._id || "")];
        return userAns?.isCorrect === true ? acc + 1 : acc;
      }, 0);
    } else if (Array.isArray(c?.questions) && c.questions.length > 0) {
      qCount = c.questions.length;
      for (const q of c.questions) {
        if (q && typeof q === "object" && q._id !== undefined && q.correct !== undefined) {
          const ansIdx = attemptByQId.get(String(q._id));
          if (ansIdx !== undefined && ansIdx === Number(q.correct)) {
            correct++;
          }
        }
      }
    } else {
      qCount = typeof c?.questionsCount === "number" ? c.questionsCount : 0;
      correct = 0;
    }

    const accRate = qCount > 0 ? Math.round((correct / qCount) * 100) : 0;
    return {
      levelNumber: idx + 1,
      title: String(c?.title || `Level ${idx + 1}`),
      totalQuestions: qCount,
      correctCount: correct,
      accuracy: accRate,
    };
  });
}

/**
 * Filters raw question arrays (which may contain unpopulated ObjectId strings
 * from list/series endpoints) down to renderable, populated Question objects.
 */
export function extractValidQuestions(raw: unknown): IQuestion[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return raw.filter((q: any): q is IQuestion => {
    if (!q || typeof q !== "object") return false;
    const id = q._id || q.id;
    const text = q.question || q.title;
    const opts = q.options;
    return Boolean(
      id &&
        typeof text === "string" &&
        text.trim().length > 0 &&
        Array.isArray(opts) &&
        opts.length > 0
    );
  });
}

/**
 * Returns the expected QnA count from a chapter/book object even when its
 * `questions` array only contains unpopulated ObjectId strings.
 */
export function getExpectedQnaCount(bookOrChapter: any): number {
  if (!bookOrChapter || typeof bookOrChapter !== "object") return 0;
  if (typeof bookOrChapter.questionsCount === "number" && bookOrChapter.questionsCount >= 0) {
    return bookOrChapter.questionsCount;
  }
  if (Array.isArray(bookOrChapter.questions)) {
    return bookOrChapter.questions.length;
  }
  return 0;
}

/**
 * Single source of truth for completed chapters in a series across Home, Profile,
 * and SeriesOverview. Merges AsyncStorage completed chapter IDs with any chapter
 * whose questions are all present in `user.questionsAttempted`.
 */
export function getCompletedSeriesChapterCount(
  seriesData: any,
  storedCompletedIds: string[] | null | undefined,
  userAttempts: any[] | null | undefined
): number {
  const entries = Array.isArray(seriesData?.items) && seriesData.items.length > 0
    ? seriesData.items
    : Array.isArray(seriesData?.chapters)
    ? seriesData.chapters
    : [];

  if (entries.length === 0) return 0;

  const storedSet = new Set((storedCompletedIds || []).map(String));
  const attemptedQIds = new Set<string>();
  if (Array.isArray(userAttempts)) {
    for (const att of userAttempts) {
      if (!att) continue;
      const rawId =
        att.questionId ||
        (typeof att.question === "object" ? att.question?._id : att.question);
      const clean = rawId ? String(rawId).trim() : "";
      if (clean) attemptedQIds.add(clean);
    }
  }

  let completed = 0;
  const seen = new Set<string>();

  for (const item of entries) {
    if (!item) continue;
    const model =
      typeof item.contentModel === "string"
        ? item.contentModel.trim().toLowerCase()
        : "";
    if (model === "question") continue;

    const ch = item.content && typeof item.content === "object" ? item.content : null;
    const chId = String(
      ch ? ch._id || ch.id || "" : item.content || ""
    ).trim();
    if (!chId || seen.has(chId)) continue;
    seen.add(chId);

    if (storedSet.has(chId)) {
      completed++;
      continue;
    }

    const qs = Array.isArray(ch?.questions) ? ch.questions : [];
    if (qs.length > 0 && attemptedQIds.size > 0) {
      const allAnswered = qs.every((q: any) => {
        const qId = String(
          typeof q === "object" ? q?._id || q?.id || "" : q || ""
        ).trim();
        return Boolean(qId && attemptedQIds.has(qId));
      });
      if (allAnswered) completed++;
    }
  }

  return completed;
}
