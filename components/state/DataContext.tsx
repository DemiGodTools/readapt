import { AppState, DeviceEventEmitter } from "react-native";
import {
  createContext,
  useRef,
  useState,
  ReactNode,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { GoogleSignin } from "@react-native-google-signin/google-signin";
import { IUser } from "../../types/User";
import { notifyAuthChange, resetAuthState, setAuthSnapshot } from "../../hooks/useAuth";
import { api, setApiUserEmail, setApiAccessToken } from "../../lib/api";
import {
  hydrateRecentReadsFromUser,
  resetUserStorageCache,
  clearUserRecentReadsStorage,
  flushOfflineProgressQueue,
} from "../../lib/userStorage";
import { resetSyncEngine } from "../../lib/syncEngine";
import { resetDownloadsMemoryCache } from "../../lib/downloadManager";
import {
  clearPendingProfileSync,
  flushPendingProfileSync,
  loadPendingProfileSync,
} from "../../lib/onboarding";
import {
  clearPendingAvatarUpload,
  loadPendingAvatarUpload,
  processPendingAvatarUpload,
} from "../../lib/avatarUploadQueue";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { useGlobalAudioActions } from "../../hooks/useGlobalAudio";

type ToastData = {
  title: string;
  time?: number;
};

type ModalData = {
  title: string;
  onCancel?: () => void;
  onConfirm: () => void;
};

type ToastContextType = {
  toast: ToastData | null;
  showToast: (toast: ToastData) => void;
  hideToast: () => void;
};

type ModalContextType = {
  modal: ModalData | null;
  showModal: (modal: ModalData) => void;
  hideModal: () => void;
};

type AudioContextType = {
  playTrack: (track: any, initialPositionSec?: number) => void;
  togglePlay: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  setVolume: (vol: number) => number;
  preloadTrack: (track: any) => void;
  removeAllTracks: () => void;
  updateTrackMetadata?: (track: any) => void;
};

export const AudioContext = createContext<AudioContextType | null>(null);
export const ToastContext = createContext<ToastContextType | null>(null);
export const ModalContext = createContext<ModalContextType | null>(null);
export const UserContext = createContext<{
  user: IUser | null;
  loadingUser: boolean;
  reload: (tokenOverride?: string) => Promise<void>;
  updateUser: (patch: Partial<IUser>) => void;
  logout: () => Promise<void>;
  setAuthSession: (token: string, user?: IUser) => Promise<void>;
} | null>(null);

const USER_CACHE_KEY = "cached_user_profile";

export const DataProvider = ({ children }: { children: ReactNode }) => {
  const [toast, setToast] = useState<ToastData | null>(null);
  const [modal, setModal] = useState<ModalData | null>(null);
  const [user, setUser] = useState<IUser | null>(null);
  const [token, setToken] = useState<string>("");
  const [loadingUser, setLoadingUser] = useState(true);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasHydratedCacheRef = useRef(false);
  const { isConnected } = useNetworkStatus();
  const isConnectedRef = useRef(isConnected);
  isConnectedRef.current = isConnected;
  const wasConnectedRef = useRef(isConnected);

  // Static actions reference — prevents audio state updates from re-rendering the entire app!
  const audioActions = useGlobalAudioActions();

  const showToast = useCallback((data: ToastData) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToast(data);
    toastTimeoutRef.current = setTimeout(() => {
      setToast(null);
    }, data.time || 3000);
  }, []);

  const hideToast = useCallback(() => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToast(null);
  }, []);

  const showModal = useCallback((data: ModalData) => {
    setModal(data);
  }, []);

  const hideModal = useCallback(() => {
    setModal(null);
  }, []);

  const updateUser = useCallback((patch: Partial<IUser>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...patch };
      AsyncStorage.setItem(USER_CACHE_KEY, JSON.stringify(updated)).catch(
        () => {}
      );
      return updated;
    });
  }, []);

  const resolveToken = useCallback(async (): Promise<string | null> => {
    let raw: string | null = null;
    try {
      raw = await SecureStore.getItemAsync("accessToken");
    } catch {}

    if (!raw) {
      try {
        raw = await AsyncStorage.getItem("accessToken");
      } catch {}
    }

    if (!raw) return null;

    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return parsed.token || null;
      }
      return typeof parsed === "string" ? parsed : raw;
    } catch {
      return raw;
    }
  }, []);

  const authEpochRef = useRef(0);
  const skipNextAuthEventRef = useRef(false);
  const selfAbortRef = useRef<AbortController | null>(null);
  const lastSelfFetchRef = useRef(0);

  const getUser = useCallback(
    async (tokenOverride?: string) => {
      const requestEpoch = authEpochRef.current;
      // Paint the last known profile immediately on cold start instead of
      // leaving the avatar/name blank until /get-self answers.
      if (!hasHydratedCacheRef.current) {
        hasHydratedCacheRef.current = true;
        try {
          const cachedProfile = await AsyncStorage.getItem(USER_CACHE_KEY);
          if (cachedProfile && requestEpoch === authEpochRef.current) {
            const parsed = JSON.parse(cachedProfile);
            if (parsed) {
              setUser((prev) => prev ?? parsed);
              if (parsed.email) setApiUserEmail(parsed.email);
              setLoadingUser(false);
            }
          }
        } catch {}
      }

      try {
        const activeToken = tokenOverride || (await resolveToken());
        if (requestEpoch !== authEpochRef.current) return;

        if (!activeToken) {
          setUser(null);
          setToken("");
          setApiAccessToken(null);
          setLoadingUser(false);
          return;
        }

        setToken(activeToken);
        setApiAccessToken(activeToken);

        // Flush queued offline reading progress and any pending onboarding profile sync
        // BEFORE fetching /get-self so the server reflects local state before hydrating caches.
        let profileSyncBlocked = false;
        if (isConnectedRef.current) {
          const [, profileSyncResult] = await Promise.all([
            flushOfflineProgressQueue(),
            flushPendingProfileSync(),
          ]);
          profileSyncBlocked = profileSyncResult.status === "error";
        } else {
          const pendingProfile = await loadPendingProfileSync();
          profileSyncBlocked = Boolean(pendingProfile);
        }

        if (selfAbortRef.current) {
          selfAbortRef.current.abort();
        }
        const controller = new AbortController();
        selfAbortRef.current = controller;
        lastSelfFetchRef.current = Date.now();

        const { data } = await api.get(`/get-self`, {
          headers: { Authorization: `Bearer ${activeToken}` },
          signal: controller.signal,
        });
        if (controller.signal.aborted || requestEpoch !== authEpochRef.current) return;

        if (data?.data) {
          let nextUser = data.data;
          if (profileSyncBlocked) {
            const pending = await loadPendingProfileSync();
            if (pending) {
              nextUser = {
                ...nextUser,
                ...(pending.name !== undefined ? { name: pending.name } : {}),
                ...(pending.username !== undefined ? { userId: pending.username } : {}),
                ...(pending.visibility !== undefined ? { visibility: pending.visibility } : {}),
                ...(pending.includesCore ? { hasCoreProfile: true } : {}),
                ...(pending.includesFinish
                  ? {
                      profession: pending.profession ?? nextUser.profession,
                      bio: pending.bio ?? nextUser.bio,
                      interests: pending.interests ?? nextUser.interests,
                      isProfileCompleted: true,
                    }
                  : {}),
              };
            }
          }
          // Keep optimistic local avatar preview intact while a queued upload is still pending
          const pendingAvatar = await loadPendingAvatarUpload();
          if (
            pendingAvatar &&
            nextUser?._id &&
            String(pendingAvatar.userId) === String(nextUser._id)
          ) {
            nextUser = {
              ...nextUser,
              image: pendingAvatar.localUris.lg,
              imageMd: pendingAvatar.localUris.md || pendingAvatar.localUris.lg,
              imageSm: pendingAvatar.localUris.sm || pendingAvatar.localUris.lg,
            };
          }
          setUser(nextUser);
          setApiUserEmail(nextUser.email);
          if (Array.isArray(nextUser.recentReads) && nextUser.recentReads.length > 0) {
            hydrateRecentReadsFromUser(nextUser._id || nextUser.userId, nextUser.recentReads).catch(() => {});
          }
          AsyncStorage.setItem(
            USER_CACHE_KEY,
            JSON.stringify(nextUser)
          ).catch(() => {});
          AsyncStorage.setItem(
            "recent_session_account",
            JSON.stringify({
              name: nextUser.name,
              email: nextUser.email,
              image: nextUser.image,
            })
          ).catch(() => {});
        }
      } catch (err: any) {
        if (err?.name === "CanceledError" || err?.code === "ERR_CANCELED" || requestEpoch !== authEpochRef.current) return;
        try {
          const cached = await AsyncStorage.getItem(USER_CACHE_KEY);
          if (cached && requestEpoch === authEpochRef.current) {
            const parsed = JSON.parse(cached);
            setUser(parsed);
            if (parsed?.email) setApiUserEmail(parsed.email);
          }
        } catch {}
      } finally {
        if (requestEpoch === authEpochRef.current) {
          setLoadingUser(false);
        }
      }
    },
    [resolveToken]
  );

  const setAuthSession = useCallback(
    async (newToken: string, newUser?: IUser) => {
      authEpochRef.current += 1;
      setToken(newToken);
      setApiAccessToken(newToken);
      setAuthSnapshot(newToken);
      if (newUser) {
        setUser(newUser);
        setLoadingUser(false);
        if (newUser.email) setApiUserEmail(newUser.email);
        if (Array.isArray((newUser as any).recentReads) && (newUser as any).recentReads.length > 0) {
          hydrateRecentReadsFromUser((newUser as any)._id || (newUser as any).userId, (newUser as any).recentReads).catch(() => {});
        }
        AsyncStorage.setItem(USER_CACHE_KEY, JSON.stringify(newUser)).catch(
          () => {}
        );
        AsyncStorage.setItem(
          "recent_session_account",
          JSON.stringify({
            name: newUser.name,
            email: newUser.email,
            image: newUser.image,
          })
        ).catch(() => {});

        skipNextAuthEventRef.current = true;
        notifyAuthChange();

        // Flush any queued offline progress in the background without blocking login navigation
        if (isConnectedRef.current) {
          void flushOfflineProgressQueue().catch(() => {});
        }
        return;
      }

      skipNextAuthEventRef.current = true;
      notifyAuthChange();
      await getUser(newToken);
    },
    [getUser]
  );

  const logout = useCallback(async () => {
    authEpochRef.current += 1;
    if (selfAbortRef.current) {
      selfAbortRef.current.abort();
      selfAbortRef.current = null;
    }
    lastSelfFetchRef.current = 0;
    resetUserStorageCache();
    resetDownloadsMemoryCache();
    try {
      const currentToken = token || (await resolveToken());
      const headers = currentToken
        ? { Authorization: `Bearer ${currentToken}` }
        : {};
      // Fire-and-forget with short timeout so logout never blocks the UI for 25s
      void api
        .post("/auth/logout", { email: user?.email }, { headers, timeout: 2500 })
        .catch(() => {});
    } catch {}

    // Preserve the user's name, email, and avatar in recent_session_account so Login screen displays the recent session button
    try {
      if (user) {
        await AsyncStorage.setItem(
          "recent_session_account",
          JSON.stringify({
            name: user.name,
            email: user.email,
            image: user.image,
          })
        ).catch(() => {});
      }
    } catch {}

    try {
      await GoogleSignin.signOut().catch(() => {});
    } catch {}

    try {
      await SecureStore.deleteItemAsync("accessToken").catch(() => {});
      await AsyncStorage.removeItem("accessToken").catch(() => {});
      await AsyncStorage.removeItem(USER_CACHE_KEY).catch(() => {});
      await AsyncStorage.removeItem("cached_feed_data").catch(() => {});
      await clearUserRecentReadsStorage((user as any)?._id || (user as any)?.userId).catch(() => {});
      await clearPendingProfileSync().catch(() => {});
      await clearPendingAvatarUpload(true).catch(() => {});
      await resetSyncEngine().catch(() => {});
    } catch {}

    setUser(null);
    setToken("");
    setApiAccessToken(null);
    setApiUserEmail(null);
    try {
      audioActions.removeAllTracks();
    } catch {}

    resetAuthState();
    skipNextAuthEventRef.current = true;
    notifyAuthChange();
  }, [token, user, resolveToken, audioActions]);

  useEffect(() => {
    getUser();

    const authSub = DeviceEventEmitter.addListener("AUTH_STATE_CHANGED", () => {
      if (skipNextAuthEventRef.current) {
        skipNextAuthEventRef.current = false;
        return;
      }
      getUser();
    });

    return () => {
      authSub.remove();
    };
  }, [getUser]);

  // Global background resume for pending avatar uploads (mount, connectivity restore, foreground)
  const resumePendingAvatar = useCallback(
    (uid?: string | null) => {
      if (!uid || !isConnectedRef.current) return;
      void processPendingAvatarUpload({
        currentUserId: uid,
        allowImmediateBackoff: true,
        onSynced: (result) => {
          const resolvedImg =
            result?.urls?.image || result?.user?.image || undefined;
          if (!resolvedImg) return;
          updateUser({
            ...(result?.user || {}),
            image: resolvedImg,
            imageMd: result?.urls?.imageMd || result?.user?.imageMd || resolvedImg,
            imageSm: result?.urls?.imageSm || result?.user?.imageSm || resolvedImg,
          } as Partial<IUser>);
        },
      });
    },
    [updateUser]
  );

  // Only refresh when connectivity actually comes back, not on every toggle
  // (the old effect fired /get-self twice during a normal cold start).
  useEffect(() => {
    const wasConnected = wasConnectedRef.current;
    wasConnectedRef.current = isConnected;
    if (isConnected && !wasConnected) {
      resumePendingAvatar(user?._id);
      void flushOfflineProgressQueue().then(() => getUser());
    }
  }, [isConnected, getUser, resumePendingAvatar, user?._id]);

  // Resume pending avatar upload on cold mount once user + token are ready
  useEffect(() => {
    if (token && user?._id && isConnected) {
      resumePendingAvatar(user._id);
    }
  }, [token, user?._id, isConnected, resumePendingAvatar]);

  // Presence Heartbeat & AppState Listener (Instant logged in detection)
  useEffect(() => {
    if (!token) return;

    // 1. Send heartbeat every 15 minutes while app is in foreground.
    // Presence only needs a coarse signal; a 3-minute ping was pure DB write load.
    const HEARTBEAT_INTERVAL_MS = 15 * 60 * 1000;
    const interval = setInterval(() => {
      api
        .post(
          "/heartbeat",
          {},
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        )
        .catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);

    // 2. Refresh on app foreground with 60s cooldown to avoid /get-self storms
    const FOREGROUND_COOLDOWN_MS = 60_000;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        resumePendingAvatar(user?._id);
        if (Date.now() - lastSelfFetchRef.current > FOREGROUND_COOLDOWN_MS) {
          getUser();
        }
      }
    });

    return () => {
      clearInterval(interval);
      sub.remove();
      if (selfAbortRef.current) {
        selfAbortRef.current.abort();
        selfAbortRef.current = null;
      }
    };
  }, [token, getUser, resumePendingAvatar, user?._id]);

  const toastContextValue = useMemo(
    () => ({ toast, showToast, hideToast }),
    [toast, showToast, hideToast]
  );

  const modalContextValue = useMemo(
    () => ({ modal, showModal, hideModal }),
    [modal, showModal, hideModal]
  );

  const userContextValue = useMemo(
    () => ({
      user,
      loadingUser,
      reload: getUser,
      updateUser,
      logout,
      setAuthSession,
    }),
    [user, loadingUser, getUser, updateUser, logout, setAuthSession]
  );

  return (
    <AudioContext.Provider value={audioActions}>
      <ToastContext.Provider value={toastContextValue}>
        <ModalContext.Provider value={modalContextValue}>
          <UserContext.Provider value={userContextValue}>
            {children}
          </UserContext.Provider>
        </ModalContext.Provider>
      </ToastContext.Provider>
    </AudioContext.Provider>
  );
};
