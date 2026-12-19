import React, { memo, useCallback, useState } from "react";
import {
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
import * as Clipboard from "expo-clipboard";

import pallete from "../../lib/Colors";
import { useUser } from "../../hooks/useUser";
import { useToast } from "../../hooks/useToast";
import { avatarUri } from "../../lib/imageUpload";
import CachedImage from "../../components/props/CachedImage";

const SURFACE_CARD = "#131722";
const BORDER_SUBTLE = "rgba(255, 255, 255, 0.08)";
const ACCENT = "#00D2B4";

interface DetailRowProps {
  icon: keyof typeof MaterialIcons.glyphMap;
  label: string;
  value: string;
  onCopy?: () => void;
  copied?: boolean;
  isLast?: boolean;
}

const DetailRow = memo(
  ({ icon, label, value, onCopy, copied, isLast }: DetailRowProps) => (
    <View style={[styles.detailRow, isLast && styles.detailRowLast]}>
      <View style={styles.detailIconWrap}>
        <MaterialIcons name={icon} size={18} color="#94A3B8" />
      </View>
      <View style={styles.detailTextWrap}>
        <Text style={styles.detailLabel}>{label}</Text>
        <Text style={styles.detailValue} numberOfLines={1}>
          {value}
        </Text>
      </View>
      {onCopy ? (
        <Pressable
          onPress={onCopy}
          hitSlop={10}
          style={({ pressed }) => [
            styles.copyBtn,
            pressed && { opacity: 0.7 },
          ]}
        >
          <MaterialIcons
            name={copied ? "check" : "content-copy"}
            size={15}
            color={copied ? ACCENT : "#94A3B8"}
          />
        </Pressable>
      ) : null}
    </View>
  )
);

export default function AccountInfoScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { user } = useUser() as any;
  const { showToast } = useToast();
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const handleCopy = useCallback(
    async (field: string, value: string) => {
      if (!value || value === "Not set") return;
      try {
        await Clipboard.setStringAsync(value);
        setCopiedField(field);
        showToast({ title: `${field} copied` });
        setTimeout(() => {
          setCopiedField((prev) => (prev === field ? null : prev));
        }, 1600);
      } catch {}
    },
    [showToast]
  );

  const email = user?.email ? String(user.email) : "Not linked";
  const username = user?.userId ? `@${user.userId}` : "Not set";
  const isGoogleAuth =
    Boolean(user?.googleId) ||
    String(user?.authProvider || user?.provider || "")
      .toLowerCase()
      .includes("google") ||
    email.toLowerCase().endsWith("@gmail.com");
  const signInMethod = isGoogleAuth ? "Google Sign-In" : "Email & Password";

  const planRaw = String(
    user?.plan || user?.subscription?.plan || (user?.isEarlyAccess ? "Early Access" : "Standard")
  );
  const planLabel =
    planRaw.charAt(0).toUpperCase() + planRaw.slice(1).toLowerCase();

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 16) }]}>
      <View style={styles.header}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.7 }]}
          hitSlop={12}
        >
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
        <Text style={styles.headerTitle}>Account Info</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 28, 36) },
        ]}
      >
        {/* Identity Summary Card */}
        <View style={styles.identityCard}>
          <CachedImage
            uri={avatarUri(user, "md")}
            label={user?.name}
            style={styles.avatar}
            letterSize={24}
          />
          <View style={styles.identityInfo}>
            <Text style={styles.identityName} numberOfLines={1}>
              {user?.name || "Readapt Reader"}
            </Text>
            <Text style={styles.identityHandle} numberOfLines={1}>
              {username}
            </Text>
            <View style={styles.providerPill}>
              <MaterialIcons
                name={isGoogleAuth ? "verified-user" : "mail-outline"}
                size={12}
                color={ACCENT}
              />
              <Text style={styles.providerPillText}>{signInMethod}</Text>
            </View>
          </View>
        </View>

        {/* Account Details */}
        <Text style={styles.sectionLabel}>ACCOUNT DETAILS</Text>
        <View style={styles.cardGroup}>
          <DetailRow
            icon="mail-outline"
            label="Signed-in Email"
            value={email}
            onCopy={user?.email ? () => handleCopy("Email", email) : undefined}
            copied={copiedField === "Email"}
          />
          <DetailRow
            icon="alternate-email"
            label="Username"
            value={username}
            onCopy={
              user?.userId ? () => handleCopy("Username", username) : undefined
            }
            copied={copiedField === "Username"}
          />
          <DetailRow
            icon="workspace-premium"
            label="Membership"
            value={planLabel}
          />
          <DetailRow
            icon="visibility"
            label="Profile Visibility"
            value={user?.visibility || "Public"}
            isLast
          />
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
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#F8FAFC",
  },
  headerSpacer: {
    width: 38,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 20,
  },
  identityCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SURFACE_CARD,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    marginBottom: 24,
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1.5,
    borderColor: "rgba(0, 210, 180, 0.45)",
  },
  identityInfo: {
    flex: 1,
    marginLeft: 14,
  },
  identityName: {
    fontSize: 17,
    fontWeight: "700",
    color: "#F8FAFC",
  },
  identityHandle: {
    fontSize: 13,
    color: "#94A3B8",
    marginTop: 2,
  },
  providerPill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 5,
    marginTop: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.25)",
  },
  providerPillText: {
    fontSize: 11,
    fontWeight: "600",
    color: ACCENT,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.9,
    color: "#64748B",
    marginBottom: 10,
    marginLeft: 2,
  },
  cardGroup: {
    backgroundColor: SURFACE_CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BORDER_SUBTLE,
    overflow: "hidden",
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255, 255, 255, 0.06)",
  },
  detailRowLast: {
    borderBottomWidth: 0,
  },
  detailIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  detailTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  detailLabel: {
    fontSize: 11.5,
    fontWeight: "500",
    color: "#94A3B8",
  },
  detailValue: {
    fontSize: 14.5,
    fontWeight: "600",
    color: "#F8FAFC",
    marginTop: 2,
  },
  copyBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
  },
});
