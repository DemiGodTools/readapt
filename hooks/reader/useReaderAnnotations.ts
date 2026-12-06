import { useState, useRef, useEffect, useCallback, useLayoutEffect, useMemo } from "react";
import { PanResponder } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  ANNOTATION_COLORS,
  AnnotationPoint,
  AnnotationStroke,
  AnnotationTool,
  buildSmoothSvgPath,
  ChapterAnnotations,
  IS_LOW_END_DEVICE,
  SCREEN_WIDTH,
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

export const useReaderAnnotations = ({
  activeChapterId,
  currentPage,
  isLocked,
  userId = "guest",
  fullHeight,
  onRequestConfirmClear,
}: UseReaderAnnotationsParams) => {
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

  const loadedPageMetaRef = useRef<{ chapterId: string; page: number; userId: string }>({
    chapterId: activeChapterId,
    page: currentPage,
    userId,
  });

  // One-time migration from legacy monolithic `annot_${chapterId}` blob into sharded per-page keys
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
      try {
        if (strokes.length === 0) {
          await AsyncStorage.removeItem(key);
        } else {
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
      try {
        const pageKey = getPageStorageKey(uid, chapterId, pageNum);
        const rawPage = await AsyncStorage.getItem(pageKey);
        if (rawPage) {
          const parsed = JSON.parse(rawPage);
          if (Array.isArray(parsed)) {
            setCurrentPageStrokes(parsed);
            setRedoStack([]);
            return;
          }
        }

        // Migrate legacy single-blob chapter annotations once if present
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
                    pairs.push([getPageStorageKey(uid, chapterId, pNum), JSON.stringify(pStrokes)]);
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
    setIsSavedRecently(true);
    setTimeout(() => {
      setIsSavedRecently(false);
      setIsAnnotating(false);
    }, 220);
  }, [activeChapterId, currentPage, persistPageStrokes, userId]);

  const handleUndo = useCallback(() => {
    setCurrentPageStrokes((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      const next = prev.slice(0, -1);
      setRedoStack((r) => [...r, last]);
      scheduleAutoSave(userId, activeChapterId, currentPage, next);
      return next;
    });
  }, [activeChapterId, currentPage, scheduleAutoSave, userId]);

  const handleRedo = useCallback(() => {
    setRedoStack((prevRedo) => {
      if (prevRedo.length === 0) return prevRedo;
      const restored = prevRedo[prevRedo.length - 1];
      const nextRedo = prevRedo.slice(0, -1);
      setCurrentPageStrokes((prev) => {
        const next = [...prev, restored];
        scheduleAutoSave(userId, activeChapterId, currentPage, next);
        return next;
      });
      return nextRedo;
    });
  }, [activeChapterId, currentPage, scheduleAutoSave, userId]);

  const handleClear = useCallback(() => {
    if (latestStrokesRef.current.length === 0) return;
    setShowSizeSlider(false);
    onRequestConfirmClear(() => {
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

  const activeStrokeRef = useRef<AnnotationStroke | null>(null);
  const lastPointRef = useRef<AnnotationPoint | null>(null);
  const rafPendingRef = useRef<boolean>(false);

  const toolConfigRef = useRef({
    isAnnotating,
    selectedTool,
    selectedColor,
    currentToolSize,
    currentToolOpacity,
    fullHeight,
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
    userId,
    activeChapterId,
    currentPage,
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => toolConfigRef.current.isAnnotating,
        onMoveShouldSetPanResponder: () => toolConfigRef.current.isAnnotating,
        onPanResponderGrant: (evt) => {
          const cfg = toolConfigRef.current;
          if (!cfg.isAnnotating) return;
          setShowSizeSlider(false);
          const { locationX, locationY } = evt.nativeEvent;
          const normX = Math.max(0, Math.min(1, locationX / SCREEN_WIDTH));
          const normY = Math.max(0, Math.min(1, locationY / cfg.fullHeight));
          const initialStroke: AnnotationStroke = {
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            tool: cfg.selectedTool,
            color: cfg.selectedColor,
            opacity: cfg.currentToolOpacity,
            strokeWidth: cfg.currentToolSize,
            points: [{ x: normX, y: normY }],
          };
          activeStrokeRef.current = initialStroke;
          lastPointRef.current = { x: normX, y: normY };
          const d = buildSmoothSvgPath(
            initialStroke.points,
            SCREEN_WIDTH,
            cfg.fullHeight
          );
          activeSvgPathRef.current?.setNativeProps({ d });
        },
        onPanResponderMove: (evt) => {
          const cfg = toolConfigRef.current;
          if (
            !cfg.isAnnotating ||
            !activeStrokeRef.current ||
            !lastPointRef.current
          ) {
            return;
          }
          const { locationX, locationY } = evt.nativeEvent;
          const normX = Math.max(0, Math.min(1, locationX / SCREEN_WIDTH));
          const normY = Math.max(0, Math.min(1, locationY / cfg.fullHeight));
          const dx = normX - lastPointRef.current.x;
          const dy = normY - lastPointRef.current.y;
          const decimationThreshold = IS_LOW_END_DEVICE ? 0.00004 : 0.000018;
          if (dx * dx + dy * dy > decimationThreshold) {
            lastPointRef.current = { x: normX, y: normY };
            activeStrokeRef.current.points.push({ x: normX, y: normY });
            if (!rafPendingRef.current) {
              rafPendingRef.current = true;
              requestAnimationFrame(() => {
                rafPendingRef.current = false;
                if (!activeStrokeRef.current) return;
                const d = buildSmoothSvgPath(
                  activeStrokeRef.current.points,
                  SCREEN_WIDTH,
                  toolConfigRef.current.fullHeight
                );
                activeSvgPathRef.current?.setNativeProps({ d });
              });
            }
          }
        },
        onPanResponderRelease: () => {
          const cfg = toolConfigRef.current;
          if (!cfg.isAnnotating || !activeStrokeRef.current) return;
          const completed = activeStrokeRef.current;
          activeStrokeRef.current = null;
          lastPointRef.current = null;
          rafPendingRef.current = false;
          if (completed.points.length > 0) {
            setRedoStack([]);
            setCurrentPageStrokes((prev) => {
              const next = [...prev, completed];
              scheduleAutoSave(cfg.userId, cfg.activeChapterId, cfg.currentPage, next);
              return next;
            });
          } else {
            activeSvgPathRef.current?.setNativeProps({ d: "" });
          }
        },
        onPanResponderTerminate: () => {
          activeStrokeRef.current = null;
          lastPointRef.current = null;
          rafPendingRef.current = false;
          activeSvgPathRef.current?.setNativeProps({ d: "" });
        },
      }),
    [scheduleAutoSave]
  );

  const resetForNewChapter = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setIsAnnotating(false);
    setShowSizeSlider(false);
    setCurrentPageStrokes([]);
    setRedoStack([]);
  }, []);

  return {
    isAnnotating,
    setIsAnnotating,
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
    panHandlers: panResponder.panHandlers,
    handleSizeChange,
    saveAnnotations,
    handleUndo,
    handleRedo,
    handleClear,
    handleExitAnnotationMode,
    resetForNewChapter,
  };
};
