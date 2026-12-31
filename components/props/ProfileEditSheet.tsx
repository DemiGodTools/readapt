import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import pallete from "../../lib/Colors";
import { api } from "../../lib/api";
import { useUser } from "../../hooks/useUser";
import { useToast } from "../../hooks/useToast";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { avatarUri } from "../../lib/imageUpload";
import {
  RESERVED_USERNAMES,
  getCachedUsernameResult,
  setCachedUsernameResult,
  warmupCheckUsername,
} from "../../lib/onboarding";
import CachedImage from "./CachedImage";
import { ProfessionIcon, PROFESSION_OPTIONS, ProfessionType } from "./ProfessionIcon";

const GUTTER = 18;

const SURFACE_BG = pallete.bgmain;
const SURFACE_CARD = "#131722";
const SURFACE_SUBTLE = "rgba(255, 255, 255, 0.05)";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const BORDER_HAIRLINE = "rgba(255, 255, 255, 0.06)";

const ACCENT = "#00D2B4";
const ACCENT_SOFT_BG = "rgba(0, 210, 180, 0.12)";
const ACCENT_BORDER = "rgba(0, 210, 180, 0.28)";
const AMBER = "#f59e0b";
const DANGER = "#ef4444";

const NAME_MAX = 40;
const BIO_MAX = 160;
const USERNAME_DEBOUNCE_MS = 320;
const USERNAME_CHECK_TIMEOUT_MS = 6000;
const SAVE_TIMEOUT_MS = 12000;
const SAVE_COOLDOWN_MS = 1200;

const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;

type EditableProfession = ProfessionType | "";

type Props = {
  visible: boolean;
  onClose: () => void;
  onChangePhoto?: () => void;
  isUploadingPhoto?: boolean;
  /** 0..100 upload percentage */
  uploadProgress?: number;
  hasPendingPhotoSync?: boolean;
};

type UsernameState = {
  checking: boolean;
  available: boolean | null;
  message: string;
  suggestions: string[];
};

type Snapshot = {
  name: string;
  username: string;
  bio: string;
  profession: string;
};

const normalizeName = (value: string): string =>
  value.replace(/\s+/g, " ").trim();

const normalizeBio = (value: string): string =>
  value
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const validateName = (value: string): string | null => {
  const clean = normalizeName(value);
  if (clean.length < 2) return "Name must be at least 2 characters";
  if (clean.length > NAME_MAX) return `Name must be ${NAME_MAX} characters or fewer`;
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
    onToggle,
  }: {
    option: ProfessionType;
    isActive: boolean;
    onToggle: (opt: ProfessionType) => void;
  }) => {
    const iconColor = isActive ? ACCENT : "#94a3b8";
    const handlePress = useCallback(() => {
      onToggle(option);
    }, [option, onToggle]);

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

export default function ProfileEditSheet({
  visible,
  onClose,
  onChangePhoto,
  isUploadingPhoto,
  uploadProgress = 0,
  hasPendingPhotoSync = false,
}: Props) {
  const insets = useSafeAreaInsets();
  const { user, updateUser } = useUser() as any;
  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();

  const [name, setName] = useState<string>(() => user?.name || "");
  const [username, setUsername] = useState<string>(() => user?.userId || "");
  const [bio, setBio] = useState<string>(() => user?.bio || "");
  const [profession, setProfession] = useState<EditableProfession>(
    () => (user?.profession as EditableProfession) || ""
  );
  const [isSaving, setIsSaving] = useState(false);
  const [usernameState, setUsernameState] = useState<UsernameState>({
    checking: false,
    available: null,
    message: "",
    suggestions: [],
  });

  // Snapshot captured when the sheet opens so background /get-self refreshes
  // never flip `isDirty` or silently disable the Save button mid-edit.
  const initialSnapshotRef = useRef<Snapshot>({
    name: normalizeName(String(user?.name || "")),
    username: String(user?.userId || "").trim().toLowerCase(),
    bio: normalizeBio(String(user?.bio || "")),
    profession: String(user?.profession || "").trim(),
  });
  const [snapshot, setSnapshot] = useState<Snapshot>(initialSnapshotRef.current);

  const isMountedRef = useRef(true);
  const wasVisibleRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const checkReqIdRef = useRef(0);
  const isSavingRef = useRef(false);
  const lastSaveSuccessAtRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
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
  }, []);

  useEffect(() => clearPendingUsernameCheck, [clearPendingUsernameCheck]);

  // Reset form, errors, suggestions, snapshot, and trigger shared JIT warmup on open
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      const nextSnap: Snapshot = {
        name: normalizeName(String(user?.name || "")),
        username: String(user?.userId || "").trim().toLowerCase(),
        bio: normalizeBio(String(user?.bio || "")),
        profession: String(user?.profession || "").trim(),
      };
      initialSnapshotRef.current = nextSnap;
      setSnapshot(nextSnap);
      setName(String(user?.name || ""));
      setUsername(String(user?.userId || ""));
      setBio(String(user?.bio || ""));
      setProfession((user?.profession as EditableProfession) || "");
      setUsernameState({
        checking: false,
        available: nextSnap.username ? true : null,
        message: "",
        suggestions: [],
      });
      setIsSaving(false);
      isSavingRef.current = false;
      clearPendingUsernameCheck();
      warmupCheckUsername(isConnected);
    } else if (!visible && wasVisibleRef.current) {
      clearPendingUsernameCheck();
      Keyboard.dismiss();
    }
    wasVisibleRef.current = visible;
  }, [
    visible,
    isConnected,
    user?.name,
    user?.userId,
    user?.bio,
    user?.profession,
    clearPendingUsernameCheck,
  ]);

  const handleClose = useCallback(() => {
    clearPendingUsernameCheck();
    Keyboard.dismiss();
    onClose();
  }, [clearPendingUsernameCheck, onClose]);

  const checkUsername = useCallback(
    (value: string) => {
      const clean = value.trim().toLowerCase();
      clearPendingUsernameCheck();

      if (!clean) {
        setUsernameState({
          checking: false,
          available: false,
          message: "Username is required",
          suggestions: [],
        });
        return;
      }

      if (snapshot.username && clean === snapshot.username) {
        setUsernameState({
          checking: false,
          available: true,
          message: "",
          suggestions: [],
        });
        return;
      }

      if (!USERNAME_PATTERN.test(clean)) {
        setUsernameState({
          checking: false,
          available: false,
          message: "Use 3–20 letters, numbers or underscores",
          suggestions: [],
        });
        return;
      }

      if (RESERVED_USERNAMES.has(clean)) {
        setUsernameState({
          checking: false,
          available: false,
          message: "That username is reserved",
          suggestions: [],
        });
        return;
      }

      const cached = getCachedUsernameResult(clean);
      if (cached) {
        setUsernameState({
          checking: false,
          available: cached.available,
          message: cached.message,
          suggestions:
            !cached.available && Array.isArray(cached.suggestions)
              ? cached.suggestions.slice(0, 3)
              : [],
        });
        return;
      }

      if (!isConnected) {
        setUsernameState({
          checking: false,
          available: null,
          message: "Offline — we'll confirm when saving",
          suggestions: [],
        });
        return;
      }

      const reqId = ++checkReqIdRef.current;
      setUsernameState({
        checking: true,
        available: null,
        message: "Checking availability…",
        suggestions: [],
      });

      timerRef.current = setTimeout(async () => {
        if (checkReqIdRef.current !== reqId || !isMountedRef.current) return;

        const controller = new AbortController();
        abortRef.current = controller;

        let timedOut = false;
        const safetyTimer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, USERNAME_CHECK_TIMEOUT_MS);

        try {
          const res = await api.get(
            `/check-username?username=${encodeURIComponent(clean)}`,
            {
              signal: controller.signal,
              timeout: USERNAME_CHECK_TIMEOUT_MS,
              headers: { "x-skip-retry": "1", "x-silent-offline": "1" },
            }
          );

          if (checkReqIdRef.current !== reqId || !isMountedRef.current) return;

          const isAvail = Boolean(res?.data?.available);
          const msg =
            res?.data?.message ||
            (isAvail ? "Username is available!" : "Username is already taken");
          const suggestions: string[] =
            !isAvail && Array.isArray(res?.data?.suggestions)
              ? res.data.suggestions
                  .filter(
                    (s: unknown): s is string =>
                      typeof s === "string" && s.trim().length > 0
                  )
                  .slice(0, 3)
              : [];

          setCachedUsernameResult(clean, isAvail, msg, suggestions);
          setUsernameState({
            checking: false,
            available: isAvail,
            message: msg,
            suggestions,
          });
        } catch (err: any) {
          if (checkReqIdRef.current !== reqId || !isMountedRef.current) return;
          const isCanceled =
            !timedOut &&
            (err?.name === "AbortError" ||
              err?.name === "CanceledError" ||
              err?.code === "ERR_CANCELED" ||
              err?.message === "canceled");
          if (isCanceled) return;

          const status = err?.response?.status;
          setUsernameState({
            checking: false,
            available: null,
            message:
              status === 429
                ? "Too many checks — we'll confirm on save"
                : "Couldn't verify right now — we'll confirm on save",
            suggestions: [],
          });
        } finally {
          clearTimeout(safetyTimer);
          if (abortRef.current === controller) {
            abortRef.current = null;
          }
        }
      }, USERNAME_DEBOUNCE_MS);
    },
    [snapshot.username, isConnected, clearPendingUsernameCheck]
  );

  const handlePickSuggestion = useCallback(
    (suggestion: string) => {
      const clean = suggestion.trim().toLowerCase();
      clearPendingUsernameCheck();
      setUsername(clean);
      setCachedUsernameResult(clean, true, "Username is available!");
      setUsernameState({
        checking: false,
        available: true,
        message: "Username is available!",
        suggestions: [],
      });
    },
    [clearPendingUsernameCheck]
  );

  const handleToggleProfession = useCallback((opt: ProfessionType) => {
    setProfession((prev) =>
      prev.toLowerCase() === opt.toLowerCase() ? "" : opt
    );
  }, []);

  const cleanName = useMemo(() => normalizeName(name), [name]);
  const usernameClean = useMemo(() => username.trim().toLowerCase(), [username]);
  const cleanBio = useMemo(() => normalizeBio(bio), [bio]);
  const cleanProfession = useMemo(() => String(profession || "").trim(), [profession]);

  const nameChanged = cleanName !== snapshot.name;
  const usernameChanged = usernameClean !== snapshot.username;
  const bioChanged = cleanBio !== snapshot.bio;
  const professionChanged =
    cleanProfession.toLowerCase() !== snapshot.profession.toLowerCase();

  const isDirty =
    nameChanged || usernameChanged || bioChanged || professionChanged;

  // Validate only changed fields so an unrelated pre-existing field never blocks saves
  const nameError = nameChanged ? validateName(name) : null;
  const bioError =
    bioChanged && cleanBio.length > BIO_MAX
      ? `Bio must be ${BIO_MAX} characters or fewer`
      : null;

  const isUsernameEmpty = usernameChanged && usernameClean.length === 0;
  const isUsernameInvalid =
    usernameChanged &&
    (isUsernameEmpty ||
      !USERNAME_PATTERN.test(usernameClean) ||
      RESERVED_USERNAMES.has(usernameClean));

  const usernameError = usernameChanged
    ? isUsernameEmpty
      ? "Username is required"
      : usernameState.available === false
        ? usernameState.message || "Username unavailable"
        : null
    : null;

  const canSave =
    isDirty &&
    !isSaving &&
    !nameError &&
    !bioError &&
    !isUsernameInvalid &&
    !usernameError &&
    !(usernameChanged && usernameState.available === false) &&
    !(usernameChanged && usernameState.checking);

  const handleSaveError = useCallback(
    (error: any) => {
      const status = error?.response?.status;
      const suggestions: string[] = Array.isArray(error?.response?.data?.suggestions)
        ? error.response.data.suggestions
            .filter(
              (s: unknown): s is string =>
                typeof s === "string" && s.trim().length > 0
            )
            .slice(0, 3)
        : [];
      const message =
        status === 401
          ? "Your session expired. Please log in again."
          : status === 429
            ? error?.response?.data?.message ||
              "Too many username changes. Please try again later."
            : error?.response?.data?.message ||
              error?.message ||
              "Could not save your changes. Please try again.";

      if (status === 409) {
        setUsernameState({
          checking: false,
          available: false,
          message: error?.response?.data?.message || "That username is already taken",
          suggestions,
        });
      }
      showToast({ title: message });
    },
    [showToast]
  );

  const handleSave = useCallback(async () => {
    if (isSavingRef.current) {
      showToast({ title: "Saving changes — please wait." });
      return;
    }
    if (!canSave) return;

    const now = Date.now();
    if (now - lastSaveSuccessAtRef.current < SAVE_COOLDOWN_MS) {
      showToast({ title: "Please wait a moment before saving again." });
      return;
    }

    if (!isConnected) {
      showToast({ title: "Please connect to the Internet to save changes." });
      return;
    }

    // Send strictly changed fields for fast partial updates on the backend
    const payload: Record<string, any> = {};
    if (nameChanged) payload.name = cleanName;
    if (usernameChanged) payload.username = usernameClean;
    if (bioChanged) payload.bio = cleanBio;
    if (professionChanged) payload.profession = cleanProfession;

    if (Object.keys(payload).length === 0) return;

    isSavingRef.current = true;
    if (isMountedRef.current) setIsSaving(true);
    clearPendingUsernameCheck();
    Keyboard.dismiss();

    try {
      const res = await api.post("/update/details", payload, {
        timeout: SAVE_TIMEOUT_MS,
      });

      if (!res.data?.success) {
        throw new Error(res.data?.message || "Could not update profile");
      }

      lastSaveSuccessAtRef.current = Date.now();
      const patch = res.data.user || {
        ...(nameChanged ? { name: cleanName } : {}),
        ...(usernameChanged ? { userId: usernameClean } : {}),
        ...(bioChanged ? { bio: cleanBio } : {}),
        ...(professionChanged ? { profession: cleanProfession } : {}),
      };
      updateUser?.(patch);
      showToast({ title: "Profile updated" });
      if (isMountedRef.current) onClose();
    } catch (error: any) {
      handleSaveError(error);
    } finally {
      isSavingRef.current = false;
      if (isMountedRef.current) setIsSaving(false);
    }
  }, [
    canSave,
    isConnected,
    nameChanged,
    usernameChanged,
    bioChanged,
    professionChanged,
    cleanName,
    usernameClean,
    cleanBio,
    cleanProfession,
    clearPendingUsernameCheck,
    updateUser,
    onClose,
    showToast,
    handleSaveError,
  ]);

  const handleUsernameChange = useCallback(
    (value: string) => {
      const clean = value.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase();
      setUsername(clean);
      checkUsername(clean);
    },
    [checkUsername]
  );

  return (
    <Modal
      visible={visible}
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
          enabled={Platform.OS === "ios"}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={Platform.OS === "ios" ? 12 : 0}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            overScrollMode="never"
            contentContainerStyle={[
              styles.content,
              { paddingBottom: Math.max(insets.bottom + 28, 36) },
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
                ) : hasPendingPhotoSync ? (
                  <View style={styles.pendingSyncPill}>
                    <View style={styles.pendingSyncDot} />
                    <Text style={styles.pendingSyncText}>
                      Saved locally — syncing in background
                    </Text>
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
                  Boolean(nameError) && styles.inputError,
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
              {nameError ? (
                <Text style={styles.helperError}>{nameError}</Text>
              ) : null}
            </View>

            {/* Username Input */}
            <View style={styles.field}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>USERNAME</Text>
                <Text style={styles.limitHint}>Max 5 changes / hour</Text>
              </View>
              <View
                style={[
                  styles.input,
                  styles.usernameRow,
                  Boolean(usernameError) && styles.inputError,
                  usernameChanged &&
                    usernameState.available === true &&
                    !usernameError &&
                    styles.inputSuccess,
                ]}
              >
                <Text style={styles.at}>@</Text>
                <TextInput
                  style={styles.usernameInput}
                  value={username}
                  onChangeText={handleUsernameChange}
                  placeholder="username"
                  placeholderTextColor="rgba(148, 163, 184, 0.45)"
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={20}
                  returnKeyType="done"
                  selectionColor={ACCENT}
                />
                {usernameState.checking ? (
                  <ActivityIndicator size="small" color={ACCENT} />
                ) : null}
              </View>
              {usernameError ? (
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

              {usernameState.available === false &&
              usernameState.suggestions.length > 0 ? (
                <View style={styles.suggestionsWrap}>
                  <Text style={styles.suggestionsLabel}>Try available:</Text>
                  <View style={styles.suggestionsRow}>
                    {usernameState.suggestions.map((sug) => (
                      <TouchableOpacity
                        key={sug}
                        style={styles.suggestionChip}
                        activeOpacity={0.75}
                        onPress={() => handlePickSuggestion(sug)}
                      >
                        <Text style={styles.suggestionChipText}>@{sug}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              ) : null}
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
                  {profession || "Optional"}
                </Text>
              </View>
              <Text style={styles.professionSubHint}>
                Tap again to clear your selection
              </Text>
              <View style={styles.professionGrid}>
                {PROFESSION_OPTIONS.map((opt) => (
                  <ProfessionChip
                    key={opt}
                    option={opt}
                    isActive={
                      Boolean(profession) &&
                      profession.toLowerCase() === opt.toLowerCase()
                    }
                    onToggle={handleToggleProfession}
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
              disabled={!canSave && !isSaving}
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
  pendingSyncPill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    marginTop: 7,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.28)",
  },
  pendingSyncDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: AMBER,
  },
  pendingSyncText: {
    color: "#FCD34D",
    fontSize: 11,
    fontWeight: "600",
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
  limitHint: {
    color: "#64748b",
    fontSize: 11.5,
    fontWeight: "600",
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
  inputSuccess: {
    borderColor: ACCENT_BORDER,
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
  suggestionsWrap: {
    marginTop: 10,
    gap: 6,
  },
  suggestionsLabel: {
    color: "#94a3b8",
    fontSize: 11.5,
    fontWeight: "600",
  },
  suggestionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  suggestionChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: ACCENT_SOFT_BG,
    borderWidth: 1,
    borderColor: ACCENT_BORDER,
  },
  suggestionChipText: {
    color: "#5EEAD4",
    fontSize: 12.5,
    fontWeight: "700",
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
    backgroundColor: ACCENT_SOFT_BG,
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
    color: AMBER,
    fontSize: 12,
    textAlign: "center",
    marginTop: 12,
  },
});
