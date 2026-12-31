import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Linking } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useUser } from "./useUser";
import { useToast } from "./useToast";
import { useNetworkStatus } from "./useNetwork";
import {
  createAvatarVariants,
  ImageValidationError,
  validateImageAsset,
} from "../lib/imageUpload";
import {
  enqueueAvatarUploadJob,
  loadPendingAvatarUpload,
  processPendingAvatarUpload,
} from "../lib/avatarUploadQueue";
import { prefetchImages } from "../components/props/CachedImage";

type UseAvatarUploadOptions = {
  /** Minimum cooldown between successful uploads (ms). */
  cooldownMs?: number;
  /** Optional callback fired with the local preview URI while uploading. */
  onPreviewChange?: (uri: string | null) => void;
};

/**
 * Shared profile photo upload hook used by Profile.tsx and SettingsScreen.tsx.
 *
 * - Unified 0..100 progress scale across the entire app
 * - Optimistic local preview + persistent 3-variant direct-to-B2 queue
 * - Prefetches new CDN URLs before releasing local preview override
 * - Clean rollback on hard validation/auth errors
 * - Tracks `hasPendingSync` so ProfileEditSheet can show a subtle background-sync pill
 */
export function useAvatarUpload(options: UseAvatarUploadOptions = {}) {
  const { cooldownMs = 2500, onPreviewChange } = options;
  const { user, updateUser } = useUser() as any;
  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();

  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0); // 0..100
  const [hasPendingSync, setHasPendingSync] = useState(false);

  const isMountedRef = useRef(true);
  const isUploadingRef = useRef(false);
  const lastSuccessAtRef = useRef(0);
  const previewResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onPreviewChangeRef = useRef(onPreviewChange);
  onPreviewChangeRef.current = onPreviewChange;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (previewResetTimerRef.current) {
        clearTimeout(previewResetTimerRef.current);
      }
    };
  }, []);

  // Hydrate pending-sync indicator if a previous avatar upload is still queued
  useEffect(() => {
    let active = true;
    loadPendingAvatarUpload()
      .then((job) => {
        if (!active || !isMountedRef.current) return;
        const matchesUser =
          !user?._id || !job?.userId || String(job.userId) === String(user._id);
        setHasPendingSync(Boolean(job && matchesUser));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?._id]);

  const pickAndUploadPhoto = useCallback(async () => {
    if (isUploadingRef.current) {
      showToast({ title: "Photo upload already in progress." });
      return;
    }

    const now = Date.now();
    if (cooldownMs > 0 && now - lastSuccessAtRef.current < cooldownMs) {
      showToast({ title: "Please wait a moment before changing photo again." });
      return;
    }

    if (!isConnected) {
      showToast({ title: "Please connect to the Internet to update your photo." });
      return;
    }

    const previousAvatar = {
      image: user?.image,
      imageMd: (user as any)?.imageMd,
      imageSm: (user as any)?.imageSm,
    };

    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        if (!permission.canAskAgain) {
          Alert.alert(
            "Photo permission needed",
            "Readapt needs access to your photos to update your profile picture.",
            [
              { text: "Not now", style: "cancel" },
              {
                text: "Open settings",
                onPress: () => Linking.openSettings().catch(() => {}),
              },
            ]
          );
        } else {
          showToast({ title: "Photo library permission is required." });
        }
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images" as any],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
        exif: false,
        selectionLimit: 1,
      });

      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];

      await validateImageAsset(asset);

      isUploadingRef.current = true;
      if (isMountedRef.current) {
        setIsUploading(true);
        setUploadProgress(6);
      }
      onPreviewChangeRef.current?.(asset.uri);

      const { variants, previewUri } = await createAvatarVariants(asset);
      const mdUri = variants.find((v) => v.key === "md")?.uri || previewUri;
      const smUri = variants.find((v) => v.key === "sm")?.uri || mdUri;

      onPreviewChangeRef.current?.(previewUri);
      updateUser?.({ image: previewUri, imageMd: mdUri, imageSm: smUri } as any);
      if (isMountedRef.current) {
        setUploadProgress(22);
      }

      await enqueueAvatarUploadJob({
        userId: String(user?._id || ""),
        variants,
      });

      if (isMountedRef.current) {
        setHasPendingSync(true);
      }

      let lastPct = 22;
      const queueRes = await processPendingAvatarUpload({
        currentUserId: user?._id || "",
        allowImmediateBackoff: true,
        onProgress: (ratio) => {
          const pct = Math.round(22 + Math.max(0, Math.min(1, ratio)) * 75);
          if (pct - lastPct >= 3 || ratio >= 1) {
            lastPct = pct;
            if (isMountedRef.current) {
              setUploadProgress((prev) => Math.max(prev, pct));
            }
          }
        },
        onSynced: (syncedResult) => {
          if (isMountedRef.current) {
            setHasPendingSync(false);
          }
          if (syncedResult.user) {
            const resolvedImg =
              syncedResult.urls?.image || syncedResult.user.image;
            updateUser?.({
              ...syncedResult.user,
              ...(resolvedImg ? { image: resolvedImg } : {}),
              imageMd:
                syncedResult.urls?.imageMd ||
                syncedResult.user.imageMd ||
                resolvedImg,
              imageSm:
                syncedResult.urls?.imageSm ||
                syncedResult.user.imageSm ||
                resolvedImg,
            });
          } else if (syncedResult.urls) {
            updateUser?.(syncedResult.urls as any);
          }
        },
      });

      if (queueRes.status !== "synced") {
        if (isMountedRef.current) {
          setUploadProgress(100);
          setHasPendingSync(true);
        }
        showToast({ title: "Photo saved locally — will sync when online" });
        return;
      }

      const uploaded = queueRes.result;
      lastSuccessAtRef.current = Date.now();

      if (isMountedRef.current) {
        setUploadProgress(100);
        setHasPendingSync(false);
      }

      const nextUrls = [
        uploaded.user?.imageMd,
        uploaded.user?.image,
        uploaded.urls?.imageMd,
        uploaded.urls?.image,
      ].filter((u): u is string => typeof u === "string" && u.length > 0);

      if (uploaded.user) {
        const resolvedImg =
          uploaded.urls?.image || uploaded.user.image || previewUri;
        updateUser?.({
          ...uploaded.user,
          image: resolvedImg,
          imageMd:
            uploaded.urls?.imageMd || uploaded.user.imageMd || resolvedImg,
          imageSm:
            uploaded.urls?.imageSm || uploaded.user.imageSm || resolvedImg,
        });
      } else if (uploaded.urls) {
        const resolvedImg = uploaded.urls.image || previewUri;
        updateUser?.({
          image: resolvedImg,
          imageMd: uploaded.urls.imageMd || resolvedImg,
          imageSm: uploaded.urls.imageSm || resolvedImg,
        } as any);
      }

      showToast({ title: "Profile photo updated" });

      if (previewResetTimerRef.current) {
        clearTimeout(previewResetTimerRef.current);
      }
      if (nextUrls.length > 0) {
        prefetchImages(nextUrls)
          .catch(() => {})
          .finally(() => {
            onPreviewChangeRef.current?.(null);
          });
      } else {
        previewResetTimerRef.current = setTimeout(() => {
          onPreviewChangeRef.current?.(null);
        }, 700);
      }
    } catch (error: any) {
      // Roll back optimistic local preview on hard validation/auth/policy error
      updateUser?.(previousAvatar as any);
      onPreviewChangeRef.current?.(null);
      if (isMountedRef.current) {
        setHasPendingSync(false);
      }

      if (error instanceof ImageValidationError) {
        showToast({ title: error.message });
      } else if (error?.response?.status === 401) {
        showToast({ title: "Your session expired. Please log in again." });
      } else {
        showToast({
          title:
            error?.response?.data?.message ||
            error?.message ||
            "Could not update your photo. Please try again.",
        });
      }
    } finally {
      isUploadingRef.current = false;
      if (isMountedRef.current) {
        setIsUploading(false);
        setUploadProgress(0);
      }
    }
  }, [
    cooldownMs,
    isConnected,
    showToast,
    updateUser,
    user?._id,
    user?.image,
    (user as any)?.imageMd,
    (user as any)?.imageSm,
  ]);

  return {
    isUploading,
    uploadProgress,
    hasPendingSync,
    pickAndUploadPhoto,
  };
}
