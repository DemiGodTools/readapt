import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import {
  type AvatarVariant,
  type AvatarUploadResult,
  deleteLocalAvatarFiles,
  uploadAvatarVariants,
} from "./imageUpload";

export const PENDING_AVATAR_QUEUE_KEY = "@readapt_pending_avatar_upload";
const BACKOFF_DELAYS_MS = [3_000, 10_000, 30_000];

export interface PendingAvatarUploadJob {
  userId: string;
  localUris: {
    lg: string;
    md?: string;
    sm?: string;
  };
  status: "pending" | "uploading" | "failed";
  attempts: number;
  createdAt: number;
  lastError?: string;
}

export type AvatarQueueProcessResult =
  | { status: "empty" }
  | { status: "wrong_user" }
  | { status: "missing_files" }
  | { status: "synced"; result: AvatarUploadResult }
  | { status: "failed"; error: string; willRetry: boolean };

let inFlightQueuePromise: Promise<AvatarQueueProcessResult> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export const cancelAvatarQueueRetry = () => {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
};

export const loadPendingAvatarUpload = async (): Promise<PendingAvatarUploadJob | null> => {
  try {
    const raw = await AsyncStorage.getItem(PENDING_AVATAR_QUEUE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingAvatarUploadJob;
    if (parsed && typeof parsed === "object" && parsed.localUris?.lg) {
      return parsed;
    }
  } catch {}
  return null;
};

const persistJob = async (job: PendingAvatarUploadJob): Promise<void> => {
  await AsyncStorage.setItem(PENDING_AVATAR_QUEUE_KEY, JSON.stringify(job)).catch(() => {});
};

export const clearPendingAvatarUpload = async (
  deleteFiles: boolean = true
): Promise<void> => {
  cancelAvatarQueueRetry();
  const existing = await loadPendingAvatarUpload();
  await AsyncStorage.removeItem(PENDING_AVATAR_QUEUE_KEY).catch(() => {});
  if (deleteFiles && existing) {
    await deleteLocalAvatarFiles([
      existing.localUris.lg,
      existing.localUris.md,
      existing.localUris.sm,
    ]);
  }
};

/**
 * Saves a new avatar upload job into AsyncStorage and cleans up any previously
 * queued local files that are being replaced.
 */
export const enqueueAvatarUploadJob = async (params: {
  userId: string;
  variants: AvatarVariant[];
}): Promise<PendingAvatarUploadJob> => {
  cancelAvatarQueueRetry();

  const previous = await loadPendingAvatarUpload();
  const lgVariant = params.variants.find((v) => v.key === "lg") || params.variants[0];
  const mdVariant = params.variants.find((v) => v.key === "md");
  const smVariant = params.variants.find((v) => v.key === "sm");

  const nextJob: PendingAvatarUploadJob = {
    userId: params.userId,
    localUris: {
      lg: lgVariant.uri,
      ...(mdVariant ? { md: mdVariant.uri } : {}),
      ...(smVariant ? { sm: smVariant.uri } : {}),
    },
    status: "pending",
    attempts: 0,
    createdAt: Date.now(),
  };

  await persistJob(nextJob);

  // Clean up old replaced pending files if different from the new ones
  if (previous) {
    const keepSet = new Set([nextJob.localUris.lg, nextJob.localUris.md, nextJob.localUris.sm]);
    const stale = [previous.localUris.lg, previous.localUris.md, previous.localUris.sm].filter(
      (u): u is string => Boolean(u && !keepSet.has(u))
    );
    if (stale.length > 0) {
      await deleteLocalAvatarFiles(stale);
    }
  }

  return nextJob;
};

const jobToVariants = async (job: PendingAvatarUploadJob): Promise<AvatarVariant[] | null> => {
  const candidates: Array<{ key: "lg" | "md" | "sm"; uri?: string }> = [
    { key: "lg", uri: job.localUris.lg },
    { key: "md", uri: job.localUris.md },
    { key: "sm", uri: job.localUris.sm },
  ];

  const valid: AvatarVariant[] = [];
  for (const item of candidates) {
    if (!item.uri) continue;
    try {
      const info: any = await FileSystem.getInfoAsync(item.uri);
      if (info?.exists) {
        valid.push({
          key: item.key,
          uri: item.uri,
          mimeType: "image/jpeg",
          fileName: `avatar-${item.key}.jpg`,
          fileSize: typeof info.size === "number" ? info.size : undefined,
        });
      }
    } catch {}
  }

  return valid.length > 0 ? valid : null;
};

export const processPendingAvatarUpload = async (options: {
  currentUserId?: string | null;
  onProgress?: (ratio: number) => void;
  onSynced?: (result: AvatarUploadResult) => void;
  onFailed?: (error: string, willRetry: boolean) => void;
  allowImmediateBackoff?: boolean;
} = {}): Promise<AvatarQueueProcessResult> => {
  if (inFlightQueuePromise) {
    return inFlightQueuePromise;
  }

  inFlightQueuePromise = (async (): Promise<AvatarQueueProcessResult> => {
    const job = await loadPendingAvatarUpload();
    if (!job) {
      return { status: "empty" };
    }

    if (
      options.currentUserId &&
      job.userId &&
      String(job.userId) !== String(options.currentUserId)
    ) {
      return { status: "wrong_user" };
    }

    const variants = await jobToVariants(job);
    if (!variants) {
      await clearPendingAvatarUpload(false);
      return { status: "missing_files" };
    }

    const uploadingJob: PendingAvatarUploadJob = {
      ...job,
      status: "uploading",
      attempts: (job.attempts || 0) + 1,
    };
    await persistJob(uploadingJob);

    try {
      const result = await uploadAvatarVariants(variants, {
        onProgress: options.onProgress,
      });

      // Only clear if this job is still the active queued job (user didn't pick a newer photo mid-flight)
      const latest = await loadPendingAvatarUpload();
      if (!latest || latest.createdAt === job.createdAt) {
        await clearPendingAvatarUpload(true);
      } else {
        await deleteLocalAvatarFiles([
          job.localUris.lg,
          job.localUris.md,
          job.localUris.sm,
        ]);
      }

      options.onSynced?.(result);
      return { status: "synced", result };
    } catch (err: any) {
      const message = err?.message || "Photo upload failed — will retry automatically";
      const isHardStop =
        err?.response?.status === 401 ||
        err?.response?.status === 403 ||
        err?.response?.status === 413 ||
        err?.response?.status === 415;

      const failedJob: PendingAvatarUploadJob = {
        ...uploadingJob,
        status: "failed",
        lastError: message,
      };
      await persistJob(failedJob);

      const retryIndex = uploadingJob.attempts - 1;
      const shouldScheduleBackoff =
        Boolean(options.allowImmediateBackoff) &&
        !isHardStop &&
        retryIndex >= 0 &&
        retryIndex < BACKOFF_DELAYS_MS.length;

      if (shouldScheduleBackoff) {
        cancelAvatarQueueRetry();
        const delayMs = BACKOFF_DELAYS_MS[retryIndex];
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void processPendingAvatarUpload(options);
        }, delayMs);
      }

      options.onFailed?.(message, shouldScheduleBackoff);
      return { status: "failed", error: message, willRetry: shouldScheduleBackoff };
    }
  })().finally(() => {
    inFlightQueuePromise = null;
  });

  return inFlightQueuePromise;
};
