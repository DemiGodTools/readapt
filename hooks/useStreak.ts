import { useCallback } from "react";

export const STREAK_STORAGE_KEY = "readapt_user_streak_data";
export const STREAK_UNLOCKED_EVENT = "READAPT_STREAK_UNLOCKED";
export const PENDING_STREAK_KEY = "readapt_pending_streak_celebration";
export const LAST_CELEBRATED_DATE_KEY = "readapt_last_celebrated_streak_date";
export const OFFLINE_PENDING_SECONDS_KEY = "readapt_offline_pending_streak_seconds";
export const DAILY_TARGET_SECONDS = 240; // 4 minutes daily reading / listening bucket

export interface StreakState {
  currentStreak: number;
  longestStreak: number;
  todayReadingSeconds: number;
  targetSeconds: number;
  isCompletedToday: boolean;
  lastCompletedDate: string; // YYYY-MM-DD
  lastActiveDate: string;    // YYYY-MM-DD
}

export interface PendingStreakCelebration {
  streak: number;
  date: string;
  unlockedAt: number;
  notified: boolean;
}

const DEFAULT_STREAK_STATE: StreakState = {
  currentStreak: 0,
  longestStreak: 0,
  todayReadingSeconds: 0,
  targetSeconds: DAILY_TARGET_SECONDS,
  isCompletedToday: false,
  lastCompletedDate: "",
  lastActiveDate: "",
};

/**
 * Streak logic has been temporarily removed while keeping all UI intact.
 * These exports remain as safe no-op stubs so existing screens/components
 * compile and render unchanged until the new streak system is added.
 */
export const getTodayDateKey = (): string => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const getCalendarDayDifference = (
  _todayStr: string,
  _pastDateStr?: string | null
): number => Infinity;

export const normalizeStreakState = (
  _rawState?: Partial<StreakState> | null
): StreakState => ({ ...DEFAULT_STREAK_STATE });

export const getStreakKey = (userId?: string): string =>
  userId ? `streak_${userId}` : STREAK_STORAGE_KEY;

export const sendStreakUnlockedNotification = async (
  _streakCount: number
): Promise<void> => {};

export const setPendingStreakCelebration = async (
  _streak: number
): Promise<void> => {};

export const consumePendingStreakCelebration = async (
  _forceCheckCompletedToday = false
): Promise<{ shouldShow: boolean; streak: number }> => ({
  shouldShow: false,
  streak: 0,
});

export const updateStreak = async (_userId?: string) => ({
  isUpdated: false,
});

export const useStreak = (_explicitUserId?: string) => {
  const refreshStreak = useCallback(async (): Promise<StreakState> => {
    return { ...DEFAULT_STREAK_STATE };
  }, []);

  const recordReadingSeconds = useCallback(
    async (
      _seconds: number,
      _options?: { inReader?: boolean }
    ): Promise<boolean> => false,
    []
  );

  const dismissCelebration = useCallback(() => {}, []);

  return {
    streak: 0,
    longestStreak: 0,
    todayReadingSeconds: 0,
    targetSeconds: DAILY_TARGET_SECONDS,
    isCompletedToday: false,
    loading: false,
    refreshStreak,
    recordReadingSeconds,
    celebrationVisible: false,
    dismissCelebration,
  };
};

export default useStreak;
