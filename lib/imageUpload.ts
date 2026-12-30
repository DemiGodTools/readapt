import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import type { Action } from "expo-image-manipulator";
import { getImageManipulator } from "./safeNative";
import { api, ROOT_API_BASE } from "./api";

/**
 * Avatar pipeline (Phase 2 — Direct-to-B2 + Persistent 3-Variant Storage)
 * ---------------------------------------------------------------------------
 * 1. Validate the picked file locally (MIME allow-list, 10 MB cap, dimensions).
 * 2. Crop to a square and render 512 / 256 / 128 px JPEGs on the device.
 * 3. Copy all three variants into permanent `${FileSystem.documentDirectory}pending-avatars/`
 *    so they survive OS cache clears and app restarts until B2 upload finishes.
 * 4. Request short-lived presigned PUT URLs from POST /api/upload/presign, upload
 *    all three binaries directly to Backblaze B2 (12s timeout), and commit keys
 *    via POST /api/user/avatar { keys: { lg, md, sm } }.
 * 5. Keep multipart POST /api/user/avatar only as a silent emergency fallback.
 */

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_AVATAR_VARIANT_BYTES = 2 * 1024 * 1024; // Matches backend presign 2 MB cap
export const MIN_IMAGE_EDGE = 64;
const MAX_IMAGE_EDGE = 12_000;
const PRESIGN_TIMEOUT_MS = 8_000;
const DIRECT_PUT_TIMEOUT_MS = 12_000;
const COMMIT_TIMEOUT_MS = 10_000;
const MULTIPART_FALLBACK_TIMEOUT_MS = 12_000;

export const PENDING_AVATARS_DIR = `${FileSystem.documentDirectory || FileSystem.cacheDirectory || ""}pending-avatars/`;

const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

const EXTENSION_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

export class ImageValidationError extends Error {
  code: "too-large" | "unsupported" | "too-small" | "unreadable" | "unavailable";
  constructor(code: ImageValidationError["code"], message: string) {
    super(message);
    this.name = "ImageValidationError";
    this.code = code;
  }
}

export type AvatarSize = "sm" | "md" | "lg";

export const AVATAR_TARGETS: Array<{ key: AvatarSize; size: number; compress: number }> = [
  { key: "lg", size: 512, compress: 0.84 },
  { key: "md", size: 256, compress: 0.82 },
  { key: "sm", size: 128, compress: 0.8 },
];

export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const mimeFromUri = (uri?: string | null): string | null => {
  if (!uri) return null;
  const clean = uri.split("?")[0];
  const extension = clean.split(".").pop()?.toLowerCase();
  if (extension && EXTENSION_MIME[extension]) return EXTENSION_MIME[extension];
  return null;
};

const resolveFileSize = async (asset: ImagePicker.ImagePickerAsset): Promise<number> => {
  if (typeof asset.fileSize === "number" && asset.fileSize > 0) return asset.fileSize;
  try {
    const info: any = await FileSystem.getInfoAsync(asset.uri);
    if (info?.exists && typeof info.size === "number") return info.size;
  } catch {}
  return 0;
};

const getLocalFileSize = async (uri: string): Promise<number> => {
  try {
    const info: any = await FileSystem.getInfoAsync(uri);
    if (info?.exists && typeof info.size === "number") return info.size;
  } catch {}
  return 0;
};

const ensurePendingAvatarsDir = async (): Promise<void> => {
  if (!PENDING_AVATARS_DIR) return;
  try {
    const info = await FileSystem.getInfoAsync(PENDING_AVATARS_DIR);
    if (!info.exists) {
      await FileSystem.makeDirectoryAsync(PENDING_AVATARS_DIR, { intermediates: true });
    }
  } catch {}
};

export const deleteLocalAvatarFiles = async (
  uris: Array<string | null | undefined>
): Promise<void> => {
  const unique = Array.from(
    new Set(uris.filter((u): u is string => typeof u === "string" && u.startsWith("file://")))
  );
  await Promise.allSettled(
    unique.map((uri) => FileSystem.deleteAsync(uri, { idempotent: true }))
  );
};

export const validateImageAsset = async (
  asset: ImagePicker.ImagePickerAsset
): Promise<{ mimeType: string; size: number }> => {
  const mimeType = (asset.mimeType || mimeFromUri(asset.uri) || "").toLowerCase();
  if (!mimeType || !ALLOWED_MIME.has(mimeType)) {
    throw new ImageValidationError(
      "unsupported",
      "Unsupported image. Please choose a JPG, PNG, WebP or HEIC photo."
    );
  }

  const width = Number(asset.width) || 0;
  const height = Number(asset.height) || 0;
  if (width > 0 && height > 0 && Math.min(width, height) < MIN_IMAGE_EDGE) {
    throw new ImageValidationError(
      "too-small",
      `That image is too small. Please choose one at least ${MIN_IMAGE_EDGE}px wide.`
    );
  }
  if (Math.max(width, height) > MAX_IMAGE_EDGE) {
    throw new ImageValidationError("unsupported", "That image is too large to process.");
  }

  const size = await resolveFileSize(asset);
  if (size > MAX_IMAGE_BYTES) {
    throw new ImageValidationError(
      "too-large",
      `That photo is ${formatBytes(size)}. Please choose one under 10 MB.`
    );
  }

  if (size === 0) {
    const manipulator = getImageManipulator();
    if (manipulator) {
      try {
        await manipulator.manipulateAsync(asset.uri, [], {
          compress: 1,
          format: manipulator.SaveFormat.JPEG,
        });
      } catch {
        throw new ImageValidationError("unreadable", "We couldn't read that image. Try another one.");
      }
    }
  }

  return { mimeType, size };
};

export type AvatarVariant = {
  key: AvatarSize;
  uri: string;
  mimeType: string;
  fileName: string;
  fileSize?: number;
};

const squareCrop = (width: number, height: number): Action => {
  const side = Math.min(width, height);
  return {
    crop: {
      originX: Math.max(0, Math.round((width - side) / 2)),
      originY: Math.max(0, Math.round((height - side) / 2)),
      width: side,
      height: side,
    },
  };
};

/**
 * Generates lg (512), md (256), and sm (128) square JPEG variants, moves them into
 * `${FileSystem.documentDirectory}pending-avatars/` so they survive cache clears and
 * app restarts, and verifies each compressed variant is under 2 MB.
 */
export const createAvatarVariants = async (
  asset: ImagePicker.ImagePickerAsset
): Promise<{ variants: AvatarVariant[]; previewUri: string; base64Fallback?: string }> => {
  const manipulator = getImageManipulator();
  if (!manipulator) {
    throw new ImageValidationError(
      "unavailable",
      "Photo editing needs the latest app build. Please update or reinstall the app to change your photo."
    );
  }
  const { manipulateAsync, SaveFormat } = manipulator;

  await ensurePendingAvatarsDir();

  const width = Number(asset.width) || 0;
  const height = Number(asset.height) || 0;
  const crop = width > 0 && height > 0 ? [squareCrop(width, height)] : [];
  const batchId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const variants: AvatarVariant[] = [];
  let previewUri = asset.uri;

  for (const target of AVATAR_TARGETS) {
    const result = await manipulateAsync(
      asset.uri,
      [...crop, { resize: { width: target.size } }],
      {
        compress: target.compress,
        format: SaveFormat.JPEG,
      }
    );

    const fileName = `avatar-${target.key}-${batchId}.jpg`;
    let persistentUri = result.uri;

    if (PENDING_AVATARS_DIR) {
      const destUri = `${PENDING_AVATARS_DIR}${fileName}`;
      try {
        await FileSystem.copyAsync({ from: result.uri, to: destUri });
        persistentUri = destUri;
        // Clean up the temporary manipulator output best-effort
        FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
      } catch {
        // Keep manipulator URI if copy somehow fails
      }
    }

    const fileSize = await getLocalFileSize(persistentUri);
    if (fileSize > MAX_AVATAR_VARIANT_BYTES) {
      await deleteLocalAvatarFiles([
        persistentUri,
        ...variants.map((v) => v.uri),
      ]);
      throw new ImageValidationError(
        "too-large",
        `Compressed image (${formatBytes(fileSize)}) exceeds the 2 MB avatar limit.`
      );
    }

    variants.push({
      key: target.key,
      uri: persistentUri,
      mimeType: "image/jpeg",
      fileName: `avatar-${target.key}.jpg`,
      fileSize,
    });

    if (target.key === "lg") {
      previewUri = persistentUri;
    }
  }

  return { variants, previewUri, base64Fallback: undefined };
};

const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
};

const buildFormData = (variants: AvatarVariant[]): FormData => {
  const form = new FormData();
  variants.forEach((variant) => {
    form.append(variant.key, {
      uri: variant.uri,
      name: variant.fileName,
      type: variant.mimeType,
    } as any);
  });
  return form;
};

export type AvatarUploadResult = {
  user?: any;
  urls?: Partial<Record<"image" | "imageMd" | "imageSm", string>>;
  usedFallback: boolean;
};

/**
 * Primary flow: Direct-to-B2 Presigned PUT upload for all 3 variants + JSON commit.
 * Emergency fallback: multipart POST /api/user/avatar if presign endpoint fails.
 */
export const uploadAvatarVariants = async (
  variants: AvatarVariant[],
  options: {
    base64Fallback?: string;
    onProgress?: (ratio: number) => void;
    timeoutMs?: number;
  } = {}
): Promise<AvatarUploadResult> => {
  const { onProgress } = options;

  // Ensure every variant has a valid positive fileSize before requesting presign URLs
  const prepared = await Promise.all(
    variants.map(async (v) => {
      const size = v.fileSize && v.fileSize > 0 ? v.fileSize : await getLocalFileSize(v.uri);
      return { ...v, fileSize: size };
    })
  );

  // --- Primary: Direct-to-Backblaze B2 via presigned URLs ---
  try {
    const presignUrl = `${ROOT_API_BASE}/upload/presign`;
    const presignedEntries = await Promise.all(
      prepared.map(async (variant) => {
        if (!variant.fileSize || variant.fileSize <= 0) {
          throw new Error(`Missing file size for ${variant.key} variant`);
        }
        const res = await api.post(
          presignUrl,
          {
            filename: variant.fileName,
            contentType: "image/jpeg",
            fileSize: variant.fileSize,
            folder: "profiles",
          },
          {
            timeout: PRESIGN_TIMEOUT_MS,
            headers: { "x-skip-retry": "1", "x-silent-offline": "1" },
          }
        );

        const uploadUrl = res.data?.uploadUrl;
        const key = res.data?.key;
        if (!res.data?.success || !uploadUrl || !key) {
          throw new Error(res.data?.error || "Could not obtain presigned upload URL");
        }
        return { variant, uploadUrl, key };
      })
    );

    onProgress?.(0.2);

    // Upload all 3 binaries directly to Backblaze B2 (zero Vercel bandwidth)
    let completed = 0;
    const total = presignedEntries.length;
    await Promise.all(
      presignedEntries.map(async ({ variant, uploadUrl }) => {
        const uploadRes = await withTimeout(
          FileSystem.uploadAsync(uploadUrl, variant.uri, {
            httpMethod: "PUT",
            uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
            headers: {
              "Content-Type": "image/jpeg",
            },
          }),
          DIRECT_PUT_TIMEOUT_MS,
          `B2 upload (${variant.key})`
        );

        if (uploadRes.status < 200 || uploadRes.status >= 300) {
          throw new Error(`Direct B2 upload failed (HTTP ${uploadRes.status})`);
        }

        completed += 1;
        onProgress?.(0.2 + (completed / total) * 0.65);
      })
    );

    // Commit uploaded keys to MongoDB via POST /api/user/avatar
    const keyMap: Record<string, string> = {};
    for (const entry of presignedEntries) {
      keyMap[entry.variant.key] = entry.key;
    }

    const lgKey = keyMap.lg || presignedEntries[0]?.key;
    const commitRes = await api.post(
      "/avatar",
      {
        keys: {
          lg: lgKey,
          ...(keyMap.md ? { md: keyMap.md } : {}),
          ...(keyMap.sm ? { sm: keyMap.sm } : {}),
        },
      },
      {
        timeout: COMMIT_TIMEOUT_MS,
        headers: { "x-skip-retry": "1", "x-silent-offline": "1" },
      }
    );

    if (!commitRes.data?.success) {
      throw new Error(commitRes.data?.message || "Failed to save avatar");
    }

    onProgress?.(1);
    return {
      user: commitRes.data.user,
      urls: commitRes.data.urls,
      usedFallback: false,
    };
  } catch (presignErr: any) {
    const status = presignErr?.response?.status;
    // Hard client/auth/policy errors should NOT fall back blindly
    if (
      presignErr?.isOfflineBlocked ||
      status === 401 ||
      status === 403 ||
      status === 413 ||
      status === 415 ||
      status === 429
    ) {
      throw new Error(
        presignErr?.response?.data?.message ||
          presignErr?.response?.data?.error ||
          presignErr?.message ||
          "Could not upload that photo."
      );
    }

    // Silent emergency fallback: multipart POST /api/user/avatar (single short attempt, no 40s base64 chain)
    const response = await api.post("/avatar", buildFormData(prepared), {
      headers: {
        "Content-Type": undefined as any,
        "x-skip-retry": "1",
        "x-silent-offline": "1",
      },
      transformRequest: (data) => data,
      timeout: MULTIPART_FALLBACK_TIMEOUT_MS,
      onUploadProgress: (event) => {
        if (!event.total) return;
        onProgress?.(Math.min(0.95, event.loaded / event.total));
      },
    });

    if (response.data?.success) {
      onProgress?.(1);
      return {
        user: response.data.user,
        urls: response.data.urls,
        usedFallback: true,
      };
    }

    throw new Error(response.data?.message || "Could not upload that photo.");
  }
};

type AvatarSource =
  | { image?: string | null; imageMd?: string | null; imageSm?: string | null }
  | null
  | undefined;

export const avatarUri = (source: AvatarSource, size: AvatarSize = "md"): string => {
  if (!source) return "";
  if (size === "sm") return source.imageSm || source.imageMd || source.image || "";
  if (size === "md") return source.imageMd || source.image || source.imageSm || "";
  return source.image || source.imageMd || source.imageSm || "";
};
