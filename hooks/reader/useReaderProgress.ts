import { useState, useRef, useCallback, useEffect } from "react";
import { PdfCacheManager } from "../../lib/pdfCacheManager";
import { getRecentReads, saveRecentReads } from "../../lib/userStorage";
import { IQuestion } from "../../types/Question";
import { BookPopulated } from "../../types/Reader";

interface UseReaderProgressParams {
  activeChapterId: string;
  incomingPage: number;
  book: BookPopulated | null;
  questions: IQuestion[] | null;
  userId?: string;
  isAccessBlocked: boolean;
  pdfRef: React.MutableRefObject<any>;
  onPageChangeTracker: (page: number) => void;
  navigation: any;
}

export const useReaderProgress = ({
  activeChapterId,
  incomingPage,
  book,
  questions,
  userId,
  isAccessBlocked,
  pdfRef,
  onPageChangeTracker,
  navigation,
}: UseReaderProgressParams) => {
  const currentPageRef = useRef<number>(incomingPage);
  const [currentPage, setCurrentPage] = useState<number>(incomingPage);
  const [totalPages, setTotalPages] = useState<number>(() =>
    activeChapterId ? PdfCacheManager.getRealPageCount(activeChapterId) : 0
  );
  const totalPagesRef = useRef<number>(totalPages);
  useEffect(() => {
    totalPagesRef.current = totalPages;
  }, [totalPages]);

  const [resumeBanner, setResumeBanner] = useState<{
    visible: boolean;
    page: number;
  }>({ visible: false, page: 1 });
  const resumeBannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const isPdfLoadedRef = useRef<boolean>(false);

  const executeSaveProgress = useCallback(
    async (pageToSave?: number, knownTotal?: number, forceSave?: boolean) => {
      const targetPage = Math.max(1, pageToSave ?? currentPageRef.current);
      if (!activeChapterId || !book || (isAccessBlocked && !forceSave)) return;
      try {
        if (knownTotal && knownTotal > 0) {
          PdfCacheManager.setRealPageCount(activeChapterId, knownTotal);
          totalPagesRef.current = knownTotal;
        }
        const recentReads = await getRecentReads(userId);
        const existingItem = recentReads.find(
          (item) =>
            String(item?.content?._id || (item?.content as any)?.id || item?.content) ===
            activeChapterId
        );
        const existingTotal = existingItem
          ? parseInt(String(existingItem.total || 0), 10)
          : 0;
        const verifiedEngineTotal =
          (knownTotal && knownTotal > 0 ? knownTotal : 0) ||
          (totalPagesRef.current > 0 ? totalPagesRef.current : 0) ||
          PdfCacheManager.getRealPageCount(activeChapterId) ||
          0;
        let resolvedTotal = verifiedEngineTotal;
        if (resolvedTotal <= 0) {
          resolvedTotal =
            existingTotal > 0
              ? existingTotal
              : book?.total && Number(book.total) > 0
                ? Number(book.total)
                : targetPage;
        }
        if (resolvedTotal < targetPage) resolvedTotal = targetPage;

        // Lean metadata only — strip heavy lyrics/transcript/questions/toc to avoid AsyncStorage freezes
        const categoryMeta =
          book?.category && typeof book.category === "object"
            ? { _id: book.category._id, name: book.category.name }
            : book?.category || "";
        const seriesMeta =
          book?.series && typeof book.series === "object"
            ? {
                _id: (book.series as any)._id,
                title: (book.series as any).title,
                type: (book.series as any).type,
                cover: (book.series as any).cover,
              }
            : book?.series || undefined;

        const updatedBookContent: any = {
          _id: activeChapterId,
          title: book?.title || "",
          author: book?.author || "",
          cover: book?.cover || "",
          type: book?.type || "pdf",
          for: book?.for ?? 0,
          media: (book as any)?.media || "",
          streamUrl: (book as any)?.streamUrl || "",
          total: resolvedTotal,
          duration: (book as any)?.duration || 0,
          comments: Array.isArray(book?.comments)
            ? book.comments.length
            : typeof book?.comments === "number"
              ? book.comments
              : 0,
          category: categoryMeta,
          ...(seriesMeta ? { series: seriesMeta } : {}),
        };

        const filtered = recentReads.filter(
          (item) =>
            String(item?.content?._id || (item?.content as any)?.id || item?.content) !==
            activeChapterId
        );
        filtered.unshift({
          content: updatedBookContent,
          readtill: String(targetPage),
          total: String(resolvedTotal),
          readAt: new Date().toISOString(),
        });
        await saveRecentReads(userId, filtered);
      } catch {}
    },
    [activeChapterId, book, questions, isAccessBlocked, userId]
  );

  const queueDebouncedSaveProgress = useCallback(
    (pageToSave?: number, knownTotal?: number) => {
      if (progressDebounceTimerRef.current) {
        clearTimeout(progressDebounceTimerRef.current);
      }
      progressDebounceTimerRef.current = setTimeout(() => {
        void executeSaveProgress(pageToSave, knownTotal);
      }, 1200);
    },
    [executeSaveProgress]
  );

  const onPageChangedHandler = useCallback(
    (newPage: number, numberOfPages?: number) => {
      if (newPage <= 0) return;
      if (!isPdfLoadedRef.current && newPage === 1 && currentPageRef.current > 1) {
        return;
      }
      if (numberOfPages && numberOfPages > 0) {
        setTotalPages((prev) => (prev === numberOfPages ? prev : numberOfPages));
      }
      currentPageRef.current = newPage;
      setCurrentPage((prev) => (prev === newPage ? prev : newPage));
      if (!isAccessBlocked) queueDebouncedSaveProgress(newPage, numberOfPages);
      onPageChangeTracker(newPage);
    },
    [queueDebouncedSaveProgress, isAccessBlocked, onPageChangeTracker]
  );

  const onPdfLoadComplete = useCallback(
    (numberOfPages: number) => {
      isPdfLoadedRef.current = true;
      if (numberOfPages > 0) {
        PdfCacheManager.setRealPageCount(activeChapterId, numberOfPages);
        totalPagesRef.current = numberOfPages;
        setTotalPages(numberOfPages);
      }
      if (
        currentPageRef.current > 1 &&
        currentPageRef.current !== incomingPage
      ) {
        pdfRef.current?.setPage(currentPageRef.current);
      }
      if (!isAccessBlocked) {
        void executeSaveProgress(currentPageRef.current, numberOfPages);
      }
    },
    [activeChapterId, incomingPage, executeSaveProgress, isAccessBlocked, pdfRef]
  );

  const goToPage = useCallback(
    (targetPage: number) => {
      if (targetPage < 1) return;
      currentPageRef.current = targetPage;
      setCurrentPage(targetPage);
      if (!isAccessBlocked) queueDebouncedSaveProgress(targetPage);
      try {
        pdfRef.current?.setPage(targetPage);
      } catch {}
    },
    [queueDebouncedSaveProgress, isAccessBlocked, pdfRef]
  );

  // Resume banner lookup when opening from page 1
  useEffect(() => {
    if (incomingPage > 1 || !activeChapterId) return;
    let cancelled = false;
    const checkSavedProgress = async () => {
      try {
        const list = await getRecentReads(userId);
        if (!list || cancelled || list.length === 0) return;
        const entry = (Array.isArray(list) ? list : []).find(
          (item: any) =>
            String(
              item?.content?._id || (item?.content as any)?.id || item?.content
            ) === String(activeChapterId)
        );
        const savedPage = parseInt(String(entry?.readtill || "0"), 10);
        if (!cancelled && Number.isFinite(savedPage) && savedPage > 1) {
          setResumeBanner({ visible: true, page: savedPage });
          if (resumeBannerTimer.current) {
            clearTimeout(resumeBannerTimer.current);
          }
          resumeBannerTimer.current = setTimeout(() => {
            setResumeBanner((prev) => ({ ...prev, visible: false }));
          }, 40000);
        }
      } catch {}
    };
    void checkSavedProgress();
    return () => {
      cancelled = true;
      if (resumeBannerTimer.current) {
        clearTimeout(resumeBannerTimer.current);
        resumeBannerTimer.current = null;
      }
    };
  }, [activeChapterId, incomingPage, userId]);

  const dismissResumeBanner = useCallback(() => {
    setResumeBanner({ visible: false, page: 1 });
    if (resumeBannerTimer.current) {
      clearTimeout(resumeBannerTimer.current);
      resumeBannerTimer.current = null;
    }
  }, []);

  // Flush progress cleanly when leaving screen
  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", () => {
      if (progressDebounceTimerRef.current) {
        clearTimeout(progressDebounceTimerRef.current);
        progressDebounceTimerRef.current = null;
      }
      if (!isAccessBlocked) void executeSaveProgress();
    });
    return () => unsubscribe();
  }, [navigation, executeSaveProgress, isAccessBlocked]);

  const resetProgressForChapter = useCallback(
    (page: number, chapterId: string) => {
      isPdfLoadedRef.current = false;
      const verified = PdfCacheManager.getRealPageCount(chapterId) || 0;
      setTotalPages(verified);
      totalPagesRef.current = verified;
      setCurrentPage(page);
      currentPageRef.current = page;
    },
    []
  );

  return {
    currentPage,
    currentPageRef,
    totalPages,
    setTotalPages,
    totalPagesRef,
    resumeBanner,
    dismissResumeBanner,
    executeSaveProgress,
    onPageChangedHandler,
    onPdfLoadComplete,
    goToPage,
    resetProgressForChapter,
  };
};
