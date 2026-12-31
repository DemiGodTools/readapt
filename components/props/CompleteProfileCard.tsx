import React, { memo, useMemo } from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import Svg, { Path, Circle, Polyline } from "react-native-svg";
import { useNavigation } from "@react-navigation/native";
import type { IUser } from "../../types/User";
import {
  getProfileCompletionInfo,
  userHasCoreProfile,
} from "../../lib/onboarding";

const ACCENT = "#00D2B4";
const ACCENT_LIGHT = "#5EEAD4";

interface Props {
  user?: Partial<IUser> | null;
  compact?: boolean;
  style?: any;
}

const CompleteProfileCard = memo(({ user, compact = false, style }: Props) => {
  const navigation = useNavigation<any>();

  const hasCore = useMemo(() => userHasCoreProfile(user), [user]);
  const info = useMemo(() => getProfileCompletionInfo(user), [user]);

  // Stay visible whenever Tier 1 (core profile) is done and actual completion is < 100%,
  // even if the server already marked isProfileCompleted === true.
  if (!hasCore || info.percent >= 100) {
    return null;
  }

  const subtitle =
    info.missingLabels.length > 0
      ? `Add ${info.missingLabels.slice(0, 2).join(" & ").toLowerCase()} to personalize your profile`
      : "Finish setting up your profile";

  return (
    <TouchableOpacity
      activeOpacity={0.86}
      onPress={() => {
        const params = {
          initialStep: info.nextTier2Step,
          resumeTier2: true,
        };
        if (typeof navigation.push === "function") {
          navigation.push("ProfileCreation", params);
        } else {
          navigation.navigate("ProfileCreation", params);
        }
      }}
      style={[styles.card, compact && styles.cardCompact, style]}
    >
      <View style={styles.topRow}>
        <View style={styles.iconWrap}>
          <Svg
            width={18}
            height={18}
            viewBox="0 0 24 24"
            fill="none"
            stroke={ACCENT}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Circle cx="12" cy="8" r="4" />
            <Path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
          </Svg>
        </View>
        <View style={styles.textWrap}>
          <View style={styles.titleRow}>
            <Text style={styles.title} numberOfLines={1}>
              Complete your profile
            </Text>
            <Text style={styles.percent}>{info.percent}%</Text>
          </View>
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <View style={styles.ctaPill}>
          <Text style={styles.ctaText}>Complete Now</Text>
          <Svg
            width={12}
            height={12}
            viewBox="0 0 24 24"
            fill="none"
            stroke="#041A18"
            strokeWidth={2.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Polyline points="9 6 15 12 9 18" />
          </Svg>
        </View>
      </View>

      <View style={styles.track}>
        <View style={[styles.fill, { width: `${info.percent}%` as `${number}%` }]} />
      </View>
    </TouchableOpacity>
  );
});

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 20,
    marginBottom: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: "#0E181B",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.24)",
  },
  cardCompact: {
    marginHorizontal: 16,
    marginBottom: 12,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.26)",
    alignItems: "center",
    justifyContent: "center",
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  title: {
    color: "#FFFFFF",
    fontSize: 13.5,
    fontWeight: "700",
    flexShrink: 1,
  },
  percent: {
    color: ACCENT_LIGHT,
    fontSize: 12,
    fontWeight: "800",
  },
  subtitle: {
    color: "#94A3B8",
    fontSize: 11.5,
    marginTop: 1,
  },
  ctaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: ACCENT,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  ctaText: {
    color: "#041A18",
    fontSize: 11,
    fontWeight: "800",
  },
  track: {
    marginTop: 10,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    borderRadius: 2,
    backgroundColor: ACCENT,
  },
});

export default CompleteProfileCard;
