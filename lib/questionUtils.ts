import { IQuestion } from "../types/Question";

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
