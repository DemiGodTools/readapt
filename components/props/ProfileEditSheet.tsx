import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import pallete from "../../lib/Colors";
import { api } from "../../lib/api";
import { useUser } from "../../hooks/useUser";
import { useToast } from "../../hooks/useToast";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { avatarUri } from "../../lib/imageUpload";
import {
  getDailyUsernameUsageSync,
  incrementDailyUsernameUsage,
  loadDailyUsernameUsage,
} from "../../lib/usernameLimitStorage";
import CachedImage from "./CachedImage";
import { ProfessionIcon, PROFESSION_OPTIONS, ProfessionType } from "./ProfessionIcon";

const GUTTER = 18;

const SURFACE_BG = pallete.bgmain;
const SURFACE_CARD = "#131722";
const SURFACE_SUBTLE = "rgba(255, 255, 255, 0.05)";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const BORDER_HAIRLINE = "rgba(255, 255, 255, 0.06)";

const ACCENT = "#00D2B4";
const DANGER = "#ef4444";
const NAME_MAX = 40;
const BIO_MAX = 160;
const USERNAME_CHECK_TIMEOUT_MS = 4500;
const USERNAME_DEBOUNCE_MS = 600;
const USERNAME_CACHE_TTL_MS = 60_000;
const USERNAME_THROTTLE_WINDOW_MS = 15_000;
const USERNAME_THROTTLE_MAX = 8;
const SAVE_COOLDOWN_MS = 1800;

const usernameAvailabilityCache = new Map<
  string,
  { available: boolean; message: string; ts: number }
>();
const usernameCheckTimestamps: number[] = [];
let lastUsernameWarmupAt = 0;

const getCachedUsernameResult = (username: string) => {
  const entry = usernameAvailabilityCache.get(username);
  if (!entry) return null;
  if (Date.now() - entry.ts > USERNAME_CACHE_TTL_MS) {
    usernameAvailabilityCache.delete(username);
    return null;
  }
  return entry;
};

const setCachedUsernameResult = (
  username: string,
  available: boolean,
  message: string
) => {
  if (usernameAvailabilityCache.size >= 60) {
    const oldest = usernameAvailabilityCache.keys().next().value;
    if (oldest !== undefined) usernameAvailabilityCache.delete(oldest);
  }
  usernameAvailabilityCache.set(username, {
    available,
    message,
    ts: Date.now(),
  });
};

let globalSaveInFlight = false;
let lastSaveSuccessAt = 0;

const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u;
const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;
const RESERVED = new Set([
  "admin",
  "administrator",
  "readapt",
  "root",
  "support",
  "help",
  "official",
  "moderator",
  "system",
  "api",
  "dev",
  "developer",
  "guest",
  "null",
  "undefined",
]);

type Props = {
  visible: boolean;
  onClose: () => void;
  onChangePhoto?: () => void;
  isUploadingPhoto?: boolean;
  uploadProgress?: number;
};

type UsernameState = {
  checking: boolean;
  available: boolean | null;
  message: string;
};

const validateName = (value: string): string | null => {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length < 2) return "Name must be at least 2 characters";
  if (clean.length > NAME_MAX) return `Name must be ${NAME_MAX} characters or fewer`;
  if (!NAME_PATTERN.test(clean)) return "That name contains unsupported characters";
  return null;
};

const CloseIcon = memo(() => (
  <Svg
    width={18}
    height={18}
    viewBox="0 0 24 24"
    fill="none"
    stroke="#ffffff"
    strokeWidth={2.4}
    strokeLinecap="round"
  >
    <Path d="M18 6 6 18M6 6l12 12" />
  </Svg>
));

const ProfessionChip = memo(
  ({
    option,
    isActive,
    onSelect,
  }: {
    option: ProfessionType;
    isActive: boolean;
    onSelect: (opt: ProfessionType) => void;
  }) => {
    const iconColor = isActive ? ACCENT : "#94a3b8";
    const handlePress = useCallback(() => {
      onSelect(option);
    }, [option, onSelect]);

    return (
      <TouchableOpacity
        style={[styles.professionChip, isActive && styles.professionChipActive]}
        activeOpacity={0.75}
        onPress={handlePress}
      >
        {isActive ? (
          <Svg
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke={ACCENT}
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Path d="M20 6 9 17l-5-5" />
          </Svg>
        ) : (
          <ProfessionIcon type={option} color={iconColor} size={14} />
        )}
        <Text
          style={[
            styles.professionChipText,
            isActive && styles.professionChipTextActive,
          ]}
          numberOfLines={1}
        >
          {option}
        </Text>
      </TouchableOpacity>
    );
  }
);

function ProfileEditSheetContent({
  onClose,
  onChangePhoto,
  isUploadingPhoto,
  uploadProgress = 0,
}: Omit<Props, "visible">) {
  const insets = useSafeAreaInsets();
  const { user, updateUser } = useUser() as any;
  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();

  const userLimitKey = useMemo(
    () => String(user?._id || user?.email || "").trim().toLowerCase(),
    [user?._id, user?.email]
  );
  const [dailyUsage, setDailyUsage] = useState(() =>
    getDailyUsernameUsageSync(String(user?._id || user?.email || ""))
  );
  const isUsernameLocked = dailyUsage.remaining <= 0;

  useEffect(() => {
    if (!userLimitKey) return;
    let active = true;
    loadDailyUsernameUsage(userLimitKey).then((usage) => {
      if (active && isMountedRef.current) {
        setDailyUsage(usage);
      }
    });
    return () => {
      active = false;
    };
  }, [userLimitKey]);

  const [name, setName] = useState<string>(() => user?.name || "");
  const [username, setUsername] = useState<string>(() => user?.userId || "");
  const [bio, setBio] = useState<string>(() => user?.bio || "");
  const [profession, setProfession] = useState<ProfessionType>(
    () => (user?.profession as ProfessionType) || "Other"
  );
  const [isSaving, setIsSaving] = useState(false);
  const [usernameState, setUsernameState] = useState<UsernameState>({
    checking: false,
    available: true,
    message: "",
  });
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const isMountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const warmupAbortRef = useRef<AbortController | null>(null);
  const checkReqIdRef = useRef(0);
  const isSavingRef = useRef(false);

  // Android-safe keyboard height tracking (eliminates Modal + KeyboardAvoidingView flicker/clip)
  useEffect(() => {
    isMountedRef.current = true;
    const showSub = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
      (e) => {
        if (isMountedRef.current) {
          setKeyboardHeight(e.endCoordinates?.height || 0);
        }
      }
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
      () => {
        if (isMountedRef.current) {
          setKeyboardHeight(0);
        }
      }
    );

    return () => {
      isMountedRef.current = false;
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const clearPendingUsernameCheck = useCallback(() => {
    checkReqIdRef.current += 1;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (warmupAbortRef.current) {
      warmupAbortRef.current.abort();
      warmupAbortRef.current = null;
    }
  }, []);

  useEffect(() => clearPendingUsernameCheck, [clearPendingUsernameCheck]);

  // Silent Vercel serverless warmup on sheet open (at most once per 45s)
  useEffect(() => {
    if (!isConnected || !user?.userId) return;
    const now = Date.now();
    if (now - lastUsernameWarmupAt < 45_000) return;
    lastUsernameWarmupAt = now;

    const controller = new AbortController();
    warmupAbortRef.current = controller;

    api
      .get(
        `/check-username?username=${encodeURIComponent(String(user.userId).toLowerCase())}`,
        {
          timeout: USERNAME_CHECK_TIMEOUT_MS,
          signal: controller.signal,
          headers: { "x-skip-retry": "1" },
        }
      )
      .catch(() => {})
      .finally(() => {
        if (warmupAbortRef.current === controller) {
          warmupAbortRef.current = null;
        }
      });

    return () => {
      controller.abort();
      if (warmupAbortRef.current === controller) {
        warmupAbortRef.current = null;
      }
    };
  }, [isConnected, user?.userId]);

  const handleClose = useCallback(() => {
    clearPendingUsernameCheck();
    Keyboard.dismiss();
    onClose();
  }, [clearPendingUsernameCheck, onClose]);

  const checkUsername = useCallback(
    (value: string) => {
      if (isUsernameLocked) {
        clearPendingUsernameCheck();
        return;
      }
      const clean = value.trim().toLowerCase();
      clearPendingUsernameCheck();

      if (!clean) {
        setUsernameState({
          checking: false,
          available: false,
          message: "Username is required",
        });
        return;
      }

      if (user?.userId && clean === String(user.userId).toLowerCase()) {
        setUsernameState({ checking: false, available: true, message: "" });
        return;
      }

      if (!USERNAME_PATTERN.test(clean)) {
        setUsernameState({
          checking: false,
          available: false,
          message: "Use 3–20 letters, numbers or underscores",
        });
        return;
      }

      if (RESERVED.has(clean)) {
        setUsernameState({
          checking: false,
          available: false,
          message: "That username is reserved",
        });
        return;
      }

      if (!isConnected) {
        setUsernameState({
          checking: false,
          available: null,
          message: "Offline — will verify when saving",
        });
        return;
      }

      const cached = getCachedUsernameResult(clean);
      if (cached) {
        setUsernameState({
          checking: false,
          available: cached.available,
          message: cached.message,
        });
        return;
      }

      const now = Date.now();
      while (
        usernameCheckTimestamps.length > 0 &&
        now - usernameCheckTimestamps[0] > USERNAME_THROTTLE_WINDOW_MS
      ) {
        usernameCheckTimestamps.shift();
      }
      if (usernameCheckTimestamps.length >= USERNAME_THROTTLE_MAX) {
        setUsernameState({
          checking: false,
          available: null,
          message: "Too many checks — you can still save",
        });
        return;
      }

      const reqId = ++checkReqIdRef.current;
      setUsernameState({ checking: true, available: null, message: "Checking…" });

      timerRef.current = setTimeout(async () => {
        if (checkReqIdRef.current !== reqId || !isMountedRef.current) return;

        usernameCheckTimestamps.push(Date.now());
        const controller = new AbortController();
        abortRef.current = controller;

        let safetyTimer: ReturnType<typeof setTimeout> | null = null;
        const timeoutPromise = new Promise<never>((_, reject) => {
          safetyTimer = setTimeout(() => {
            controller.abort();
            reject(new Error("CHECK_TIMEOUT"));
          }, USERNAME_CHECK_TIMEOUT_MS);
        });

        try {
          const res: any = await Promise.race([
            api.get(`/check-username?username=${encodeURIComponent(clean)}`, {
              signal: controller.signal,
              timeout: USERNAME_CHECK_TIMEOUT_MS,
              headers: { "x-skip-retry": "1" },
            }),
            timeoutPromise,
          ]);

          if (checkReqIdRef.current !== reqId || !isMountedRef.current) return;
          const isAvail = Boolean(res?.data?.available);
          const msg =
            res?.data?.message || (isAvail ? "Available" : "Already taken");
          setCachedUsernameResult(clean, isAvail, msg);
          setUsernameState({
            checking: false,
            available: isAvail,
            message: msg,
          });
        } catch (err: any) {
          if (checkReqIdRef.current !== reqId || !isMountedRef.current) return;
          const status = err?.response?.status;
          setUsernameState({
            checking: false,
            available: null,
            message:
              status === 429
                ? "Too many checks — you can still save"
                : "Couldn't verify — you can still save",
          });
        } finally {
          if (safetyTimer) clearTimeout(safetyTimer);
          if (abortRef.current === controller) {
            abortRef.current = null;
          }
        }
      }, USERNAME_DEBOUNCE_MS);
    },
    [user?.userId, isConnected, isUsernameLocked, clearPendingUsernameCheck]
  );

  const cleanName = useMemo(() => name.replace(/\s+/g, " ").trim(), [name]);
  const usernameClean = useMemo(() => username.trim().toLowerCase(), [username]);
  const cleanBio = useMemo(
    () => bio.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim(),
    [bio]
  );
  const cleanProfession =
    profession || (user?.profession as ProfessionType) || "Other";

  const nameError = useMemo(() => validateName(name), [name]);
  const bioError = useMemo(() => {
    if (cleanBio.length > 0 && cleanBio.length < 3) {
      return "Bio must be at least 3 characters";
    }
    return null;
  }, [cleanBio]);
  const isUsernameEmpty = usernameClean.length === 0;
  const isUsernameInvalid =
    isUsernameEmpty ||
    !USERNAME_PATTERN.test(usernameClean) ||
    RESERVED.has(usernameClean);

  const usernameError = isUsernameEmpty
    ? "Username is required"
    : usernameState.available === false
      ? usernameState.message || "Username unavailable"
      : null;

  const isDirty = useMemo(() => {
    const origName = String(user?.name || "").replace(/\s+/g, " ").trim();
    const origUser = String(user?.userId || "").trim().toLowerCase();
    const origBio = String(user?.bio || "")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    const origProf = String(user?.profession || "Other").trim().toLowerCase();

    return (
      cleanName !== origName ||
      usernameClean !== origUser ||
      cleanBio !== origBio ||
      cleanProfession.trim().toLowerCase() !== origProf
    );
  }, [
    cleanName,
    usernameClean,
    cleanBio,
    cleanProfession,
    user?.name,
    user?.userId,
    user?.bio,
    user?.profession,
  ]);

  const isUsernameChanging =
    usernameClean !== String(user?.userId || "").trim().toLowerCase();

  const canSave =
    isDirty &&
    !isSaving &&
    !nameError &&
    !bioError &&
    !isUsernameInvalid &&
    !usernameError &&
    !(isUsernameLocked && isUsernameChanging) &&
    usernameState.available !== false &&
    !usernameState.checking;

  const handleSaveError = useCallback(
    (error: any) => {
      const status = error?.response?.status;
      const message =
        status === 401
          ? "Your session expired. Please log in again."
          : status === 429
            ? "Too many updates. Please wait a few seconds."
            : error?.response?.data?.message ||
              error?.message ||
              "Could not save your changes. Please try again.";
      if (status === 409) {
        setUsernameState({
          checking: false,
          available: false,
          message: error?.response?.data?.message || "Already taken",
        });
      }
      showToast({ title: message });
    },
    [showToast]
  );

  const handleSave = useCallback(async () => {
    if (!canSave || isSavingRef.current || globalSaveInFlight) return;

    const now = Date.now();
    if (now - lastSaveSuccessAt < SAVE_COOLDOWN_MS) {
      showToast({ title: "Please wait a moment before saving again." });
      return;
    }

    if (!isConnected) {
      showToast({ title: "Please connect to the Internet to save changes." });
      return;
    }

    isSavingRef.current = true;
    globalSaveInFlight = true;
    if (isMountedRef.current) setIsSaving(true);
    clearPendingUsernameCheck();
    Keyboard.dismiss();

    try {
      const res = await api.post(
        "/update/details",
        {
          name: cleanName,
          username: usernameClean,
          bio: cleanBio,
          profession: cleanProfession,
        },
        { timeout: 12000 }
      );

      if (!res.data?.success) {
        throw new Error(res.data?.message || "Could not update profile");
      }

      lastSaveSuccessAt = Date.now();
      if (isUsernameChanging && userLimitKey) {
        const nextUsage = await incrementDailyUsernameUsage(userLimitKey);
        if (isMountedRef.current) setDailyUsage(nextUsage);
      }
      updateUser?.(
        res.data.user || {
          name: cleanName,
          userId: usernameClean,
          bio: cleanBio,
          profession: cleanProfession,
        }
      );
      showToast({ title: "Profile updated" });
      if (isMountedRef.current) onClose();
    } catch (error: any) {
      const status = error?.response?.status;

      if (status === 404) {
        try {
          const fallback = await api.post(
            "/update/profile-setup",
            {
              name: cleanName,
              username: usernameClean,
              profession: cleanProfession,
              bio: cleanBio,
              interests: user?.interests || [],
              visibility: user?.visibility || "Public",
            },
            { timeout: 12000 }
          );
          if (fallback.data?.success) {
            lastSaveSuccessAt = Date.now();
            if (isUsernameChanging && userLimitKey) {
              const nextUsage = await incrementDailyUsernameUsage(userLimitKey);
              if (isMountedRef.current) setDailyUsage(nextUsage);
            }
            updateUser?.(
              fallback.data.user || {
                name: cleanName,
                userId: usernameClean,
                bio: cleanBio,
                profession: cleanProfession,
              }
            );
            showToast({ title: "Profile updated" });
            if (isMountedRef.current) onClose();
            return;
          }
        } catch (fallbackError: any) {
          handleSaveError(fallbackError);
          return;
        }
      }

      handleSaveError(error);
    } finally {
      isSavingRef.current = false;
      globalSaveInFlight = false;
      if (isMountedRef.current) setIsSaving(false);
    }
  }, [
    canSave,
    isConnected,
    clearPendingUsernameCheck,
    isUsernameChanging,
    userLimitKey,
    user?.visibility,
    user?.interests,
    cleanName,
    usernameClean,
    cleanBio,
    cleanProfession,
    updateUser,
    onClose,
    showToast,
    handleSaveError,
  ]);

  const handleUsernameChange = useCallback(
    (value: string) => {
      if (isUsernameLocked) return;
      const clean = value.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase();
      setUsername(clean);
      checkUsername(clean);
    },
    [checkUsername, isUsernameLocked]
  );

  const dynamicBottomPadding =
    Platform.OS === "android" && keyboardHeight > 0
      ? Math.max(32, keyboardHeight + 24)
      : Math.max(insets.bottom + 28, 36);

  return (
    <Modal
      visible={true}
      animationType="slide"
      transparent={false}
      statusBarTranslucent
      navigationBarTranslucent={Platform.OS === "android"}
      onRequestClose={handleClose}
    >
      <View
        style={[
          styles.fullScreenContainer,
          { paddingTop: Math.max(insets.top, 16) + 4 },
        ]}
      >
        {/* Top Nav Header */}
        <View style={styles.header}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.title}>Edit profile</Text>
            <Text style={styles.subtitle}>Customize your public presence</Text>
          </View>
          <Pressable
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.7 }]}
            onPress={handleClose}
            hitSlop={12}
          >
            <CloseIcon />
          </Pressable>
        </View>

        <KeyboardAvoidingView
          style={styles.keyboardContainer}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={Platform.OS === "ios" ? 12 : 0}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            overScrollMode="never"
            contentContainerStyle={[
              styles.content,
              { paddingBottom: dynamicBottomPadding },
            ]}
          >
            {/* Photo Row */}
            <View style={styles.photoRow}>
              <View style={styles.photoWrap}>
                <CachedImage
                  uri={avatarUri(user, "md")}
                  label={user?.name}
                  style={styles.photo}
                  letterSize={26}
                  transition={0}
                />
                {isUploadingPhoto ? (
                  <View style={styles.photoOverlay}>
                    <ActivityIndicator size="small" color={ACCENT} />
                  </View>
                ) : null}
              </View>
              <View style={styles.photoInfo}>
                <Text style={styles.photoTitle}>Profile photo</Text>
                <Text style={styles.photoHint}>
                  JPG, PNG, WebP or HEIC · up to 10 MB
                </Text>
                {onChangePhoto ? (
                  <Pressable
                    onPress={onChangePhoto}
                    disabled={isUploadingPhoto}
                    hitSlop={8}
                    style={({ pressed }) => [pressed && { opacity: 0.7 }]}
                  >
                    <Text style={styles.photoAction}>
                      {isUploadingPhoto
                        ? uploadProgress > 0
                          ? `Uploading… ${Math.min(100, Math.round(uploadProgress))}%`
                          : "Preparing…"
                        : "Change photo"}
                    </Text>
                  </Pressable>
                ) : null}
                {isUploadingPhoto ? (
                  <View style={styles.photoProgressTrack}>
                    <View
                      style={[
                        styles.photoProgressFill,
                        {
                          width: `${Math.max(8, Math.min(100, Math.round(uploadProgress)))}%`,
                        },
                      ]}
                    />
                  </View>
                ) : null}
              </View>
            </View>

            {/* Name Input */}
            <View style={styles.field}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>NAME</Text>
                <Text
                  style={[
                    styles.counter,
                    name.length >= NAME_MAX && styles.counterOver,
                  ]}
                >
                  {name.length}/{NAME_MAX}
                </Text>
              </View>
              <TextInput
                style={[
                  styles.input,
                  Boolean(nameError && name.length > 0) && styles.inputError,
                ]}
                value={name}
                onChangeText={setName}
                placeholder="Your display name"
                placeholderTextColor="rgba(148, 163, 184, 0.45)"
                maxLength={NAME_MAX}
                autoCapitalize="words"
                returnKeyType="next"
                selectionColor={ACCENT}
              />
              {name.length > 0 && nameError ? (
                <Text style={styles.helperError}>{nameError}</Text>
              ) : null}
            </View>

            {/* Username Input */}
            <View style={styles.field}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>USERNAME</Text>
                <Text
                  style={[
                    styles.dailyLimitCounter,
                    isUsernameLocked && styles.dailyLimitCounterLocked,
                  ]}
                >
                  {isUsernameLocked
                    ? "0 left today"
                    : `${dailyUsage.remaining} ${
                        dailyUsage.remaining === 1 ? "change" : "changes"
                      } left today`}
                </Text>
              </View>
              <View
                style={[
                  styles.input,
                  styles.usernameRow,
                  isUsernameLocked && styles.inputLocked,
                  Boolean(usernameError) && styles.inputError,
                ]}
              >
                <Text style={styles.at}>@</Text>
                <TextInput
                  style={[
                    styles.usernameInput,
                    isUsernameLocked && styles.usernameInputLocked,
                  ]}
                  value={username}
                  onChangeText={handleUsernameChange}
                  editable={!isUsernameLocked}
                  placeholder="username"
                  placeholderTextColor="rgba(148, 163, 184, 0.45)"
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={20}
                  returnKeyType="done"
                  selectionColor={ACCENT}
                />
                {!isUsernameLocked && usernameState.checking ? (
                  <ActivityIndicator size="small" color={ACCENT} />
                ) : null}
              </View>
              {isUsernameLocked ? (
                <Text style={styles.helperError} numberOfLines={1}>
                  Daily limit reached — come back tomorrow
                </Text>
              ) : usernameError ? (
                <Text style={styles.helperError}>{usernameError}</Text>
              ) : usernameState.message ? (
                <Text
                  style={[
                    styles.helper,
                    usernameState.available === true && styles.helperOk,
                  ]}
                >
                  {usernameState.message}
                </Text>
              ) : (
                <Text style={styles.helper}>
                  3–20 characters. Letters, numbers and underscores.
                </Text>
              )}
            </View>

            {/* Bio Input */}
            <View style={styles.field}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>BIO</Text>
                <Text
                  style={[
                    styles.counter,
                    bio.length >= BIO_MAX && styles.counterOver,
                  ]}
                >
                  {bio.length}/{BIO_MAX}
                </Text>
              </View>
              <TextInput
                style={[
                  styles.input,
                  styles.bioInput,
                  Boolean(bioError) && styles.inputError,
                ]}
                value={bio}
                onChangeText={setBio}
                placeholder="A line about you and what you're reading"
                placeholderTextColor="rgba(148, 163, 184, 0.45)"
                maxLength={BIO_MAX}
                multiline
                textAlignVertical="top"
                selectionColor={ACCENT}
              />
              {bioError ? (
                <Text style={styles.helperError}>{bioError}</Text>
              ) : null}
            </View>

            {/* Profession 2-Column Balanced Grid */}
            <View style={styles.field}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>PROFESSION</Text>
                <Text style={styles.selectedProfessionBadge}>
                  {profession || "Not specified"}
                </Text>
              </View>
              <Text style={styles.professionSubHint}>
                Select what describes you best
              </Text>
              <View style={styles.professionGrid}>
                {PROFESSION_OPTIONS.map((opt) => (
                  <ProfessionChip
                    key={opt}
                    option={opt}
                    isActive={(profession || "").toLowerCase() === opt.toLowerCase()}
                    onSelect={setProfession}
                  />
                ))}
              </View>
            </View>

            {/* Save Button */}
            <Pressable
              style={({ pressed }) => [
                styles.saveBtn,
                !canSave && styles.saveBtnDisabled,
                pressed && canSave && { opacity: 0.88 },
              ]}
              onPress={handleSave}
              disabled={!canSave}
            >
              {isSaving ? (
                <ActivityIndicator size="small" color="#090c14" />
              ) : (
                <Text style={styles.saveBtnText}>Save changes</Text>
              )}
            </Pressable>

            {!isConnected ? (
              <Text style={styles.offlineNote}>
                You're offline — reconnect to save changes.
              </Text>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

export default function ProfileEditSheet({
  visible,
  onClose,
  onChangePhoto,
  isUploadingPhoto,
  uploadProgress,
}: Props) {
  if (!visible) return null;
  return (
    <ProfileEditSheetContent
      onClose={onClose}
      onChangePhoto={onChangePhoto}
      isUploadingPhoto={isUploadingPhoto}
      uploadProgress={uploadProgress}
    />
  );
}

const styles = StyleSheet.create({
  fullScreenContainer: {
    flex: 1,
    backgroundColor: SURFACE_BG,
  },
  keyboardContainer: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: GUTTER,
    paddingTop: 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: BORDER_HAIRLINE,
  },
  headerTextWrap: {
    flex: 1,
  },
  title: {
    color: "#ffffff",
    fontSize: 21,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  subtitle: {
    color: "#94a3b8",
    fontSize: 12.5,
    marginTop: 2,
    fontWeight: "500",
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: SURFACE_SUBTLE,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 12,
  },
  content: {
    paddingHorizontal: GUTTER,
    paddingTop: 18,
  },
  photoRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 22,
    backgroundColor: SURFACE_CARD,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  photoWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    position: "relative",
    overflow: "hidden",
  },
  photo: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    borderColor: ACCENT,
  },
  photoOverlay: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 32,
    backgroundColor: "rgba(11, 15, 23, 0.72)",
    alignItems: "center",
    justifyContent: "center",
  },
  photoProgressTrack: {
    marginTop: 7,
    height: 4,
    width: "100%",
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    overflow: "hidden",
  },
  photoProgressFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: ACCENT,
  },
  photoInfo: {
    flex: 1,
    marginLeft: 14,
  },
  photoTitle: {
    color: "#ffffff",
    fontSize: 15.5,
    fontWeight: "700",
  },
  photoHint: {
    color: "#94a3b8",
    fontSize: 12,
    marginTop: 2,
  },
  photoAction: {
    color: ACCENT,
    fontSize: 13.5,
    fontWeight: "700",
    marginTop: 6,
  },
  field: {
    marginBottom: 20,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  label: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.9,
  },
  counter: {
    color: "#64748b",
    fontSize: 11.5,
    fontWeight: "600",
  },
  counterOver: {
    color: DANGER,
  },
  input: {
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: Platform.OS === "ios" ? 14 : 12,
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "600",
  },
  inputError: {
    borderColor: "rgba(239, 68, 68, 0.65)",
  },
  inputLocked: {
    opacity: 0.6,
  },
  dailyLimitCounter: {
    color: "#64748b",
    fontSize: 11.5,
    fontWeight: "600",
  },
  dailyLimitCounterLocked: {
    color: "#f87171",
  },
  usernameInputLocked: {
    color: "#94a3b8",
  },
  usernameRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 0,
    gap: 4,
  },
  at: {
    color: "#94a3b8",
    fontSize: 15,
    fontWeight: "700",
    marginLeft: 2,
  },
  usernameInput: {
    flex: 1,
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "600",
    paddingVertical: Platform.OS === "ios" ? 14 : 12,
  },
  bioInput: {
    minHeight: 90,
    paddingTop: 12,
  },
  helper: {
    color: "#64748b",
    fontSize: 11.5,
    marginTop: 7,
  },
  helperError: {
    color: "#f87171",
    fontSize: 11.5,
    marginTop: 7,
  },
  helperOk: {
    color: ACCENT,
    fontSize: 11.5,
    marginTop: 7,
  },
  selectedProfessionBadge: {
    color: ACCENT,
    fontSize: 12,
    fontWeight: "700",
  },
  professionSubHint: {
    color: "#64748b",
    fontSize: 12,
    marginBottom: 12,
  },
  professionGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 8,
    rowGap: 10,
  },
  professionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: SURFACE_CARD,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
  },
  professionChipActive: {
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    borderColor: ACCENT,
  },
  professionChipText: {
    color: "#cbd5e1",
    fontSize: 13,
    fontWeight: "600",
  },
  professionChipTextActive: {
    color: ACCENT,
    fontWeight: "700",
  },
  saveBtn: {
    backgroundColor: ACCENT,
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  saveBtnDisabled: {
    opacity: 0.42,
  },
  saveBtnText: {
    color: "#090c14",
    fontSize: 15.5,
    fontWeight: "800",
  },
  offlineNote: {
    color: "#f59e0b",
    fontSize: 12,
    textAlign: "center",
    marginTop: 12,
  },
});