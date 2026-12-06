import { useState, useEffect, useCallback, useMemo } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";
import { BookmarkItem } from "../../types/Reader";

const getBookmarksKey = (userId: string, chapterId: string) =>
  `bookmarks_v1_${userId}_${chapterId}`;

export const useReaderBookmarks = (
  userId: string = "guest",
  chapterId: string,
  currentPage: number
) => {
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);

  useEffect(() => {
    if (!chapterId) {
      setBookmarks([]);
      return;
    }
    let active = true;
    AsyncStorage.getItem(getBookmarksKey(userId, chapterId))
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setBookmarks(
            parsed
              .filter((b) => b && Number.isFinite(Number(b.page)))
              .sort((a, b) => a.page - b.page)
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userId, chapterId]);

  const isCurrentPageBookmarked = useMemo(
    () => bookmarks.some((b) => b.page === currentPage),
    [bookmarks, currentPage]
  );

  const toggleBookmark = useCallback(
    (pageToToggle: number = currentPage) => {
      if (!chapterId || pageToToggle < 1) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      setBookmarks((prev) => {
        const exists = prev.some((b) => b.page === pageToToggle);
        const next = exists
          ? prev.filter((b) => b.page !== pageToToggle)
          : [...prev, { page: pageToToggle, createdAt: Date.now() }].sort(
              (a, b) => a.page - b.page
            );
        AsyncStorage.setItem(
          getBookmarksKey(userId, chapterId),
          JSON.stringify(next)
        ).catch(() => {});
        return next;
      });
    },
    [chapterId, currentPage, userId]
  );

  const removeBookmark = useCallback(
    (page: number) => {
      if (!chapterId) return;
      setBookmarks((prev) => {
        const next = prev.filter((b) => b.page !== page);
        AsyncStorage.setItem(
          getBookmarksKey(userId, chapterId),
          JSON.stringify(next)
        ).catch(() => {});
        return next;
      });
    },
    [chapterId, userId]
  );

  return {
    bookmarks,
    isCurrentPageBookmarked,
    toggleBookmark,
    removeBookmark,
  };
};
