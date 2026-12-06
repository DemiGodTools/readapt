import { useCallback, useMemo, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import {
  createAudioPlayer,
  setAudioModeAsync,
  AudioPlayer,
  AudioStatus as ExpoAudioStatus,
} from "expo-audio";
import { AudioCacheManager } from "./AudioCacheManager";
import { IChapter } from "../types/Chapter";
import { WEB_PORTAL_BASE } from "../lib/api";
import { trackEvent, recordCrashlyticsError } from "../lib/analytics";

export type StreamProtocol = "hls" | "dash" | "range-chunk" | "local";

export interface AudioStatus {
  isLoaded: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  isBuffering: boolean;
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

const FORWARD_BUFFER_HORIZON_SEC = 120;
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
let userScrubbing = false;
let pendingInitialSeekSec = 0;
let targetSeekPosition: number | null = null;
let targetSeekTimestamp = 0;

let lockScreenTrackId = "";
let lockScreenOwnerPlayer: AudioPlayer | null = null;
let playIntentLockUntil = 0;
let backgroundCacheTimer: ReturnType<typeof setTimeout> | null = null;

let globalStatus: AudioStatus = {
  isLoaded: false,
  playing: false,
  currentTime: 0,
  duration: 0,
  isBuffering: false,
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
    seekLockUntil = Date.now() + 2500;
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
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: "doNotMix",
      interruptionModeAndroid: "doNotMix",
    } as any);
  } catch (_) {}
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
    prev.playbackRate !== globalStatus.playbackRate ||
    prev.duration !== globalStatus.duration ||
    prev.error !== globalStatus.error;

  if (forceNotify || discreteChanged) {
    emitSnapshot();
  }
};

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

const destroyActivePlayer = (clearLockScreen = false) => {
  try {
    globalPlayerSub?.remove();
  } catch (_) {}
  globalPlayerSub = null;

  const oldPlayer = globalPlayer;
  globalPlayer = null;
  globalActiveMediaUrl = "";
  lockScreenMetadataSynced = false;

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

const attachStatusListener = (player: AudioPlayer, trackId: string) => {
  try {
    globalPlayerSub?.remove();
  } catch (_) {}

  globalPlayerSub = player.addListener("playbackStatusUpdate", (st: ExpoAudioStatus) => {
    if (!st || globalCurrentTrackId !== trackId || globalPlayer !== player) return;

    const isLoadedBool = Boolean(st.isLoaded);
    const nativePlaying = Boolean(st.playing);
    const bufferingBool = Boolean(st.isBuffering);
    const now = Date.now();

    const rawPosSec =
      typeof st.currentTime === "number" && !isNaN(st.currentTime) ? st.currentTime : 0;
    const rawDurSec =
      typeof st.duration === "number" && !isNaN(st.duration) && st.duration > 0
        ? st.duration
        : globalDurationFallbackSec;

    if (isLoadedBool && !lockScreenMetadataSynced) {
      lockScreenMetadataSynced = true;
      syncLockScreenControls(player, globalCurrentTrack);
    }

// Once native playback actually starts, release the lock immediately so OS/headset/call pauses win
    if (isLoadedBool && nativePlaying && playIntentLockUntil > 0) {
      playIntentLockUntil = 0;
    }
    const intentIsFresh = now < playIntentLockUntil;

    if (st.didJustFinish) {
      globalPlayIntent = false;
      void trackEvent("audio_complete", {
        chapter_id: trackId,
        duration_sec: Math.round(rawDurSec || 0),
      });
      // Cache completed range-chunk tracks *after* playback finishes so replays are instant
      // without competing with active cellular streaming bandwidth.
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
      const errMsg = typeof nativeErr === "string" ? nativeErr : nativeErr?.message || "Playback error";
      globalPlayIntent = false;
      recordCrashlyticsError(new Error(errMsg), `playbackStatus:${trackId}`);
      updateGlobalStatus(
        {
          playing: false,
          isBuffering: false,
          error: errMsg,
        },
        true
      );
      return;
    }

    // Seek to initial resume position BEFORE starting playback to eliminate 0:00 audio blip
    if (isLoadedBool && pendingInitialSeekSec > 0) {
      const seekTarget = pendingInitialSeekSec;
      pendingInitialSeekSec = 0;
      targetSeekPosition = seekTarget;
      targetSeekTimestamp = now;
      seekLockUntil = now + 2500;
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
      if ((timeDiff < 1.0 && elapsedSinceSeek > 120) || elapsedSinceSeek > 3500) {
        targetSeekPosition = null;
        seekLockUntil = now + 400;
        if (globalPlayIntent && isLoadedBool && !nativePlaying) {
          try {
            player.play();
          } catch (_) {}
        }
      }
    }

    const isSeekingInProgress =
      targetSeekPosition !== null || userScrubbing || now < seekLockUntil;

    // Suppress transient <450ms buffering blinks during rapid seeks (Spotify/YT Music feel)
    const effectiveBuffering =
      targetSeekPosition !== null && now - targetSeekTimestamp < 450
        ? false
        : bufferingBool;

    if (
      isLoadedBool &&
      !bufferingBool &&
      !intentIsFresh &&
      !isSeekingInProgress &&
      globalPlayIntent !== nativePlaying
    ) {
      globalPlayIntent = nativePlaying;
    }

    // Only auto-resume after a seek completes — never override OS audio-focus interruptions
    if (
      globalPlayIntent &&
      isLoadedBool &&
      !nativePlaying &&
      !bufferingBool &&
      !userScrubbing &&
      targetSeekPosition !== null
    ) {
      try {
        player.play();
      } catch (_) {}
    }

    let resolvedTime = rawPosSec;
    if (targetSeekPosition !== null) {
      resolvedTime = targetSeekPosition;
    } else if (now < seekLockUntil || userScrubbing) {
      resolvedTime = globalStatus.currentTime;
    }

    updateGlobalStatus({
      isLoaded: isLoadedBool,
      playing: globalPlayIntent,
      currentTime: resolvedTime,
      duration: rawDurSec,
      isBuffering: effectiveBuffering,
      playbackRate: globalPlaybackRate,
      bufferedAheadSec: effectiveBuffering ? 0 : FORWARD_BUFFER_HORIZON_SEC,
      error: null,
    });
  });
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

  // Already loaded on our single native player with same URL -> resume/seek directly
  if (
    globalPlayer &&
    globalCurrentTrackId === trackId &&
    globalActiveMediaUrl === remoteUrl
  ) {
    globalPlayIntent = true;
    playIntentLockUntil = Date.now() + 2000;
    updateGlobalStatus({ playing: true }, true);
    if (initialPositionSec > 0) void seekToInternal(initialPositionSec);
    try {
      globalPlayer.play();
    } catch (_) {}
    syncLockScreenControls(globalPlayer, globalCurrentTrack);
    return;
  }

  if (backgroundCacheTimer) {
    clearTimeout(backgroundCacheTimer);
    backgroundCacheTimer = null;
  }
  void AudioCacheManager.cancelAllBackgroundDownloads(trackId);

  if (!remoteUrl) {
    destroyActivePlayer(true);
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
  void ensureAudioSession();

  globalCurrentTrack = track;
  globalCurrentTrackId = trackId;
  globalDurationFallbackSec = parseAnyDurationToSec(
    (track as any)?.duration || (track as any)?.audioDuration
  );
  globalPlayIntent = true;
  playIntentLockUntil = Date.now() + 2000;

  updateGlobalStatus(
    {
      isLoaded: false,
      playing: true,
      currentTime: initialPositionSec,
      duration: globalDurationFallbackSec,
      isBuffering: true,
      playbackRate: globalPlaybackRate,
      volume: globalVolume,
      protocol,
      error: null,
    },
    true
  );

  // Instant cache check -> fallback to direct stream
  let playbackUri = remoteUrl;
  let isCached = false;
  try {
    const cacheRes = await AudioCacheManager.getCachedTrackUri(trackId, remoteUrl);
    if (cacheRes?.uri) {
      playbackUri = cacheRes.uri;
      isCached = true;
    }
  } catch (_) {}

  if (loadToken !== currentLoadToken) return;

  try {
    const player = createNativeStreamPlayer(playbackUri);
    globalPlayer = player;
    globalActiveMediaUrl = remoteUrl;
    lockScreenMetadataSynced = false;

    applyRateToPlayer(player, globalPlaybackRate);
    applyVolumeToPlayer(player, globalVolume);
    attachStatusListener(player, trackId);

    if (initialPositionSec > 0) {
      // Wait for isLoadedBool in attachStatusListener to seek first, then play() (zero 0:00 blip)
      pendingInitialSeekSec = initialPositionSec;
    } else {
      pendingInitialSeekSec = 0;
      player.play();
    }
    syncLockScreenControls(player, track);
    updateGlobalStatus({ isCached }, true);
  } catch (err: any) {
    globalPlayIntent = false;
    updateGlobalStatus(
      { isBuffering: false, playing: false, error: err?.message },
      true
    );
  }
};

const togglePlayInternal = () => {
  if (!globalPlayer && globalCurrentTrack) {
    void playTrackInternal(globalCurrentTrack, globalStatus.currentTime);
    return;
  }
  if (!globalPlayer) return;
  globalPlayIntent = !globalStatus.playing;
  playIntentLockUntil = Date.now() + (globalPlayIntent ? 2000 : 600);
  updateGlobalStatus({ playing: globalPlayIntent }, true);
  try {
    if (globalPlayIntent) globalPlayer.play();
    else globalPlayer.pause();
  } catch (_) {}
};

const seekToInternal = (seconds: number) => {
  if (typeof seconds !== "number" || isNaN(seconds) || !globalPlayer) return;
  const maxDur = globalStatus.duration > 0 ? globalStatus.duration : Number.MAX_SAFE_INTEGER;
  const clamped = Math.max(0, Math.min(seconds, maxDur));

  const mySeekSeq = ++activeSeekSeq;
  targetSeekPosition = clamped;
  targetSeekTimestamp = Date.now();
  seekLockUntil = Date.now() + 2500;
  playIntentLockUntil = Date.now() + 1000;

  // Update time immediately without flashing a buffering spinner on every tap/seek
  updateGlobalStatus({ currentTime: clamped }, true);

  const seekToken = currentLoadToken;
  if (seekDebounceTimer) clearTimeout(seekDebounceTimer);
  seekDebounceTimer = setTimeout(async () => {
    try {
      if (seekToken !== currentLoadToken || mySeekSeq !== activeSeekSeq || !globalPlayer) return;
      const targetPlayer = globalPlayer;
      await (targetPlayer as any).seekTo(clamped);
      if (
        seekToken === currentLoadToken &&
        mySeekSeq === activeSeekSeq &&
        globalPlayer === targetPlayer &&
        globalPlayIntent
      ) {
        targetPlayer.play();
      }
    } catch (_) {}
  }, 30);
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
  currentLoadToken++;
  pendingInitialSeekSec = 0;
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
    },
    true
  );
};

export const updateCurrentTrackMetadata = (track: Partial<IChapter>) => {
  if (!globalCurrentTrack) return;
  const curId = globalCurrentTrackId;
  const newId = getTrackId(track as IChapter);
  if (!newId || !curId || curId === newId) {
    globalCurrentTrack = { ...globalCurrentTrack, ...track };
    refreshLockScreenMetadata(globalCurrentTrack);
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
    updateGlobalStatus({ playing: false }, true);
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