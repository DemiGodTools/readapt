// File: components/props/Comments.tsx
import React, {
  memo,
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from "react";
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
  BackHandler,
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
  withTiming,
  Easing,
  runOnJS,
  interpolate,
  Extrapolation,
} from "react-native-reanimated";
import Svg, { Line, Polyline, Path } from "react-native-svg";
import Shimmer from "./Shimmer";
import { LinearGradient } from "expo-linear-gradient";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import * as Haptics from "expo-haptics";

import useAuth from "../../hooks/useAuth";
import PopButton from "./PopButton";
import { useToast } from "../../hooks/useToast";
import { api, getApiAccessToken } from "../../lib/api";
import { useUser } from "../../hooks/useUser";
import { useNetworkStatus } from "../../hooks/useNetwork";
import CachedImage from "./CachedImage";
import { avatarUri } from "../../lib/imageUpload";
import UserProfileSheet from "./UserProfileSheet";
import { trackEvent, recordCrashlyticsError } from "../../lib/analytics";

const CLOSE_THRESHOLD = 120;
const BUTTON_WIDTH = 96;
const BUTTON_HEIGHT = 36;
const HOLD_DURATION_MS = 550;
const CONFIRM_SHEET_HEIGHT = 280;
const MAX_CACHED_COMMENTS = 30;
const MAX_CACHED_THREADS = 20;
const SEND_COOLDOWN_MS = 600;
const SHIMMER_HARD_CAP_MS = 26000; // Exceeds 12s timeout + 1 retry so "Could not load" never flashes while still fetching

// Pure Dark Palette (Matches original dark Comments drawer)
const SURFACE_DRAWER = "#0f0f0f";
const SURFACE_INPUT_BAR = "#141414";
const SURFACE_CARD = "#1a1a1a";
const SURFACE_CONFIRM = "#141416";
const SURFACE_SUBTLE = "rgba(255, 255, 255, 0.06)";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const BORDER_HAIRLINE = "rgba(255, 255, 255, 0.06)";
const ACCENT = "#00D2B4";
const DANGER = "#ef4444";

const SKELETON_COLORS: string[] = ["#1a1a1a", "#262626", "#1a1a1a"];
const COMMENTS_STORAGE_PREFIX = "@comments_";
const PENDING_DELETES_STORAGE_KEY = "@pending_comment_deletes";

// Bounded LRU RAM cache (caps memory to 20 threads across long reading sessions)
const commentsMemoryCache = new Map<string, Comment[]>();
const prefetchInFlight = new Map<string, Promise<Comment[] | null>>();

// Module-level pending posts survive drawer close/reopen while Vercel cold-starts
const pendingPostsMap = new Map<string, Comment[]>();
const cancelledTempIds = new Set<string>();
const mutationQueueMap = new Map<string, Promise<void>>();
const pendingDeleteIds = new Set<string>();
let pendingDeletesLoaded = false;
let pendingDeletesFlushPromise: Promise<void> | null = null;

type PendingDeleteEntry = {
  commentId: string;
  chapterId: string;
  queuedAt: number;
};

const readPendingDeletesFromDisk = async (): Promise<PendingDeleteEntry[]> => {
  try {
    const raw = await AsyncStorage.getItem(PENDING_DELETES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writePendingDeletesToDisk = async (list: PendingDeleteEntry[]) => {
  try {
    if (list.length === 0) {
      await AsyncStorage.removeItem(PENDING_DELETES_STORAGE_KEY);
    } else {
      await AsyncStorage.setItem(
        PENDING_DELETES_STORAGE_KEY,
        JSON.stringify(list.slice(-100))
      );
    }
  } catch {}
};

const ensurePendingDeletesLoaded = async () => {
  if (pendingDeletesLoaded) return;
  const list = await readPendingDeletesFromDisk();
  for (const item of list) {
    if (item?.commentId) pendingDeleteIds.add(String(item.commentId));
  }
  pendingDeletesLoaded = true;
};

const addPendingDelete = async (commentId: string, chapterId: string) => {
  pendingDeleteIds.add(commentId);
  const existing = await readPendingDeletesFromDisk();
  const next = [
    ...existing.filter((d) => d.commentId !== commentId),
    { commentId, chapterId, queuedAt: Date.now() },
  ];
  await writePendingDeletesToDisk(next);
};

const removePendingDelete = async (commentId: string) => {
  pendingDeleteIds.delete(commentId);
  const existing = await readPendingDeletesFromDisk();
  const next = existing.filter((d) => d.commentId !== commentId);
  await writePendingDeletesToDisk(next);
};

const deleteCommentOnServer = async (
  commentId: string,
  chapterId: string,
  headers: Record<string, string>
) => {
  const payload = { commentId, chapterId };

  const attemptPostRemove = () =>
    api.post("/chapter/comment/remove", payload, { headers, timeout: 15000 });

  const attemptDeleteFallback = () =>
    api.delete("/chapter/comment", {
      params: payload,
      data: payload,
      headers,
      timeout: 15000,
    });

  const isTransient = (err: any) => {
    const status = err?.response?.status;
    return (
      !err?.isOfflineBlocked &&
      (!status || status >= 500 || err?.code === "ECONNABORTED")
    );
  };

  try {
    return await attemptPostRemove();
  } catch (firstErr: any) {
    const status = firstErr?.response?.status;
    if (status === 404 || status === 405) {
      return await attemptDeleteFallback();
    }
    if (isTransient(firstErr)) {
      await new Promise((r) => setTimeout(r, 450));
      try {
        return await attemptPostRemove();
      } catch (retryErr: any) {
        const retryStatus = retryErr?.response?.status;
        if (retryStatus === 404 || retryStatus === 405) {
          return await attemptDeleteFallback();
        }
        throw retryErr;
      }
    }
    throw firstErr;
  }
};

const flushPendingCommentDeletes = async (
  accessToken?: string | null,
  userEmail?: string | null
) => {
  if (pendingDeletesFlushPromise) return pendingDeletesFlushPromise;
  pendingDeletesFlushPromise = (async () => {
    try {
      await ensurePendingDeletesLoaded();
      const list = await readPendingDeletesFromDisk();
      if (list.length === 0) return;
      const headers = await buildAuthHeaders(accessToken, userEmail);
      const remaining: PendingDeleteEntry[] = [];
      for (const item of list) {
        try {
          const res = await deleteCommentOnServer(
            item.commentId,
            item.chapterId,
            headers
          );
          if (res?.data?.success) {
            pendingDeleteIds.delete(item.commentId);
          } else {
            remaining.push(item);
          }
        } catch (err: any) {
          const status = err?.response?.status;
          if (status === 400 || status === 403 || status === 404) {
            pendingDeleteIds.delete(item.commentId);
          } else {
            remaining.push(item);
          }
        }
      }
      await writePendingDeletesToDisk(remaining);
    } finally {
      pendingDeletesFlushPromise = null;
    }
  })();
  return pendingDeletesFlushPromise;
};

const enqueueThreadMutation = (
  queueKey: string,
  task: () => Promise<void>
) => {
  const prev = mutationQueueMap.get(queueKey) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  mutationQueueMap.set(queueKey, next);
  next.finally(() => {
    if (mutationQueueMap.get(queueKey) === next) {
      mutationQueueMap.delete(queueKey);
    }
  });
  return next;
};

const addPendingPost = (cacheKey: string, comment: Comment) => {
  const list = pendingPostsMap.get(cacheKey) || [];
  pendingPostsMap.set(cacheKey, [comment, ...list.filter((c) => c._id !== comment._id)]);
};

const removePendingPost = (cacheKey: string, tempId: string) => {
  const list = pendingPostsMap.get(cacheKey);
  if (!list) return;
  const next = list.filter((c) => c._id !== tempId);
  if (next.length === 0) pendingPostsMap.delete(cacheKey);
  else pendingPostsMap.set(cacheKey, next);
};

const getPendingPosts = (cacheKey: string): Comment[] =>
  pendingPostsMap.get(cacheKey) || [];

const setMemoryCache = (key: string, list: Comment[]) => {
  if (commentsMemoryCache.has(key)) {
    commentsMemoryCache.delete(key);
  } else if (commentsMemoryCache.size >= MAX_CACHED_THREADS) {
    const oldest = commentsMemoryCache.keys().next().value;
    if (oldest !== undefined) commentsMemoryCache.delete(oldest);
  }
  commentsMemoryCache.set(key, list);
};

const getMemoryCache = (key: string): Comment[] | undefined => {
  if (!commentsMemoryCache.has(key)) return undefined;
  const val = commentsMemoryCache.get(key)!;
  commentsMemoryCache.delete(key);
  commentsMemoryCache.set(key, val);
  return val;
};

const commentsCacheKey = (chapterId: string, isQuestion: boolean) =>
  `${isQuestion ? "qna" : "chapter"}:${chapterId}`;

const stripTempComments = (list: Comment[]): Comment[] =>
  list.filter(
    (c) =>
      c &&
      c._id &&
      typeof c.text === "string" &&
      !c.isPosting &&
      !String(c._id).startsWith("posting_")
  );

const mergeWithPending = (cacheKey: string, confirmed: Comment[]): Comment[] => {
  const pending = getPendingPosts(cacheKey);
  if (pending.length === 0) return confirmed;
  const confirmedIds = new Set(confirmed.map((c) => String(c._id)));
  const confirmedReqIds = new Set(
    confirmed.map((c) => c.clientRequestId).filter(Boolean)
  );
  const activePending = pending.filter(
    (p) =>
      !cancelledTempIds.has(p._id) &&
      !confirmedIds.has(String(p._id)) &&
      (!p.clientRequestId || !confirmedReqIds.has(p.clientRequestId))
  );
  return [...activePending, ...confirmed];
};

const areCommentListsEqual = (a: Comment[], b: Comment[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ca = a[i];
    const cb = b[i];
    if (
      String(ca?._id) !== String(cb?._id) ||
      Boolean(ca?.isPosting) !== Boolean(cb?.isPosting) ||
      ca?.text !== cb?.text ||
      ca?.by?.name !== cb?.by?.name ||
      ca?.by?.imageSm !== cb?.by?.imageSm ||
      ca?.by?.image !== cb?.by?.image
    ) {
      return false;
    }
  }
  return true;
};

const buildAuthHeaders = async (
  token?: string | null,
  userEmail?: string | null
): Promise<Record<string, string>> => {
  const headers: Record<string, string> = {};
  let authToken = token || getApiAccessToken();
  if (!authToken) {
    try {
      const stored =
        (await SecureStore.getItemAsync("accessToken")) ||
        (await AsyncStorage.getItem("accessToken"));
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          authToken = parsed?.token || (typeof parsed === "string" ? parsed : "");
        } catch {
          authToken = stored;
        }
      }
    } catch {}
  }
  if (authToken && typeof authToken === "string" && authToken.trim()) {
    headers["Authorization"] = `Bearer ${authToken.trim()}`;
  }
  if (userEmail) headers["x-user-email"] = userEmail;
  return headers;
};

const persistCommentsCache = (
  cacheKey: string,
  list: Comment[],
  onCommentsUpdated?: (comments: Comment[]) => void
) => {
  const clean = stripTempComments(list);
  const capped = clean.slice(0, MAX_CACHED_COMMENTS);
  setMemoryCache(cacheKey, capped);
  AsyncStorage.setItem(
    `${COMMENTS_STORAGE_PREFIX}${cacheKey}`,
    JSON.stringify(capped)
  ).catch(() => {});
  onCommentsUpdated?.(capped);
};

/**
 * Prefetches comments silently in background when a chapter/audio screen opens.
 */
export async function prefetchComments(
  chapterId: string,
  isQuestion = false,
  token?: string,
  userEmail?: string
): Promise<Comment[] | null> {
  const cleanId = String(chapterId || "").trim();
  if (!cleanId || cleanId === "undefined" || cleanId === "null") return null;
  const cacheKey = commentsCacheKey(cleanId, isQuestion);
  const existing = commentsMemoryCache.get(cacheKey);
  if (existing && existing.length > 0) return existing;

  const inflight = prefetchInFlight.get(cacheKey);
  if (inflight) return inflight;

  const reqPromise = (async () => {
    try {
      const headers = await buildAuthHeaders(token, userEmail);
      const res = await api.get("/chapter/comment", {
        params: { chapterId: cleanId, qna: isQuestion ? 1 : 0, limit: 25 },
        headers,
        timeout: 12000,
      });
      const fresh = res?.data?.data ?? res?.data?.comments;
      if (Array.isArray(fresh)) {
        const clean = stripTempComments(fresh).slice(0, MAX_CACHED_COMMENTS);
        setMemoryCache(cacheKey, clean);
        AsyncStorage.setItem(
          `${COMMENTS_STORAGE_PREFIX}${cacheKey}`,
          JSON.stringify(clean)
        ).catch(() => {});
        return clean;
      }
      return null;
    } catch {
      return null;
    } finally {
      prefetchInFlight.delete(cacheKey);
    }
  })();

  prefetchInFlight.set(cacheKey, reqPromise);
  return reqPromise;
}

const triggerHaptic = (_duration = 12) => {};

const formatDate = (iso: string): string => {
  try {
    const d = new Date(iso);
    const ts = d.getTime();
    if (isNaN(ts)) return "";
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 45) return "Just now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
    if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d`;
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

/* -------------------------------------------------------------------------
 * Memoized Subcomponents & Icons
 * ---------------------------------------------------------------------- */

const TrashIcon = memo(({ size = 14 }: { size?: number }) => (
  <Svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={DANGER}
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Polyline points="3 6 5 6 21 6" />
    <Path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <Line x1="10" y1="11" x2="10" y2="17" />
    <Line x1="14" y1="11" x2="14" y2="17" />
  </Svg>
));

const SendArrowIcon = memo(() => (
  <Svg
    width={19}
    height={19}
    viewBox="0 0 24 24"
    fill="none"
    stroke="#090c14"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Line x1="12" y1="19" x2="12" y2="5" />
    <Polyline points="5 12 12 5 19 12" />
  </Svg>
));

const CommentSkeleton = memo(() => (
  <View style={styles.skeletonList}>
    {Array.from({ length: 4 }).map((_, index) => (
      <View key={`comment-skelly-${index}`} style={styles.skeletonRow}>
        <Shimmer
          shimmerColors={SKELETON_COLORS}
          duration={1400}
          style={styles.skeletonAvatar}
        />
        <View style={styles.skeletonContent}>
          <View style={styles.skeletonMeta}>
            <Shimmer
              shimmerColors={SKELETON_COLORS}
              duration={1400}
              style={styles.skeletonName}
            />
            <Shimmer
              shimmerColors={SKELETON_COLORS}
              duration={1400}
              style={styles.skeletonHandle}
            />
          </View>
          <Shimmer
            shimmerColors={SKELETON_COLORS}
            duration={1400}
            style={styles.skeletonLine}
          />
          {index % 2 === 0 ? (
            <Shimmer
              shimmerColors={SKELETON_COLORS}
              duration={1400}
              style={styles.skeletonLineShort}
            />
          ) : null}
        </View>
      </View>
    ))}
  </View>
));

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
  reload?: () => void;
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
  isSelected: boolean;
  authorName: string;
  authorHandle: string;
  authorImage: string;
  onPressInMine: (e: any) => void;
  onLongPressMine: (item: Comment, e: any) => void;
  onPressProfile: (item: Comment) => void;
}

const CommentRow = memo(
  ({
    item,
    isMine,
    isSelected,
    authorName,
    authorHandle,
    authorImage,
    onPressInMine,
    onLongPressMine,
    onPressProfile,
  }: CommentRowProps) => {
    const handleProfileTap = useCallback(() => {
      onPressProfile(item);
    }, [item, onPressProfile]);

    const handleLongPressRow = useCallback(
      (e: any) => {
        onLongPressMine(item, e);
      },
      [item, onLongPressMine]
    );

    const isPending = Boolean(item.isPosting);

    return (
      <Pressable
        onPressIn={isMine ? onPressInMine : undefined}
        delayLongPress={HOLD_DURATION_MS}
        onLongPress={isMine ? handleLongPressRow : undefined}
        style={({ pressed }) => [
          styles.commentItemWrapper,
          isPending && styles.commentItemPosting,
          isSelected && styles.commentItemSelected,
          pressed && isMine && styles.commentItemPressed,
        ]}
      >
        <View style={styles.commentItem}>
          <TouchableOpacity activeOpacity={0.75} onPress={handleProfileTap}>
            <CachedImage
              uri={authorImage}
              label={authorName}
              style={styles.userAvatar}
              letterSize={14}
              transition={0}
            />
          </TouchableOpacity>
          <View style={styles.commentContent}>
            <View style={styles.commentMeta}>
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={handleProfileTap}
                style={styles.authorTouchRow}
              >
                <Text
                  style={[styles.userName, isPending && styles.textSubtleGray]}
                  numberOfLines={1}
                >
                  {authorName}
                </Text>
                <Text style={styles.userHandle} numberOfLines={1}>
                  @{authorHandle}
                </Text>
              </TouchableOpacity>
              <Text style={styles.commentDate}>
                {isPending ? "Posting..." : formatDate(item.createdAt)}
              </Text>
            </View>
            <Text style={[styles.commentText, isPending && styles.textSubtleGray]}>
              {item.text}
            </Text>
          </View>
        </View>
      </Pressable>
    );
  }
);

interface CommentInputBarProps {
  visible: boolean;
  inputAnimatedStyle: any;
  restoreDraftSignal: { id: number; text: string } | null;
  onSend: (trimmedText: string) => void;
}

const CommentInputBar = memo(
  ({
    visible,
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
    const canSend = Boolean(trimmed);

    const handleSubmit = useCallback(() => {
      if (!canSend) return;
      const toSend = trimmed;
      setText("");
      onSend(toSend);
    }, [canSend, trimmed, onSend]);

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
              multiline={true}
              maxLength={500}
              editable={true}
              selectionColor={ACCENT}
            />

            <PopButton onPress={canSend ? handleSubmit : undefined}>
              <View
                style={[styles.sendBtn, !canSend && styles.sendBtnDisabled]}
              >
                <SendArrowIcon />
              </View>
            </PopButton>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    );
  }
);

/* -------------------------------------------------------------------------
 * MAIN COMPONENT: CommentsDrawer
 * ---------------------------------------------------------------------- */

const CommentsDrawer = ({
  visible,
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
  const [fetchError, setFetchError] = useState<"offline" | "error" | null>(null);
  const [cachedUserAvatar, setCachedUserAvatar] = useState<string>("");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const mountedRef = useRef(true);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const nextCursorRef = useRef<string | null>(null);
  const totalCountRef = useRef(totalCount);
  totalCountRef.current = totalCount;
  const deletingIdsRef = useRef<Set<string>>(new Set());
  const fetchAbortRef = useRef<AbortController | null>(null);
  const appendAbortRef = useRef<AbortController | null>(null);
  const shimmerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSendTapRef = useRef(0);
  const isAtTopRef = useRef(true);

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
      if (shimmerTimerRef.current) clearTimeout(shimmerTimerRef.current);
    };
  }, []);

  // Floating delete menu & confirmation bottom sheet states
  const [activeMenu, setActiveMenu] = useState<{
    comment: Comment;
    x: number;
    y: number;
  } | null>(null);
  const [confirmComment, setConfirmComment] = useState<Comment | null>(null);
  const [selectedProfileUser, setSelectedProfileUser] = useState<any | null>(null);
  const [showProfileSheet, setShowProfileSheet] = useState(false);

  const touchCoordsRef = useRef<{ pageX: number; pageY: number }>({
    pageX: windowWidth / 2,
    pageY: 300,
  });

  const translateY = useSharedValue(drawerHeight);
  const context = useSharedValue({ y: 0 });
  const keyboardOffset = useSharedValue(0);
  const scrollOffset = useSharedValue(0);
  const hasActiveMenuSV = useSharedValue(0);

  const menuAnimScale = useSharedValue(0.92);
  const menuAnimOpacity = useSharedValue(0);

  const confirmSheetTranslateY = useSharedValue(CONFIRM_SHEET_HEIGHT);
  const confirmContext = useSharedValue({ y: 0 });

  const closeDeleteMenu = useCallback(() => {
    hasActiveMenuSV.value = 0;
    setActiveMenu(null);
  }, [hasActiveMenuSV]);

  const openConfirmSheet = useCallback(
    (comment: Comment) => {
      setConfirmComment(comment);
      confirmSheetTranslateY.value = CONFIRM_SHEET_HEIGHT;
      confirmSheetTranslateY.value = withTiming(0, {
        duration: 200,
        easing: Easing.out(Easing.cubic),
      });
    },
    [confirmSheetTranslateY]
  );

  const closeConfirmSheet = useCallback(() => {
    confirmSheetTranslateY.value = withTiming(
      CONFIRM_SHEET_HEIGHT,
      { duration: 160, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(setConfirmComment)(null);
      }
    );
  }, [confirmSheetTranslateY]);

  const closeDrawer = useCallback(() => {
    Keyboard.dismiss();
    hasActiveMenuSV.value = 0;
    setActiveMenu(null);
    setConfirmComment(null);
    translateY.value = withTiming(
      drawerHeightSV.value,
      { duration: 200, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(onClose)();
      }
    );
  }, [onClose, drawerHeightSV, translateY, hasActiveMenuSV]);

  // Android Hardware Back stack: ProfileSheet -> ConfirmSheet -> DeleteMenu -> Drawer
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (showProfileSheet) {
        setShowProfileSheet(false);
        return true;
      }
      if (confirmComment) {
        closeConfirmSheet();
        return true;
      }
      if (activeMenu) {
        closeDeleteMenu();
        return true;
      }
      closeDrawer();
      return true;
    });
    return () => sub.remove();
  }, [
    visible,
    showProfileSheet,
    confirmComment,
    activeMenu,
    closeConfirmSheet,
    closeDeleteMenu,
    closeDrawer,
  ]);

  useEffect(() => {
    hasActiveMenuSV.value = activeMenu ? 1 : 0;
    if (activeMenu) {
      menuAnimScale.value = 0.92;
      menuAnimOpacity.value = 0;
      menuAnimScale.value = withTiming(1, {
        duration: 120,
        easing: Easing.out(Easing.cubic),
      });
      menuAnimOpacity.value = withTiming(1, { duration: 100 });
    }
  }, [activeMenu, hasActiveMenuSV, menuAnimScale, menuAnimOpacity]);

  useEffect(() => {
    if (!visible) return;
    if (!user?.image) {
      if (reloadUser) reloadUser().catch(() => {});
      AsyncStorage.multiGet(["cached_user_profile", "recent_session_account"])
        .then(([profile, session]) => {
          if (!mountedRef.current) return;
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

  const fetchComments = useCallback(
    async (
      cursorId: string | null = null,
      append = false,
      hasHydratedCache = false
    ) => {
      if (!chapterId) {
        setLoading(false);
        setLoadingMore(false);
        return;
      }

      const cacheKey = commentsCacheKey(chapterId, isQuestion);
      const hasKnownData =
        hasHydratedCache ||
        commentsMemoryCache.has(cacheKey) ||
        getPendingPosts(cacheKey).length > 0;

      if (!isConnected) {
        setLoading(false);
        setLoadingMore(false);
        if (!append && !hasKnownData) {
          setFetchError("offline");
        }
        return;
      }

      if (!append) {
        fetchAbortRef.current?.abort();
        if (shimmerTimerRef.current) {
          clearTimeout(shimmerTimerRef.current);
          shimmerTimerRef.current = null;
        }
        setFetchError(null);
      } else {
        appendAbortRef.current?.abort();
      }

      const controller = new AbortController();
      if (append) {
        appendAbortRef.current = controller;
      } else {
        fetchAbortRef.current = controller;
      }

      if (append) {
        setLoadingMore(true);
      } else if (!hasKnownData) {
        setLoading(true);
        // Hard shimmer cap: never stay stuck in skeleton on Vercel cold starts
        shimmerTimerRef.current = setTimeout(() => {
          if (mountedRef.current && fetchAbortRef.current === controller) {
            setLoading(false);
            setFetchError("error");
          }
        }, SHIMMER_HARD_CAP_MS);
      }

      try {
        await ensurePendingDeletesLoaded();

        // Coalesce with any in-flight prefetchComments call to avoid duplicate cold-start queries
        if (!append && !cursorId) {
          const inflightPrefetch = prefetchInFlight.get(cacheKey);
          if (inflightPrefetch) {
            const prefetched = await inflightPrefetch;
            if (controller.signal.aborted || !mountedRef.current) return;
            if (Array.isArray(prefetched)) {
              setFetchError(null);
              const valid = prefetched.filter(
                (c) => !pendingDeleteIds.has(String(c._id))
              );
              const merged = mergeWithPending(cacheKey, valid);
              setComments((prev) =>
                areCommentListsEqual(prev, merged) ? prev : merged
              );
              const pendingCount = getPendingPosts(cacheKey).length;
              updateTotalCount(
                Math.max(valid.length + pendingCount, totalCountRef.current)
              );
              return;
            }
          }
        }

        const headers = await buildAuthHeaders(accessToken, user?.email);
        if (controller.signal.aborted || !mountedRef.current) return;

        const res = await api.get("/chapter/comment", {
          params: {
            chapterId,
            qna: isQuestion ? 1 : 0,
            limit: 25,
            ...(cursorId ? { cursor: cursorId } : {}),
          },
          headers,
          timeout: 12000,
          signal: controller.signal,
        });

        if (controller.signal.aborted || !mountedRef.current) return;

        const freshComments = res?.data?.data ?? res?.data?.comments;
        const serverHasMore = Boolean(res?.data?.hasMore);
        const serverNextCursor =
          typeof res?.data?.nextCursor === "string" ? res.data.nextCursor : null;
        const serverTotal =
          typeof res?.data?.total === "number" ? res.data.total : null;

        if (Array.isArray(freshComments)) {
          setFetchError(null);
          const valid = stripTempComments(freshComments).filter(
            (c) => !pendingDeleteIds.has(String(c._id))
          );
          if (append) {
            setComments((prev) => {
              const seenIds = new Set(prev.map((c) => String(c._id)));
              return [
                ...prev,
                ...valid.filter((c) => !seenIds.has(String(c._id))),
              ];
            });
          } else {
            // Persist even empty [] so reopening a 0-comment chapter paints immediately
            persistCommentsCache(cacheKey, valid, onCommentsUpdated);
            const merged = mergeWithPending(cacheKey, valid);
            setComments((prev) =>
              areCommentListsEqual(prev, merged) ? prev : merged
            );
          }

          nextCursorRef.current =
            serverNextCursor ||
            (serverHasMore && valid.length > 0
              ? String(valid[valid.length - 1]._id)
              : null);
          setHasMore(
            serverHasMore && Boolean(nextCursorRef.current || valid.length > 0)
          );
          const pendingCount = getPendingPosts(cacheKey).length;
          const hiddenPendingDeleteCount = Array.isArray(freshComments)
            ? freshComments.filter((c) => pendingDeleteIds.has(String(c?._id))).length
            : 0;
          if (serverTotal !== null) {
            const adjustedServerTotal = Math.max(0, serverTotal - hiddenPendingDeleteCount);
            updateTotalCount(
              Math.max(adjustedServerTotal + pendingCount, valid.length + pendingCount)
            );
          } else if (!append) {
            updateTotalCount(Math.max(valid.length + pendingCount, totalCountRef.current));
          }
        } else if (!append && !hasKnownData) {
          setFetchError("error");
          setHasMore(false);
          nextCursorRef.current = null;
        }
      } catch (err: any) {
        if (controller.signal.aborted || !mountedRef.current) return;
        console.warn("Comments fetch warning:", err?.message || err);
        if (!append && !hasKnownData) {
          setFetchError("error");
        }
      } finally {
        if (!append && shimmerTimerRef.current) {
          clearTimeout(shimmerTimerRef.current);
          shimmerTimerRef.current = null;
        }
        if (mountedRef.current) {
          if (append && appendAbortRef.current === controller) {
            setLoadingMore(false);
          } else if (!append && (!fetchAbortRef.current || fetchAbortRef.current === controller)) {
            setLoading(false);
            setLoadingMore(false);
          }
        }
      }
    },
    [
      chapterId,
      isQuestion,
      isConnected,
      accessToken,
      user?.email,
      onCommentsUpdated,
      updateTotalCount,
    ]
  );

  // Unified open/hydrate/fetch lifecycle (eliminates 0-comment shimmer race condition)
  useEffect(() => {
    if (!visible) {
      setLoading(false);
      setLoadingMore(false);
      fetchAbortRef.current?.abort();
      if (shimmerTimerRef.current) {
        clearTimeout(shimmerTimerRef.current);
        shimmerTimerRef.current = null;
      }
      translateY.value = withTiming(drawerHeight, {
        duration: 180,
        easing: Easing.in(Easing.cubic),
      });
      hasActiveMenuSV.value = 0;
      setActiveMenu(null);
      setConfirmComment(null);
      setShowProfileSheet(false);
      return;
    }

    translateY.value = drawerHeight;
    translateY.value = withTiming(0, {
      duration: 240,
      easing: Easing.out(Easing.cubic),
    });
    nextCursorRef.current = null;
    setHasMore(false);
    setFetchError(null);

    if (!chapterId) {
      setComments([]);
      setLoading(false);
      return;
    }

    const cacheKey = commentsCacheKey(chapterId, isQuestion);
    const resetCount =
      typeof initialTotalRef.current === "number"
        ? Math.max(0, initialTotalRef.current)
        : 0;
    totalCountRef.current = resetCount;
    setTotalCount(resetCount);

    const memHit = getMemoryCache(cacheKey);
    const fallbackInit = initialCommentsRef.current;
    const pendingNow = getPendingPosts(cacheKey);
    const expectedNonEmpty = resetCount > 0;

    if (memHit !== undefined && (!expectedNonEmpty || memHit.length > 0)) {
      const clean = stripTempComments(memHit);
      setComments(mergeWithPending(cacheKey, clean));
      setLoading(false);
      void fetchComments(null, false, true);
      return;
    }

    if (Array.isArray(fallbackInit) && fallbackInit.length > 0) {
      const valid = stripTempComments(fallbackInit);
      setMemoryCache(cacheKey, valid);
      setComments(mergeWithPending(cacheKey, valid));
      setLoading(false);
      void fetchComments(null, false, true);
      return;
    }

    if (pendingNow.length > 0) {
      setComments(pendingNow);
      setLoading(false);
      void fetchComments(null, false, true);
      return;
    }

    // Check AsyncStorage before showing shimmer; ignore stale empty [] if count > 0
    let cancelled = false;
    setLoading(true);
    AsyncStorage.getItem(`${COMMENTS_STORAGE_PREFIX}${cacheKey}`)
      .then((raw) => {
        if (cancelled || !mountedRef.current) return;
        let hydratedFromDisk = false;
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && (!expectedNonEmpty || parsed.length > 0)) {
              const valid = stripTempComments(parsed);
              setMemoryCache(cacheKey, valid);
              setComments(mergeWithPending(cacheKey, valid));
              setLoading(false);
              hydratedFromDisk = true;
            }
          } catch {}
        }
        void fetchComments(null, false, hydratedFromDisk);
      })
      .catch(() => {
        if (!cancelled && mountedRef.current) {
          void fetchComments(null, false, false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [visible, chapterId, isQuestion]);

  // Auto-recover if drawer opened while offline or before auth settled, and flush pending deletes
  useEffect(() => {
    if (visible && chapterId && isConnected) {
      void flushPendingCommentDeletes(accessToken, user?.email).then(() => {
        if (fetchError === "offline" && mountedRef.current) {
          setFetchError(null);
          void fetchComments(null, false, comments.length > 0);
        }
      });
    }
  }, [visible, chapterId, isConnected, fetchError, fetchComments, comments.length, accessToken, user?.email]);

  // Android keyboard sync without double-jump layout fights
  const syncAndroidKeyboardOffset = useCallback(
    (kbHeight: number, layoutHeight: number, animate: boolean) => {
      if (kbHeight <= 0) {
        keyboardOffsetNowRef.current = 0;
        keyboardOffset.value = animate
          ? withTiming(0, { duration: 150, easing: Easing.out(Easing.cubic) })
          : 0;
        return;
      }
      const shrunkByOS = Math.max(0, baseHeightRef.current - layoutHeight);
      const isEdgeToEdge = shrunkByOS <= 20;
      const needed = isEdgeToEdge
        ? kbHeight + effectiveBottomInsetRef.current
        : Math.max(0, kbHeight - shrunkByOS);
      keyboardOffsetNowRef.current = needed;
      if (!isEdgeToEdge || !animate) {
        keyboardOffset.value = needed;
      } else {
        keyboardOffset.value = withTiming(needed, {
          duration: 150,
          easing: Easing.out(Easing.cubic),
        });
      }
    },
    [keyboardOffset]
  );

  const handleRootLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      if (typeof h !== "number" || h <= 0) return;
      containerHeightRef.current = h;
      if (kbHeightRef.current <= 0) {
        baseHeightRef.current = h;
        setContainerHeight(h);
      } else {
        syncAndroidKeyboardOffset(kbHeightRef.current, h, false);
      }
    },
    [syncAndroidKeyboardOffset]
  );

  useEffect(() => {
    if (Platform.OS === "ios") {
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

  const closedBottomPad = Math.max(
    effectiveBottomInset,
    Platform.OS === "ios" ? 28 : 16
  );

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

  const confirmBackdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      confirmSheetTranslateY.value,
      [0, CONFIRM_SHEET_HEIGHT],
      [0.6, 0],
      Extrapolation.CLAMP
    ),
  }));

  const nativeScrollGesture = useMemo(() => Gesture.Native(), []);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(10)
        .simultaneousWithExternalGesture(nativeScrollGesture)
        .onStart(() => {
          "worklet";
          if (hasActiveMenuSV.value === 1) {
            runOnJS(closeDeleteMenu)();
          }
          context.value = { y: translateY.value };
        })
        .onUpdate((event) => {
          "worklet";
          if (scrollOffset.value <= 0 && event.translationY > 0) {
            translateY.value = Math.max(0, context.value.y + event.translationY);
          }
        })
        .onEnd((event) => {
          "worklet";
          if (
            translateY.value > CLOSE_THRESHOLD ||
            (scrollOffset.value <= 0 &&
              event.velocityY > 650 &&
              event.translationY > 15)
          ) {
            translateY.value = withTiming(
              drawerHeightSV.value,
              { duration: 200, easing: Easing.in(Easing.cubic) },
              (finished) => {
                if (finished) runOnJS(onClose)();
              }
            );
          } else {
            translateY.value = withTiming(0, {
              duration: 180,
              easing: Easing.out(Easing.cubic),
            });
          }
        }),
    [
      hasActiveMenuSV,
      closeDeleteMenu,
      context,
      drawerHeightSV,
      nativeScrollGesture,
      onClose,
      scrollOffset,
      translateY,
    ]
  );

  const confirmPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(10)
        .onStart(() => {
          "worklet";
          confirmContext.value = { y: confirmSheetTranslateY.value };
        })
        .onUpdate((event) => {
          "worklet";
          if (event.translationY > 0) {
            confirmSheetTranslateY.value = event.translationY;
          }
        })
        .onEnd((event) => {
          "worklet";
          if (event.translationY > 70 || event.velocityY > 550) {
            confirmSheetTranslateY.value = withTiming(
              CONFIRM_SHEET_HEIGHT,
              { duration: 150, easing: Easing.in(Easing.cubic) },
              (finished) => {
                if (finished) runOnJS(setConfirmComment)(null);
              }
            );
          } else {
            confirmSheetTranslateY.value = withTiming(0, {
              duration: 140,
              easing: Easing.out(Easing.cubic),
            });
          }
        }),
    [confirmContext, confirmSheetTranslateY]
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateY.value,
      [0, drawerHeightSV.value],
      [0.6, 0],
      Extrapolation.CLAMP
    ),
  }));

  const isMyComment = useCallback(
    (item: Comment) => {
      if (!user) return false;
      const myId = String(user._id || "");
      const authorId = String(item?.by?._id || "");
      if (myId && authorId && myId === authorId) return true;

      const myEmail = (user.email || "").trim().toLowerCase();
      const commentEmail = String((item as any).userEmail || "")
        .trim()
        .toLowerCase();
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
        item.by?.name ||
        (item as any).userName ||
        (isMine ? user?.name || "You" : "Anonymous");
      const rawHandle =
        item.by?.userId ||
        (item as any).userHandle ||
        (isMine ? user?.userId || "user" : "user");
      const cleanHandle = String(rawHandle || "user").replace(/^@+/, "").trim();

      const image = isMine
        ? avatarUri(user, "sm") ||
          cachedUserAvatar ||
          avatarUri(item.by as any, "sm") ||
          (item as any).userImage ||
          ""
        : avatarUri(item.by as any, "sm") || (item as any).userImage || "";

      const byObj = typeof item.by === "object" ? (item.by as any) : null;
      const authorId = byObj?._id
        ? String(byObj._id)
        : typeof item.by === "string"
          ? item.by
          : isMine
            ? String(user?._id || "")
            : undefined;
      const authorBio = byObj?.bio || (isMine ? user?.bio || "" : "");
      const authorProfession =
        byObj?.profession ||
        (item as any)?.userProfession ||
        (isMine ? (user as any)?.profession : "");
      const authorVisibility =
        byObj?.visibility || (isMine ? user?.visibility || "Public" : "Public");
      const authorStreak = Math.max(
        0,
        Number(
          byObj?.streakData?.currentStreak ??
            byObj?.streak ??
            (isMine ? user?.streakData?.currentStreak ?? user?.streak ?? 0 : 0)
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

  const handleOpenUserProfile = useCallback(
    (item: Comment) => {
      const authorObj = getCommentDisplay(item);
      if (!authorObj) return;
      setSelectedProfileUser(authorObj);
      setShowProfileSheet(true);
    },
    [getCommentDisplay]
  );

  const handleLongPress = useCallback(
    (item: Comment, e: any) => {
      if (!isMyComment(item)) return;
      triggerHaptic(12);

      const touchX =
        e.nativeEvent?.pageX ??
        touchCoordsRef.current.pageX ??
        windowWidth / 2;
      const touchY =
        e.nativeEvent?.pageY ?? touchCoordsRef.current.pageY ?? 300;

      let targetX =
        touchX > windowWidth / 2 ? touchX - BUTTON_WIDTH - 10 : touchX + 10;
      targetX = Math.max(16, Math.min(targetX, windowWidth - BUTTON_WIDTH - 16));

      let targetY = touchY - BUTTON_HEIGHT - 12;
      const drawerTop = Math.max(0, containerHeight - effectiveDrawerHeight);
      const inputClearance =
        (kbHeightRef.current > 0
          ? keyboardOffsetNowRef.current
          : effectiveBottomInset) +
        76 +
        BUTTON_HEIGHT +
        12;
      const maxY = Math.max(drawerTop + 16, containerHeight - inputClearance);

      if (targetY < drawerTop + 50) {
        targetY = touchY + 16;
      }
      targetY = Math.max(drawerTop + 16, Math.min(targetY, maxY));

      setActiveMenu({ comment: item, x: targetX, y: targetY });
    },
    [
      isMyComment,
      windowWidth,
      containerHeight,
      effectiveDrawerHeight,
      effectiveBottomInset,
    ]
  );

  const executeCommentDeletion = useCallback(
    async (targetComment: Comment) => {
      if (!targetComment || !targetComment._id) return;

      const commentIdToDelete = targetComment._id;
      if (deletingIdsRef.current.has(commentIdToDelete)) return;

      const cacheKey = commentsCacheKey(chapterId, isQuestion);
      const isPendingOptimistic =
        Boolean(targetComment.isPosting) ||
        String(commentIdToDelete).startsWith("posting_") ||
        getPendingPosts(cacheKey).some((c) => c._id === commentIdToDelete);

      if (isPendingOptimistic) {
        cancelledTempIds.add(commentIdToDelete);
        removePendingPost(cacheKey, commentIdToDelete);
        closeConfirmSheet();
        triggerHaptic(12);
        setComments((prev) => {
          const updated = prev.filter((c) => c._id !== commentIdToDelete);
          persistCommentsCache(cacheKey, updated, onCommentsUpdated);
          return updated;
        });
        updateTotalCount(totalCountRef.current - 1);
        showToast({ title: "Comment deleted" });
        return;
      }

      if (!isConnected) {
        closeConfirmSheet();
        showToast({ title: "Please connect to the Internet." });
        return;
      }

      deletingIdsRef.current.add(commentIdToDelete);
      closeConfirmSheet();
      triggerHaptic(12);

      let removedIndex = 0;

      setComments((prev) => {
        const idx = prev.findIndex((c) => c._id === commentIdToDelete);
        removedIndex = idx >= 0 ? idx : 0;
        const updated = prev.filter((c) => c._id !== commentIdToDelete);
        persistCommentsCache(cacheKey, updated, onCommentsUpdated);
        return updated;
      });
      updateTotalCount(totalCountRef.current - 1);
      await addPendingDelete(commentIdToDelete, chapterId);

      await enqueueThreadMutation(cacheKey, async () => {
        try {
          const headers = await buildAuthHeaders(accessToken, user?.email);
          const res = await deleteCommentOnServer(
            commentIdToDelete,
            chapterId,
            headers
          );

          if (res?.data?.success) {
            await removePendingDelete(commentIdToDelete);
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
          const status = err?.response?.status;
          if (status === 404) {
            // Already deleted on server
            await removePendingDelete(commentIdToDelete);
            if (mountedRef.current) {
              showToast({ title: "Comment deleted" });
            }
          } else if (status === 403 || status === 400) {
            await removePendingDelete(commentIdToDelete);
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
              showToast({
                title:
                  err?.response?.data?.message ||
                  (status === 403
                    ? "You can only delete your own comment."
                    : "Could not delete comment."),
              });
            }
          } else {
            // Transient/network error: keep in @pending_comment_deletes so it flushes on reconnect/reopen
            console.warn(
              "Delete comment transient warning:",
              err?.response?.status || err?.code || err?.message
            );
            if (mountedRef.current) {
              showToast({ title: "Comment deleted" });
            }
          }
        } finally {
          deletingIdsRef.current.delete(commentIdToDelete);
        }
      });
    },
    [
      chapterId,
      isQuestion,
      isConnected,
      accessToken,
      user?.email,
      closeConfirmSheet,
      onCommentsUpdated,
      showToast,
      updateTotalCount,
    ]
  );

  // 0ms Instagram/YouTube-style instant optimistic POST with background sync
  const handleSend = useCallback(
    async (submittedText: string) => {
      const now = Date.now();
      if (now - lastSendTapRef.current < SEND_COOLDOWN_MS) {
        setRestoreDraftSignal({ id: now, text: submittedText });
        return;
      }

      if (!isConnected) {
        setRestoreDraftSignal({ id: now, text: submittedText });
        showToast({ title: "Please connect to the Internet." });
        return;
      }

      const trimmed = submittedText.trim();
      if (!trimmed) return;

      const validChapterId = String(chapterId || "").trim();
      if (
        !validChapterId ||
        validChapterId === "undefined" ||
        validChapterId === "null"
      ) {
        setRestoreDraftSignal({ id: now, text: trimmed });
        showToast({ title: "Content reference missing. Please reopen." });
        return;
      }

      lastSendTapRef.current = now;
      const clientRequestId = `req_${now}_${Math.random().toString(36).substring(2, 8)}`;
      const tempId = `posting_${now}_${Math.random().toString(36).substring(2, 6)}`;
      const myAvatar =
        avatarUri(user, "sm") || cachedUserAvatar || user?.image || "";

      const optimisticComment: Comment = {
        _id: tempId,
        clientRequestId,
        isPosting: false,
        by: {
          _id: user?._id || "temp_user",
          name: user?.name || "You",
          userId: user?.userId || "you",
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
      addPendingPost(cacheKey, optimisticComment);
      setFetchError(null);
      setComments((prev) => [optimisticComment, ...prev]);
      updateTotalCount(totalCountRef.current + 1);
      triggerHaptic(10);

      void enqueueThreadMutation(cacheKey, async () => {
        try {
          if (cancelledTempIds.has(tempId)) {
            cancelledTempIds.delete(tempId);
            return;
          }

          const headers = await buildAuthHeaders(accessToken, user?.email);
          const payload = {
            chapterId: validChapterId,
            text: trimmed,
            isQna: Boolean(isQuestion),
            qna: isQuestion ? 1 : 0,
            clientRequestId,
          };
          const requestConfig = { headers, timeout: 12000 };

          const postCommentOnce = async () => {
            return await api.post("/chapter/comment/add", payload, requestConfig);
          };

          let res: any;
          try {
            res = await postCommentOnce();
          } catch (firstErr: any) {
            const status = firstErr?.response?.status;
            const isTransient =
              !firstErr?.isOfflineBlocked &&
              (!status || status >= 500 || firstErr?.code === "ECONNABORTED");
            if (!isTransient) throw firstErr;
            // Safe idempotent retry using the same clientRequestId
            res = await postCommentOnce();
          }

          const isSuccess =
            res?.data?.success === true ||
            res?.status === 200 ||
            res?.status === 201;

          if (!isSuccess) {
            throw new Error(res?.data?.message || "Failed to post comment");
          }

          const realComment = res.data?.comment || res.data?.data;
          if (!realComment?._id) {
            throw new Error("Invalid server response");
          }
          const realId = String(realComment._id);

          // If user deleted this comment while Vercel POST was still in-flight
          if (cancelledTempIds.has(tempId)) {
            cancelledTempIds.delete(tempId);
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
              profileLevel:
                user?.profileLevel || realComment?.by?.profileLevel || 1,
            },
            userEmail: user?.email,
            text: trimmed,
          };

          void trackEvent("comment_post", {
            chapter_id: validChapterId,
            is_qna: Boolean(isQuestion),
          });

          removePendingPost(cacheKey, tempId);

          if (mountedRef.current) {
            setComments((prev) => {
              const withoutDup = prev.filter(
                (c) =>
                  c._id !== realId &&
                  (!c.clientRequestId ||
                    c.clientRequestId !== clientRequestId ||
                    c._id === tempId)
              );
              const replaced = withoutDup.some((c) => c._id === tempId);
              const next = replaced
                ? withoutDup.map((c) =>
                    c._id === tempId ? finalizedComment : c
                  )
                : [finalizedComment, ...withoutDup];
              persistCommentsCache(cacheKey, next, onCommentsUpdated);
              return next;
            });
          } else {
            const cachedList = stripTempComments(
              getMemoryCache(cacheKey) || []
            );
            const updatedCache = [
              finalizedComment,
              ...cachedList.filter(
                (c) =>
                  String(c._id) !== realId &&
                  (!clientRequestId || c.clientRequestId !== clientRequestId)
              ),
            ];
            persistCommentsCache(cacheKey, updatedCache, onCommentsUpdated);
          }
        } catch (err: any) {
          removePendingPost(cacheKey, tempId);
          if (cancelledTempIds.has(tempId)) {
            cancelledTempIds.delete(tempId);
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
          console.warn(
            "Comment post warning:",
            err?.response?.status || err?.code || err?.message
          );
          recordCrashlyticsError(err, `comment_post:${validChapterId}`);
          updateTotalCount(totalCountRef.current - 1);
          if (mountedRef.current) {
            setComments((prev) => prev.filter((c) => c._id !== tempId));
            setRestoreDraftSignal({ id: Date.now(), text: trimmed });
          }
          if (!err?.isOfflineBlocked) {
            if (visibleRef.current && mountedRef.current) {
              showToast({ title: msg });
            } else {
              showToast({ title: "Comment failed to send. Reopen comments to retry." });
            }
          }
        }
      });
    },
    [
      isConnected,
      chapterId,
      isQuestion,
      user,
      cachedUserAvatar,
      accessToken,
      onCommentsUpdated,
      showToast,
      updateTotalCount,
    ]
  );

  const handlePressInMine = useCallback((e: any) => {
    touchCoordsRef.current = {
      pageX: e.nativeEvent.pageX,
      pageY: e.nativeEvent.pageY,
    };
  }, []);

  const selectedId = activeMenu?.comment?._id || confirmComment?._id || null;

  const renderComment = useCallback(
    ({ item }: { item: Comment }) => {
      if (!item || !item._id || typeof item.text !== "string") {
        return null;
      }

      const isMine = isMyComment(item);
      const author = getCommentDisplay(item);

      return (
        <CommentRow
          item={item}
          isMine={isMine}
          isSelected={selectedId === item._id}
          authorName={author.name}
          authorHandle={author.handle}
          authorImage={author.image}
          onPressInMine={handlePressInMine}
          onLongPressMine={handleLongPress}
          onPressProfile={handleOpenUserProfile}
        />
      );
    },
    [
      isMyComment,
      getCommentDisplay,
      selectedId,
      handlePressInMine,
      handleLongPress,
      handleOpenUserProfile,
    ]
  );

  const commentKeyExtractor = useCallback(
    (item: any, index: number) => String(item?._id ?? index),
    []
  );

  const handleListScroll = useCallback(
    (e: any) => {
      const y = e.nativeEvent.contentOffset.y;
      const nowAtTop = y <= 2;
      if (nowAtTop !== isAtTopRef.current) {
        isAtTopRef.current = nowAtTop;
        scrollOffset.value = nowAtTop ? 0 : 10;
      }
    },
    [scrollOffset]
  );

  const handleEndReached = useCallback(() => {
    if (hasMore && !loading && !loadingMore && nextCursorRef.current) {
      void fetchComments(nextCursorRef.current, true, true);
    }
  }, [hasMore, loading, loadingMore, fetchComments]);

  const handleScrollBeginDrag = useCallback(() => {
    if (activeMenu) closeDeleteMenu();
  }, [activeMenu, closeDeleteMenu]);

  const handleRetryFetch = useCallback(() => {
    setFetchError(null);
    void fetchComments(null, false, false);
  }, [fetchComments]);

  if (!visible) return null;

  return (
    <GestureHandlerRootView
      onLayout={handleRootLayout}
      style={[styles.rootContainer, { zIndex: 9999, elevation: 9999 }]}
    >
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={closeDrawer} />
      </Animated.View>

      <GestureDetector gesture={panGesture}>
        <Animated.View
          style={[
            styles.drawer,
            { height: effectiveDrawerHeight },
            animatedStyle,
          ]}
        >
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

          <GestureDetector gesture={nativeScrollGesture}>
            <FlashList
              data={comments}
              extraData={`${selectedId ?? ""}|${loading ? 1 : 0}|${fetchError ?? ""}`}
              keyExtractor={commentKeyExtractor}
              renderItem={renderComment}
              scrollEnabled={true}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator={false}
              scrollEventThrottle={32}
              onScroll={handleListScroll}
              onEndReachedThreshold={0.4}
              onEndReached={handleEndReached}
              onScrollBeginDrag={handleScrollBeginDrag}
              ListFooterComponent={
                loadingMore ? (
                  <View style={styles.footerLoader}>
                    <ActivityIndicator size="small" color={ACCENT} />
                  </View>
                ) : null
              }
              ListEmptyComponent={
                loading ? (
                  <CommentSkeleton />
                ) : fetchError ? (
                  <View style={styles.emptyCommentsBox}>
                    <Text style={styles.emptyTitleText}>
                      {fetchError === "offline"
                        ? "You're Offline"
                        : "Couldn't Load Comments"}
                    </Text>
                    <Text style={styles.emptyText}>
                      {fetchError === "offline"
                        ? "Connect to the internet to view and post comments."
                        : "Something went wrong while loading comments."}
                    </Text>
                    <TouchableOpacity
                      style={styles.retryBtn}
                      activeOpacity={0.82}
                      onPress={handleRetryFetch}
                    >
                      <Text style={styles.retryBtnText}>Retry</Text>
                    </TouchableOpacity>
                  </View>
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
          </GestureDetector>

          <CommentInputBar
            visible={visible}
            inputAnimatedStyle={inputAnimatedStyle}
            restoreDraftSignal={restoreDraftSignal}
            onSend={handleSend}
          />
        </Animated.View>
      </GestureDetector>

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
            ]}
          >
            <Pressable
              style={({ pressed }) => [
                styles.floatingDeleteInner,
                pressed && styles.floatingDeleteInnerPressed,
              ]}
              onPress={() => {
                const target = activeMenu.comment;
                closeDeleteMenu();
                openConfirmSheet(target);
              }}
            >
              <TrashIcon size={14} />
              <Text style={styles.floatingDeleteText}>Delete</Text>
            </Pressable>
          </Animated.View>
        </>
      )}

      {/* Draggable Confirmation Bottom Sheet */}
      {confirmComment && (
        <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
          <Animated.View style={[styles.confirmBackdrop, confirmBackdropStyle]}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={closeConfirmSheet}
            />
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
                  <TrashIcon size={22} />
                </View>

                <Text style={styles.confirmTitle}>Delete comment?</Text>
                <Text style={styles.confirmSubtitle}>
                  Are you sure you want to delete this comment? This action
                  cannot be undone.
                </Text>

                <View style={styles.confirmActions}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.confirmDeleteBtn,
                      pressed && styles.btnPressed,
                    ]}
                    onPress={() => executeCommentDeletion(confirmComment)}
                  >
                    <Text style={styles.confirmDeleteBtnText}>
                      Delete Comment
                    </Text>
                  </Pressable>

                  <Pressable
                    style={({ pressed }) => [
                      styles.confirmCancelBtn,
                      pressed && styles.btnPressed,
                    ]}
                    onPress={closeConfirmSheet}
                  >
                    <Text style={styles.confirmCancelBtnText}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            </Animated.View>
          </GestureDetector>
        </View>
      )}

      {/* Lazy-Mounted User Public Profile Preview Sheet */}
      {showProfileSheet && (
        <UserProfileSheet
          visible={showProfileSheet}
          onClose={() => setShowProfileSheet(false)}
          userIdentifier={
            selectedProfileUser?._id ||
            selectedProfileUser?.userId ||
            selectedProfileUser?.handle
          }
          initialUser={selectedProfileUser}
        />
      )}
    </GestureHandlerRootView>
  );
};

const styles = StyleSheet.create({
  rootContainer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#000000",
    zIndex: 1,
    elevation: 1,
  },
  drawer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: SURFACE_DRAWER,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: BORDER_SUBTLE,
    overflow: "hidden",
    zIndex: 10000,
    elevation: 10000,
  },
  dragHandleArea: {
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  dragHandle: {
    width: 38,
    height: 4,
    backgroundColor: "rgba(255, 255, 255, 0.22)",
    borderRadius: 2,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 20,
    paddingBottom: 14,
    paddingTop: 2,
    borderBottomWidth: 1,
    borderBottomColor: BORDER_HAIRLINE,
  },
  headerText: {
    fontSize: 17.5,
    fontWeight: "700",
    color: "#ffffff",
    letterSpacing: -0.2,
  },
  headerCount: {
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.25)",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  headerCountText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: ACCENT,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingBottom: 24,
    flexGrow: 1,
  },
  footerLoader: {
    paddingVertical: 14,
    alignItems: "center",
  },
  commentItemWrapper: {
    borderRadius: 10,
    paddingHorizontal: 4,
  },
  commentItemPosting: {
    opacity: 0.6,
  },
  textSubtleGray: {
    color: "#9ca3af",
  },
  commentItemSelected: {
    backgroundColor: "rgba(255, 255, 255, 0.06)",
  },
  commentItemPressed: {
    backgroundColor: "rgba(255, 255, 255, 0.03)",
  },
  commentItem: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: BORDER_HAIRLINE,
  },
  userAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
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
  authorTouchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexShrink: 1,
  },
  userName: {
    fontSize: 13.5,
    fontWeight: "600",
    color: "#e5e7eb",
  },
  userHandle: {
    fontSize: 11.5,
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
  skeletonList: {
    paddingTop: 2,
  },
  skeletonRow: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: BORDER_HAIRLINE,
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
    fontWeight: "700",
    fontSize: 16.5,
  },
  emptyText: {
    textAlign: "center",
    color: "#9ca3af",
    fontSize: 13,
    lineHeight: 19,
  },
  retryBtn: {
    marginTop: 12,
    backgroundColor: ACCENT,
    paddingHorizontal: 22,
    paddingVertical: 9,
    borderRadius: 10,
  },
  retryBtnText: {
    color: "#090c14",
    fontSize: 13.5,
    fontWeight: "700",
  },
  inputWrapper: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: Platform.OS === "ios" ? 36 : 18,
    backgroundColor: SURFACE_INPUT_BAR,
    borderTopWidth: 1,
    borderTopColor: BORDER_SUBTLE,
  },
  inputBox: {
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    borderRadius: 22,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 4,
    flexDirection: "row",
    alignItems: "flex-end",
  },
  inputField: {
    flex: 1,
    color: "#ffffff",
    fontSize: 14,
    lineHeight: 20,
    maxHeight: 96,
    paddingVertical: 8,
    paddingRight: 8,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: ACCENT,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 1,
  },
  sendBtnDisabled: {
    opacity: 0.4,
  },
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
    borderRadius: 16,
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
    opacity: 0.72,
  },
  floatingDeleteText: {
    color: DANGER,
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  confirmBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#000000",
    zIndex: 10003,
  },
  confirmSheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    minHeight: CONFIRM_SHEET_HEIGHT,
    backgroundColor: SURFACE_CONFIRM,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: BORDER_SUBTLE,
    zIndex: 10004,
    elevation: 16,
    paddingHorizontal: 22,
    paddingBottom: Platform.OS === "ios" ? 34 : 20,
  },
  confirmDragHandleArea: {
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmDragHandle: {
    width: 38,
    height: 4,
    backgroundColor: "rgba(255, 255, 255, 0.22)",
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
    backgroundColor: "rgba(239, 68, 68, 0.12)",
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
    lineHeight: 19,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  confirmActions: {
    width: "100%",
    gap: 10,
  },
  confirmDeleteBtn: {
    width: "100%",
    height: 46,
    borderRadius: 12,
    backgroundColor: "#dc2626",
    alignItems: "center",
    justifyContent: "center",
  },
  confirmDeleteBtnText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  confirmCancelBtn: {
    width: "100%",
    height: 46,
    borderRadius: 12,
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmCancelBtnText: {
    color: "#d1d5db",
    fontSize: 14.5,
    fontWeight: "600",
  },
  btnPressed: {
    opacity: 0.75,
  },
});

export default CommentsDrawer;