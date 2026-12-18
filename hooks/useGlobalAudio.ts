import { useCallback, useMemo, useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import {
  createAudioPlayer,
  setAudioModeAsync,
  AudioPlayer,
  AudioStatus as ExpoAudioStatus,
} from "expo-audio";
import { AudioCacheManager } from "./AudioCacheManager";
import { getSingleDownloadedSync } from "../lib/downloadManager";
import { IChapter } from "../types/Chapter";
import { WEB_PORTAL_BASE } from "../lib/api";
import { savePlaybackProgress } from "../lib/userStorage";
import { trackEvent, recordCrashlyticsError } from "../lib/analytics";

export type StreamProtocol = "hls" | "dash" | "range-chunk" | "local";

export interface AudioStatus {
  isLoaded: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  isBuffering: boolean;
  // True from the seek request until the native player reports the new position.
  isSeeking: boolean;
  playbackRate: number;
  volume: number;
  protocol: StreamProtocol;
  bufferedAheadSec: number;
  isCached?: boolean;
  loadTimeMs?: number;
  error?: string | null;
}

export interface AudioStoreSnapshot {
  status: AudioStatus;
  currentTrack: IChapter | null;
  currentTrackId: string;
}

// Save the listening position at most this often while playing.
const PROGRESS_SAVE_INTERVAL_MS = 10000;
const LOCK_SCREEN_OPTIONS = { showSeekForward: true, showSeekBackward: true };

// ==========================================
// SINGLE-INSTANCE NATIVE AUDIO ENGINE
// ==========================================
let globalPlayer: AudioPlayer | null = null;
let globalPlayerSub: { remove: () => void } | null = null;
let globalCurrentTrack: IChapter | null = null;
let globalCurrentTrackId = "";
let globalActiveMediaUrl = "";
let globalDurationFallbackSec = 0;
let lockScreenMetadataSynced = false;

let globalPlayIntent = false;
let globalPlaybackRate = 1.0;
let globalVolume = 1.0;

let currentLoadToken = 0;
let activeSeekSeq = 0;
let seekLockUntil = 0;
let seekDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let seekFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
let userScrubbing = false;
let pendingInitialSeekSec = 0;
let targetSeekPosition: number | null = null;
let targetSeekTimestamp = 0;
// A cold start has to reach the saved spot before any audio plays. Give it longer.
let resumeSeekPending = false;

let lockScreenTrackId = "";
let lockScreenOwnerPlayer: AudioPlayer | null = null;
let lockScreenSyncedAt = 0;
let playIntentLockUntil = 0;
let backgroundCacheTimer: ReturnType<typeof setTimeout> | null = null;
let backgroundCacheScheduledToken = 0;
let fallbackRetriedToken = 0;
let stallRetriedToken = 0;
let bufferingStartedAt = 0;
let readinessWatchdogTimer: ReturnType<typeof setInterval> | null = null;
let audioSessionReadyPromise: Promise<void> | null = null;
let audioSessionConfigured = false;
let lastValidPlaybackSec = 0;
let lastValidPlaybackAt = 0;
// Highest position the native player has actually reached for the current track.
let maxLoadedSec = 0;
let lastProgressSavedSec = -1;
let lastProgressSavedAt = 0;

let globalStatus: AudioStatus = {
  isLoaded: false,
  playing: false,
  currentTime: 0,
  duration: 0,
  isBuffering: false,
  isSeeking: false,
  playbackRate: 1.0,
  volume: 1.0,
  protocol: "range-chunk",
  bufferedAheadSec: 0,
  isCached: false,
};

let storeSnapshot: AudioStoreSnapshot = {
  status: globalStatus,
  currentTrack: globalCurrentTrack,
  currentTrackId: globalCurrentTrackId,
};

export const getTrackId = (track?: IChapter | null): string => {
  if (!track) return "";
  const id = track._id || (track as any).id;
  if (id && String(id).trim() && String(id) !== "undefined" && String(id) !== "null") {
    return String(id).trim();
  }
  const media = (track as any).hlsUrl || track.media;
  if (media && typeof media === "string" && media.trim()) {
    return media.trim();
  }
  return "";
};

export const resolveBestStreamUrl = (track?: IChapter | null): string => {
  if (!track) return "";
  const rawHls = (track as any).hlsUrl || (track as any).hls || (track as any).m3u8Url;
  if (typeof rawHls === "string" && rawHls.trim().length > 0) return rawHls.trim();
  const rawStream = (track as any).streamUrl;
  if (typeof rawStream === "string" && rawStream.trim().length > 0) return rawStream.trim();
  const rawMedia = track.media;
  if (rawMedia && typeof rawMedia === "string" && rawMedia.trim().length > 0) return rawMedia.trim();
  return "";
};

interface LockScreenMetadata {
  title: string;
  artist: string;
  albumTitle: string;
  artworkUrl?: string;
}

const buildLockScreenMetadata = (track?: IChapter | null): LockScreenMetadata | null => {
  if (!track) return null;

  const raw: any =
    (track as any).content && typeof (track as any).content === "object"
      ? (track as any).content
      : (track as any).book && typeof (track as any).book === "object"
      ? (track as any).book
      : track;

  const rawSeries = (track as any).series || raw.series;
  const seriesObj = rawSeries && typeof rawSeries === "object" ? rawSeries : null;
  const seriesTitle = seriesObj ? String(seriesObj.title || seriesObj.name || "").trim() : "";
  const seriesAuthor = seriesObj ? String(seriesObj.author || seriesObj.creator || "").trim() : "";

  const ownCover =
    (typeof raw.cover === "string" ? raw.cover : null) ||
    (typeof (track as any).cover === "string" ? (track as any).cover : null) ||
    (typeof raw.image === "string" ? raw.image : null) ||
    (typeof (track as any).image === "string" ? (track as any).image : null) ||
    (typeof raw.thumbnail === "string" ? raw.thumbnail : null) ||
    "";

  const seriesCover =
    seriesObj && typeof seriesObj.cover === "string"
      ? seriesObj.cover
      : seriesObj && typeof seriesObj.image === "string"
      ? seriesObj.image
      : "";

  const tocTitle = Array.isArray(raw.toc || (track as any).toc)
    ? String((raw.toc || (track as any).toc)[0]?.title || "").trim()
    : "";

  const candidateTitle = String(
    raw.title ||
      (track as any).title ||
      raw.name ||
      (track as any).name ||
      raw.chapterTitle ||
      tocTitle ||
      seriesTitle ||
      ""
  ).trim();
  const title = candidateTitle || "Readapt Audio";

  const candidateAuthor = String(
    raw.author ||
      (track as any).author ||
      raw.creator ||
      (track as any).creator ||
      seriesAuthor ||
      ""
  ).trim();
  const artist = candidateAuthor || (seriesTitle ? seriesTitle : "Readapt");

  const albumTitle =
    seriesTitle || String(raw.category?.name || raw.category || "Readapt Audio").trim();

  const metadata: LockScreenMetadata = {
    title,
    artist,
    albumTitle,
  };

  const rawCoverCandidate =
    [ownCover, seriesCover]
      .find((c) => Boolean(c && typeof c === "string" && c.trim().length > 0))
      ?.trim() || "";

  let resolvedArtworkUrl: string | undefined;
  if (rawCoverCandidate) {
    if (/^https?:\/\//i.test(rawCoverCandidate)) {
      resolvedArtworkUrl = rawCoverCandidate;
    } else if (rawCoverCandidate.startsWith("//")) {
      resolvedArtworkUrl = `https:${rawCoverCandidate}`;
    } else if (rawCoverCandidate.startsWith("/")) {
      resolvedArtworkUrl = `${WEB_PORTAL_BASE}${rawCoverCandidate}`;
    } else if (rawCoverCandidate.startsWith("file://")) {
      resolvedArtworkUrl = rawCoverCandidate;
    }
  }

  if (resolvedArtworkUrl) {
    metadata.artworkUrl = resolvedArtworkUrl;
  }

  return metadata;
};

const syncLockScreenControls = (player: AudioPlayer | null, track: IChapter | null) => {
  if (!player || !track) return;
  const trackId = getTrackId(track);
  if (!trackId) return;

  const metadata = buildLockScreenMetadata(track);
  if (!metadata) return;

  const isAlreadyActiveOwner =
    lockScreenOwnerPlayer === player && lockScreenTrackId === trackId;

  if (!isAlreadyActiveOwner) {
    try {
      if (typeof (player as any).setActiveForLockScreen === "function") {
        (player as any).setActiveForLockScreen(true, metadata, LOCK_SCREEN_OPTIONS);
        lockScreenTrackId = trackId;
        lockScreenOwnerPlayer = player;
        lockScreenSyncedAt = Date.now();
      }
    } catch (_) {}
  }

  try {
    if (typeof (player as any).updateLockScreenMetadata === "function") {
      (player as any).updateLockScreenMetadata(metadata);
    }
  } catch (_) {}
};

const refreshLockScreenMetadata = (track?: IChapter | null) => {
  const owner = lockScreenOwnerPlayer || globalPlayer;
  if (!track || !owner) return;
  const targetId = getTrackId(track);
  if (lockScreenTrackId && lockScreenTrackId !== targetId) return;

  const metadata = buildLockScreenMetadata(track);
  if (!metadata) return;

  try {
    if (typeof (owner as any).updateLockScreenMetadata === "function") {
      (owner as any).updateLockScreenMetadata(metadata);
    } else if (typeof (owner as any).setActiveForLockScreen === "function") {
      (owner as any).setActiveForLockScreen(true, metadata, LOCK_SCREEN_OPTIONS);
      lockScreenTrackId = targetId;
      lockScreenOwnerPlayer = owner;
    }
  } catch (_) {}
};

const clearLockScreenControls = (player?: AudioPlayer | null) => {
  const target = player || globalPlayer;
  const isOwner = !target || target === lockScreenOwnerPlayer;
  lockScreenTrackId = "";
  lockScreenOwnerPlayer = null;
  if (!target || !isOwner) return;
  // Android expo-audio bug: clearLockScreenControls() triggers startForegroundService()
  // without calling startForeground(), causing ForegroundServiceDidNotStartInTimeException.
  // On Android, pause() + release()/remove() safely dismisses the media session.
  if (Platform.OS === "android") return;
  try {
    if (typeof (target as any).clearLockScreenControls === "function") {
      (target as any).clearLockScreenControls();
    }
  } catch (_) {}
};

export const detectStreamProtocol = (uri: string): StreamProtocol => {
  if (!uri) return "range-chunk";
  const clean = uri.split("?")[0].toLowerCase();
  if (clean.startsWith("file://") || !uri.startsWith("http")) return "local";
  if (clean.endsWith(".m3u8") || uri.includes("m3u8") || uri.includes("hls")) return "hls";
  if (clean.endsWith(".mpd") || uri.includes("mpd")) return "dash";
  return "range-chunk";
};

export const setUserScrubbingActive = (active: boolean) => {
  userScrubbing = active;
  if (active) {
    seekLockUntil = Date.now() + 86400000;
  } else {
    seekLockUntil = Date.now() + 600;
  }
};

export const parseAnyDurationToSec = (val: any): number => {
  if (val === null || val === undefined) return 0;
  if (typeof val === "number") return isNaN(val) ? 0 : Math.max(0, val);
  if (typeof val !== "string") return 0;

  const str = val.trim().replace(/^\[|\]$/g, "");
  if (!str) return 0;

  if (!isNaN(Number(str))) {
    return Math.max(0, Number(str));
  }

  if (str.includes(":")) {
    const parts = str.split(":").map((p) => parseFloat(p) || 0);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 1) return parts[0];
  }

  return 0;
};

// ==========================================
// SUBSCRIPTION HUB (ATOMIC + TIME STREAM)
// ==========================================
const stateListeners: Set<() => void> = new Set();
const timeListeners: Set<(currentTime: number, duration: number) => void> = new Set();
const volumeListeners: Set<(volume: number) => void> = new Set();
const trackEndListeners: Set<(trackId: string) => void> = new Set();

const emitSnapshot = () => {
  storeSnapshot = {
    status: globalStatus,
    currentTrack: globalCurrentTrack,
    currentTrackId: globalCurrentTrackId,
  };
  stateListeners.forEach((l) => {
    try {
      l();
    } catch (_) {}
  });
};

const subscribeToStore = (listener: () => void) => {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
};

const getStoreSnapshot = () => storeSnapshot;

const notifyTimeListeners = (c: number, d: number) => {
  timeListeners.forEach((l) => {
    try {
      l(c, d);
    } catch (_) {}
  });
};

const notifyVolumeListeners = (v: number) => {
  volumeListeners.forEach((l) => {
    try {
      l(v);
    } catch (_) {}
  });
};

export const subscribeToPlaybackTime = (
  listener: (c: number, d: number) => void
): (() => void) => {
  timeListeners.add(listener);
  listener(globalStatus.currentTime, globalStatus.duration);
  return () => {
    timeListeners.delete(listener);
  };
};

export const subscribeToVolume = (listener: (v: number) => void): (() => void) => {
  volumeListeners.add(listener);
  listener(globalVolume);
  return () => {
    volumeListeners.delete(listener);
  };
};

export const subscribeToTrackEnd = (listener: (trackId: string) => void): (() => void) => {
  trackEndListeners.add(listener);
  return () => {
    trackEndListeners.delete(listener);
  };
};

const ensureAudioSession = async () => {
  if (audioSessionConfigured) return;
  if (audioSessionReadyPromise) return audioSessionReadyPromise;
  audioSessionReadyPromise = (async () => {
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: "doNotMix",
        interruptionModeAndroid: "doNotMix",
      } as any);
      audioSessionConfigured = true;
    } catch (_) {
      audioSessionReadyPromise = null;
    }
  })();
  return audioSessionReadyPromise;
};
void ensureAudioSession();

const updateGlobalStatus = (patch: Partial<AudioStatus>, forceNotify = false) => {
  const prev = globalStatus;
  globalStatus = { ...globalStatus, ...patch };

  if (patch.currentTime !== undefined || patch.duration !== undefined) {
    notifyTimeListeners(globalStatus.currentTime, globalStatus.duration);
  }

  const discreteChanged =
    prev.playing !== globalStatus.playing ||
    prev.isLoaded !== globalStatus.isLoaded ||
    prev.isBuffering !== globalStatus.isBuffering ||
    prev.isSeeking !== globalStatus.isSeeking ||
    prev.playbackRate !== globalStatus.playbackRate ||
    prev.duration !== globalStatus.duration ||
    prev.error !== globalStatus.error;

  if (forceNotify || discreteChanged) {
    emitSnapshot();
  }
};

// ==========================================
// PROGRESS DURABILITY (pause, background, close)
// ==========================================
const persistPlaybackProgress = (force = false) => {
  const trackId = globalCurrentTrackId;
  const pos = Math.floor(globalStatus.currentTime || 0);
  if (!trackId || pos <= 0) return;

  const now = Date.now();
  if (
    !force &&
    Math.abs(pos - lastProgressSavedSec) < 3 &&
    now - lastProgressSavedAt < PROGRESS_SAVE_INTERVAL_MS
  ) {
    return;
  }

  lastProgressSavedSec = pos;
  lastProgressSavedAt = now;
  const total = Math.floor(globalStatus.duration || globalDurationFallbackSec || 0);
  void savePlaybackProgress(trackId, pos, total);
};

// App close / minimize: keep the last known position on disk.
try {
  AppState.addEventListener("change", (state) => {
    if (state === "inactive" || state === "background") {
      persistPlaybackProgress(true);
    }
  });
} catch (_) {}

const applyRateToPlayer = (player: AudioPlayer | null, rate: number) => {
  if (!player) return;
  try {
    if (typeof (player as any).setPlaybackRate === "function") {
      (player as any).setPlaybackRate(rate);
    }
    (player as any).playbackRate = rate;
  } catch (_) {}
};

const applyVolumeToPlayer = (player: AudioPlayer | null, vol: number) => {
  if (!player) return;
  try {
    (player as any).muted = vol <= 0.003;
    (player as any).volume = vol;
  } catch (_) {}
};

const stopReadinessWatchdog = () => {
  if (readinessWatchdogTimer) {
    clearInterval(readinessWatchdogTimer);
    readinessWatchdogTimer = null;
  }
};

const destroyActivePlayer = (clearLockScreen = false) => {
  stopReadinessWatchdog();
  try {
    globalPlayerSub?.remove();
  } catch (_) {}
  globalPlayerSub = null;

  const oldPlayer = globalPlayer;
  globalPlayer = null;
  globalActiveMediaUrl = "";
  lockScreenMetadataSynced = false;
  lockScreenSyncedAt = 0;
  lastValidPlaybackSec = 0;
  lastValidPlaybackAt = 0;
  bufferingStartedAt = 0;

  if (!oldPlayer) return;
  try {
    if (clearLockScreen) {
      clearLockScreenControls(oldPlayer);
    }
    oldPlayer.pause();
    if (typeof (oldPlayer as any).release === "function") {
      (oldPlayer as any).release();
    } else {
      oldPlayer.remove();
    }
  } catch (_) {}
};

const handleNativeStatus = (
  player: AudioPlayer,
  trackId: string,
  loadToken: number,
  st: ExpoAudioStatus
) => {
  if (
    !st ||
    loadToken !== currentLoadToken ||
    globalCurrentTrackId !== trackId ||
    globalPlayer !== player
  ) {
    return;
  }

  const pbState =
    typeof (st as any).playbackState === "string" ? (st as any).playbackState : "";
  // Android AudioPlayer.kt emits `isLoaded: !isLoading` on onIsLoadingChanged even
  // before ExoPlayer reaches STATE_READY; trust playbackState when present.
  const isLoadedBool = pbState
    ? pbState === "ready" || pbState === "ended"
    : Boolean(st.isLoaded);
  const nativePlaying = Boolean(st.playing);
  const bufferingBool = pbState
    ? pbState === "buffering" ||
      (pbState === "idle" && globalPlayIntent && !st.didJustFinish)
    : Boolean(st.isBuffering);
  const now = Date.now();

  const rawPosSec =
    typeof st.currentTime === "number" && !isNaN(st.currentTime) ? st.currentTime : 0;
  const rawDurSec =
    typeof st.duration === "number" && !isNaN(st.duration) && st.duration > 0
      ? st.duration
      : globalDurationFallbackSec;

  if (isLoadedBool && rawPosSec >= 1 && targetSeekPosition === null && !userScrubbing) {
    lastValidPlaybackSec = rawPosSec;
    lastValidPlaybackAt = now;
  }

  // Remember the furthest point the player has reached. Used below to report a
  // buffered range that is measured, not a fixed guess.
  if (isLoadedBool && !userScrubbing && rawPosSec > maxLoadedSec) {
    maxLoadedSec = rawPosSec;
  }

  // Once native playback actually starts, release the intent lock immediately
  if (isLoadedBool && nativePlaying && playIntentLockUntil > 0) {
    playIntentLockUntil = 0;
  }
  const intentIsFresh = now < playIntentLockUntil;

  if (st.didJustFinish || pbState === "ended") {
    stopReadinessWatchdog();
    globalPlayIntent = false;
    pendingInitialSeekSec = 0;
    targetSeekPosition = null;
    void trackEvent("audio_complete", {
      chapter_id: trackId,
      duration_sec: Math.round(rawDurSec || 0),
    });
    const finishedTrack = globalCurrentTrack;
    if (finishedTrack && globalStatus.protocol === "range-chunk" && !globalStatus.isCached) {
      const finishedUrl = resolveBestStreamUrl(finishedTrack);
      if (finishedUrl) {
        void AudioCacheManager.cacheTrackInBackground(trackId, finishedUrl).then(() => {
          if (globalCurrentTrackId === trackId) {
            updateGlobalStatus({ isCached: true }, true);
          }
        });
      }
    }
    updateGlobalStatus(
      {
        isLoaded: true,
        playing: false,
        isBuffering: false,
        isSeeking: false,
        currentTime: rawDurSec,
        duration: rawDurSec,
      },
      true
    );
    trackEndListeners.forEach((l) => {
      try {
        l(trackId);
      } catch (_) {}
    });
    return;
  }

  const nativeErr = (st as any).error;
  if (nativeErr) {
    stopReadinessWatchdog();
    const errMsg = typeof nativeErr === "string" ? nativeErr : nativeErr?.message || "Playback error";
    // Self-heal: if a cached file failed and we have an HTTP remoteUrl, evict cache & stream remote once
    if (
      globalStatus.isCached &&
      globalActiveMediaUrl.startsWith("http") &&
      fallbackRetriedToken !== loadToken &&
      globalCurrentTrack
    ) {
      fallbackRetriedToken = loadToken;
      const resumeAt = targetSeekPosition ?? (rawPosSec > 0 ? rawPosSec : globalStatus.currentTime);
      void AudioCacheManager.evictTrack(trackId).then(() => {
        if (loadToken === currentLoadToken && globalCurrentTrack) {
          destroyActivePlayer(false);
          void playTrackInternal(
            { ...globalCurrentTrack, media: globalActiveMediaUrl } as IChapter,
            resumeAt
          );
        }
      });
      return;
    }
    globalPlayIntent = false;
    pendingInitialSeekSec = 0;
    targetSeekPosition = null;
    recordCrashlyticsError(new Error(errMsg), `playbackStatus:${trackId}`);
    updateGlobalStatus(
      {
        playing: false,
        isBuffering: false,
        isSeeking: false,
        error: errMsg,
      },
      true
    );
    return;
  }

  // Seek to initial resume position ONLY once ExoPlayer is actually STATE_READY
  if (isLoadedBool && pendingInitialSeekSec > 0) {
    const maxAllowed = rawDurSec > 2 ? rawDurSec - 1 : rawDurSec;
    const seekTarget =
      maxAllowed > 0 ? Math.min(pendingInitialSeekSec, maxAllowed) : pendingInitialSeekSec;
    pendingInitialSeekSec = 0;
    targetSeekPosition = seekTarget;
    targetSeekTimestamp = now;
    resumeSeekPending = true;
    seekLockUntil = now + 1800;
    playIntentLockUntil = now + 2500;
    lastValidPlaybackSec = seekTarget;
    lastValidPlaybackAt = now;
    try {
      Promise.resolve(player.seekTo(seekTarget))
        .then(() => {
          if (globalPlayer === player && globalCurrentTrackId === trackId && globalPlayIntent) {
            player.play();
          }
        })
        .catch(() => {
          if (globalPlayer === player && globalCurrentTrackId === trackId && globalPlayIntent) {
            try {
              player.play();
            } catch (_) {}
          }
        });
    } catch (_) {}
  }

  if (targetSeekPosition !== null) {
    const timeDiff = Math.abs(rawPosSec - targetSeekPosition);
    const elapsedSinceSeek = now - targetSeekTimestamp;
    const seekTimeoutMs = resumeSeekPending ? 2000 : 1800;
    if ((timeDiff < 1.8 && elapsedSinceSeek > 120) || elapsedSinceSeek > seekTimeoutMs) {
      targetSeekPosition = null;
      resumeSeekPending = false;
      seekLockUntil = now + 200;
      if (globalPlayIntent && isLoadedBool && !nativePlaying) {
        try {
          player.play();
        } catch (_) {}
      }
    }
  }

  // Defer lock-screen sync until player is ready AND initial seek has completed
  // so lock-screen setup never races with cold-start resume seek.
  if (
    isLoadedBool &&
    pendingInitialSeekSec === 0 &&
    targetSeekPosition === null &&
    !lockScreenMetadataSynced
  ) {
    lockScreenMetadataSynced = true;
    syncLockScreenControls(player, globalCurrentTrack);
  }

  const isSeekingInProgress =
    targetSeekPosition !== null ||
    pendingInitialSeekSec > 0 ||
    userScrubbing ||
    now < seekLockUntil;

  // Only report buffering while playback is intended, and suppress transient <450ms blinks on seek.
  const effectiveBuffering = !globalPlayIntent
    ? false
    : targetSeekPosition !== null && now - targetSeekTimestamp < 450
    ? false
    : bufferingBool;

  if (effectiveBuffering) {
    if (bufferingStartedAt === 0) bufferingStartedAt = now;
  } else {
    bufferingStartedAt = 0;
  }

  // Never let nativePlaying=false kill play intent while still loading or seeking
  if (
    isLoadedBool &&
    !bufferingBool &&
    !intentIsFresh &&
    !isSeekingInProgress &&
    globalPlayIntent !== nativePlaying
  ) {
    globalPlayIntent = nativePlaying;
  }

  // Ensure playback starts once ready if intent is active (covers pre-ready play() when safeInitialSec === 0)
  if (
    globalPlayIntent &&
    isLoadedBool &&
    !nativePlaying &&
    !bufferingBool &&
    !userScrubbing &&
    pendingInitialSeekSec === 0 &&
    targetSeekPosition === null &&
    intentIsFresh
  ) {
    try {
      player.play();
    } catch (_) {}
  }

  // Keep showing the seek target until ExoPlayer actually lands near it (or seek times out)
  // so the slider handle never flickers back to 0:00 and forward again.
  let resolvedTime = rawPosSec;
  if (pendingInitialSeekSec > 0) {
    resolvedTime = pendingInitialSeekSec;
  } else if (targetSeekPosition !== null) {
    resolvedTime = targetSeekPosition;
  } else if (userScrubbing) {
    resolvedTime = globalStatus.currentTime;
  }

  // Measured buffer: a local/cached file is fully available; a stream is only
  // available up to the furthest point the player has reached.
  const isFullyLocal = globalStatus.protocol === "local" || Boolean(globalStatus.isCached);
  const knownEndSec = isFullyLocal ? rawDurSec : maxLoadedSec;
  const bufferedAhead = Math.max(0, knownEndSec - resolvedTime);

  if (nativePlaying) {
    persistPlaybackProgress();
  }

  // Schedule background disk caching 4s after smooth playback starts so Continue Reading
  // and subsequent seeks play instantaneously from local disk without competing with startup.
  if (
    nativePlaying &&
    isLoadedBool &&
    !effectiveBuffering &&
    !globalStatus.isCached &&
    globalStatus.protocol === "range-chunk" &&
    backgroundCacheScheduledToken !== loadToken &&
    !backgroundCacheTimer &&
    globalCurrentTrack
  ) {
    backgroundCacheScheduledToken = loadToken;
    const urlToCache = resolveBestStreamUrl(globalCurrentTrack);
    if (urlToCache && urlToCache.startsWith("http")) {
      backgroundCacheTimer = setTimeout(() => {
        backgroundCacheTimer = null;
        if (loadToken !== currentLoadToken || globalCurrentTrackId !== trackId) return;
        void AudioCacheManager.cacheTrackInBackground(trackId, urlToCache).then((ok) => {
          if (ok && loadToken === currentLoadToken && globalCurrentTrackId === trackId) {
            updateGlobalStatus({ isCached: true }, true);
          }
        });
      }, 4000);
    }
  }

  if (
    isLoadedBool &&
    pendingInitialSeekSec === 0 &&
    targetSeekPosition === null &&
    !effectiveBuffering &&
    (!globalPlayIntent || nativePlaying)
  ) {
    stopReadinessWatchdog();
  }

  updateGlobalStatus({
    isLoaded: isLoadedBool,
    playing: globalPlayIntent,
    currentTime: resolvedTime,
    duration: rawDurSec,
    isBuffering: effectiveBuffering,
    isSeeking: pendingInitialSeekSec > 0 || targetSeekPosition !== null,
    playbackRate: globalPlaybackRate,
    bufferedAheadSec:
      effectiveBuffering || !isLoadedBool ? 0 : Math.round(bufferedAhead * 10) / 10,
    error: null,
  });
};

const attachStatusListener = (player: AudioPlayer, trackId: string, loadToken: number) => {
  try {
    globalPlayerSub?.remove();
  } catch (_) {}

  globalPlayerSub = player.addListener("playbackStatusUpdate", (st: ExpoAudioStatus) => {
    handleNativeStatus(player, trackId, loadToken, st);
  });

  // Immediately inspect currentStatus in case local file prepared before listener attached
  try {
    const initialStatus = (player as any).currentStatus as ExpoAudioStatus | undefined;
    if (initialStatus) {
      handleNativeStatus(player, trackId, loadToken, initialStatus);
    }
  } catch (_) {}

  // Lightweight JS watchdog bypasses AudioPlayer.kt's `if (playing)` polling gap
  // while preparing, seeking before play, or recovering from stalled state.
  stopReadinessWatchdog();
  const startedAt = Date.now();
  const isLocal = globalStatus.protocol === "local" || globalStatus.isCached;
  const maxStallMs = isLocal ? 7000 : 22000;

  readinessWatchdogTimer = setInterval(() => {
    if (loadToken !== currentLoadToken || globalPlayer !== player || globalCurrentTrackId !== trackId) {
      stopReadinessWatchdog();
      return;
    }

    try {
      const snap = (player as any).currentStatus as ExpoAudioStatus | undefined;
      if (snap) {
        handleNativeStatus(player, trackId, loadToken, snap);
      }
    } catch (_) {}

    const elapsed = Date.now() - startedAt;
    if (!globalStatus.isLoaded && elapsed > maxStallMs) {
      stopReadinessWatchdog();
      // Self-heal stalled cached file if a remote HTTP stream is available
      if (
        isLocal &&
        globalActiveMediaUrl.startsWith("http") &&
        fallbackRetriedToken !== loadToken &&
        globalCurrentTrack
      ) {
        fallbackRetriedToken = loadToken;
        const resumeAt = targetSeekPosition ?? pendingInitialSeekSec ?? globalStatus.currentTime;
        void AudioCacheManager.evictTrack(trackId).then(() => {
          if (loadToken === currentLoadToken && globalCurrentTrack) {
            destroyActivePlayer(false);
            void playTrackInternal(
              { ...globalCurrentTrack, media: globalActiveMediaUrl } as IChapter,
              resumeAt
            );
          }
        });
        return;
      }
      globalPlayIntent = false;
      pendingInitialSeekSec = 0;
      targetSeekPosition = null;
      const errMsg = isLocal
        ? "Unable to load cached audio. Tap to retry."
        : "Audio stream timed out. Tap to retry.";
      recordCrashlyticsError(new Error(errMsg), `watchdogTimeout:${trackId}`);
      updateGlobalStatus(
        {
          isLoaded: false,
          playing: false,
          isBuffering: false,
          error: errMsg,
        },
        true
      );
    }
  }, 150);
};

const createNativeStreamPlayer = (uri: string): AudioPlayer => {
  try {
    return createAudioPlayer({ uri }, { updateInterval: 250, downloadFirst: false });
  } catch (_) {
    return createAudioPlayer(uri, { updateInterval: 250, downloadFirst: false });
  }
};

const playTrackInternal = async (track: IChapter, initialPositionSec = 0) => {
  if (!track) return;
  const trackId = getTrackId(track);
  const remoteUrl = resolveBestStreamUrl(track);
  const protocol = detectStreamProtocol(remoteUrl);
  const safeInitialSec =
    typeof initialPositionSec === "number" && !isNaN(initialPositionSec) && initialPositionSec > 0
      ? initialPositionSec
      : 0;

  const isStuckBuffering =
    globalStatus.isBuffering && bufferingStartedAt > 0 && Date.now() - bufferingStartedAt > 3000;

  // Already loaded cleanly on our single native player -> resume/seek directly
  if (
    globalPlayer &&
    globalCurrentTrackId === trackId &&
    !globalStatus.error &&
    !isStuckBuffering &&
    (globalActiveMediaUrl === remoteUrl ||
      (protocol === "local" && globalStatus.isCached))
  ) {
    globalPlayIntent = true;
    playIntentLockUntil = Date.now() + 3000;
    const isAtEnd =
      globalStatus.duration > 0 && globalStatus.currentTime >= globalStatus.duration - 0.8;
    updateGlobalStatus({ playing: true, isBuffering: false, error: null }, true);
    if (safeInitialSec > 0) {
      seekToInternal(safeInitialSec);
    } else if (isAtEnd) {
      seekToInternal(0);
    }
    try {
      globalPlayer.play();
    } catch (_) {}
    if (globalStatus.isLoaded) {
      syncLockScreenControls(globalPlayer, globalCurrentTrack);
    }
    return;
  }

  if (backgroundCacheTimer) {
    clearTimeout(backgroundCacheTimer);
    backgroundCacheTimer = null;
  }
  if (seekDebounceTimer) {
    clearTimeout(seekDebounceTimer);
    seekDebounceTimer = null;
  }
  void AudioCacheManager.cancelAllBackgroundDownloads(trackId);

  if (!remoteUrl) {
    destroyActivePlayer(true);
    pendingInitialSeekSec = 0;
    targetSeekPosition = null;
    seekLockUntil = 0;
    console.warn("No audio media URL found for track:", trackId);
    recordCrashlyticsError(new Error("Audio file unavailable"), `playTrack:${trackId}`);
    void trackEvent("audio_error", { chapter_id: trackId, reason: "missing_url" });
    updateGlobalStatus(
      {
        isLoaded: false,
        playing: false,
        isBuffering: false,
        error: "Audio file unavailable",
      },
      true
    );
    return;
  }

  void trackEvent("audio_play", {
    chapter_id: trackId,
    title: String((track as any)?.title || "").slice(0, 80),
  });

  // Strictly release previous native player BEFORE creating the next one (max 1 in RAM)
  destroyActivePlayer(false);

  const loadToken = ++currentLoadToken;
  if (!audioSessionConfigured) {
    await ensureAudioSession();
    if (loadToken !== currentLoadToken) return;
  }

  globalCurrentTrack = track;
  globalCurrentTrackId = trackId;
  maxLoadedSec = 0;
  lastProgressSavedSec = -1;
  lastProgressSavedAt = 0;
  globalDurationFallbackSec = parseAnyDurationToSec(
    (track as any)?.duration || (track as any)?.audioDuration || (track as any)?.total
  );
  globalPlayIntent = true;
  playIntentLockUntil = Date.now() + 5000;

  // Lock initial seek position immediately so early native 0:00 ticks don't overwrite it
  if (safeInitialSec > 0) {
    pendingInitialSeekSec = safeInitialSec;
    targetSeekPosition = safeInitialSec;
    targetSeekTimestamp = Date.now();
    resumeSeekPending = true;
    seekLockUntil = Date.now() + 5000;
  } else {
    pendingInitialSeekSec = 0;
    targetSeekPosition = null;
    targetSeekTimestamp = 0;
    resumeSeekPending = false;
    seekLockUntil = 0;
  }

  updateGlobalStatus(
    {
      isLoaded: false,
      playing: true,
      currentTime: safeInitialSec,
      duration: globalDurationFallbackSec,
      isBuffering: true,
      isSeeking: safeInitialSec > 0,
      playbackRate: globalPlaybackRate,
      volume: globalVolume,
      protocol,
      isCached: protocol === "local",
      error: null,
    },
    true
  );

  // Instant 0ms synchronous download check -> async cache check -> direct stream
  let playbackUri = remoteUrl;
  let isCached = protocol === "local";
  if (protocol !== "local") {
    const syncDl = getSingleDownloadedSync(trackId);
    if (syncDl?.localUri) {
      playbackUri = syncDl.localUri;
      isCached = true;
    } else {
      try {
        const cacheRes = await AudioCacheManager.getCachedTrackUri(trackId, remoteUrl);
        if (cacheRes?.uri) {
          playbackUri = cacheRes.uri;
          isCached = true;
        }
      } catch (_) {}
    }
  }

  if (loadToken !== currentLoadToken) return;

  try {
    const resolvedProtocol = detectStreamProtocol(playbackUri);
    updateGlobalStatus({ isCached, protocol: resolvedProtocol }, false);
    const player = createNativeStreamPlayer(playbackUri);
    globalPlayer = player;
    globalActiveMediaUrl = remoteUrl;
    lockScreenMetadataSynced = false;

    applyRateToPlayer(player, globalPlaybackRate);
    applyVolumeToPlayer(player, globalVolume);
    attachStatusListener(player, trackId, loadToken);

    // If initial seek is 0, request playback immediately; if > 0, handleNativeStatus seeks on STATE_READY first.
    if (safeInitialSec === 0) {
      player.play();
    }
  } catch (err: any) {
    stopReadinessWatchdog();
    globalPlayIntent = false;
    pendingInitialSeekSec = 0;
    targetSeekPosition = null;
    updateGlobalStatus(
      { isBuffering: false, playing: false, error: err?.message || "Playback failed" },
      true
    );
  }
};

const startSeekWatchdog = (player: AudioPlayer, trackId: string, loadToken: number) => {
  if (readinessWatchdogTimer) return;
  readinessWatchdogTimer = setInterval(() => {
    if (loadToken !== currentLoadToken || globalPlayer !== player || globalCurrentTrackId !== trackId) {
      stopReadinessWatchdog();
      return;
    }
    try {
      const snap = (player as any).currentStatus as ExpoAudioStatus | undefined;
      if (snap) {
        handleNativeStatus(player, trackId, loadToken, snap);
      }
    } catch (_) {}

    // Post-load buffering stall recovery: never stay stuck in "Loading" forever.
    if (
      globalPlayIntent &&
      globalStatus.isBuffering &&
      bufferingStartedAt > 0 &&
      Date.now() - bufferingStartedAt > 8500
    ) {
      stopReadinessWatchdog();
      if (stallRetriedToken !== loadToken && globalCurrentTrack) {
        stallRetriedToken = loadToken;
        const resumeAt = targetSeekPosition ?? globalStatus.currentTime ?? 0;
        destroyActivePlayer(false);
        void playTrackInternal(globalCurrentTrack, resumeAt);
      } else {
        globalPlayIntent = false;
        pendingInitialSeekSec = 0;
        targetSeekPosition = null;
        bufferingStartedAt = 0;
        updateGlobalStatus(
          {
            playing: false,
            isBuffering: false,
            isSeeking: false,
            error: "Audio stream stalled. Tap to retry.",
          },
          true
        );
      }
      return;
    }

    if (targetSeekPosition === null && !globalStatus.isBuffering && globalStatus.isLoaded) {
      stopReadinessWatchdog();
    }
  }, 200);
};

const togglePlayInternal = () => {
  if ((!globalPlayer || globalStatus.error) && globalCurrentTrack) {
    void playTrackInternal(globalCurrentTrack, globalStatus.currentTime);
    return;
  }
  if (!globalPlayer) return;
  globalPlayIntent = !globalStatus.playing;
  playIntentLockUntil = Date.now() + (globalPlayIntent ? 2000 : 600);
  const isAtEnd =
    globalPlayIntent &&
    globalStatus.duration > 0 &&
    globalStatus.currentTime >= globalStatus.duration - 0.8;
  if (!globalPlayIntent) {
    bufferingStartedAt = 0;
    updateGlobalStatus({ playing: false, isBuffering: false, error: null }, true);
  } else {
    updateGlobalStatus({ playing: true, error: null }, true);
    startSeekWatchdog(globalPlayer, globalCurrentTrackId, currentLoadToken);
  }
  try {
    if (globalPlayIntent) {
      if (isAtEnd) {
        seekToInternal(0);
      } else {
        globalPlayer.play();
      }
    } else {
      globalPlayer.pause();
    }
  } catch (_) {}
};

const seekToInternal = (seconds: number) => {
  if (typeof seconds !== "number" || isNaN(seconds) || !globalPlayer) return;
  const maxDur = globalStatus.duration > 0 ? globalStatus.duration : Number.MAX_SAFE_INTEGER;
  const clamped = Math.max(0, Math.min(seconds, maxDur));

  // Cancel any competing background download so seek Range requests get full bandwidth.
  void AudioCacheManager.cancelAllBackgroundDownloads();

  const mySeekSeq = ++activeSeekSeq;
  targetSeekPosition = clamped;
  targetSeekTimestamp = Date.now();
  resumeSeekPending = false;
  seekLockUntil = Date.now() + 600;
  playIntentLockUntil = Date.now() + 800;
  if (clamped > maxLoadedSec) maxLoadedSec = clamped;

  const isLocalTrack = Boolean(globalStatus.isCached || globalStatus.protocol === "local");

  // Show the target time at once; local/cached files seek instantaneously without a seeking spinner.
  updateGlobalStatus(
    { currentTime: clamped, isSeeking: !isLocalTrack, isBuffering: false },
    true
  );

  // The seeking state never stays on for more than 1.8s, even if the
  // native player sends no fresh status (paused player, dead stream).
  if (seekFeedbackTimer) clearTimeout(seekFeedbackTimer);
  seekFeedbackTimer = setTimeout(() => {
    seekFeedbackTimer = null;
    if (activeSeekSeq === mySeekSeq && targetSeekPosition !== null) {
      targetSeekPosition = null;
      seekLockUntil = 0;
    }
    if (globalStatus.isSeeking || (!globalPlayIntent && globalStatus.isBuffering)) {
      updateGlobalStatus(
        { isSeeking: false, ...(!globalPlayIntent ? { isBuffering: false } : {}) },
        true
      );
    }
  }, isLocalTrack ? 600 : 1800);

  // If player is still preparing, queue seek for STATE_READY instead of firing premature native seek
  if (!globalStatus.isLoaded || pendingInitialSeekSec > 0) {
    pendingInitialSeekSec = clamped;
    return;
  }

  const seekToken = currentLoadToken;
  const targetPlayer = globalPlayer;
  const targetTrackId = globalCurrentTrackId;

  const executeNativeSeek = () => {
    if (seekToken !== currentLoadToken || mySeekSeq !== activeSeekSeq || globalPlayer !== targetPlayer) {
      return;
    }
    void Promise.resolve((targetPlayer as any).seekTo(clamped))
      .then(() => {
        if (
          seekToken === currentLoadToken &&
          mySeekSeq === activeSeekSeq &&
          globalPlayer === targetPlayer &&
          globalPlayIntent
        ) {
          targetPlayer.play();
        }
      })
      .catch(() => {});
  };

  if (isLocalTrack) {
    if (seekDebounceTimer) {
      clearTimeout(seekDebounceTimer);
      seekDebounceTimer = null;
    }
    executeNativeSeek();
    return;
  }

  startSeekWatchdog(targetPlayer, targetTrackId, seekToken);

  // Coalesce rapid aggressive seeks (e.g. burst +15s taps) into one native Range request.
  if (seekDebounceTimer) {
    clearTimeout(seekDebounceTimer);
  }
  seekDebounceTimer = setTimeout(() => {
    seekDebounceTimer = null;
    executeNativeSeek();
  }, 45);
};

const setPlaybackRateInternal = (rate: number) => {
  globalPlaybackRate = rate;
  if (globalPlayer) applyRateToPlayer(globalPlayer, rate);
  updateGlobalStatus({ playbackRate: rate }, true);
};

export const setVolumeDirect = (vol: number): number => {
  globalVolume = Math.max(0, Math.min(1, vol));
  notifyVolumeListeners(globalVolume);
  if (globalPlayer) applyVolumeToPlayer(globalPlayer, globalVolume);
  return globalVolume;
};

export const getVolumeDirect = (): number => globalVolume;

export const flushVolumeDirect = (): void => {
  if (globalPlayer) applyVolumeToPlayer(globalPlayer, globalVolume);
};

const removeAllTracksInternal = () => {
  // The X button and a swipe-down close both land here. Save before the state is cleared.
  persistPlaybackProgress(true);
  if (seekFeedbackTimer) {
    clearTimeout(seekFeedbackTimer);
    seekFeedbackTimer = null;
  }
  currentLoadToken++;
  pendingInitialSeekSec = 0;
  targetSeekPosition = null;
  targetSeekTimestamp = 0;
  seekLockUntil = 0;
  playIntentLockUntil = 0;
  resumeSeekPending = false;
  if (seekDebounceTimer) {
    clearTimeout(seekDebounceTimer);
    seekDebounceTimer = null;
  }
  if (backgroundCacheTimer) {
    clearTimeout(backgroundCacheTimer);
    backgroundCacheTimer = null;
  }
  void AudioCacheManager.cancelAllBackgroundDownloads();
  globalPlayIntent = false;
  destroyActivePlayer(true);
  globalCurrentTrack = null;
  globalCurrentTrackId = "";
  globalDurationFallbackSec = 0;

  updateGlobalStatus(
    {
      isLoaded: false,
      playing: false,
      currentTime: 0,
      duration: 0,
      isBuffering: false,
      isSeeking: false,
      isCached: false,
      error: null,
    },
    true
  );
  maxLoadedSec = 0;
};

export const updateCurrentTrackMetadata = (track: Partial<IChapter>) => {
  if (!globalCurrentTrack) return;
  const curId = globalCurrentTrackId;
  const newId = getTrackId(track as IChapter);
  if (!newId || !curId || curId === newId) {
    const prevMeta = buildLockScreenMetadata(globalCurrentTrack);
    globalCurrentTrack = { ...globalCurrentTrack, ...track };
    const nextMeta = buildLockScreenMetadata(globalCurrentTrack);
    const metaChanged =
      prevMeta?.title !== nextMeta?.title ||
      prevMeta?.artist !== nextMeta?.artist ||
      prevMeta?.albumTitle !== nextMeta?.albumTitle ||
      prevMeta?.artworkUrl !== nextMeta?.artworkUrl;
    // Only push native lock-screen metadata update if player is already ready/synced and
    // display metadata actually changed (avoids needless replaceMediaItem mid-load).
    if (lockScreenMetadataSynced && metaChanged) {
      refreshLockScreenMetadata(globalCurrentTrack);
    }
    emitSnapshot();
  }
};

// ==========================================
// GRANULAR SELECTOR HOOKS (ZERO RE-RENDER STORM)
// ==========================================
export function useAudioSelector<T>(selector: (snap: AudioStoreSnapshot) => T): T {
  return useSyncExternalStore(
    subscribeToStore,
    () => selector(getStoreSnapshot()),
    () => selector(getStoreSnapshot())
  );
}

export const useAudioIsPlaying = (trackId?: string): boolean =>
  useAudioSelector((s) =>
    trackId ? s.currentTrackId === trackId && Boolean(s.status.playing) : Boolean(s.status.playing)
  );

export const useAudioIsBuffering = (trackId?: string): boolean =>
  useAudioSelector((s) =>
    trackId
      ? s.currentTrackId === trackId && Boolean(s.status.isBuffering)
      : Boolean(s.status.isBuffering)
  );

export const useAudioIsLoaded = (trackId?: string): boolean =>
  useAudioSelector((s) =>
    trackId ? s.currentTrackId === trackId && Boolean(s.status.isLoaded) : Boolean(s.status.isLoaded)
  );

export const useAudioIsSeeking = (trackId?: string): boolean =>
  useAudioSelector((s) =>
    trackId
      ? s.currentTrackId === trackId && Boolean(s.status.isSeeking)
      : Boolean(s.status.isSeeking)
  );

export const useAudioBufferedAheadSec = (trackId?: string): number =>
  useAudioSelector((s) =>
    trackId
      ? s.currentTrackId === trackId
        ? s.status.bufferedAheadSec || 0
        : 0
      : s.status.bufferedAheadSec || 0
  );

export const useAudioPlaybackRate = (): number =>
  useAudioSelector((s) => s.status.playbackRate || 1.0);

export const useAudioDuration = (trackId?: string): number =>
  useAudioSelector((s) =>
    trackId ? (s.currentTrackId === trackId ? s.status.duration || 0 : 0) : s.status.duration || 0
  );

export const useAudioCurrentTrack = (): IChapter | null =>
  useAudioSelector((s) => s.currentTrack);

export const useAudioCurrentTrackId = (): string =>
  useAudioSelector((s) => s.currentTrackId);

export const useAudioError = (trackId?: string): string | null =>
  useAudioSelector((s) =>
    trackId
      ? s.currentTrackId === trackId
        ? s.status.error || null
        : null
      : s.status.error || null
  );

export const useGlobalAudioActions = () => {
  const playTrack = useCallback((t: IChapter, sec?: number) => playTrackInternal(t, sec), []);
  const togglePlay = useCallback(() => togglePlayInternal(), []);
  const pause = useCallback(() => {
    globalPlayIntent = false;
    playIntentLockUntil = Date.now() + 600;
    globalPlayer?.pause();
    // Save at once: a paused user often leaves the app right after this.
    persistPlaybackProgress(true);
    updateGlobalStatus({ playing: false, isBuffering: false }, true);
  }, []);
  const seekTo = useCallback((sec: number) => seekToInternal(sec), []);
  const setPlaybackRate = useCallback((rate: number) => setPlaybackRateInternal(rate), []);
  const setVolume = useCallback((vol: number) => setVolumeDirect(vol), []);
  const removeAllTracks = useCallback(() => removeAllTracksInternal(), []);
  const preloadTrack = useCallback(
    (track: IChapter) =>
      AudioCacheManager.warmTrackMetadata(getTrackId(track), resolveBestStreamUrl(track)),
    []
  );
  const updateTrackMetadata = useCallback(
    (track: Partial<IChapter>) => updateCurrentTrackMetadata(track),
    []
  );
  const retryCurrentTrack = useCallback(() => {
    if (!globalCurrentTrack) return;
    const resumeAt = globalStatus.currentTime || 0;
    destroyActivePlayer(false);
    void playTrackInternal(globalCurrentTrack, resumeAt);
  }, []);

  return useMemo(
    () => ({
      playTrack,
      togglePlay,
      pause,
      seekTo,
      setPlaybackRate,
      setVolume,
      removeAllTracks,
      preloadTrack,
      updateTrackMetadata,
      retryCurrentTrack,
    }),
    [
      playTrack,
      togglePlay,
      pause,
      seekTo,
      setPlaybackRate,
      setVolume,
      removeAllTracks,
      preloadTrack,
      updateTrackMetadata,
      retryCurrentTrack,
    ]
  );
};

// Backward-compatible hook (for MiniPlayer or any unmigrated screen)
export const useGlobalAudio = () => {
  const snap = useSyncExternalStore(subscribeToStore, getStoreSnapshot, getStoreSnapshot);
  const actions = useGlobalAudioActions();
  return {
    player: globalPlayer,
    status: snap.status,
    currentTrack: snap.currentTrack,
    ...actions,
  };
};

export default useGlobalAudio;