// File: components/props/Comments.tsx
import React, { memo, useRef, useState, useEffect, useCallback, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  TouchableOpacity,
  ActivityIndicator,
  Keyboard,
  Vibration,
  LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FlashList } from "@shopify/flash-list";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
  interpolate,
  Extrapolation,
} from "react-native-reanimated";
import Svg, { Line, Polyline, Path } from "react-native-svg";
import { createShimmerPlaceholder } from "react-native-shimmer-placeholder";
import { LinearGradient } from "expo-linear-gradient";
import AsyncStorage from "@react-native-async-storage/async-storage";
import useAuth from "../../hooks/useAuth";
import PopButton from "./PopButton";
import { useToast } from "../../hooks/useToast";
import { api } from "../../lib/api";
import { useUser } from "../../hooks/useUser";
import { useNetworkStatus } from "../../hooks/useNetwork";
import CachedImage from "./CachedImage";
import { avatarUri } from "../../lib/imageUpload";
import UserProfileSheet from "./UserProfileSheet";
import { trackEvent, recordCrashlyticsError } from "../../lib/analytics";

const CLOSE_THRESHOLD = 120;
const BUTTON_WIDTH = 96;
const BUTTON_HEIGHT = 36;
const HOLD_DURATION_MS = 600; // Snappy 600ms hold
const CONFIRM_SHEET_HEIGHT = 280;

const Shimmer = createShimmerPlaceholder(LinearGradient);
const SKELETON_COLORS: string[] = ["#191525", "#221e2e", "#191525"];
const COMMENTS_STORAGE_PREFIX = "@comments_";
const COMMENT_OUTBOX_KEY = "@comment_outbox";
const MIN_POSTING_MS = 2000;

// Keeps the last known comments for a chapter in memory so reopening the sheet
// (or switching between a chapter and its Q&A) paints instantly.
const commentsMemoryCache = new Map<string, Comment[]>();
const commentsCacheKey = (chapterId: string, isQuestion: boolean) =>
  `${isQuestion ? "qna" : "chapter"}:${chapterId}`;

const MAX_CACHED_COMMENTS = 30;

const stripTempComments = (list: Comment[]): Comment[] =>
  list.filter(
    (c) =>
      c &&
      c._id &&
      typeof c.text === "string" &&
      !c.isPosting &&
      !String(c._id).startsWith("posting_")
  );

const persistCommentsCache = (
  cacheKey: string,
  list: Comment[],
  onCommentsUpdated?: (comments: Comment[]) => void
) => {
  const clean = stripTempComments(list);
  const capped = clean.slice(0, MAX_CACHED_COMMENTS);
  commentsMemoryCache.set(cacheKey, capped);
  AsyncStorage.setItem(
    `${COMMENTS_STORAGE_PREFIX}${cacheKey}`,
    JSON.stringify(capped)
  ).catch(() => {});
  onCommentsUpdated?.(capped);
};

const CommentSkeleton = () => (
  <View style={styles.skeletonList}>
    {Array.from({ length: 4 }).map((_, index) => (
      <View key={`comment-skelly-${index}`} style={styles.skeletonRow}>
        <Shimmer
          shimmerColors={SKELETON_COLORS}
          duration={1500}
          style={styles.skeletonAvatar}
        />
        <View style={styles.skeletonContent}>
          <View style={styles.skeletonMeta}>
            <Shimmer
              shimmerColors={SKELETON_COLORS}
              duration={1500}
              style={styles.skeletonName}
            />
            <Shimmer
              shimmerColors={SKELETON_COLORS}
              duration={1500}
              style={styles.skeletonHandle}
            />
          </View>
          <Shimmer
            shimmerColors={SKELETON_COLORS}
            duration={1500}
            style={styles.skeletonLine}
          />
          {index % 2 === 0 ? (
            <Shimmer
              shimmerColors={SKELETON_COLORS}
              duration={1500}
              style={styles.skeletonLineShort}
            />
          ) : null}
        </View>
      </View>
    ))}
  </View>
);

export type Comment = {
  _id: string;
  clientRequestId?: string;
  isPosting?: boolean;
  by: {
    _id?: string;
    name?: string;
    username?: string;
    userId?: string;
    image?: string;
    imageMd?: string;
    imageSm?: string;
    profileLevel?: number;
  };
  userEmail?: string;
  userName?: string;
  userHandle?: string;
  userImage?: string;
  text: string;
  createdAt: string;
};

type Props = {
  visible: boolean;
  reload: () => void;
  onClose: () => void;
  chapterId: string;
  initialComments?: Comment[];
  initialTotalCount?: number;
  isQuestion?: boolean;
  bottomInset?: number;
  onCommentsUpdated?: (comments: Comment[]) => void;
  onCommentCountChange?: (totalCount: number) => void;
};

interface CommentRowProps {
  item: Comment;
  isMine: boolean;
  isThisPosting: boolean;
  isThisBlinking: boolean;
  isSelected: boolean;
  author: any;
  onPressInMine: (e: any) => void;
  onLongPressMine: (item: Comment, e: any) => void;
  onPressProfile: (author: any) => void;
}

const CommentRow = memo(
  ({
    item,
    isMine,
    isThisPosting,
    isThisBlinking,
    isSelected,
    author,
    onPressInMine,
    onLongPressMine,
    onPressProfile,
  }: CommentRowProps) => (
    <Pressable
      onPressIn={isMine ? onPressInMine : undefined}
      delayLongPress={HOLD_DURATION_MS}
      onLongPress={isMine ? (e) => onLongPressMine(item, e) : undefined}
      style={({ pressed }) => [
        styles.commentItemWrapper,
        isThisPosting && styles.commentItemPosting,
        isThisBlinking && styles.commentItemBlinking,
        isSelected && styles.commentItemSelected,
        pressed && isMine && styles.commentItemPressed,
      ]}
    >
      <View style={styles.commentItem}>
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={() => onPressProfile(author)}
        >
          <CachedImage
            uri={author.image}
            label={author.name}
            style={styles.userAvatar}
            letterSize={14}
            transition={0}
          />
        </TouchableOpacity>
        <View style={styles.commentContent}>
          <View style={styles.commentMeta}>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => onPressProfile(author)}
              style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 }}
            >
              <Text style={[styles.userName, isThisPosting && styles.textSubtleGray]} numberOfLines={1}>
                {author.name}
              </Text>
              <Text style={styles.userHandle} numberOfLines={1}>@{author.handle}</Text>
            </TouchableOpacity>
            <Text style={styles.commentDate}>
              {isThisPosting ? "Posting..." : formatDate(item.createdAt)}
            </Text>
          </View>
          <Text style={[styles.commentText, isThisPosting && styles.textSubtleGray]}>
            {item.text}
          </Text>
        </View>
      </View>
    </Pressable>
  )
);

interface CommentInputBarProps {
  visible: boolean;
  isPosting: boolean;
  inputAnimatedStyle: any;
  restoreDraftSignal: { id: number; text: string } | null;
  onSend: (trimmedText: string) => void;
}

const CommentInputBar = memo(
  ({
    visible,
    isPosting,
    inputAnimatedStyle,
    restoreDraftSignal,
    onSend,
  }: CommentInputBarProps) => {
    const [text, setText] = useState("");

    useEffect(() => {
      if (!visible) setText("");
    }, [visible]);

    useEffect(() => {
      if (restoreDraftSignal?.text) {
        setText((curr) => curr || restoreDraftSignal.text);
      }
    }, [restoreDraftSignal]);

    const trimmed = text.trim();
    // Always keep Send unlocked whenever text is non-empty so users can post back-to-back
    const canSend = Boolean(trimmed);

    const handleSubmit = () => {
      if (!canSend) return;
      const toSend = trimmed;
      setText("");
      onSend(toSend);
    };

    return (
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Animated.View style={[styles.inputWrapper, inputAnimatedStyle]}>
          <View style={styles.inputBox}>
            <TextInput
              style={styles.inputField}
              placeholder="Say something..."
              placeholderTextColor="rgba(156, 163, 175, 0.5)"
              value={text}
              onChangeText={setText}
              multiline={false}
              maxLength={500}
              editable={true}
            />

            <PopButton onPress={canSend ? handleSubmit : undefined}>
              <View
                style={[styles.sendBtn, !canSend && styles.sendBtnDisabled]}
              >
                <Svg
                  width={20}
                  height={20}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#fff"
                  strokeWidth="2.2"
                >
                  <Line x1="12" y1="19" x2="12" y2="5" />
                  <Polyline points="5 12 12 5 19 12" />
                </Svg>
              </View>
            </PopButton>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    );
  }
);

const triggerHaptic = (duration = 14) => {
  try {
    const Haptics = require("expo-haptics");
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {
      Vibration.vibrate(duration);
    });
  } catch {
    Vibration.vibrate(duration);
  }
};

const CommentsDrawer = ({
  visible,
  reload,
  onClose,
  chapterId,
  initialComments = [],
  initialTotalCount,
  isQuestion = false,
  bottomInset,
  onCommentsUpdated,
  onCommentCountChange,
}: Props) => {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const effectiveBottomInset = Math.max(insets.bottom, bottomInset ?? 0);
  const effectiveBottomInsetRef = useRef<number>(effectiveBottomInset);
  effectiveBottomInsetRef.current = effectiveBottomInset;
  const drawerHeight = Math.round(windowHeight * 0.85);
  const [containerHeight, setContainerHeight] = useState<number>(windowHeight);
  const baseHeightRef = useRef<number>(windowHeight);
  const containerHeightRef = useRef<number>(windowHeight);
  const kbHeightRef = useRef<number>(0);
  const keyboardOffsetNowRef = useRef<number>(0);
  const keyboardVisibleSV = useSharedValue(0);
  const drawerHeightSV = useSharedValue(drawerHeight);

  useEffect(() => {
    drawerHeightSV.value = drawerHeight;
  }, [drawerHeight, drawerHeightSV]);

  const effectiveDrawerHeight = useMemo(() => {
    const safeTopAllowance = Platform.OS === "ios" ? insets.top : 0;
    const maxAllowed = Math.max(240, containerHeight - safeTopAllowance);
    return Math.min(drawerHeight, maxAllowed);
  }, [drawerHeight, containerHeight, insets.top]);

  const { accessToken } = useAuth();
  const { user, reload: reloadUser } = useUser() as any;
  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();

  const [comments, setComments] = useState<Comment[]>([]);
  const [totalCount, setTotalCount] = useState<number>(() =>
    typeof initialTotalCount === "number"
      ? initialTotalCount
      : Array.isArray(initialComments)
        ? initialComments.length
        : 0
  );
  const [restoreDraftSignal, setRestoreDraftSignal] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [cachedUserAvatar, setCachedUserAvatar] = useState<string>("");

  // Posting, cursor pagination & blinking animation states
  const [isPosting, setIsPosting] = useState(false);
  const [postingCommentId, setPostingCommentId] = useState<string | null>(null);
  const [blinkingCommentId, setBlinkingCommentId] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const mountedRef = useRef(true);
  const isPostingRef = useRef(false);
  const activePostTokenRef = useRef(0);
  const nextCursorRef = useRef<string | null>(null);
  const totalCountRef = useRef(totalCount);
  totalCountRef.current = totalCount;
  const deletingIdsRef = useRef<Set<string>>(new Set());
  const inFlightTempIdsRef = useRef<Set<string>>(new Set());
  const cancelledTempIdsRef = useRef<Set<string>>(new Set());
  const mutationQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const fetchAbortRef = useRef<AbortController | null>(null);

  // Serializes POST and DELETE network calls per chapter/qna thread so optimistic UI
  // stays instant while server mutations & cache updates never race each other.
  const enqueueMutation = useCallback((queueKey: string, task: () => Promise<void>) => {
    const prev = mutationQueueRef.current.get(queueKey) || Promise.resolve();
    const next = prev.catch(() => {}).then(task);
    mutationQueueRef.current.set(queueKey, next);
    next.finally(() => {
      if (mutationQueueRef.current.get(queueKey) === next) {
        mutationQueueRef.current.delete(queueKey);
      }
    });
    return next;
  }, []);
  const initialCommentsRef = useRef(initialComments);
  initialCommentsRef.current = initialComments;
  const initialTotalRef = useRef(initialTotalCount);
  initialTotalRef.current = initialTotalCount;
  const onCommentCountChangeRef = useRef(onCommentCountChange);
  onCommentCountChangeRef.current = onCommentCountChange;

  const updateTotalCount = useCallback((next: number) => {
    const safe = Math.max(0, next);
    totalCountRef.current = safe;
    setTotalCount(safe);
    onCommentCountChangeRef.current?.(safe);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchAbortRef.current?.abort();
    };
  }, []);

  // Active floating delete menu state
  const [activeMenu, setActiveMenu] = useState<{
    comment: Comment;
    x: number;
    y: number;
  } | null>(null);

  // Active delete confirmation bottom sheet state
  const [confirmComment, setConfirmComment] = useState<Comment | null>(null);

  // User profile bottom sheet preview state
  const [selectedProfileUser, setSelectedProfileUser] = useState<any | null>(null);
  const [showProfileSheet, setShowProfileSheet] = useState(false);

  const handleOpenUserProfile = useCallback((userObj: any) => {
    if (!userObj) return;
    setSelectedProfileUser(userObj);
    setShowProfileSheet(true);
  }, []);

  const touchCoordsRef = useRef<{ pageX: number; pageY: number }>({
    pageX: windowWidth / 2,
    pageY: 300,
  });

  const translateY = useSharedValue(drawerHeight);
  const context = useSharedValue({ y: 0 });
  const keyboardOffset = useSharedValue(0);

  // Floating button animated appearance (Snappy timing, NO spring bouncy)
  const menuAnimScale = useSharedValue(0.92);
  const menuAnimOpacity = useSharedValue(0);

  // Draggable confirmation bottom sheet animated values
  const confirmSheetTranslateY = useSharedValue(CONFIRM_SHEET_HEIGHT);
  const confirmContext = useSharedValue({ y: 0 });

  const closeDeleteMenu = useCallback(() => {
    setActiveMenu(null);
  }, []);

  const openConfirmSheet = useCallback((comment: Comment) => {
    setConfirmComment(comment);
    confirmSheetTranslateY.value = CONFIRM_SHEET_HEIGHT;
    confirmSheetTranslateY.value = withTiming(0, { duration: 180 });
  }, []);

  const closeConfirmSheet = useCallback(() => {
    confirmSheetTranslateY.value = withTiming(CONFIRM_SHEET_HEIGHT, { duration: 160 }, () => {
      runOnJS(setConfirmComment)(null);
    });
  }, []);

  useEffect(() => {
    if (activeMenu) {
      menuAnimScale.value = 0.92;
      menuAnimOpacity.value = 0;
      menuAnimScale.value = withTiming(1, { duration: 110 });
      menuAnimOpacity.value = withTiming(1, { duration: 100 });
    }
  }, [activeMenu]);

  useEffect(() => {
    if (!visible) return;
    if (!user?.image) {
      if (reloadUser) reloadUser().catch(() => {});
      AsyncStorage.multiGet(["cached_user_profile", "recent_session_account"])
        .then(([profile, session]) => {
          try {
            if (profile?.[1]) {
              const p = JSON.parse(profile[1]);
              const uri = avatarUri(p, "sm");
              if (uri) {
                setCachedUserAvatar(uri);
                return;
              }
            }
            if (session?.[1]) {
              const s = JSON.parse(session[1]);
              const uri = avatarUri(s, "sm");
              if (uri) setCachedUserAvatar(uri);
            }
          } catch {}
        })
        .catch(() => {});
    }
  }, [visible, user?.image, reloadUser]);

  useEffect(() => {
    if (!visible) return;
    if (!chapterId) {
      setComments([]);
      setLoading(false);
      return;
    }

    const cacheKey = commentsCacheKey(chapterId, isQuestion);
    const fallbackInit = initialCommentsRef.current;
    if (commentsMemoryCache.has(cacheKey)) {
      const memory = stripTempComments(commentsMemoryCache.get(cacheKey) || []);
      commentsMemoryCache.set(cacheKey, memory);
      setComments(memory);
      setLoading(false);
    } else if (Array.isArray(fallbackInit) && fallbackInit.length > 0) {
      const valid = stripTempComments(fallbackInit);
      if (valid.length > 0) {
        setComments(valid);
        commentsMemoryCache.set(cacheKey, valid);
        setLoading(false);
      } else {
        setLoading(true);
      }
    } else {
      setLoading(true);
      AsyncStorage.getItem(`${COMMENTS_STORAGE_PREFIX}${cacheKey}`)
        .then((raw) => {
          if (!mountedRef.current || !raw) return;
          const parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) return;
          const valid = stripTempComments(parsed);
          if (valid.length > 0) {
            commentsMemoryCache.set(cacheKey, valid);
            setComments(valid);
            setLoading(false);
          }
        })
        .catch(() => {});
    }
  }, [visible, chapterId, isQuestion]);

  useEffect(() => {
    if (visible) {
      translateY.value = drawerHeight;
      translateY.value = withSpring(0, {
        damping: 48,
        stiffness: 220,
      });
      nextCursorRef.current = null;
      setHasMore(false);
      if (typeof initialTotalRef.current === "number") {
        setTotalCount(Math.max(0, initialTotalRef.current));
      }
      // ⚡ Always fetch fresh cursor-paginated comments from server on open
      void fetchComments(null, false);
    } else {
      // Detach active send-spinner ownership when closing so reopening never shows a stuck spinner
      activePostTokenRef.current += 1;
      isPostingRef.current = false;
      setIsPosting(false);
      setPostingCommentId(null);
      setLoading(false);
      setLoadingMore(false);
      fetchAbortRef.current?.abort();
      translateY.value = withTiming(drawerHeight, { duration: 200 });
      setActiveMenu(null);
      setConfirmComment(null);
    }
  }, [visible, chapterId, isQuestion]);

  const syncAndroidKeyboardOffset = useCallback(
    (kbHeight: number, layoutHeight: number, animate: boolean) => {
      if (kbHeight <= 0) {
        keyboardOffsetNowRef.current = 0;
        keyboardOffset.value = animate ? withTiming(0, { duration: 140 }) : 0;
        return;
      }
      // On Android edgeToEdgeEnabled=true, ReactRootView reports
      // e.endCoordinates.height = imeInsets.bottom - barInsets.bottom, while our
      // rootContainer extends to the physical screen bottom (behind the nav bar).
      // When the OS does NOT shrink the window (shrunkByOS <= 20), add back the
      // bottom nav inset so the input is never cut off on gesture or 3-button nav.
      const shrunkByOS = Math.max(0, baseHeightRef.current - layoutHeight);
      const isEdgeToEdge = shrunkByOS <= 20;
      const needed = isEdgeToEdge
        ? kbHeight + effectiveBottomInsetRef.current
        : Math.max(0, kbHeight - shrunkByOS);
      keyboardOffsetNowRef.current = needed;
      if (!isEdgeToEdge || !animate) {
        keyboardOffset.value = needed;
      } else {
        keyboardOffset.value = withTiming(needed, { duration: 140 });
      }
    },
    [keyboardOffset]
  );

  const handleRootLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      if (typeof h !== "number" || h <= 0) return;
      containerHeightRef.current = h;
      setContainerHeight(h);
      if (kbHeightRef.current <= 0) {
        baseHeightRef.current = h;
      } else {
        syncAndroidKeyboardOffset(kbHeightRef.current, h, false);
      }
    },
    [syncAndroidKeyboardOffset]
  );

  useEffect(() => {
    if (Platform.OS === "ios") {
      // iOS is handled by KeyboardAvoidingView (behavior="padding"); avoid double-offset
      kbHeightRef.current = 0;
      keyboardOffsetNowRef.current = 0;
      keyboardOffset.value = 0;
      keyboardVisibleSV.value = 0;
      return;
    }

    const showListener = Keyboard.addListener("keyboardDidShow", (e) => {
      const kbHeight = e?.endCoordinates?.height || 0;
      kbHeightRef.current = kbHeight;
      keyboardVisibleSV.value = 1;
      syncAndroidKeyboardOffset(kbHeight, containerHeightRef.current, true);
    });

    const hideListener = Keyboard.addListener("keyboardDidHide", () => {
      kbHeightRef.current = 0;
      keyboardVisibleSV.value = 0;
      syncAndroidKeyboardOffset(0, containerHeightRef.current, true);
    });

    return () => {
      showListener.remove();
      hideListener.remove();
    };
  }, [keyboardOffset, keyboardVisibleSV, syncAndroidKeyboardOffset]);

  const closedBottomPad = Math.max(effectiveBottomInset, Platform.OS === "ios" ? 28 : 16);
  const inputAnimatedStyle = useAnimatedStyle(() => ({
    marginBottom: keyboardOffset.value,
    paddingBottom: keyboardVisibleSV.value > 0 ? 10 : closedBottomPad,
  }));

  const floatingMenuAnimatedStyle = useAnimatedStyle(() => ({
    opacity: menuAnimOpacity.value,
    transform: [{ scale: menuAnimScale.value }],
  }));

  const confirmSheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: confirmSheetTranslateY.value }],
  }));

  const confirmBackdropStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      confirmSheetTranslateY.value,
      [0, CONFIRM_SHEET_HEIGHT],
      [0.6, 0],
      Extrapolation.CLAMP
    );
    return { opacity };
  });

  const fetchComments = async (cursorId: string | null = null, append = false) => {
    if (!chapterId) {
      setLoading(false);
      setLoadingMore(false);
      return;
    }
    if (!append) {
      fetchAbortRef.current?.abort();
    }
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    const cacheKey = commentsCacheKey(chapterId, isQuestion);
    const hasKnownData =
      commentsMemoryCache.has(cacheKey) ||
      (Array.isArray(initialCommentsRef.current) && initialCommentsRef.current.length > 0);

    if (append) {
      setLoadingMore(true);
    } else if (!hasKnownData) {
      setLoading(true);
    }

    try {
      const headers: Record<string, string> = {};
      let token = accessToken;
      if (!token) {
        try {
          const stored = await AsyncStorage.getItem("accessToken");
          if (stored) token = JSON.parse(stored)?.token || stored;
        } catch {}
      }
      if (token && typeof token === "string" && token.trim()) {
        headers["Authorization"] = `Bearer ${token.trim()}`;
      }
      if (user?.email) headers["x-user-email"] = user.email;

      const res = await api
        .get("/chapter/comment", {
          params: {
            chapterId,
            qna: isQuestion ? 1 : 0,
            limit: 25,
            ...(cursorId ? { cursor: cursorId } : {}),
          },
          headers,
          timeout: 15000,
          signal: controller.signal,
        })
        .catch(() => null);

      if (controller.signal.aborted || !mountedRef.current) return;

      const freshComments = res?.data?.data ?? res?.data?.comments;
      const serverHasMore = Boolean(res?.data?.hasMore);
      const serverNextCursor =
        typeof res?.data?.nextCursor === "string" ? res.data.nextCursor : null;
      const serverTotal =
        typeof res?.data?.total === "number" ? res.data.total : null;

      if (Array.isArray(freshComments)) {
        const valid = stripTempComments(freshComments);
        if (append) {
          setComments((prev) => {
            const seenIds = new Set(prev.map((c) => String(c._id)));
            const merged = [...prev, ...valid.filter((c) => !seenIds.has(String(c._id)))];
            return merged;
          });
        } else {
          setComments((prev) => {
            const serverReqIds = new Set(
              valid.map((c) => c.clientRequestId).filter(Boolean)
            );
            const serverIds = new Set(valid.map((c) => String(c._id)));
            // Keep active pending card ONLY if still in-flight and server hasn't already returned it
            const pendingOptimistic = prev.filter(
              (c) =>
                inFlightTempIdsRef.current.has(String(c._id)) &&
                !serverIds.has(String(c._id)) &&
                (!c.clientRequestId || !serverReqIds.has(c.clientRequestId))
            );
            const next = [...pendingOptimistic, ...valid];
            persistCommentsCache(cacheKey, valid, onCommentsUpdated);
            return next;
          });
        }

        nextCursorRef.current =
          serverNextCursor ||
          (serverHasMore && valid.length > 0 ? String(valid[valid.length - 1]._id) : null);
        setHasMore(serverHasMore && Boolean(nextCursorRef.current || valid.length > 0));
        if (serverTotal !== null) {
          updateTotalCount(Math.max(serverTotal, valid.length));
        } else if (!append) {
          updateTotalCount(Math.max(valid.length, totalCountRef.current));
        }
      } else if (!append && !hasKnownData) {
        // Network failed or timed out without returning a valid array: do NOT poison cache with []
        setHasMore(false);
        nextCursorRef.current = null;
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        console.warn("Silent comments fetch warning:", err);
      }
    } finally {
      if (mountedRef.current && fetchAbortRef.current === controller) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  const closeDrawer = useCallback(() => {
    setActiveMenu(null);
    setConfirmComment(null);
    translateY.value = withTiming(drawerHeightSV.value, { duration: 200 }, (finished) => {
      if (finished) runOnJS(onClose)();
    });
  }, [onClose, drawerHeightSV]);

  const panGesture = useMemo(() => Gesture.Pan()
    .onStart(() => {
      if (activeMenu) {
        runOnJS(closeDeleteMenu)();
      }
      context.value = { y: translateY.value };
    })
    .onUpdate((event) => {
      const newY = context.value.y + event.translationY;
      translateY.value = Math.max(0, newY);
    })
    .onEnd((event) => {
      if (event.translationY > CLOSE_THRESHOLD || event.velocityY > 750) {
        translateY.value = withTiming(drawerHeightSV.value, { duration: 200 }, (finished) => {
          if (finished) runOnJS(onClose)();
        });
      } else {
        translateY.value = withSpring(0, {
          damping: 48,
          stiffness: 220,
        });
      }
    }), [activeMenu, closeDeleteMenu, context, drawerHeightSV, onClose, translateY]);

  const confirmPanGesture = Gesture.Pan()
    .onStart(() => {
      confirmContext.value = { y: confirmSheetTranslateY.value };
    })
    .onUpdate((event) => {
      if (event.translationY > 0) {
        confirmSheetTranslateY.value = event.translationY;
      }
    })
    .onEnd((event) => {
      if (event.translationY > 70 || event.velocityY > 600) {
        confirmSheetTranslateY.value = withTiming(CONFIRM_SHEET_HEIGHT, { duration: 160 }, () => {
          runOnJS(closeConfirmSheet)();
        });
      } else {
        confirmSheetTranslateY.value = withTiming(0, { duration: 140 });
      }
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      translateY.value,
      [0, drawerHeightSV.value],
      [0.6, 0],
      Extrapolation.CLAMP,
    );
    return { opacity };
  });

  // Resilient ownership check: Matches by user._id, user email, or username handle
  const isMyComment = useCallback(
    (item: Comment) => {
      if (!user) return false;
      const myId = String(user._id || "");
      const authorId = String(item?.by?._id || "");
      if (myId && authorId && myId === authorId) return true;

      const myEmail = (user.email || "").trim().toLowerCase();
      const commentEmail = String((item as any).userEmail || "").trim().toLowerCase();
      if (myEmail && commentEmail && myEmail === commentEmail) return true;

      const myHandle = (user.userId || "").replace(/^@/, "").trim().toLowerCase();
      const authorHandle = String(item?.by?.userId || (item as any).userHandle || "")
        .replace(/^@/, "")
        .trim()
        .toLowerCase();
      if (myHandle && authorHandle && myHandle === authorHandle) return true;

      return false;
    },
    [user]
  );

  const getCommentDisplay = useCallback(
    (item: Comment) => {
      const isMine = isMyComment(item);
      const name =
        item.by?.name || (item as any).userName || (isMine ? (user?.name || "You") : "Anonymous");
      const rawHandle =
        item.by?.userId || (item as any).userHandle || (isMine ? (user?.userId || "user") : "user");
      const cleanHandle = String(rawHandle || "user").replace(/^@+/, "").trim();
      // Smallest stored avatar: a comment row is ~36px, so pulling the 128px
      // variant keeps the drawer light on slow connections.
      let image = "";
      if (isMine) {
        image =
          avatarUri(user, "sm") ||
          cachedUserAvatar ||
          avatarUri(item.by as any, "sm") ||
          (item as any).userImage ||
          "";
      } else {
        image =
          avatarUri(item.by as any, "sm") ||
          (item as any).userImage ||
          "";
      }

      const byObj = typeof item.by === "object" ? (item.by as any) : null;
      const authorId = byObj?._id
        ? String(byObj._id)
        : typeof item.by === "string"
        ? item.by
        : isMine
        ? String(user?._id || "")
        : undefined;
      const authorBio = byObj?.bio || (isMine ? (user?.bio || "") : "");
      const authorProfession =
        byObj?.profession ||
        (item as any)?.userProfession ||
        (isMine ? (user as any)?.profession : "");
      const authorVisibility =
        byObj?.visibility || (isMine ? (user?.visibility || "Public") : "Public");
      const authorStreak = Math.max(
        0,
        Number(
          byObj?.streakData?.currentStreak ??
            byObj?.streak ??
            (isMine ? (user?.streakData?.currentStreak ?? user?.streak ?? 0) : 0)
        )
      );
      const authorIsCompletedToday = Boolean(
        byObj?.streakData?.isCompletedToday ??
          (isMine ? user?.streakData?.isCompletedToday : false)
      );

      return {
        _id: authorId,
        name,
        handle: cleanHandle,
        image,
        profession: authorProfession,
        bio: authorBio,
        visibility: authorVisibility,
        isPrivate: authorVisibility === "Private",
        streak: authorStreak,
        isCompletedToday: authorIsCompletedToday,
      };
    },
    [isMyComment, user, cachedUserAvatar]
  );

  const handleLongPress = useCallback((item: Comment, e: any) => {
    if (!isMyComment(item)) return;

    triggerHaptic(12);

    const touchX =
      e.nativeEvent?.pageX ??
      touchCoordsRef.current.pageX ??
      windowWidth / 2;
    const touchY =
      e.nativeEvent?.pageY ??
      touchCoordsRef.current.pageY ??
      300;

    let targetX =
      touchX > windowWidth / 2
        ? touchX - BUTTON_WIDTH - 10
        : touchX + 10;

    targetX = Math.max(16, Math.min(targetX, windowWidth - BUTTON_WIDTH - 16));

    let targetY = touchY - BUTTON_HEIGHT - 12;
    const drawerTop = Math.max(0, containerHeight - effectiveDrawerHeight);
    const inputClearance =
      (kbHeightRef.current > 0 ? keyboardOffsetNowRef.current : effectiveBottomInset) +
      76 +
      BUTTON_HEIGHT +
      12;
    const maxY = Math.max(drawerTop + 16, containerHeight - inputClearance);

    if (targetY < drawerTop + 50) {
      targetY = touchY + 16;
    }

    targetY = Math.max(drawerTop + 16, Math.min(targetY, maxY));

    setActiveMenu({
      comment: item,
      x: targetX,
      y: targetY,
    });
  }, [isMyComment, windowWidth, containerHeight, effectiveDrawerHeight, effectiveBottomInset]);

  // Called when user confirms deletion from the bottom sheet
  const executeCommentDeletion = async (targetComment: Comment) => {
    if (!targetComment || !targetComment._id) return;

    const commentIdToDelete = targetComment._id;
    if (deletingIdsRef.current.has(commentIdToDelete)) {
      return;
    }

    // If user deletes a comment while it's still in "Posting..." / Outbox state,
    // mark it cancelled so handleSend either skips posting or deletes the realId silently.
    const isPendingOptimistic =
      (targetComment as any).isPosting ||
      String(commentIdToDelete).startsWith("posting_") ||
      inFlightTempIdsRef.current.has(commentIdToDelete);

    if (isPendingOptimistic) {
      cancelledTempIdsRef.current.add(commentIdToDelete);
      inFlightTempIdsRef.current.delete(commentIdToDelete);
      closeConfirmSheet();
      triggerHaptic(14);
      setComments((prev) => prev.filter((c) => c._id !== commentIdToDelete));
      AsyncStorage.getItem(COMMENT_OUTBOX_KEY)
        .then((raw) => {
          if (!raw) return;
          const arr = JSON.parse(raw);
          if (!Array.isArray(arr)) return;
          return AsyncStorage.setItem(
            COMMENT_OUTBOX_KEY,
            JSON.stringify(arr.filter((x: any) => x?.tempId !== commentIdToDelete))
          );
        })
        .catch(() => {});
      showToast({ title: "Comment deleted" });
      return;
    }

    deletingIdsRef.current.add(commentIdToDelete);
    closeConfirmSheet();
    triggerHaptic(14);

    if (!isConnected) {
      deletingIdsRef.current.delete(commentIdToDelete);
      showToast({ title: "Please connect to the Internet." });
      return;
    }

    const cacheKey = commentsCacheKey(chapterId, isQuestion);
    let removedIndex = 0;

    // Optimistic removal using functional updater so concurrent comments are never lost
    setComments((prev) => {
      const idx = prev.findIndex((c) => c._id === commentIdToDelete);
      removedIndex = idx >= 0 ? idx : 0;
      const updated = prev.filter((c) => c._id !== commentIdToDelete);
      persistCommentsCache(cacheKey, updated, onCommentsUpdated);
      return updated;
    });
    updateTotalCount(totalCountRef.current - 1);

    await enqueueMutation(cacheKey, async () => {
      try {
        const headers: Record<string, string> = {};
        let token = accessToken;
        if (!token) {
          try {
            const stored = await AsyncStorage.getItem("accessToken");
            if (stored) token = JSON.parse(stored)?.token || stored;
          } catch {}
        }
        if (token && typeof token === "string" && token.trim()) {
          headers["Authorization"] = `Bearer ${token.trim()}`;
        }
        if (user?.email) headers["x-user-email"] = user.email;

        const payload = { commentId: commentIdToDelete, chapterId };

        let res: any = null;
        try {
          res = await api.delete("/chapter/comment", {
            params: payload,
            data: payload,
            headers,
            timeout: 15000,
          });
        } catch (delErr: any) {
          const status = delErr?.response?.status;
          if (status === 400 || status === 404 || status === 405) {
            res = await api.post("/chapter/comment/remove", payload, {
              headers,
              timeout: 15000,
            });
          } else {
            throw new Error(
              delErr?.response?.data?.message ||
                delErr?.message ||
                "Could not delete comment"
            );
          }
        }

        if (res?.data?.success) {
          void trackEvent("comment_delete", {
            chapter_id: String(chapterId || ""),
            is_qna: Boolean(isQuestion),
          });
          if (mountedRef.current) {
            showToast({ title: "Comment deleted" });
          }
        } else {
          throw new Error(res?.data?.message || "Failed to delete comment");
        }
      } catch (err: any) {
        console.error("Delete comment error:", err);
        // Roll back ONLY the deleted item into current state without clobbering newer items
        setComments((prev) => {
          if (prev.some((c) => c._id === commentIdToDelete)) return prev;
          const next = [...prev];
          const insertAt = Math.min(removedIndex, next.length);
          next.splice(insertAt, 0, targetComment);
          persistCommentsCache(cacheKey, next, onCommentsUpdated);
          return next;
        });
        updateTotalCount(totalCountRef.current + 1);
        if (mountedRef.current) {
          showToast({ title: err?.message || "Could not delete comment. Try again." });
        }
      } finally {
        deletingIdsRef.current.delete(commentIdToDelete);
      }
    });
  };

  // Instant posting with synchronous double-submit lock, idempotent OkHttp retry, and clean drawer-reopen handling
  const handleSend = useCallback(
    async (submittedText: string) => {
      if (!isConnected) {
        setRestoreDraftSignal({ id: Date.now(), text: submittedText });
        showToast({ title: "Please connect to the Internet." });
        return;
      }

      const trimmed = submittedText.trim();
      if (!trimmed) return;

      const validChapterId = String(chapterId || "").trim();
      if (!validChapterId || validChapterId === "undefined" || validChapterId === "null") {
        setRestoreDraftSignal({ id: Date.now(), text: trimmed });
        showToast({ title: "Content reference missing. Please reopen." });
        return;
      }

      const postStartedAt = Date.now();
      const myPostToken = ++activePostTokenRef.current;
      const clientRequestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
      const tempId = `posting_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const myAvatar = avatarUri(user, "sm") || cachedUserAvatar || user?.image || "";
      const optimisticComment: Comment = {
        _id: tempId,
        clientRequestId,
        isPosting: true,
        by: {
          _id: user?._id || "temp_user",
          name: user?.name || "You",
          userId: user?.userId ? "@" + user.userId : "@you",
          image: myAvatar,
          imageMd: (user as any)?.imageMd,
          imageSm: (user as any)?.imageSm,
        } as any,
        userEmail: user?.email || undefined,
        userName: user?.name || "You",
        userHandle: user?.userId || "you",
        userImage: myAvatar,
        text: trimmed,
        createdAt: new Date().toISOString(),
      };

      const cacheKey = commentsCacheKey(validChapterId, isQuestion);
      inFlightTempIdsRef.current.add(tempId);
      setComments((prev) => [optimisticComment, ...prev]);

      // Persist in local Outbox while in-flight
      AsyncStorage.getItem(COMMENT_OUTBOX_KEY)
        .then((raw) => {
          const arr = raw ? JSON.parse(raw) : [];
          const list = Array.isArray(arr) ? arr : [];
          list.push({ tempId, clientRequestId, chapterId: validChapterId, text: trimmed, isQuestion: Boolean(isQuestion), createdAt: optimisticComment.createdAt });
          return AsyncStorage.setItem(COMMENT_OUTBOX_KEY, JSON.stringify(list.slice(-30)));
        })
        .catch(() => {});

      const headers: Record<string, string> = {};
      let token = accessToken;
      if (!token) {
        try {
          const stored = await AsyncStorage.getItem("accessToken");
          if (stored) token = JSON.parse(stored)?.token || stored;
        } catch {}
      }
      if (token && typeof token === "string" && token.trim()) {
        headers["Authorization"] = `Bearer ${token.trim()}`;
      }
      if (user?.email) headers["x-user-email"] = user.email;

      const payload = {
        chapterId: validChapterId,
        text: trimmed,
        isQna: Boolean(isQuestion),
        qna: isQuestion ? 1 : 0,
        clientRequestId,
      };

      const requestConfig = {
        headers,
        timeout: 8000,
      };

      const postOnce = async () => {
        try {
          return await api.post("/chapter/comment", payload, requestConfig);
        } catch (postErr: any) {
          const status = postErr?.response?.status;
          if (status === 404 || status === 405) {
            return await api.post(
              isQuestion ? "/question/comment" : "/chapter/comment/add",
              payload,
              requestConfig
            );
          }
          throw postErr;
        }
      };

      await enqueueMutation(cacheKey, async () => {
        try {
          // If user already deleted this optimistic comment while queued, skip network POST completely
          if (cancelledTempIdsRef.current.has(tempId)) {
            cancelledTempIdsRef.current.delete(tempId);
            return;
          }

          let res: any = null;
          const retryDelays = [1200, 3000];
          for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
            try {
              res = await postOnce();
              break;
            } catch (err: any) {
          if (cancelledTempIdsRef.current.has(tempId)) {
            cancelledTempIdsRef.current.delete(tempId);
            return;
          }
              const isTransient = !err?.response;
              if (isTransient && attempt < retryDelays.length) {
                await new Promise((r) => setTimeout(r, retryDelays[attempt]));
                continue;
              }
              throw err;
            }
          }

          const isSuccess =
            res?.data?.success === true || res?.status === 200 || res?.status === 201;

          if (isSuccess) {
            const realComment = res.data?.comment || res.data?.data;
            if (!realComment?._id) {
              throw new Error("Invalid server response");
            }
            const realId = String(realComment._id);

            // If user deleted this comment while the POST was in-flight, immediately delete realId silently
            if (cancelledTempIdsRef.current.has(tempId)) {
              cancelledTempIdsRef.current.delete(tempId);
              await api
                .post(
                  "/chapter/comment/remove",
                  { commentId: realId, chapterId: validChapterId },
                  { headers, timeout: 10000 }
                )
                .catch(() => {});
              return;
            }

            // Ensure "Posting..." state stays visible for at least MIN_POSTING_MS (2s)
            const elapsed = Date.now() - postStartedAt;
            const remaining = Math.max(0, MIN_POSTING_MS - elapsed);
            if (remaining > 0) {
              await new Promise((r) => setTimeout(r, remaining));
            }

            // Check again after the 2s wait in case user deleted during the wait
            if (cancelledTempIdsRef.current.has(tempId)) {
              cancelledTempIdsRef.current.delete(tempId);
              await api
                .post(
                  "/chapter/comment/remove",
                  { commentId: realId, chapterId: validChapterId },
                  { headers, timeout: 10000 }
                )
                .catch(() => {});
              return;
            }

            const finalizedComment: Comment = {
              ...optimisticComment,
              ...(typeof realComment === "object" ? realComment : {}),
              _id: realId,
              clientRequestId,
              isPosting: false,
              by: {
                _id: user?._id || realComment?.by?._id,
                name: user?.name || realComment?.by?.name || "You",
                userId: user?.userId || realComment?.by?.userId || "you",
                image: myAvatar || realComment?.by?.image || user?.image,
                imageMd: (user as any)?.imageMd || realComment?.by?.imageMd,
                imageSm: (user as any)?.imageSm || realComment?.by?.imageSm,
                profileLevel: user?.profileLevel || realComment?.by?.profileLevel || 1,
              },
              userEmail: user?.email,
              text: trimmed,
            };

            if (mountedRef.current) {
              updateTotalCount(totalCountRef.current + 1);
              void trackEvent("comment_post", {
                chapter_id: validChapterId,
                is_qna: Boolean(isQuestion),
              });
              setComments((prev) => {
                const withoutDup = prev.filter(
                  (c) =>
                    c._id !== realId &&
                    (!c.clientRequestId || c.clientRequestId !== clientRequestId || c._id === tempId)
                );
                const replaced = withoutDup.some((c) => c._id === tempId);
                const next = replaced
                  ? withoutDup.map((c) => (c._id === tempId ? finalizedComment : c))
                  : [finalizedComment, ...withoutDup];
                persistCommentsCache(cacheKey, next, onCommentsUpdated);
                return next;
              });
              setBlinkingCommentId(finalizedComment._id);
              triggerHaptic(10);
              setTimeout(() => {
                if (mountedRef.current) {
                  setBlinkingCommentId((curr) =>
                    curr === finalizedComment._id ? null : curr
                  );
                }
              }, 450);
            } else {
              const cachedList = stripTempComments(commentsMemoryCache.get(cacheKey) || []);
              const updatedCache = [
                finalizedComment,
                ...cachedList.filter(
                  (c) => String(c._id) !== realId && (!clientRequestId || c.clientRequestId !== clientRequestId)
                ),
              ];
              persistCommentsCache(cacheKey, updatedCache, onCommentsUpdated);
            }
          } else {
            throw new Error(res?.data?.message || "Failed to post comment");
          }
        } catch (err: any) {
          if (cancelledTempIdsRef.current.has(tempId)) {
            cancelledTempIdsRef.current.delete(tempId);
            return;
          }
          const msg =
            err?.response?.data?.message ||
            (err?.code === "ECONNABORTED"
              ? "Request timed out. Please try again."
              : !err?.response
                ? "Connection unstable. Please try again."
                : err?.message) ||
            "Could not post comment";
          console.error("Comment post error:", err);
          recordCrashlyticsError(err, `comment_post:${validChapterId}`);
          if (mountedRef.current) {
            setComments((prev) => prev.filter((c) => c._id !== tempId));
            setRestoreDraftSignal({ id: Date.now(), text: trimmed });
            showToast({ title: msg });
          }
        } finally {
          inFlightTempIdsRef.current.delete(tempId);
          AsyncStorage.getItem(COMMENT_OUTBOX_KEY)
            .then((raw) => {
              if (!raw) return;
              const arr = JSON.parse(raw);
              if (!Array.isArray(arr)) return;
              const next = arr.filter((x: any) => x?.tempId !== tempId);
              return AsyncStorage.setItem(COMMENT_OUTBOX_KEY, JSON.stringify(next));
            })
            .catch(() => {});
          if (activePostTokenRef.current === myPostToken) {
            isPostingRef.current = false;
            if (mountedRef.current) {
              setIsPosting(false);
              setPostingCommentId(null);
            }
          }
        }
      });
    },
    [isConnected, chapterId, isQuestion, user, cachedUserAvatar, accessToken, onCommentsUpdated, showToast, updateTotalCount, enqueueMutation]
  );

  const handlePressInMine = useCallback((e: any) => {
    touchCoordsRef.current = {
      pageX: e.nativeEvent.pageX,
      pageY: e.nativeEvent.pageY,
    };
  }, []);

  const renderComment = useCallback(
    ({ item }: { item: Comment }) => {
      if (!item || !item._id || typeof item.text !== "string") {
        return null;
      }

      const isMine = isMyComment(item);
      const isThisPosting = item._id === postingCommentId || Boolean((item as any).isPosting);
      const isThisBlinking = item._id === blinkingCommentId;
      const isSelected =
        activeMenu?.comment?._id === item._id || confirmComment?._id === item._id;
      const author = getCommentDisplay(item);

      return (
        <CommentRow
          item={item}
          isMine={isMine}
          isThisPosting={isThisPosting}
          isThisBlinking={isThisBlinking}
          isSelected={isSelected}
          author={author}
          onPressInMine={handlePressInMine}
          onLongPressMine={handleLongPress}
          onPressProfile={handleOpenUserProfile}
        />
      );
    },
    [
      isMyComment,
      postingCommentId,
      blinkingCommentId,
      activeMenu?.comment?._id,
      confirmComment?._id,
      getCommentDisplay,
      handlePressInMine,
      handleLongPress,
      handleOpenUserProfile,
    ]
  );

  const commentKeyExtractor = useCallback(
    (item: any, index: number) => String(item?._id ?? index),
    []
  );

  if (!visible) return null;

  return (
    <GestureHandlerRootView
      onLayout={handleRootLayout}
      style={[styles.rootContainer, { zIndex: 9999, elevation: 9999 }]}>
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={closeDrawer} />
      </Animated.View>

      <Animated.View style={[styles.drawer, { height: effectiveDrawerHeight }, animatedStyle]}>
        <GestureDetector gesture={panGesture}>
          <View>
            <View style={styles.dragHandleArea}>
              <View style={styles.dragHandle} />
            </View>

            <View style={styles.header}>
              <Text style={styles.headerText}>
                {isQuestion ? "QnA Comments" : "Comments"}
              </Text>
              <View style={styles.headerCount}>
                <Text style={styles.headerCountText}>
                  {formatCount(Math.max(totalCount, comments.length))}
                </Text>
              </View>
            </View>
          </View>
        </GestureDetector>

        <FlashList
          data={comments}
          keyExtractor={commentKeyExtractor}
          renderItem={renderComment}
          scrollEnabled={true}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (hasMore && !loading && !loadingMore && nextCursorRef.current) {
              void fetchComments(nextCursorRef.current, true);
            }
          }}
          ListFooterComponent={
            loadingMore ? (
              <View style={{ paddingVertical: 14, alignItems: "center" }}>
                <ActivityIndicator size="small" color="#01796F" />
              </View>
            ) : null
          }
          onScrollBeginDrag={() => {
            if (activeMenu) closeDeleteMenu();
          }}
          ListEmptyComponent={
            loading ? (
              <CommentSkeleton />
            ) : (
              <View style={styles.emptyCommentsBox}>
                <Text style={styles.emptyTitleText}>No Comments Yet</Text>
                <Text style={styles.emptyText}>
                  Be the first to share your thoughts about this!
                </Text>
              </View>
            )
          }
        />

        <CommentInputBar
          visible={visible}
          isPosting={isPosting}
          inputAnimatedStyle={inputAnimatedStyle}
          restoreDraftSignal={restoreDraftSignal}
          onSend={handleSend}
        />
      </Animated.View>

      {/* Adaptive floating delete button overlay */}
      {activeMenu && (
        <>
          <Pressable
            style={styles.floatingMenuBackdrop}
            onPress={closeDeleteMenu}
          />
          <Animated.View
            style={[
              styles.floatingDeleteButton,
              {
                left: activeMenu.x,
                top: activeMenu.y,
              },
              floatingMenuAnimatedStyle,
            ]}>
            <Pressable
              style={({ pressed }) => [
                styles.floatingDeleteInner,
                pressed && styles.floatingDeleteInnerPressed,
              ]}
              onPress={() => {
                const target = activeMenu.comment;
                closeDeleteMenu();
                openConfirmSheet(target);
              }}>
              <Svg
                width={14}
                height={14}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ef4444"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round">
                <Polyline points="3 6 5 6 21 6" />
                <Path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                <Line x1="10" y1="11" x2="10" y2="17" />
                <Line x1="14" y1="11" x2="14" y2="17" />
              </Svg>
              <Text style={styles.floatingDeleteText}>Delete</Text>
            </Pressable>
          </Animated.View>
        </>
      )}

      {/* Draggable Confirmation Bottom Sheet */}
      {confirmComment && (
        <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
          <Animated.View style={[styles.confirmBackdrop, confirmBackdropStyle]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={closeConfirmSheet} />
          </Animated.View>

          <GestureDetector gesture={confirmPanGesture}>
            <Animated.View
              style={[
                styles.confirmSheet,
                confirmSheetAnimatedStyle,
                { paddingBottom: Math.max(effectiveBottomInset, 20) },
              ]}
            >
              <View style={styles.confirmDragHandleArea}>
                <View style={styles.confirmDragHandle} />
              </View>

              <View style={styles.confirmContent}>
                <View style={styles.confirmIconContainer}>
                  <Svg
                    width={22}
                    height={22}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#ef4444"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round">
                    <Polyline points="3 6 5 6 21 6" />
                    <Path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    <Line x1="10" y1="11" x2="10" y2="17" />
                    <Line x1="14" y1="11" x2="14" y2="17" />
                  </Svg>
                </View>

                <Text style={styles.confirmTitle}>Delete comment?</Text>
                <Text style={styles.confirmSubtitle}>
                  Are you sure you want to delete this comment? This action cannot be undone.
                </Text>

                <View style={styles.confirmActions}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.confirmDeleteBtn,
                      pressed && styles.btnPressed,
                    ]}
                    onPress={() => executeCommentDeletion(confirmComment)}>
                    <Text style={styles.confirmDeleteBtnText}>Delete Comment</Text>
                  </Pressable>

                  <Pressable
                    style={({ pressed }) => [
                      styles.confirmCancelBtn,
                      pressed && styles.btnPressed,
                    ]}
                    onPress={closeConfirmSheet}>
                    <Text style={styles.confirmCancelBtnText}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            </Animated.View>
          </GestureDetector>
        </View>
      )}
      {/* User Public Profile Preview Bottom Sheet */}
      <UserProfileSheet
        visible={showProfileSheet}
        onClose={() => setShowProfileSheet(false)}
        userIdentifier={selectedProfileUser?._id || selectedProfileUser?.userId || selectedProfileUser?.handle}
        initialUser={selectedProfileUser}
      />
    </GestureHandlerRootView>
  );
};

const formatDate = (iso: string) => {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return `${String(d.getDate()).padStart(2, "0")}-${String(
      d.getMonth() + 1
    ).padStart(2, "0")}-${String(d.getFullYear()).slice(-2)}`;
  } catch {
    return "";
  }
};

const formatCount = (n: number) => {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1) + "k";
  return String(n);
};

const styles = StyleSheet.create({
  rootContainer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#000",
    zIndex: 1,
    elevation: 1,
  },
  drawer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "#0f0f0f",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
    zIndex: 10000,
    elevation: 10000,
  },
  dragHandleArea: {
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  dragHandle: {
    width: 40,
    height: 5,
    backgroundColor: "rgba(255,255,255,0.2)",
    borderRadius: 10,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 24,
    paddingBottom: 16,
    paddingTop: 4,
  },
  headerText: {
    fontSize: 18,
    fontWeight: "700",
    color: "#ffffff",
    letterSpacing: -0.2,
  },
  headerCount: {
    backgroundColor: "rgba(1, 121, 111, 0.12)",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  headerCountText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#01796F",
  },
  listContent: {
    paddingHorizontal: 24,
    paddingBottom: 24,
    flexGrow: 1,
  },
  commentItemWrapper: {
    borderRadius: 10,
    paddingHorizontal: 4,
  },
  commentItemPosting: {
    opacity: 0.55,
    backgroundColor: "rgba(255, 255, 255, 0.02)",
  },
  commentItemBlinking: {
    backgroundColor: "rgba(1, 121, 111, 0.22)",
    borderRadius: 10,
  },
  textSubtleGray: {
    color: "#9ca3af",
  },
  commentItemSelected: {
    backgroundColor: "rgba(255, 255, 255, 0.05)",
  },
  commentItemPressed: {
    backgroundColor: "rgba(255, 255, 255, 0.03)",
  },
  commentItem: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  userAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#1a1a1a",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  commentContent: {
    flex: 1,
    gap: 4,
  },
  commentMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  userName: {
    fontSize: 13,
    fontWeight: "600",
    color: "#e5e7eb",
  },
  userHandle: {
    fontSize: 11,
    fontWeight: "500",
    color: "#9ca3af",
  },
  commentDate: {
    fontSize: 11,
    color: "#6b7280",
  },
  commentText: {
    fontSize: 14,
    lineHeight: 20,
    color: "#d1d5db",
  },
  loaderCenter: {
    marginTop: 60,
    alignItems: "center",
    justifyContent: "center",
  },
  skeletonList: {
    paddingTop: 2,
  },
  skeletonRow: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  skeletonAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  skeletonContent: {
    flex: 1,
    gap: 8,
    paddingTop: 1,
  },
  skeletonMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  skeletonName: {
    width: 92,
    height: 10,
    borderRadius: 5,
  },
  skeletonHandle: {
    width: 54,
    height: 8,
    borderRadius: 4,
  },
  skeletonLine: {
    width: "100%",
    height: 11,
    borderRadius: 5,
  },
  skeletonLineShort: {
    width: "62%",
    height: 11,
    borderRadius: 5,
  },
  emptyCommentsBox: {
    alignItems: "center",
    justifyContent: "center",
    marginTop: 60,
    paddingHorizontal: 20,
    gap: 6,
  },
  emptyTitleText: {
    textAlign: "center",
    color: "#e5e7eb",
    fontWeight: "600",
    fontSize: 17,
  },
  emptyText: {
    textAlign: "center",
    color: "#9ca3af",
    fontSize: 13,
    lineHeight: 18,
  },
  inputWrapper: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === "ios" ? 36 : 20,
    backgroundColor: "#141414",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
  },
  inputBox: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 24,
    paddingLeft: 18,
    paddingRight: 6,
    paddingVertical: 4,
    flexDirection: "row",
    alignItems: "center",
  },
  inputField: {
    flex: 1,
    color: "#ffffff",
    fontSize: 14,
    paddingVertical: 8,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#01796F",
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnDisabled: {
    opacity: 0.45,
  },
  // Floating delete menu
  floatingMenuBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "transparent",
    zIndex: 10001,
  },
  floatingDeleteButton: {
    position: "absolute",
    zIndex: 10002,
    elevation: 12,
    backgroundColor: "#1c1c1e",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
    borderRadius: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
  },
  floatingDeleteInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 14,
    gap: 6,
  },
  floatingDeleteInnerPressed: {
    opacity: 0.7,
  },
  floatingDeleteText: {
    color: "#ef4444",
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  // Confirmation Bottom Sheet Styles
  confirmBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#000",
    zIndex: 10003,
  },
  confirmSheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    minHeight: CONFIRM_SHEET_HEIGHT,
    backgroundColor: "#141416",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    zIndex: 10004,
    elevation: 16,
    paddingHorizontal: 24,
    paddingBottom: Platform.OS === "ios" ? 34 : 20,
  },
  confirmDragHandleArea: {
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmDragHandle: {
    width: 36,
    height: 4,
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    borderRadius: 2,
  },
  confirmContent: {
    alignItems: "center",
    gap: 8,
    paddingTop: 8,
  },
  confirmIconContainer: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(239, 68, 68, 0.1)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  confirmTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#ffffff",
    letterSpacing: -0.2,
  },
  confirmSubtitle: {
    fontSize: 13,
    color: "#9ca3af",
    textAlign: "center",
    lineHeight: 18,
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  confirmActions: {
    width: "100%",
    gap: 10,
  },
  confirmDeleteBtn: {
    width: "100%",
    height: 44,
    borderRadius: 12,
    backgroundColor: "#dc2626",
    alignItems: "center",
    justifyContent: "center",
  },
  confirmDeleteBtnText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "600",
  },
  confirmCancelBtn: {
    width: "100%",
    height: 44,
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  confirmCancelBtnText: {
    color: "#d1d5db",
    fontSize: 14,
    fontWeight: "500",
  },
  btnPressed: {
    opacity: 0.75,
  },
});

export default CommentsDrawer;
