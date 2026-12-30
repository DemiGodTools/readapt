import React, { useState, useEffect, useRef, useCallback, memo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Alert,
  Vibration,
  Linking,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Path, Circle, Rect, Line, Polyline } from "react-native-svg";
import { useNavigation } from "@react-navigation/native";
import * as ImagePicker from "expo-image-picker";
import Constants from "expo-constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

import pallete from "../../lib/Colors";
import CachedImage from "../../components/props/CachedImage";
import { useUser } from "../../hooks/useUser";
import { useToast } from "../../hooks/useToast";
import { api, getAccountDeletionUrl } from "../../lib/api";
import { useNetworkStatus } from "../../hooks/useNetwork";
import UpgradeSheet from "../../components/props/UpgradeSheet";
import ProfileEditSheet from "../../components/props/ProfileEditSheet";
import { ProfessionIcon } from "../../components/props/ProfessionIcon";
import {
  avatarUri,
  createAvatarVariants,
  validateImageAsset,
} from "../../lib/imageUpload";
import {
  enqueueAvatarUploadJob,
  processPendingAvatarUpload,
} from "../../lib/avatarUploadQueue";
import useAuth from "../../hooks/useAuth";

/* --------------------------------------------------------------------------
 * Unified Matte Dark Palette (Consistent with Profile / SeriesOverview)
 * ----------------------------------------------------------------------- */
const GUTTER = 18;
const APP_VERSION = Constants.expoConfig?.version || "1.0.0";

const THEME = {
  bgMain: pallete.bgmain,
  bgCard: "#131722",
  bgCardPressed: "#191f2e",
  bgSubtle: "rgba(255, 255, 255, 0.05)",
  border: "rgba(255, 255, 255, 0.08)",
  borderHairline: "rgba(255, 255, 255, 0.06)",
  borderTeal: "rgba(0, 210, 180, 0.26)",
  tealPrimary: "#00D2B4",
  tealSoftBg: "rgba(0, 210, 180, 0.12)",
  textPrimary: "#FFFFFF",
  textSecondary: "#94A3B8",
  textMuted: "#64748B",
  textOnTeal: "#090c14",
  errorColor: "#EF4444",
  errorSoftBg: "rgba(239, 68, 68, 0.12)",
  amberAccent: "#FBBF24",
  amberSoftBg: "rgba(251, 191, 36, 0.12)",
  roseAccent: "#FB7185",
  roseSoftBg: "rgba(251, 113, 133, 0.12)",
};

type Visibility = "Public" | "Private";

/* --------------------------------------------------------------------------
 * Memoized Vector Icons
 * ----------------------------------------------------------------------- */
const BackChevronIcon = memo(({ size = 22, color = "#FFFFFF" }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
    <Polyline points="15 18 9 12 15 6" />
  </Svg>
));

const EditPencilIcon = memo(({ size = 14, color = THEME.textOnTeal }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    <Path d="m15 5 4 4" />
  </Svg>
));

const PublicGlobeIcon = memo(({ size = 21, color = THEME.tealPrimary }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Circle cx="12" cy="12" r="10" />
    <Line x1="2" y1="12" x2="22" y2="12" />
    <Path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
  </Svg>
));

const PrivateLockIcon = memo(({ size = 21, color = THEME.tealPrimary }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
    <Path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </Svg>
));

const HistoryBookIcon = memo(({ size = 19, color = THEME.tealPrimary }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
    <Path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
  </Svg>
));

const FavoriteHeartIcon = memo(({ size = 19, color = THEME.roseAccent }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
  </Svg>
));

const InfoCircleIcon = memo(({ size = 19, color = THEME.tealPrimary }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Circle cx="12" cy="12" r="10" />
    <Line x1="12" y1="16" x2="12" y2="12" />
    <Line x1="12" y1="8" x2="12.01" y2="8" />
  </Svg>
));

const HelpSupportIcon = memo(({ size = 19, color = THEME.amberAccent }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Circle cx="12" cy="12" r="10" />
    <Path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
    <Line x1="12" y1="17" x2="12.01" y2="17" />
  </Svg>
));

const LogoutExitIcon = memo(({ size = 19, color = THEME.amberAccent }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <Polyline points="16 17 21 12 16 7" />
    <Line x1="21" y1="12" x2="9" y2="12" />
  </Svg>
));

const DeleteTrashIcon = memo(({ size = 19, color = THEME.errorColor }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Polyline points="3 6 5 6 21 6" />
    <Path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <Line x1="10" y1="11" x2="10" y2="17" />
    <Line x1="14" y1="11" x2="14" y2="17" />
  </Svg>
));

const ChevronRightIcon = memo(({ size = 18, color = THEME.textMuted }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    <Polyline points="9 18 15 12 9 6" />
  </Svg>
));

const MailIcon = memo(({ size = 17, color = THEME.textOnTeal }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round">
    <Rect x="2" y="4" width="20" height="16" rx="2" />
    <Path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
  </Svg>
));

/* --------------------------------------------------------------------------
 * Hoisted & Memoized SettingRow (Never Unmounts on Parent State Changes)
 * ----------------------------------------------------------------------- */
interface SettingRowProps {
  icon: React.ReactNode;
  iconBg?: string;
  label: string;
  value?: string;
  onPress?: () => void;
  isDanger?: boolean;
  isLast?: boolean;
}

const SettingRow = memo(
  ({
    icon,
    iconBg = THEME.tealSoftBg,
    label,
    value,
    onPress,
    isDanger = false,
    isLast = false,
  }: SettingRowProps) => (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: "rgba(255, 255, 255, 0.06)" }}
      style={({ pressed }) => [
        styles.settingRow,
        isLast && styles.settingRowLast,
        pressed && styles.settingRowPressed,
      ]}
    >
      <View style={styles.settingRowLeft}>
        <View
          style={[
            styles.iconWrap,
            { backgroundColor: isDanger ? THEME.errorSoftBg : iconBg },
          ]}
        >
          {icon}
        </View>
        <Text
          style={[
            styles.settingLabel,
            isDanger && { color: THEME.errorColor },
          ]}
        >
          {label}
        </Text>
      </View>
      <View style={styles.settingRowRight}>
        {value ? <Text style={styles.settingValue}>{value}</Text> : null}
        <ChevronRightIcon
          size={18}
          color={isDanger ? "rgba(239, 68, 68, 0.7)" : THEME.textMuted}
        />
      </View>
    </Pressable>
  )
);

/* --------------------------------------------------------------------------
 * Lazy-Mounted Sheet Bodies
 * ----------------------------------------------------------------------- */
const HelpCenterSheetContent = memo(({ onContact }: { onContact: () => void }) => (
  <View style={styles.sheetBody}>
    <Text style={styles.sheetText}>
      Need assistance with your account, reading streaks, or audio playback?
      {"\n\n"}•{" "}
      <Text style={{ color: THEME.tealPrimary, fontWeight: "700" }}>
        Email Support:
      </Text>{" "}
      readaptsupport@gmail.com
      {"\n"}•{" "}
      <Text style={{ color: THEME.tealPrimary, fontWeight: "700" }}>
        Response Time:
      </Text>{" "}
      Within 24 hours
      {"\n"}•{" "}
      <Text style={{ color: THEME.tealPrimary, fontWeight: "700" }}>
        Account Issues:
      </Text>{" "}
      Include your username in your request.
    </Text>
    <TouchableOpacity
      style={styles.helpActionBtn}
      activeOpacity={0.85}
      onPress={onContact}
    >
      <MailIcon size={17} color={THEME.textOnTeal} />
      <Text style={styles.helpActionBtnText}>Contact Support</Text>
    </TouchableOpacity>
  </View>
));

const LogoutSheetContent = memo(
  ({ onStay, onConfirm }: { onStay: () => void; onConfirm: () => void }) => (
    <View style={styles.sheetBody}>
      <View style={styles.sheetActions}>
        <TouchableOpacity
          style={[styles.sheetBtn, styles.sheetDismissBtn]}
          activeOpacity={0.82}
          onPress={onStay}
        >
          <Text style={styles.sheetDismissText}>Stay</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.sheetBtn, styles.sheetConfirmBtn]}
          activeOpacity={0.85}
          onPress={onConfirm}
        >
          <Text style={styles.sheetConfirmText}>Log Out</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
);

const DeleteAccountSheetContent = memo(
  ({
    deletingAccount,
    onKeep,
    onConfirm,
  }: {
    deletingAccount: boolean;
    onKeep: () => void;
    onConfirm: () => void;
  }) => (
    <View style={styles.sheetBody}>
      <Text style={styles.sheetText}>
        Your account will enter a{" "}
        <Text style={{ color: THEME.amberAccent, fontWeight: "700" }}>
          48-hour grace period
        </Text>
        .{"\n\n"}• Streaks, progress, bookmarks, and downloads will be{" "}
        <Text style={{ color: THEME.errorColor, fontWeight: "700" }}>
          permanently deleted
        </Text>
        .{"\n"}• Chapter comments will remain{" "}
        <Text style={{ color: THEME.tealPrimary, fontWeight: "700" }}>
          anonymized
        </Text>
        .{"\n"}• You can cancel anytime within 48 hours simply by logging back in.
      </Text>
      <View style={styles.sheetActions}>
        <TouchableOpacity
          style={[styles.sheetBtn, styles.sheetDismissBtn]}
          activeOpacity={0.82}
          disabled={deletingAccount}
          onPress={onKeep}
        >
          <Text style={styles.sheetDismissText}>Keep Account</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.sheetBtn, styles.sheetConfirmBtn]}
          activeOpacity={0.85}
          disabled={deletingAccount}
          onPress={onConfirm}
        >
          {deletingAccount ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.sheetConfirmText}>Schedule Deletion</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  )
);

/* --------------------------------------------------------------------------
 * Main Settings Screen Component
 * ----------------------------------------------------------------------- */
const SettingsScreen = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { user, updateUser, logout } = useUser() as any;
  const { accessToken } = useAuth();
  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();

  const [showEditModal, setShowEditModal] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [visibility, setVisibility] = useState<Visibility>(
    (user?.visibility as Visibility) || "Public"
  );
  const [isSavingVisibility, setIsSavingVisibility] = useState(false);
  const [showDeleteSheet, setShowDeleteSheet] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [showHelpSheet, setShowHelpSheet] = useState(false);
  const [showLogoutSheet, setShowLogoutSheet] = useState(false);

  // Synchronous ref-locks & cooldowns to protect free-tier DB & prevent double-taps
  const isMountedRef = useRef(true);
  const isUploadingPhotoRef = useRef(false);
  const isUpdatingVisRef = useRef(false);
  const isDeletingRef = useRef(false);
  const isLoggingOutRef = useRef(false);
  const lastNavTapRef = useRef(0);
  const lastVisToggleRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (user?.visibility && !isUpdatingVisRef.current) {
      setVisibility(user.visibility as Visibility);
    }
  }, [user?.visibility]);

  const safeNavigateTo = useCallback(
    (routeName: string) => {
      const now = Date.now();
      if (now - lastNavTapRef.current < 450) return;
      lastNavTapRef.current = now;
      navigation.navigate(routeName);
    },
    [navigation]
  );

  const lastPhotoUploadAtRef = useRef(0);

  // --- Photo Upload Handling (Offline check + 3s Cooldown + Full Variant Sync + Rollback) ---
  const handlePickPhoto = useCallback(async () => {
    if (isUploadingPhotoRef.current) return;

    const now = Date.now();
    if (now - lastPhotoUploadAtRef.current < 3000) {
      showToast({ title: "Please wait a moment before changing photo again." });
      return;
    }

    if (!isConnected) {
      showToast({ title: "Please connect to the Internet to change your photo." });
      return;
    }

    const previousAvatar = {
      image: user?.image,
      imageMd: (user as any)?.imageMd,
      imageSm: (user as any)?.imageSm,
    };

    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        if (!permission.canAskAgain) {
          Alert.alert(
            "Photo permission needed",
            "Readapt needs access to your photos to update your profile picture.",
            [
              { text: "Not now", style: "cancel" },
              {
                text: "Open settings",
                onPress: () => Linking.openSettings().catch(() => {}),
              },
            ]
          );
        } else {
          showToast({ title: "Photo library permission is required." });
        }
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images" as any],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
        exif: false,
        selectionLimit: 1,
      });

      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      await validateImageAsset(asset);

      isUploadingPhotoRef.current = true;
      if (isMountedRef.current) {
        setIsUploadingPhoto(true);
        setUploadProgress(5);
      }

      const { variants, previewUri } = await createAvatarVariants(asset);
      if (!isMountedRef.current) return;
      const mdUri = variants.find((v) => v.key === "md")?.uri || previewUri;
      const smUri = variants.find((v) => v.key === "sm")?.uri || mdUri;
      setUploadProgress(15);
      updateUser?.({
        image: previewUri,
        imageMd: mdUri,
        imageSm: smUri,
      } as any);

      await enqueueAvatarUploadJob({
        userId: String(user?._id || ""),
        variants,
      });

      const queueRes = await processPendingAvatarUpload({
        currentUserId: user?._id || "",
        allowImmediateBackoff: true,
        onProgress: (ratio) => {
          if (!isMountedRef.current) return;
          const pct = Math.round(15 + Math.max(0, Math.min(1, ratio)) * 83);
          setUploadProgress(pct);
        },
      });

      if (!isMountedRef.current) return;
      if (queueRes.status !== "synced") {
        setUploadProgress(100);
        showToast({ title: "Photo saved locally — will sync when online" });
        return;
      }

      const uploaded = queueRes.result;
      lastPhotoUploadAtRef.current = Date.now();

      if (uploaded.user) {
        const resolvedImg =
          uploaded.urls?.image || uploaded.user.image || previewUri;
        updateUser?.({
          ...uploaded.user,
          image: resolvedImg,
          imageMd: uploaded.urls?.imageMd || uploaded.user.imageMd || resolvedImg,
          imageSm: uploaded.urls?.imageSm || uploaded.user.imageSm || resolvedImg,
        });
      } else if (uploaded.urls) {
        const resolvedImg = uploaded.urls.image || previewUri;
        updateUser?.({
          image: resolvedImg,
          imageMd: uploaded.urls.imageMd || resolvedImg,
          imageSm: uploaded.urls.imageSm || resolvedImg,
        } as any);
      }
      showToast({ title: "Profile photo updated" });
    } catch (err: any) {
      // Rollback all local preview URI variants so stale/broken cache never persists
      updateUser?.(previousAvatar as any);
      if (isMountedRef.current) {
        showToast({ title: err?.message || "Failed to upload photo" });
      }
    } finally {
      isUploadingPhotoRef.current = false;
      if (isMountedRef.current) {
        setIsUploadingPhoto(false);
        setUploadProgress(0);
      }
    }
  }, [isConnected, user?.image, (user as any)?.imageMd, (user as any)?.imageSm, updateUser, showToast]);

  const savedVisibility: Visibility =
    (user?.visibility as Visibility) || "Public";
  const isVisibilityDirty = visibility !== savedVisibility;

  // --- Draft Selection (Zero API hammering) + Explicit Save with Retry ---
  const handleSelectVisibility = useCallback(
    (newVis: Visibility) => {
      if (isSavingVisibility || isUpdatingVisRef.current) return;
      setVisibility(newVis);
    },
    [isSavingVisibility]
  );

  const handleSaveVisibility = useCallback(async () => {
    if (!isVisibilityDirty || isUpdatingVisRef.current) return;

    const now = Date.now();
    if (now - lastVisToggleRef.current < 2000) {
      showToast({ title: "Please wait a moment before updating again." });
      return;
    }

    if (!isConnected) {
      showToast({ title: "You're offline. Connect to save visibility." });
      return;
    }

    const targetVis = visibility;
    isUpdatingVisRef.current = true;
    setIsSavingVisibility(true);

    const postVisibility = async () => {
      try {
        return await api.post(
          "/update/visibility",
          { visibility: targetVis },
          { timeout: 12000 }
        );
      } catch (err: any) {
        if (err?.response?.status === 404) {
          return await api.post(
            "/update/profile-setup",
            {
              name: user?.name || "",
              username: user?.userId || "",
              profession: user?.profession || "Other",
              bio: user?.bio || "",
              visibility: targetVis,
            },
            { timeout: 12000 }
          );
        }
        throw err;
      }
    };

    try {
      let res: any;
      try {
        res = await postVisibility();
      } catch (firstErr: any) {
        const status = firstErr?.response?.status;
        const isTransient =
          !firstErr?.isOfflineBlocked &&
          (!status || status >= 500 || firstErr?.code === "ECONNABORTED");
        if (!isTransient) throw firstErr;
        await new Promise((r) => setTimeout(r, 450));
        res = await postVisibility();
      }

      if (!isMountedRef.current) return;

      if (res?.data?.success !== false) {
        lastVisToggleRef.current = Date.now();
        updateUser?.(
          res?.data?.user || ({ visibility: targetVis } as any)
        );
        showToast({ title: `Profile set to ${targetVis}` });
      } else {
        throw new Error(res?.data?.message || "Could not update visibility.");
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        showToast({
          title:
            err?.response?.status === 429
              ? "Too many updates. Please wait a few seconds."
              : err?.response?.data?.message ||
                "Could not update visibility. Please try again.",
        });
      }
    } finally {
      isUpdatingVisRef.current = false;
      if (isMountedRef.current) setIsSavingVisibility(false);
    }
  }, [
    isVisibilityDirty,
    isConnected,
    visibility,
    user?.name,
    user?.userId,
    user?.profession,
    user?.bio,
    updateUser,
    showToast,
  ]);

  // --- Logout (Ref-locked, Clean Sheet UX) ---
  const handleConfirmLogout = useCallback(async () => {
    if (isLoggingOutRef.current) return;
    isLoggingOutRef.current = true;
    setShowLogoutSheet(false);
    try {
      if (logout) await logout();
    } catch {
    } finally {
      isLoggingOutRef.current = false;
    }
    navigation.reset({ index: 0, routes: [{ name: "Login" }] });
  }, [logout, navigation]);

  // --- Schedule Deletion (Ref-locked + Offline check) ---
  const handleScheduleDeletion = useCallback(async () => {
    if (isDeletingRef.current) return;
    if (!isConnected) {
      showToast({ title: "Please connect to the Internet." });
      return;
    }

    isDeletingRef.current = true;
    setDeletingAccount(true);
    try {
      const headers = accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
      const res = await api.post(
        "/deletion/request",
        { email: user?.email },
        { headers, timeout: 15000 }
      );
      if (res.data?.success) {
        const { deletionToken, scheduledAt, email } = res.data;
        if (deletionToken) {
          await AsyncStorage.setItem(
            "pending_deletion_info",
            JSON.stringify({ token: deletionToken, scheduledAt, email })
          );
        }
        if (logout) {
          await logout();
        } else {
          await SecureStore.deleteItemAsync("accessToken").catch(() => {});
          await AsyncStorage.removeItem("accessToken").catch(() => {});
        }
        if (isMountedRef.current) setShowDeleteSheet(false);
        showToast({ title: "Account deletion scheduled (48h grace period)" });
        const webUrl = getAccountDeletionUrl(deletionToken, user?.email);
        Linking.openURL(webUrl).catch(() => {});
        navigation.reset({ index: 0, routes: [{ name: "Login" }] });
      } else {
        showToast({ title: res.data?.message || "Failed to schedule deletion." });
      }
    } catch (err: any) {
      Alert.alert(
        "Deletion Request Failed",
        err?.response?.data?.message || err?.message || "Error scheduling deletion."
      );
    } finally {
      isDeletingRef.current = false;
      if (isMountedRef.current) setDeletingAccount(false);
    }
  }, [isConnected, accessToken, user?.email, logout, navigation, showToast]);

  const handleGoBack = useCallback(() => navigation.goBack(), [navigation]);
  const handleOpenRecentReads = useCallback(() => safeNavigateTo("RecentReads"), [safeNavigateTo]);
  const handleOpenLikedContent = useCallback(() => safeNavigateTo("LikedContent"), [safeNavigateTo]);
  const handleOpenAbout = useCallback(() => safeNavigateTo("About"), [safeNavigateTo]);
  const handleOpenHelp = useCallback(() => setShowHelpSheet(true), []);
  const handleOpenLogout = useCallback(() => setShowLogoutSheet(true), []);
  const handleOpenDelete = useCallback(() => setShowDeleteSheet(true), []);
  const handleContactSupport = useCallback(() => {
    Linking.openURL("mailto:readaptsupport@gmail.com").catch(() => {});
  }, []);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Ambient Top Teal Gradient Drop */}
      <LinearGradient
        colors={["rgba(0, 210, 180, 0.14)", "rgba(7, 11, 13, 0)"]}
        locations={[0, 0.45]}
        style={styles.ambientTopGlow}
        pointerEvents="none"
      />

      {/* Header Bar */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={handleGoBack}
          style={styles.backButton}
          activeOpacity={0.7}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <BackChevronIcon size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        overScrollMode="never"
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 28, 40) },
        ]}
      >
        {/* Profile Summary Card */}
        <View style={styles.profileSummaryCard}>
          <CachedImage
            uri={avatarUri(user, "md")}
            label={user?.name}
            style={styles.summaryAvatar}
            letterSize={24}
            transition={0}
          />
          <View style={styles.summaryInfo}>
            <Text style={styles.summaryName} numberOfLines={1}>
              {user?.name || "Readapt Reader"}
            </Text>
            <Text style={styles.summaryHandle} numberOfLines={1}>
              @{user?.userId || "reader"}
            </Text>
            {user?.profession ? (
              <View style={styles.professionPill}>
                <ProfessionIcon
                  type={user.profession}
                  color={THEME.tealPrimary}
                  size={12}
                />
                <Text style={styles.professionPillText} numberOfLines={1}>
                  {user.profession}
                </Text>
              </View>
            ) : null}
          </View>
          <TouchableOpacity
            style={styles.editProfileBtn}
            activeOpacity={0.82}
            onPress={() => setShowEditModal(true)}
          >
            <EditPencilIcon size={14} color={THEME.textOnTeal} />
            <Text style={styles.editProfileBtnText}>Edit</Text>
          </TouchableOpacity>
        </View>

        {/* Profile Visibility Options */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>PROFILE VISIBILITY</Text>

          <Pressable
            style={({ pressed }) => [
              styles.visibilityCard,
              visibility === "Public" && styles.visibilityCardActive,
              pressed && styles.cardPressed,
            ]}
            android_ripple={{ color: "rgba(255, 255, 255, 0.05)" }}
            onPress={() => handleSelectVisibility("Public")}
          >
            <View
              style={[
                styles.visIconBadge,
                visibility === "Public" && styles.visIconBadgeActive,
              ]}
            >
              <PublicGlobeIcon
                size={20}
                color={
                  visibility === "Public"
                    ? THEME.tealPrimary
                    : THEME.textSecondary
                }
              />
            </View>
            <View style={styles.visTextWrap}>
              <Text style={styles.visTitle}>Public Profile</Text>
              <Text style={styles.visDesc}>
                Visible to the community. Others can view your profile and stats.
              </Text>
            </View>
            <View
              style={[
                styles.radioBtn,
                visibility === "Public" && styles.radioBtnActive,
              ]}
            >
              {visibility === "Public" && <View style={styles.radioInner} />}
            </View>
          </Pressable>

          <Pressable
            style={({ pressed }) => [
              styles.visibilityCard,
              visibility === "Private" && styles.visibilityCardActive,
              pressed && styles.cardPressed,
            ]}
            android_ripple={{ color: "rgba(255, 255, 255, 0.05)" }}
            onPress={() => handleSelectVisibility("Private")}
          >
            <View
              style={[
                styles.visIconBadge,
                visibility === "Private" && styles.visIconBadgeActive,
              ]}
            >
              <PrivateLockIcon
                size={20}
                color={
                  visibility === "Private"
                    ? THEME.tealPrimary
                    : THEME.textSecondary
                }
              />
            </View>
            <View style={styles.visTextWrap}>
              <Text style={styles.visTitle}>Private Profile</Text>
              <Text style={styles.visDesc}>
                Only you can view your personal profile and reading records.
              </Text>
            </View>
            <View
              style={[
                styles.radioBtn,
                visibility === "Private" && styles.radioBtnActive,
              ]}
            >
              {visibility === "Private" && <View style={styles.radioInner} />}
            </View>
          </Pressable>

          {isVisibilityDirty ? (
            <View style={styles.visConfirmBar}>
              <Text style={styles.visConfirmHint} numberOfLines={1}>
                Switch to {visibility}
              </Text>
              <View style={styles.visConfirmActions}>
                <Pressable
                  disabled={isSavingVisibility}
                  onPress={() => setVisibility(savedVisibility)}
                  style={({ pressed }) => [
                    styles.visCancelBtn,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Text style={styles.visCancelText}>Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={isSavingVisibility}
                  onPress={handleSaveVisibility}
                  style={({ pressed }) => [
                    styles.visSaveBtn,
                    pressed && { opacity: 0.85 },
                  ]}
                >
                  {isSavingVisibility ? (
                    <ActivityIndicator size="small" color={THEME.textOnTeal} />
                  ) : (
                    <Text style={styles.visSaveText}>Save</Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>

        {/* Account & Preferences Section */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>ACCOUNT &amp; PREFERENCES</Text>
          <View style={styles.cardGroup}>
            <SettingRow
              icon={<MaterialIcons name="person-outline" size={19} color="#00D2B4" />}
              iconBg={THEME.tealSoftBg}
              label="Account Info"
              onPress={() => navigation.navigate("AccountInfo" as any)}
            />
            <SettingRow
              icon={<MaterialIcons name="tune" size={19} color="#38BDF8" />}
              iconBg="rgba(56, 189, 248, 0.14)"
              label="Notifications & Haptics"
              isLast
              onPress={() => navigation.navigate("Preferences" as any)}
            />
          </View>
        </View>

        {/* Content & History Section */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>CONTENT &amp; HISTORY</Text>
          <View style={styles.cardGroup}>
            <SettingRow
              icon={<HistoryBookIcon />}
              iconBg={THEME.tealSoftBg}
              label="Recent Reads"
              onPress={handleOpenRecentReads}
            />
            <SettingRow
              icon={<FavoriteHeartIcon />}
              iconBg={THEME.roseSoftBg}
              label="Liked Content"
              isLast
              onPress={handleOpenLikedContent}
            />
          </View>
        </View>

        {/* Support & About Section */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>SUPPORT &amp; ABOUT</Text>
          <View style={styles.cardGroup}>
            <SettingRow
              icon={<InfoCircleIcon />}
              iconBg={THEME.tealSoftBg}
              label="About this App"
              onPress={handleOpenAbout}
            />
            <SettingRow
              icon={<HelpSupportIcon />}
              iconBg={THEME.amberSoftBg}
              label="Help Center"
              isLast
              onPress={handleOpenHelp}
            />
          </View>
        </View>

        {/* Account Section */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>ACCOUNT</Text>
          <View style={styles.cardGroup}>
            <SettingRow
              icon={<LogoutExitIcon />}
              iconBg={THEME.amberSoftBg}
              label="Log Out"
              onPress={handleOpenLogout}
            />
            <SettingRow
              icon={<DeleteTrashIcon />}
              label="Delete Account"
              isDanger
              isLast
              onPress={handleOpenDelete}
            />
          </View>
        </View>

        <Text style={styles.appVersion}>READAPT · Version {APP_VERSION}</Text>
      </ScrollView>

      {/* Edit Profile Sheet */}
      <ProfileEditSheet
        visible={showEditModal}
        onClose={() => setShowEditModal(false)}
        onChangePhoto={handlePickPhoto}
        isUploadingPhoto={isUploadingPhoto}
        uploadProgress={uploadProgress}
      />

      {/* Help Center Sheet (Lazy-mounted) */}
      <UpgradeSheet
        visible={showHelpSheet}
        onClose={() => setShowHelpSheet(false)}
        title="Help & Support"
      >
        {showHelpSheet ? (
          <HelpCenterSheetContent onContact={handleContactSupport} />
        ) : null}
      </UpgradeSheet>

      {/* Logout Confirmation Sheet (Lazy-mounted, consistent with Profile) */}
      <UpgradeSheet
        visible={showLogoutSheet}
        onClose={() => setShowLogoutSheet(false)}
        title="Are you sure you want to log out?"
      >
        {showLogoutSheet ? (
          <LogoutSheetContent
            onStay={() => setShowLogoutSheet(false)}
            onConfirm={handleConfirmLogout}
          />
        ) : null}
      </UpgradeSheet>

      {/* Delete Account Confirmation Sheet (Lazy-mounted) */}
      <UpgradeSheet
        visible={showDeleteSheet}
        onClose={() => !deletingAccount && setShowDeleteSheet(false)}
        title="Delete Your Account?"
      >
        {showDeleteSheet ? (
          <DeleteAccountSheetContent
            deletingAccount={deletingAccount}
            onKeep={() => setShowDeleteSheet(false)}
            onConfirm={handleScheduleDeletion}
          />
        ) : null}
      </UpgradeSheet>
    </View>
  );
};

/* --------------------------------------------------------------------------
 * Styles (Unified Matte Dark Design System)
 * ----------------------------------------------------------------------- */
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bgMain,
  },
  ambientTopGlow: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 260,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: GUTTER,
    paddingVertical: 12,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.bgSubtle,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: THEME.textPrimary,
    letterSpacing: -0.2,
  },
  headerSpacer: {
    width: 38,
  },
  scrollContent: {
    paddingHorizontal: GUTTER,
    paddingTop: 10,
  },

  /* Profile Summary Card */
  profileSummaryCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderTeal,
    borderRadius: 16,
    padding: 15,
    marginBottom: 22,
  },
  summaryAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2,
    borderColor: THEME.tealPrimary,
  },
  summaryInfo: {
    flex: 1,
    marginLeft: 13,
    marginRight: 10,
  },
  summaryName: {
    color: THEME.textPrimary,
    fontSize: 16.5,
    fontWeight: "800",
    marginBottom: 2,
  },
  summaryHandle: {
    color: THEME.tealPrimary,
    fontSize: 13,
    fontWeight: "600",
  },
  professionPill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: THEME.tealSoftBg,
    borderWidth: 1,
    borderColor: THEME.borderTeal,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 6,
    gap: 5,
  },
  professionPillText: {
    color: THEME.tealPrimary,
    fontSize: 11.5,
    fontWeight: "700",
  },
  editProfileBtn: {
    height: 36,
    borderRadius: 12,
    backgroundColor: THEME.tealPrimary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
    gap: 6,
  },
  editProfileBtnText: {
    color: THEME.textOnTeal,
    fontSize: 13.5,
    fontWeight: "800",
  },

  /* Sections & Card Groups */
  section: {
    marginBottom: 20,
  },
  sectionHeader: {
    fontSize: 11,
    fontWeight: "800",
    color: THEME.textSecondary,
    letterSpacing: 0.9,
    marginBottom: 9,
    marginLeft: 2,
  },
  cardGroup: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 16,
    overflow: "hidden",
  },
  settingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    paddingHorizontal: 15,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderHairline,
  },
  settingRowLast: {
    borderBottomWidth: 0,
  },
  settingRowPressed: {
    backgroundColor: THEME.bgCardPressed,
  },
  settingRowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 13,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  settingLabel: {
    fontSize: 15,
    fontWeight: "600",
    color: THEME.textPrimary,
  },
  settingRowRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  settingValue: {
    fontSize: 13,
    color: THEME.textSecondary,
    fontWeight: "500",
  },

  /* Visibility Cards */
  visibilityCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 16,
    padding: 15,
    marginBottom: 10,
    overflow: "hidden",
  },
  visibilityCardActive: {
    borderColor: THEME.tealPrimary,
    backgroundColor: "rgba(0, 210, 180, 0.08)",
  },
  cardPressed: {
    opacity: 0.9,
  },
  visIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: THEME.bgSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  visIconBadgeActive: {
    backgroundColor: THEME.tealSoftBg,
  },
  visTextWrap: {
    flex: 1,
    paddingHorizontal: 13,
  },
  visTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 2,
  },
  visDesc: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    lineHeight: 17.5,
  },
  radioBtn: {
    width: 21,
    height: 21,
    borderRadius: 10.5,
    borderWidth: 2,
    borderColor: THEME.border,
    alignItems: "center",
    justifyContent: "center",
  },
  radioBtnActive: {
    borderColor: THEME.tealPrimary,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: THEME.tealPrimary,
  },
  visConfirmBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderTeal,
  },
  visConfirmHint: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
    color: THEME.textPrimary,
    marginRight: 10,
  },
  visConfirmActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  visCancelBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: THEME.bgSubtle,
  },
  visCancelText: {
    fontSize: 12,
    fontWeight: "600",
    color: THEME.textSecondary,
  },
  visSaveBtn: {
    minWidth: 64,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: THEME.tealPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  visSaveText: {
    fontSize: 12,
    fontWeight: "700",
    color: THEME.textOnTeal,
  },
  appVersion: {
    fontSize: 11.5,
    color: THEME.textMuted,
    textAlign: "center",
    marginTop: 6,
    fontWeight: "500",
  },

  /* UpgradeSheet Inner Bodies */
  sheetBody: {
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  sheetText: {
    fontSize: 14,
    lineHeight: 22,
    color: "#cbd5e1",
  },
  helpActionBtn: {
    height: 48,
    borderRadius: 14,
    backgroundColor: THEME.tealPrimary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 20,
  },
  helpActionBtnText: {
    color: THEME.textOnTeal,
    fontSize: 15,
    fontWeight: "800",
  },
  sheetActions: {
    flexDirection: "row",
    gap: 12,
    marginTop: 20,
  },
  sheetBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetDismissBtn: {
    backgroundColor: THEME.bgSubtle,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  sheetConfirmBtn: {
    backgroundColor: THEME.errorColor,
  },
  sheetDismissText: {
    color: THEME.textPrimary,
    fontSize: 14.5,
    fontWeight: "700",
  },
  sheetConfirmText: {
    color: "#FFFFFF",
    fontSize: 14.5,
    fontWeight: "700",
  },
});

export default SettingsScreen;