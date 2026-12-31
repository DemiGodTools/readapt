/**
 * Shared image URL helpers for Backblaze B2 / Cloudflare CDN thumbnails.
 *
 * Phase 1 uploads generate a deterministic 320px sibling WebP thumbnail:
 *   <baseName>.webp  ->  <baseName>-sm.webp
 *
 * For legacy objects that don't yet have `-sm.webp` in B2, `<CachedImage>`
 * automatically falls back to `<baseName>.webp` via `getThumbFallbackUrl()`.
 */

const THUMB_ELIGIBLE_HOSTS = new Set(["b2cdn.373767.xyz", "cdn.373767.xyz"]);
const THUMB_FOLDER_PATTERN = /(?:^|\/)(covers|banners|categories|series)\//i;

function splitUrlParts(raw: string): { originAndPath: string; queryAndHash: string } {
  const queryIdx = raw.indexOf("?");
  const hashIdx = raw.indexOf("#");
  let splitIdx = -1;
  if (queryIdx !== -1 && hashIdx !== -1) splitIdx = Math.min(queryIdx, hashIdx);
  else if (queryIdx !== -1) splitIdx = queryIdx;
  else if (hashIdx !== -1) splitIdx = hashIdx;

  if (splitIdx === -1) return { originAndPath: raw, queryAndHash: "" };
  return {
    originAndPath: raw.slice(0, splitIdx),
    queryAndHash: raw.slice(splitIdx),
  };
}

function isThumbEligibleCdnPath(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (!THUMB_ELIGIBLE_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return THUMB_FOLDER_PATTERN.test(parsed.pathname);
  } catch {
    return false;
  }
}

function hasSignedUrlParams(queryAndHash: string): boolean {
  if (!queryAndHash) return false;
  return (
    (queryAndHash.includes("exp=") && queryAndHash.includes("sig=")) ||
    /[?&]authorization=/i.test(queryAndHash)
  );
}

/**
 * Given a B2/Cloudflare CDN `.webp` URL under covers/, banners/, categories/, or series/,
 * returns its deterministic `-sm.webp` sibling URL while preserving query parameters.
 * Never rewrites HMAC-signed URLs because changing the path invalidates the signature.
 */
export function getOptimizedThumb(
  url?: string | null,
  width = 180,
  height = 240
): string {
  if (!url || typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed || trimmed === "null" || trimmed === "undefined") return "";

  // Preserve legacy Cloudinary transforms if any old records still exist
  if (trimmed.includes("cloudinary.com") && trimmed.includes("/upload/")) {
    return trimmed.replace(
      "/upload/",
      `/upload/c_fill,w_${width},h_${height},q_auto,f_auto/`
    );
  }

  if (trimmed.includes("unsplash.com")) {
    return `${trimmed.split("?")[0]}?auto=format&fit=crop&w=${width}&h=${height}&q=80`;
  }

  const { originAndPath, queryAndHash } = splitUrlParts(trimmed);
  if (hasSignedUrlParams(queryAndHash)) {
    return trimmed;
  }
  if (
    isThumbEligibleCdnPath(trimmed) &&
    /\.webp$/i.test(originAndPath) &&
    !/-sm\.webp$/i.test(originAndPath)
  ) {
    const thumbPath = originAndPath.replace(/\.webp$/i, "-sm.webp");
    return `${thumbPath}${queryAndHash}`;
  }

  return trimmed;
}

/**
 * If `url` is an unsigned deterministic `-sm.webp` thumbnail URL on B2/Cloudflare CDN,
 * returns the original `<baseName>.webp` URL so `<CachedImage>` can seamlessly fall back
 * when a legacy object lacks `-sm.webp`. Skips HMAC-signed URLs to avoid 403 mismatch.
 */
export function getThumbFallbackUrl(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  const { originAndPath, queryAndHash } = splitUrlParts(trimmed);
  if (hasSignedUrlParams(queryAndHash)) {
    return null;
  }
  if (isThumbEligibleCdnPath(trimmed) && /-sm\.webp$/i.test(originAndPath)) {
    return `${originAndPath.replace(/-sm\.webp$/i, ".webp")}${queryAndHash}`;
  }
  return null;
}
