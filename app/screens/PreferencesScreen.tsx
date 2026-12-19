import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { MaterialIcons } from "@expo/vector-icons";
import Svg, { Polyline } from "react-native-svg";
import * as Haptics from "expo-haptics";
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import pallete from "../../lib/Colors";
import { useToast } from "../../hooks/useToast";
import {
  getHapticsEnabled,
  getHapticsEnabledSync,
  getNotificationsEnabled,
  getNotificationsEnabledSync,
  getSystemNotificationPermission,
  getSystemNotificationPermissionSync,
  setHapticsEnabled,
  setNotificationsEnabled,
} from "../../lib/preferences";
import { registerForPushNotificationsAsync } from "../../lib/notifications";

const SURFACE_CARD = "#131722";
const SURFACE_GLASS_PILL = "rgba(255, 255, 255, 0.06)";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const BORDER_GLASS = "rgba(255, 255, 255, 0.14)";
const ACCENT = "#00D2B4";
const HAPTIC_COOLDOWN_MS = 120;
const TOGGLE_TIMING = { duration: 155, easing: Easing.out(Easing.cubic) };
const PRESS_TIMING = { duration: 90, easing: Easing.out(Easing.cubic) };

let pushRegisteredInSession = false;

interface GlassToggleProps {
  value: boolean;
  disabled?: boolean;
  accessibilityLabel: string;
  onToggle: (nextValue: boolean) => void;
}

const GlassToggle = memo(
  ({ value, disabled = false, accessibilityLabel, onToggle }: GlassToggleProps) => {
    const progress = useSharedValue(value ? 1 : 0);
    const thumbPress = useSharedValue(0);

    useEffect(() => {
      progress.value = withTiming(value ? 1 : 0, TOGGLE_TIMING);
    }, [value, progress]);

    const trackStyle = useAnimatedStyle(() => ({
      backgroundColor: interpolateColor(
        progress.value,
        [0, 1],
        ["rgba(255, 255, 255, 0.12)", "rgba(0, 210, 180, 0.34)"]
      ),
      borderColor: interpolateColor(
        progress.value,
        [0, 1],
        ["rgba(255, 255, 255, 0.16)", "rgba(0, 210, 180, 0.65)"]
      ),
    }));

    const thumbStyle = useAnimatedStyle(() => {
      const baseX = progress.value * 20;
      const scale = 1 - thumbPress.value * 0.08;
      return {
        transform: [{ translateX: baseX }, { scale }],
        backgroundColor: interpolateColor(
          progress.value,
          [0, 1],
          ["#CBD5E1", "#F0FDFA"]
        ),
      };
    });

    const handlePressIn = useCallback(() => {
      "worklet";
      thumbPress.value = withTiming(1, PRESS_TIMING);
    }, [thumbPress]);

    const handlePressOut = useCallback(() => {
      "worklet";
      thumbPress.value = withTiming(0, PRESS_TIMING);
    }, [thumbPress]);

    const handlePress = useCallback(() => {
      if (disabled) return;
      onToggle(!value);
    }, [disabled, onToggle, value]);

    return (
      <Pressable
        onPress={handlePress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={disabled}
        hitSlop={8}
        accessibilityRole="switch"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ checked: value, disabled }}
      >
        <Animated.View style={[styles.toggleTrack, trackStyle]}>
          <View pointerEvents="none" style={styles.toggleSheen} />
          <Animated.View style={[styles.toggleThumb, thumbStyle]} />
        </Animated.View>
      </Pressable>
    );
  }
);

GlassToggle.displayName = "GlassToggle";

export default function PreferencesScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { showToast } = useToast();

  const cachedOs = getSystemNotificationPermissionSync();
  const [notifEnabled, setNotifEnabled] = useState<boolean>(() =>
    cachedOs && !cachedOs.granted ? false : getNotificationsEnabledSync()
  );
  const [osBlocked, setOsBlocked] = useState<boolean>(() =>
    cachedOs ? !cachedOs.granted : false
  );
  const [hapticsEnabled, setHapticsState] = useState<boolean>(() =>
    getHapticsEnabledSync()
  );

  const notifSeqRef = useRef(0);
  const notifQueueRef = useRef<Promise<void>>(Promise.resolve());
  const hapticsSeqRef = useRef(0);
  const lastHapticPulseAtRef = useRef(0);
  const lastAppStateSyncAtRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const pulseHaptic = useCallback(
    (allowWhenDisabled = false) => {
      if (!allowWhenDisabled && !hapticsEnabled) return;
      const now = Date.now();
      if (now - lastHapticPulseAtRef.current < HAPTIC_COOLDOWN_MS) return;
      lastHapticPulseAtRef.current = now;
      Haptics.selectionAsync().catch(() => {});
    },
    [hapticsEnabled]
  );

  const syncAllState = useCallback(async () => {
    const [savedNotif, savedHaptics, osPerm] = await Promise.all([
      getNotificationsEnabled(),
      getHapticsEnabled(),
      getSystemNotificationPermission(),
    ]);
    if (!mountedRef.current) return;

    setHapticsState((prev) => (prev === savedHaptics ? prev : savedHaptics));
    if (!osPerm.granted) {
      setNotifEnabled((prev) => (prev === false ? prev : false));
      setOsBlocked((prev) => (prev === true ? prev : true));
    } else {
      setNotifEnabled((prev) => (prev === savedNotif ? prev : savedNotif));
      setOsBlocked((prev) => (prev === false ? prev : false));
    }
  }, []);

  useEffect(() => {
    syncAllState();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        const now = Date.now();
        if (now - lastAppStateSyncAtRef.current < 1500) return;
        lastAppStateSyncAtRef.current = now;
        syncAllState();
      }
    });
    return () => sub.remove();
  }, [syncAllState]);

  const handleToggleNotifications = useCallback(
    (nextVal: boolean) => {
      const seq = ++notifSeqRef.current;
      setNotifEnabled(nextVal);
      if (nextVal) setOsBlocked(false);
      pulseHaptic();

      notifQueueRef.current = notifQueueRef.current
        .catch(() => {})
        .then(async () => {
          if (seq !== notifSeqRef.current) return;
          const result = await setNotificationsEnabled(nextVal);
          if (!mountedRef.current || seq !== notifSeqRef.current) return;

          setNotifEnabled(result.enabled);
          setOsBlocked(result.blockedByOS);

          if (nextVal && result.blockedByOS) {
            showToast({
              title: "Enable notifications in your device Settings",
            });
          } else if (result.enabled && !pushRegisteredInSession) {
            pushRegisteredInSession = true;
            registerForPushNotificationsAsync().catch(() => {});
          }
        });
    },
    [pulseHaptic, showToast]
  );

  const handleToggleHaptics = useCallback(
    (nextVal: boolean) => {
      const seq = ++hapticsSeqRef.current;
      setHapticsState(nextVal);
      if (nextVal) {
        pulseHaptic(true);
      }

      void setHapticsEnabled(nextVal).catch(() => {
        if (mountedRef.current && seq === hapticsSeqRef.current) {
          setHapticsState(!nextVal);
        }
      });
    },
    [pulseHaptic]
  );

  const handleOpenDeviceSettings = useCallback(() => {
    pulseHaptic();
    Linking.openSettings().catch(() => {
      showToast({ title: "Unable to open device settings" });
    });
  }, [pulseHaptic, showToast]);

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 16) }]}>
      <View style={styles.header}>
        <Pressable
          onPress={() => {
            pulseHaptic();
            navigation.goBack();
          }}
          style={({ pressed }) => [
            styles.backBtn,
            pressed && styles.backBtnPressed,
          ]}
          hitSlop={12}
        >
          <View pointerEvents="none" style={styles.cardTopSheen} />
          <Svg
            width={22}
            height={22}
            viewBox="0 0 24 24"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Polyline points="15 18 9 12 15 6" />
          </Svg>
        </Pressable>
        <Text style={styles.headerTitle}>App Preferences</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        overScrollMode="never"
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 28, 36) },
        ]}
      >
        {/* Notifications Section */}
        <Text style={styles.sectionLabel}>NOTIFICATIONS</Text>

        <View style={styles.card}>
          <View pointerEvents="none" style={styles.cardTopSheen} />
          <Pressable
            onPress={() => handleToggleNotifications(!notifEnabled)}
            style={({ pressed }) => [styles.rowTop, pressed && styles.rowPressed]}
          >
            <View style={[styles.iconWrap, notifEnabled && styles.iconWrapActive]}>
              <MaterialIcons
                name={notifEnabled ? "notifications-active" : "notifications-off"}
                size={20}
                color={notifEnabled ? ACCENT : "#94A3B8"}
              />
            </View>
            <View style={styles.textCol}>
              <Text style={styles.rowTitle}>Push &amp; Reminder Alerts</Text>
              <Text style={styles.rowDesc}>
                Daily streak reminders, new chapters, much more...
              </Text>
            </View>
            <GlassToggle
              value={notifEnabled}
              accessibilityLabel="Push and Reminder Alerts"
              onToggle={handleToggleNotifications}
            />
          </Pressable>

          {osBlocked ? (
            <View style={styles.guidanceBox}>
              <View style={styles.guidanceHeader}>
                <MaterialIcons name="info-outline" size={15} color="#F59E0B" />
                <Text style={styles.guidanceTitle}>Blocked by System Settings</Text>
              </View>
              <Text style={styles.guidanceText}>
                Notifications are turned off at the OS level. Open device settings
                and allow notifications for Readapt, then return here.
              </Text>
              <Pressable
                onPress={handleOpenDeviceSettings}
                style={({ pressed }) => [
                  styles.settingsBtn,
                  pressed && { opacity: 0.85 },
                ]}
              >
                <MaterialIcons name="open-in-new" size={14} color="#06101D" />
                <Text style={styles.settingsBtnText}>Open System Settings</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* Haptics Section */}
        <Text style={styles.sectionLabel}>HAPTICS &amp; VIBRATION</Text>

        <View style={styles.card}>
          <View pointerEvents="none" style={styles.cardTopSheen} />
          <Pressable
            onPress={() => handleToggleHaptics(!hapticsEnabled)}
            style={({ pressed }) => [styles.rowTop, pressed && styles.rowPressed]}
          >
            <View
              style={[styles.iconWrap, hapticsEnabled && styles.iconWrapActive]}
            >
              <MaterialIcons
                name="vibration"
                size={20}
                color={hapticsEnabled ? ACCENT : "#94A3B8"}
              />
            </View>
            <View style={styles.textCol}>
              <Text style={styles.rowTitle}>Bottom Menu Haptics</Text>
              <Text style={styles.rowDesc}>
                Subtle tactile feedback when switching bottom navigation tabs.
              </Text>
            </View>
            <GlassToggle
              value={hapticsEnabled}
              accessibilityLabel="Bottom Menu Haptics"
              onToggle={handleToggleHaptics}
            />
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: pallete.bgmain,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255, 255, 255, 0.06)",
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: SURFACE_GLASS_PILL,
    borderWidth: 1,
    borderColor: BORDER_GLASS,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  backBtnPressed: {
    opacity: 0.75,
    transform: [{ scale: 0.96 }],
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#F8FAFC",
    letterSpacing: -0.2,
  },
  headerSpacer: {
    width: 38,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 22,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.9,
    color: "#64748B",
    marginBottom: 10,
    marginLeft: 2,
  },
  card: {
    backgroundColor: SURFACE_CARD,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: BORDER_GLASS,
    marginBottom: 22,
    overflow: "hidden",
  },
  cardTopSheen: {
    position: "absolute",
    top: 0,
    left: 14,
    right: 14,
    height: 1,
    backgroundColor: "rgba(255, 255, 255, 0.16)",
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
  },
  rowPressed: {
    opacity: 0.9,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: SURFACE_GLASS_PILL,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 13,
  },
  iconWrapActive: {
    backgroundColor: "rgba(0, 210, 180, 0.14)",
    borderColor: "rgba(0, 210, 180, 0.36)",
  },
  textCol: {
    flex: 1,
    marginRight: 12,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#F8FAFC",
  },
  rowDesc: {
    fontSize: 12.5,
    color: "#94A3B8",
    lineHeight: 17,
    marginTop: 3,
  },
  toggleTrack: {
    width: 48,
    height: 28,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: "center",
    paddingHorizontal: 3,
    overflow: "hidden",
  },
  toggleSheen: {
    position: "absolute",
    top: 0,
    left: 6,
    right: 6,
    height: 1,
    backgroundColor: "rgba(255, 255, 255, 0.22)",
  },
  toggleThumb: {
    width: 20,
    height: 20,
    borderRadius: 999,
  },
  guidanceBox: {
    marginTop: 14,
    padding: 13,
    borderRadius: 12,
    backgroundColor: "rgba(245, 158, 11, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.25)",
  },
  guidanceHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 4,
  },
  guidanceTitle: {
    fontSize: 12.5,
    fontWeight: "700",
    color: "#F59E0B",
  },
  guidanceText: {
    fontSize: 12,
    lineHeight: 17,
    color: "#CBD5E1",
    marginBottom: 10,
  },
  settingsBtn: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    backgroundColor: "#F59E0B",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  settingsBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#06101D",
  },
});