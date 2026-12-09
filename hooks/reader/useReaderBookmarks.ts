import { useState, useEffect, useCallback, useMemo, useRef } from "react";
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
  const bookmarksRef = useRef<BookmarkItem[]>([]);
  bookmarksRef.current = bookmarks;

  useEffect(() => {
    if (!chapterId) {
      bookmarksRef.current = [];
      setBookmarks([]);
      return;
    }
    let active = true;
    AsyncStorage.getItem(getBookmarksKey(userId, chapterId))
      .then((raw) => {
        if (!active) return;
        if (!raw) {
          bookmarksRef.current = [];
          setBookmarks([]);
          return;
        }
        const parsed = JSON.parse(raw);
        const cleaned = Array.isArray(parsed)
          ? parsed
              .filter((b) => b && Number.isFinite(Number(b.page)))
              .sort((a, b) => a.page - b.page)
          : [];
        bookmarksRef.current = cleaned;
        setBookmarks(cleaned);
      })
      .catch(() => {
        if (active) {
          bookmarksRef.current = [];
          setBookmarks([]);
        }
      });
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
      const prev = bookmarksRef.current;
      const exists = prev.some((b) => b.page === pageToToggle);
      const next = exists
        ? prev.filter((b) => b.page !== pageToToggle)
        : [...prev, { page: pageToToggle, createdAt: Date.now() }].sort(
            (a, b) => a.page - b.page
          );
      bookmarksRef.current = next;
      setBookmarks(next);
      AsyncStorage.setItem(
        getBookmarksKey(userId, chapterId),
        JSON.stringify(next)
      ).catch(() => {});
    },
    [chapterId, currentPage, userId]
  );

  const removeBookmark = useCallback(
    (page: number) => {
      if (!chapterId) return;
      const next = bookmarksRef.current.filter((b) => b.page !== page);
      bookmarksRef.current = next;
      setBookmarks(next);
      AsyncStorage.setItem(
        getBookmarksKey(userId, chapterId),
        JSON.stringify(next)
      ).catch(() => {});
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
