import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { FlatList } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { IChapter } from "../../types/Chapter";
import { subscribeToPlaybackTime, getCurrentPlaybackRate } from "../useGlobalAudio";
import { triggerTactileHaptic } from "../../components/props/SmoothAudioSlider";

export type LyricLine = { time: number; text: string };

const MAX_LYRICS_CACHE_ENTRIES = 30;
const LYRICS_DISK_PREFIX = "@lyrics_cache_v1_";
const LYRICS_FETCH_TIMEOUT_MS = 10_000;
const LYRICS_RETRY_DELAYS_MS = [600, 1500];
const parsedLyricsCache = new Map<string, LyricLine[]>();
const inflightLyricsFetches = new Map<string, Promise<LyricLine[]>>();

const makeDiskKey = (bookId: string, urlOrKey: string): string => {
  if (bookId) return `${LYRICS_DISK_PREFIX}${bookId}`;
  let hash = 0;
  for (let i = 0; i < urlOrKey.length; i += 1) {
    hash = (hash * 31 + urlOrKey.charCodeAt(i)) >>> 0;
  }
  return `${LYRICS_DISK_PREFIX}u_${hash.toString(36)}`;
};

const readDiskLyrics = async (diskKey: string): Promise<LyricLine[] | null> => {
  try {
    const raw = await AsyncStorage.getItem(diskKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
};

const writeDiskLyrics = (diskKey: string, lines: LyricLine[]) => {
  if (!Array.isArray(lines) || lines.length === 0) return;
  AsyncStorage.setItem(diskKey, JSON.stringify(lines)).catch(() => {});
};

const fetchLyricsWithRetry = async (
  url: string,
  signal?: AbortSignal
): Promise<LyricLine[]> => {
  const existing = inflightLyricsFetches.get(url);
  if (existing) return existing;

  const task = (async (): Promise<LyricLine[]> => {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= LYRICS_RETRY_DELAYS_MS.length; attempt += 1) {
      if (signal?.aborted) {
        throw new Error("aborted");
      }
      const attemptController = new AbortController();
      const onParentAbort = () => attemptController.abort();
      signal?.addEventListener("abort", onParentAbort);
      const timer = setTimeout(() => attemptController.abort(), LYRICS_FETCH_TIMEOUT_MS);

      try {
        const res = await fetch(url, { signal: attemptController.signal });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const text = await res.text();
        if (attemptController.signal.aborted) {
          throw new Error("aborted");
        }
        const parsed = parseLyrics(text);
        return parsed;
      } catch (err) {
        lastErr = err;
        if (signal?.aborted) throw err;
        const delay = LYRICS_RETRY_DELAYS_MS[attempt];
        if (delay !== undefined) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onParentAbort);
      }
    }
    throw lastErr || new Error("Failed to fetch lyrics");
  })().finally(() => {
    inflightLyricsFetches.delete(url);
  });

  inflightLyricsFetches.set(url, task);
  return task;
};

/**
 * Prefetches remote lyrics into RAM + disk cache before the user flips to Lyrics,
 * so opening the lyrics card is instant on both first and repeat opens.
 */
export const prefetchAudioLyrics = async (book?: IChapter | null): Promise<void> => {
  const raw = extractRawLyricsField(book || null);
  if (typeof raw !== "string") return;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) return;

  const bookId = String((book as any)?._id || "");
  if (getCachedLyrics(trimmed)) return;

  const diskKey = makeDiskKey(bookId, trimmed);
  const diskHit = await readDiskLyrics(diskKey);
  if (diskHit) {
    setCachedLyrics(trimmed, diskHit);
    return;
  }

  try {
    const parsed = await fetchLyricsWithRetry(trimmed);
    if (parsed.length > 0) {
      setCachedLyrics(trimmed, parsed);
      writeDiskLyrics(diskKey, parsed);
    }
  } catch {
    // Best-effort prefetch; UI hook handles retries cleanly if opened
  }
};

const getCachedLyrics = (key: string): LyricLine[] | undefined => {
  const hit = parsedLyricsCache.get(key);
  if (hit) {
    parsedLyricsCache.delete(key);
    parsedLyricsCache.set(key, hit);
  }
  return hit;
};

const setCachedLyrics = (key: string, lines: LyricLine[]) => {
  if (parsedLyricsCache.has(key)) {
    parsedLyricsCache.delete(key);
  } else if (parsedLyricsCache.size >= MAX_LYRICS_CACHE_ENTRIES) {
    const oldestKey = parsedLyricsCache.keys().next().value;
    if (oldestKey) parsedLyricsCache.delete(oldestKey);
  }
  parsedLyricsCache.set(key, lines);
};

const parseLyricTimestamp = (ts: string): number => {
  if (!ts) return -1;
  const clean = ts.trim().replace(/^\[|\]$/g, "");
  if (!clean.includes(":")) return -1;
  const parts = clean.split(":").map((p) => parseFloat(p.replace(",", ".")) || 0);
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return -1;
};

export const parseLyrics = (raw?: string | any): LyricLine[] => {
  if (!raw) return [];

  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        let time = -1;
        if (typeof item.time === "number") time = item.time;
        else if (typeof item.start === "number") time = item.start;
        else if (typeof item.cut === "string") time = parseLyricTimestamp(item.cut);
        else if (typeof item.timestamp === "string") time = parseLyricTimestamp(item.timestamp);
        const text = (item.text || item.title || item.line || "").trim();
        if (!text) return null;
        return { time, text };
      })
      .filter((x): x is LyricLine => x !== null)
      .sort((a, b) => (a.time >= 0 && b.time >= 0 ? a.time - b.time : 0));
  }

  if (typeof raw !== "string") return [];

  const trimmed = raw.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parseLyrics(parsed);
      }
    } catch (_) {}
  }

  const rawLines = trimmed.split(/\r?\n/);
  const timedLines: LyricLine[] = [];
  const untimedLines: string[] = [];

  // 1. WebVTT / SRT Parser (supports multi-line cues)
  const isVttOrSrt = rawLines
    .slice(0, 12)
    .some((l) => l.toUpperCase().includes("WEBVTT") || /-->/.test(l));

  if (isVttOrSrt) {
    let currentStart = -1;
    let cueBuffer: string[] = [];

    const flushCue = () => {
      if (currentStart >= 0 && cueBuffer.length > 0) {
        const text = cueBuffer.join(" ").replace(/<[^>]+>/g, "").trim();
        if (text) timedLines.push({ time: currentStart, text });
      }
      currentStart = -1;
      cueBuffer = [];
    };

    for (const rawLine of rawLines) {
      const line = rawLine.trim();
      if (!line) {
        flushCue();
        continue;
      }
      if (/^WEBVTT/i.test(line) || /^NOTE/i.test(line)) continue;
      if (/^\d+$/.test(line) && currentStart === -1) continue;

      const arrowMatch = line.match(/((?:\d{1,2}:)?\d{2}:\d{2}(?:[.,]\d+)?)\s*-->/);
      if (arrowMatch) {
        flushCue();
        currentStart = parseLyricTimestamp(arrowMatch[1]);
        continue;
      }
      if (currentStart >= 0) {
        cueBuffer.push(line);
      }
    }
    flushCue();

    if (timedLines.length > 0) {
      return timedLines.sort((a, b) => a.time - b.time);
    }
  }

  // 2. Standard LRC & unbracketed timestamps
  const lrcHeaderRegex = /^(?:\[(?:\d{1,2}:)?\d{2}:\d{2}(?:[.,]\d+)?\])+/;
  const tagRegex = /^\[([a-zA-Z]+):.*\]$/;

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line || tagRegex.test(line)) continue;

    const headerMatch = line.match(lrcHeaderRegex);
    if (headerMatch) {
      const fullHeader = headerMatch[0];
      const text = line.slice(fullHeader.length).replace(/^[-–—:\s]+/, "").trim();
      if (!text) continue;

      const singleTagRegex = /\[((?:\d{1,2}:)?\d{2}:\d{2}(?:[.,]\d+)?)\]/g;
      let m;
      while ((m = singleTagRegex.exec(fullHeader)) !== null) {
        const time = parseLyricTimestamp(m[1]);
        if (time >= 0) {
          timedLines.push({ time, text });
        }
      }
      continue;
    }

    const noBracketMatch = line.match(/^((?:\d{1,2}:)?\d{2}:\d{2}(?:[.,]\d+)?)\s*[-–—:]\s*(.*)$/);
    if (noBracketMatch) {
      const time = parseLyricTimestamp(noBracketMatch[1]);
      const text = noBracketMatch[2].trim();
      if (time >= 0 && text) {
        timedLines.push({ time, text });
        continue;
      }
    }

    untimedLines.push(line);
  }

  if (timedLines.length > 0) {
    return timedLines.sort((a, b) => a.time - b.time);
  }

  return untimedLines.map((text) => ({ time: -1, text }));
};

export const findActiveLyricIndex = (
  lines: LyricLine[],
  currentSec: number,
  hintIdx = -1,
  playbackRate?: number
): number => {
  const n = lines.length;
  if (n === 0) return -1;

  // Scale lead offset dynamically with playback rate so highlights stay crisp at 0.5x–2.0x
  const rate =
    typeof playbackRate === "number" && Number.isFinite(playbackRate)
      ? playbackRate
      : getCurrentPlaybackRate();
  const leadOffset = 0.15 * Math.min(Math.max(rate || 1, 0.75), 1.6);
  const target = currentSec + leadOffset;

  // Fast-path check around hint index
  if (hintIdx >= 0 && hintIdx < n && lines[hintIdx].time >= 0 && lines[hintIdx].time <= target) {
    let nextTimed = hintIdx + 1;
    while (nextTimed < n && lines[nextTimed].time < 0) nextTimed += 1;
    if (nextTimed >= n || lines[nextTimed].time > target) {
      return hintIdx;
    }
    let afterNextTimed = nextTimed + 1;
    while (afterNextTimed < n && lines[afterNextTimed].time < 0) afterNextTimed += 1;
    if (lines[nextTimed].time <= target && (afterNextTimed >= n || lines[afterNextTimed].time > target)) {
      return nextTimed;
    }
  }

  // Filter/separate timed lines before binary search so interleaved untimed (`time === -1`)
  // entries never cause valid timed lines after them to be skipped.
  const timedIndices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (lines[i].time >= 0) {
      timedIndices.push(i);
    }
  }
  const m = timedIndices.length;
  if (m === 0) return -1;

  let lo = 0;
  let hi = m - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const origIdx = timedIndices[mid];
    if (lines[origIdx].time <= target) {
      best = origIdx;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
};

const extractRawLyricsField = (book: IChapter | null): any => {
  if (!book) return null;
  return (
    book.lyrics ||
    book.transcript ||
    (book as any).transcription ||
    (book as any).transcriptions ||
    (book as any).subtitles ||
    (book as any).lrc ||
    null
  );
};

export function useAudioLyrics({
  book,
  isCurrentBookTrack,
  showLyrics,
  enabled,
  seekTo,
  currentTimeRef,
}: {
  book: IChapter | null;
  isCurrentBookTrack: boolean;
  showLyrics: boolean;
  enabled: boolean;
  seekTo: (sec: number) => void;
  currentTimeRef: React.MutableRefObject<number>;
}) {
  const bookId = String((book as any)?._id || "");
  const rawLyricsField = extractRawLyricsField(book);

  const [transcriptions, setTranscriptions] = useState<LyricLine[]>([]);
  const [isLyricsLoading, setIsLyricsLoading] = useState(false);
  const [lyricsError, setLyricsError] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [activeTranscriptionIndex, setActiveTranscriptionIndex] = useState(-1);
  const [isDetached, setIsDetached] = useState(false);

  const isDetachedRef = useRef(false);
  const isUserScrollingRef = useRef(false);
  const lyricsListRef = useRef<FlatList<LyricLine>>(null);
  const activeLineRef = useRef(-1);

  const setDetachedState = useCallback((val: boolean) => {
    isDetachedRef.current = val;
    setIsDetached(val);
  }, []);

  const retryLyrics = useCallback(() => {
    setLyricsError(false);
    setRetryNonce((n) => n + 1);
  }, []);

  // Reset active pointers cleanly on chapter switch
  useEffect(() => {
    activeLineRef.current = -1;
    setActiveTranscriptionIndex(-1);
    setLyricsError(false);
    setDetachedState(false);
    isUserScrollingRef.current = false;
  }, [bookId, setDetachedState]);

  // Lazy load + RAM/disk LRU cache + timeout/retry + AbortController
  useEffect(() => {
    if (!enabled) return;

    if (!rawLyricsField) {
      setTranscriptions([]);
      setIsLyricsLoading(false);
      setLyricsError(false);
      return;
    }

    if (typeof rawLyricsField === "string") {
      const trimmed = rawLyricsField.trim();
      const isRemoteUrl = trimmed.startsWith("http://") || trimmed.startsWith("https://");

      if (isRemoteUrl) {
        const cached = retryNonce === 0 ? getCachedLyrics(trimmed) : undefined;
        if (cached) {
          setTranscriptions(cached);
          setIsLyricsLoading(false);
          setLyricsError(false);
          return;
        }

        const diskKey = makeDiskKey(bookId, trimmed);
        const controller = new AbortController();
        let active = true;
        setIsLyricsLoading(true);
        setLyricsError(false);

        const loadRemote = async () => {
          if (retryNonce === 0) {
            const diskHit = await readDiskLyrics(diskKey);
            if (!active || controller.signal.aborted) return;
            if (diskHit) {
              setCachedLyrics(trimmed, diskHit);
              setTranscriptions(diskHit);
              setIsLyricsLoading(false);
              setLyricsError(false);
              return;
            }
          }

          try {
            const parsed = await fetchLyricsWithRetry(trimmed, controller.signal);
            if (!active || controller.signal.aborted) return;
            if (parsed.length > 0) {
              setCachedLyrics(trimmed, parsed);
              writeDiskLyrics(diskKey, parsed);
            }
            setTranscriptions(parsed);
            setLyricsError(false);
          } catch (err: any) {
            if (!active || controller.signal.aborted) return;
            console.warn("Failed to fetch remote lyrics:", err?.message || err);
            setTranscriptions([]);
            setLyricsError(true);
          } finally {
            if (active && !controller.signal.aborted) {
              setIsLyricsLoading(false);
            }
          }
        };

        void loadRemote();

        return () => {
          active = false;
          controller.abort();
        };
      }

      const inlineCacheKey = bookId ? `inline:${bookId}:${trimmed.length}` : "";
      if (inlineCacheKey) {
        const cached = getCachedLyrics(inlineCacheKey);
        if (cached) {
          setTranscriptions(cached);
          setIsLyricsLoading(false);
          setLyricsError(false);
          return;
        }
      }
      const parsed = parseLyrics(trimmed);
      if (inlineCacheKey) setCachedLyrics(inlineCacheKey, parsed);
      setTranscriptions(parsed);
      setIsLyricsLoading(false);
      setLyricsError(false);
      return;
    }

    const parsed = parseLyrics(rawLyricsField);
    setTranscriptions(parsed);
    setIsLyricsLoading(false);
    setLyricsError(false);
  }, [enabled, bookId, rawLyricsField, retryNonce]);

  const hasTimedLyrics = useMemo(
    () => transcriptions.some((line) => line.time >= 0),
    [transcriptions]
  );

  const lastLiveTimeRef = useRef(0);

  const scrollToLineCenter = useCallback((idx: number, animated = true) => {
    if (idx < 0 || !lyricsListRef.current) return;
    try {
      lyricsListRef.current.scrollToIndex({
        index: idx,
        animated,
        viewPosition: 0.45,
      });
    } catch (_) {}
  }, []);

  const handleSelectLyricLine = useCallback(
    (time: number, idx: number) => {
      if (time < 0) return;
      triggerTactileHaptic("selection");
      seekTo(time);
      setDetachedState(false);
      isUserScrollingRef.current = false;
      activeLineRef.current = idx;
      setActiveTranscriptionIndex(idx);
      scrollToLineCenter(idx, true);
    },
    [seekTo, setDetachedState, scrollToLineCenter]
  );

  const reSyncLyrics = useCallback(() => {
    if (!hasTimedLyrics) return;
    triggerTactileHaptic("light");
    setDetachedState(false);
    isUserScrollingRef.current = false;
    const current = currentTimeRef.current || 0;
    const idx = findActiveLyricIndex(transcriptions, current, activeLineRef.current);
    if (idx !== -1) {
      activeLineRef.current = idx;
      setActiveTranscriptionIndex(idx);
      scrollToLineCenter(idx, true);
    }
  }, [hasTimedLyrics, transcriptions, scrollToLineCenter, currentTimeRef, setDetachedState]);

 // Stable subscription: auto-scrolls every line + auto-resyncs on slider seek/skip
  useEffect(() => {
    if (!showLyrics || !hasTimedLyrics) return;

    const unsub = subscribeToPlaybackTime((liveTime) => {
      if (isCurrentBookTrack) {
        currentTimeRef.current = liveTime;
      }

      // If user scrubbed slider or skipped ±15s, auto-reattach like YouTube Music
      const jumped = Math.abs(liveTime - lastLiveTimeRef.current) > 2.2;
      lastLiveTimeRef.current = liveTime;
      if (jumped && isDetachedRef.current) {
        setDetachedState(false);
        isUserScrollingRef.current = false;
      }

      const idx = findActiveLyricIndex(transcriptions, liveTime, activeLineRef.current);
      if (idx !== -1 && (idx !== activeLineRef.current || jumped)) {
        activeLineRef.current = idx;
        setActiveTranscriptionIndex(idx);
        if (!isUserScrollingRef.current && !isDetachedRef.current) {
          scrollToLineCenter(idx, true);
        }
      }
    });
    return unsub;
  }, [isCurrentBookTrack, showLyrics, hasTimedLyrics, transcriptions, scrollToLineCenter, currentTimeRef, setDetachedState]);

  useEffect(() => {
    if (showLyrics && hasTimedLyrics) {
      setDetachedState(false);
      isUserScrollingRef.current = false;
      const current = currentTimeRef.current || 0;
      const idx = findActiveLyricIndex(transcriptions, current, activeLineRef.current);
      if (idx !== -1) {
        activeLineRef.current = idx;
        setActiveTranscriptionIndex(idx);
        const timer = setTimeout(() => {
          scrollToLineCenter(idx, true);
        }, 160);
        return () => clearTimeout(timer);
      }
    }
  }, [showLyrics, hasTimedLyrics, transcriptions, scrollToLineCenter, currentTimeRef, setDetachedState]);

  return {
    transcriptions,
    isLyricsLoading,
    lyricsError,
    hasRawLyrics: Boolean(rawLyricsField),
    retryLyrics,
    hasTimedLyrics,
    activeTranscriptionIndex,
    isDetached,
    setIsDetached: setDetachedState,
    isUserScrollingRef,
    lyricsListRef,
    handleSelectLyricLine,
    reSyncLyrics,
  };
}