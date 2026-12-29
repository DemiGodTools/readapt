interface IAttemptedQuestion {
  question: string;
  answered: number;
}
import { SubscriptionPlan } from "../enums";
import { IChapter } from "./Chapter";

export interface IUser {
  _id: string;
  email: string;
  name: string;
  userId: string;
  subscription: {
    plan: SubscriptionPlan;
    expiresOn?: Date | null;
  };
  likes: IChapter[];
  image?: string;
  /** 256px avatar variant */
  imageMd?: string;
  /** 128px avatar variant */
  imageSm?: string;
  joinedSeries?: string;
  profileLevel: number;
  questionsAttempted: IAttemptedQuestion[];
  correctAnsStreak?: number;
  streakData?: {
    currentStreak: number;
    longestStreak: number;
    lastActiveDate: string;
    todayReadingSeconds: number;
    isCompletedToday: boolean;
    lastCompletedDate?: string;
    timezone?: string;
    streak?: number;
    lastDate?: string;
  };
  recentReads?: {
    chapter: any;
    readtill: string;
    total: string;
    readAt: Date | string;
  }[];
  bio?: string;
  profession?: string;
  interests?: string[];
  visibility?: "Public" | "Private";
  hasCoreProfile?: boolean;
  isProfileCompleted?: boolean;
  usernameLastChangedAt?: Date | string | null;
  referralCode?: string;
  referredBy?: string | null;
  hasRedeemedReferral?: boolean;
  totalReferralsCount?: number;
  /** True for founding users who joined before the subscription launch */
  isEarlyReader?: boolean;
  /** True once user has celebrated/claimed the early badge in v2 */
  hasClaimedEarlyBadge?: boolean;
  /** Remote toggle indicating whether early badge celebrations are live */
  isEarlyBadgeLive?: boolean;
  createdAt: Date;
  updatedAt: Date;
}
