import { useState, useRef, useEffect, useCallback, useLayoutEffect } from "react";
import { useWindowDimensions } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";
import {
  ANNOTATION_COLORS,
  AnnotationPoint,
  AnnotationStroke,
  AnnotationTool,
  ChapterAnnotations,
  IS_LOW_END_DEVICE,
} from "../../types/Reader";

interface UseReaderAnnotationsParams {
  activeChapterId: string;
  currentPage: number;
  isLocked: boolean;
  userId?: string;
  fullHeight: number;
  onRequestConfirmClear: (confirmAction: () => void) => void;
}

const getPageStorageKey = (userId: string, chapterId: string, pageNum: number) =>
  `annot_v2_${userId}_${chapterId}_p${pageNum}`;

const getLegacyStorageKey = (chapterId: string) => `annot_${chapterId}`;

// Bounded in-memory cache so rapid Page N -> N+1 -> N flips never race AsyncStorage writes
const MAX_RAM_ANNOT_PAGES = 40;
const ramPageStrokesMap = new Map<string, AnnotationStroke[]>();

// Lightweight index of chapters known to have saved annotations (avoids AsyncStorage.getItem on every page turn)
const chaptersWithAnnotationsSet = new Set<string>();
const indexedAnnotationUsersSet = new Set<string>();
const indexingUserPromises = new Map<string, Promise<void>>();

const getChapterAnnotIndexKey = (userId: string, chapterId: string) =>
  `${userId}::${chapterId}`;

const ensureUserAnnotationIndex = async (uid: string): Promise<void> => {
  if (indexedAnnotationUsersSet.has(uid)) return;
  const existing = indexingUserPromises.get(uid);
  if (existing) return existing;

  const task = (async () => {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const v2Prefix = `annot_v2_${uid}_`;
      for (const k of keys) {
        if (k.startsWith(v2Prefix)) {
          const rest = k.slice(v2Prefix.length);
          const sep = rest.lastIndexOf("_p");
          if (sep > 0) {
            chaptersWithAnnotationsSet.add(
              getChapterAnnotIndexKey(uid, rest.slice(0, sep))
            );
          }
        } else if (k.startsWith("annot_") && !k.startsWith("annot_v2_")) {
          const legacyChId = k.slice("annot_".length);
          if (legacyChId) {
            chaptersWithAnnotationsSet.add(getChapterAnnotIndexKey(uid, legacyChId));
          }
        }
      }
      indexedAnnotationUsersSet.add(uid);
    } catch {}
  })().finally(() => {
    indexingUserPromises.delete(uid);
  });

  indexingUserPromises.set(uid, task);
  return task;
};

const setRamPageStrokes = (key: string, strokes: AnnotationStroke[]) => {
  if (ramPageStrokesMap.has(key)) {
    ramPageStrokesMap.delete(key);
  } else if (ramPageStrokesMap.size >= MAX_RAM_ANNOT_PAGES) {
    const oldest = ramPageStrokesMap.keys().next().value;
    if (oldest) ramPageStrokesMap.delete(oldest);
  }
  ramPageStrokesMap.set(key, strokes);
};

export const useReaderAnnotations = ({
  activeChapterId,
  currentPage,
  isLocked,
  userId = "guest",
  fullHeight,
  onRequestConfirmClear,
}: UseReaderAnnotationsParams) => {
  const { width: windowWidth } = useWindowDimensions();
  const [isAnnotating, setIsAnnotating] = useState(false);
  const [selectedTool, setSelectedTool] = useState<AnnotationTool>("marker");
  const [selectedColor, setSelectedColor] = useState<string>(
    ANNOTATION_COLORS[0].value
  );
  const [markerStrokeSize, setMarkerStrokeSize] = useState<number>(3.5);
  const [highlighterStrokeSize, setHighlighterStrokeSize] = useState<number>(22);
  const [showSizeSlider, setShowSizeSlider] = useState<boolean>(false);

  const [currentPageStrokes, setCurrentPageStrokes] = useState<AnnotationStroke[]>([]);
  const [redoStack, setRedoStack] = useState<AnnotationStroke[]>([]);
  const [isSavedRecently, setIsSavedRecently] = useState(false);

  const activeSvgPathRef = useRef<any>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestStrokesRef = useRef<AnnotationStroke[]>([]);
  latestStrokesRef.current = currentPageStrokes;
  const latestRedoRef = useRef<AnnotationStroke[]>([]);
  latestRedoRef.current = redoStack;

  const loadedPageMetaRef = useRef<{ chapterId: string; page: number; userId: string }>({
    chapterId: activeChapterId,
    page: currentPage,
    userId,
  });

  const migratedChaptersRef = useRef<Set<string>>(new Set());

  const persistPageStrokes = useCallback(
    async (
      uid: string,
      chapterId: string,
      pageNum: number,
      strokes: AnnotationStroke[]
    ) => {
      if (!chapterId) return;
      const key = getPageStorageKey(uid, chapterId, pageNum);
      setRamPageStrokes(key, strokes);
      try {
        if (strokes.length === 0) {
          await AsyncStorage.removeItem(key);
        } else {
          chaptersWithAnnotationsSet.add(getChapterAnnotIndexKey(uid, chapterId));
          await AsyncStorage.setItem(key, JSON.stringify(strokes));
        }
      } catch {}
    },
    []
  );

  const flushAutoSave = useCallback(async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
      const { userId: uid, chapterId, page } = loadedPageMetaRef.current;
      await persistPageStrokes(uid, chapterId, page, latestStrokesRef.current);
    }
  }, [persistPageStrokes]);

  const scheduleAutoSave = useCallback(
    (uid: string, chapterId: string, pageNum: number, strokes: AnnotationStroke[]) => {
      if (chapterId) {
        setRamPageStrokes(getPageStorageKey(uid, chapterId, pageNum), strokes);
      }
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
      autoSaveTimerRef.current = setTimeout(() => {
        autoSaveTimerRef.current = null;
        void persistPageStrokes(uid, chapterId, pageNum, strokes);
      }, 650);
    },
    [persistPageStrokes]
  );

  const loadAnnotationsForPage = useCallback(
    async (uid: string, chapterId: string, pageNum: number) => {
      if (!chapterId) return;
      loadedPageMetaRef.current = { userId: uid, chapterId, page: pageNum };
      const pageKey = getPageStorageKey(uid, chapterId, pageNum);

      const ramHit = ramPageStrokesMap.get(pageKey);
      if (ramHit !== undefined) {
        setCurrentPageStrokes(ramHit);
        setRedoStack([]);
        return;
      }

      try {
        await ensureUserAnnotationIndex(uid);
        if (
          loadedPageMetaRef.current.chapterId !== chapterId ||
          loadedPageMetaRef.current.page !== pageNum ||
          loadedPageMetaRef.current.userId !== uid
        ) {
          return;
        }
        // Fast path: skip AsyncStorage.getItem completely for chapters with zero saved annotations
        if (!chaptersWithAnnotationsSet.has(getChapterAnnotIndexKey(uid, chapterId))) {
          setRamPageStrokes(pageKey, []);
          setCurrentPageStrokes([]);
          setRedoStack([]);
          return;
        }

        const rawPage = await AsyncStorage.getItem(pageKey);
        if (
          loadedPageMetaRef.current.chapterId !== chapterId ||
          loadedPageMetaRef.current.page !== pageNum ||
          loadedPageMetaRef.current.userId !== uid
        ) {
          return;
        }
        if (rawPage) {
          const parsed = JSON.parse(rawPage);
          if (Array.isArray(parsed)) {
            setRamPageStrokes(pageKey, parsed);
            setCurrentPageStrokes(parsed);
            setRedoStack([]);
            return;
          }
        }

        if (!migratedChaptersRef.current.has(chapterId)) {
          migratedChaptersRef.current.add(chapterId);
          const legacyKey = getLegacyStorageKey(chapterId);
          const legacyRaw = await AsyncStorage.getItem(legacyKey);
          if (legacyRaw) {
            try {
              const legacyParsed: ChapterAnnotations = JSON.parse(legacyRaw);
              if (legacyParsed?.pages && typeof legacyParsed.pages === "object") {
                const pairs: [string, string][] = [];
                for (const [pStr, pStrokes] of Object.entries(legacyParsed.pages)) {
                  const pNum = Number(pStr);
                  if (Number.isFinite(pNum) && Array.isArray(pStrokes) && pStrokes.length > 0) {
                    const k = getPageStorageKey(uid, chapterId, pNum);
                    setRamPageStrokes(k, pStrokes);
                    pairs.push([k, JSON.stringify(pStrokes)]);
                  }
                }
                if (pairs.length > 0) {
                  await AsyncStorage.multiSet(pairs);
                }
                await AsyncStorage.removeItem(legacyKey).catch(() => {});
                const migratedCurrent = legacyParsed.pages[String(pageNum)];
                if (Array.isArray(migratedCurrent)) {
                  setCurrentPageStrokes(migratedCurrent);
                  setRedoStack([]);
                  return;
                }
              }
            } catch {}
          }
        }

        setRamPageStrokes(pageKey, []);
        setCurrentPageStrokes([]);
        setRedoStack([]);
      } catch {
        setCurrentPageStrokes([]);
        setRedoStack([]);
      }
    },
    []
  );

  useEffect(() => {
    void flushAutoSave();
    if (!isLocked && activeChapterId) {
      void loadAnnotationsForPage(userId, activeChapterId, currentPage);
    } else {
      setCurrentPageStrokes([]);
      setRedoStack([]);
    }
  }, [currentPage, activeChapterId, isLocked, userId, loadAnnotationsForPage, flushAutoSave]);

  useEffect(() => {
    return () => {
      void flushAutoSave();
    };
  }, [flushAutoSave]);

  useLayoutEffect(() => {
    activeSvgPathRef.current?.setNativeProps({ d: "" });
  }, [currentPageStrokes]);

  const currentToolSize =
    selectedTool === "highlighter" ? highlighterStrokeSize : markerStrokeSize;
  const currentToolOpacity = selectedTool === "highlighter" ? 0.32 : 0.96;

  const handleSizeChange = useCallback(
    (newSize: number) => {
      if (selectedTool === "highlighter") {
        setHighlighterStrokeSize(newSize);
      } else {
        setMarkerStrokeSize(newSize);
      }
    },
    [selectedTool]
  );

  const saveAnnotations = useCallback(async () => {
    if (!activeChapterId) return;
    setShowSizeSlider(false);
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    await persistPageStrokes(userId, activeChapterId, currentPage, latestStrokesRef.current);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setIsSavedRecently(true);
    setTimeout(() => {
      setIsSavedRecently(false);
      setIsAnnotating(false);
    }, 220);
  }, [activeChapterId, currentPage, persistPageStrokes, userId]);

  const handleUndo = useCallback(() => {
    const cur = latestStrokesRef.current;
    if (cur.length === 0) return;
    void Haptics.selectionAsync().catch(() => {});
    const last = cur[cur.length - 1];
    const next = cur.slice(0, -1);
    const nextRedo = [...latestRedoRef.current, last];
    latestStrokesRef.current = next;
    latestRedoRef.current = nextRedo;
    setCurrentPageStrokes(next);
    setRedoStack(nextRedo);
    scheduleAutoSave(userId, activeChapterId, currentPage, next);
  }, [activeChapterId, currentPage, scheduleAutoSave, userId]);

  const handleRedo = useCallback(() => {
    const curRedo = latestRedoRef.current;
    if (curRedo.length === 0) return;
    void Haptics.selectionAsync().catch(() => {});
    const restored = curRedo[curRedo.length - 1];
    const nextRedo = curRedo.slice(0, -1);
    const next = [...latestStrokesRef.current, restored];
    latestStrokesRef.current = next;
    latestRedoRef.current = nextRedo;
    setRedoStack(nextRedo);
    setCurrentPageStrokes(next);
    scheduleAutoSave(userId, activeChapterId, currentPage, next);
  }, [activeChapterId, currentPage, scheduleAutoSave, userId]);

  const handleClear = useCallback(() => {
    if (latestStrokesRef.current.length === 0) return;
    setShowSizeSlider(false);
    onRequestConfirmClear(() => {
      latestStrokesRef.current = [];
      latestRedoRef.current = [];
      setRedoStack([]);
      setCurrentPageStrokes([]);
      void persistPageStrokes(userId, activeChapterId, currentPage, []);
    });
  }, [activeChapterId, currentPage, onRequestConfirmClear, persistPageStrokes, userId]);

  const handleExitAnnotationMode = useCallback(() => {
    setShowSizeSlider(false);
    void flushAutoSave();
    setIsAnnotating(false);
  }, [flushAutoSave]);

  const enterAnnotationMode = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setIsAnnotating(true);
  }, []);

  // Incremental O(1) Bezier path streaming + rAF coalescing for silky-smooth live strokes
  const activeStrokeRef = useRef<AnnotationStroke | null>(null);
  const committedBezierPrefixRef = useRef<string>("");
  const committedIdxRef = useRef<number>(1);
  const lastPointRef = useRef<AnnotationPoint | null>(null);
  const rafIdRef = useRef<number | null>(null);

  const toolConfigRef = useRef({
    isAnnotating,
    selectedTool,
    selectedColor,
    currentToolSize,
    currentToolOpacity,
    fullHeight,
    windowWidth,
    userId,
    activeChapterId,
    currentPage,
  });

  toolConfigRef.current = {
    isAnnotating,
    selectedTool,
    selectedColor,
    currentToolSize,
    currentToolOpacity,
    fullHeight,
    windowWidth,
    userId,
    activeChapterId,
    currentPage,
  };

  const flushLiveBezierFrame = useCallback(() => {
    rafIdRef.current = null;
    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    const pts = stroke.points;
    const len = pts.length;
    if (len === 0) return;
    const w = Math.max(1, toolConfigRef.current.windowWidth);
    const h = Math.max(1, toolConfigRef.current.fullHeight);

    if (len === 1) {
      const px = (pts[0].x * w).toFixed(1);
      const py = (pts[0].y * h).toFixed(1);
      activeSvgPathRef.current?.setNativeProps({ d: `M ${px} ${py} L ${px} ${py}` });
      return;
    }

    if (len === 2) {
      const p1x = (pts[1].x * w).toFixed(1);
      const p1y = (pts[1].y * h).toFixed(1);
      activeSvgPathRef.current?.setNativeProps({
        d: `${committedBezierPrefixRef.current} L ${p1x} ${p1y}`,
      });
      return;
    }

    // Advance committed Quadratic Bezier prefix in O(deltaPoints)
    let i = committedIdxRef.current;
    let deltaPrefix = "";
    while (i < len - 1) {
      const cx = pts[i].x * w;
      const cy = pts[i].y * h;
      const nx = pts[i + 1].x * w;
      const ny = pts[i + 1].y * h;
      const midX = ((cx + nx) * 0.5).toFixed(1);
      const midY = ((cy + ny) * 0.5).toFixed(1);
      deltaPrefix += ` Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${midX} ${midY}`;
      i++;
    }
    if (deltaPrefix) {
      committedBezierPrefixRef.current += deltaPrefix;
      committedIdxRef.current = len - 1;
    }

    const last = pts[len - 1];
    const lx = (last.x * w).toFixed(1);
    const ly = (last.y * h).toFixed(1);
    activeSvgPathRef.current?.setNativeProps({
      d: `${committedBezierPrefixRef.current} L ${lx} ${ly}`,
    });
  }, []);

  const onDrawBegin = useCallback((x: number, y: number) => {
    const cfg = toolConfigRef.current;
    if (!cfg.isAnnotating) return;
    setShowSizeSlider(false);

    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }

    const w = Math.max(1, cfg.windowWidth);
    const h = Math.max(1, cfg.fullHeight);
    const normX = Math.max(0, Math.min(1, x / w));
    const normY = Math.max(0, Math.min(1, y / h));

    activeStrokeRef.current = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: cfg.selectedTool,
      color: cfg.selectedColor,
      opacity: cfg.currentToolOpacity,
      strokeWidth: cfg.currentToolSize,
      points: [{ x: normX, y: normY }],
    };
    lastPointRef.current = { x: normX, y: normY };
    const px = (normX * w).toFixed(1);
    const py = (normY * h).toFixed(1);
    committedBezierPrefixRef.current = `M ${px} ${py}`;
    committedIdxRef.current = 1;
    activeSvgPathRef.current?.setNativeProps({
      d: `${committedBezierPrefixRef.current} L ${px} ${py}`,
    });
  }, []);

  const onDrawMove = useCallback(
    (x: number, y: number) => {
      const cfg = toolConfigRef.current;
      if (!cfg.isAnnotating || !activeStrokeRef.current || !lastPointRef.current) {
        return;
      }
      const w = Math.max(1, cfg.windowWidth);
      const h = Math.max(1, cfg.fullHeight);
      const normX = Math.max(0, Math.min(1, x / w));
      const normY = Math.max(0, Math.min(1, y / h));
      const dx = normX - lastPointRef.current.x;
      const dy = normY - lastPointRef.current.y;
      const decimationThreshold = IS_LOW_END_DEVICE ? 0.000025 : 0.000012;
      if (dx * dx + dy * dy > decimationThreshold) {
        lastPointRef.current = { x: normX, y: normY };
        activeStrokeRef.current.points.push({ x: normX, y: normY });
        if (rafIdRef.current === null) {
          rafIdRef.current = requestAnimationFrame(flushLiveBezierFrame);
        }
      }
    },
    [flushLiveBezierFrame]
  );

  const onDrawEnd = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const cfg = toolConfigRef.current;
    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;
    committedBezierPrefixRef.current = "";
    committedIdxRef.current = 1;
    lastPointRef.current = null;

    if (!cfg.isAnnotating || !completed || completed.points.length === 0) {
      activeSvgPathRef.current?.setNativeProps({ d: "" });
      return;
    }

    const next = [...latestStrokesRef.current, completed];
    latestStrokesRef.current = next;
    latestRedoRef.current = [];
    setRedoStack([]);
    setCurrentPageStrokes(next);
    scheduleAutoSave(cfg.userId, cfg.activeChapterId, cfg.currentPage, next);
  }, [scheduleAutoSave]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  const resetForNewChapter = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
      const { userId: uid, chapterId, page } = loadedPageMetaRef.current;
      const snapshot = latestStrokesRef.current;
      if (chapterId) {
        void persistPageStrokes(uid, chapterId, page, snapshot);
      }
    }
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    activeStrokeRef.current = null;
    committedBezierPrefixRef.current = "";
    committedIdxRef.current = 1;
    lastPointRef.current = null;
    latestStrokesRef.current = [];
    latestRedoRef.current = [];
    setIsAnnotating(false);
    setShowSizeSlider(false);
    setCurrentPageStrokes([]);
    setRedoStack([]);
  }, []);

  return {
    isAnnotating,
    setIsAnnotating,
    enterAnnotationMode,
    selectedTool,
    setSelectedTool,
    selectedColor,
    setSelectedColor,
    currentToolSize,
    currentToolOpacity,
    showSizeSlider,
    setShowSizeSlider,
    currentPageStrokes,
    canUndo: currentPageStrokes.length > 0,
    canRedo: redoStack.length > 0,
    isSavedRecently,
    activeSvgPathRef,
    onDrawBegin,
    onDrawMove,
    onDrawEnd,
    handleSizeChange,
    saveAnnotations,
    handleUndo,
    handleRedo,
    handleClear,
    handleExitAnnotationMode,
    resetForNewChapter,
  };
};
