// File: components/props/MostJoinedBadge.tsx
import React, { memo } from "react";
import { Text, StyleSheet } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Path, Circle } from "react-native-svg";

type Props = {
  variant?: "overlay" | "inline";
  compact?: boolean;
  mini?: boolean;
};

// Minimal crisp white users icon matching "MOST JOINED"
const UsersIcon = ({ size = 12, color = "#FFFFFF" }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"
      stroke={color}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Circle cx="9" cy="7" r="4" stroke={color} strokeWidth={2.4} />
    <Path
      d="M22 21v-2a4 4 0 0 0-3-3.87"
      stroke={color}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M16 3.13a4 4 0 0 1 0 7.75"
      stroke={color}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const MostJoinedBadge = ({
  variant = "inline",
  compact = false,
  mini = false,
}: Props) => {
  const isOverlay = variant === "overlay";
  const iconSize = mini ? 9 : compact ? 10 : isOverlay ? 12 : 11;

  return (
    <LinearGradient
      colors={["#058C64", "#065F46"]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        styles.base,
        isOverlay ? styles.overlay : styles.inline,
        isOverlay && compact && styles.overlayCompact,
        isOverlay && mini && styles.overlayMini,
        !isOverlay && compact && styles.inlineCompact,
      ]}
    >
      <UsersIcon size={iconSize} color="#FFFFFF" />
      <Text
        style={[
          styles.label,
          compact && styles.compactLabel,
          mini && styles.miniLabel,
        ]}
        numberOfLines={1}
      >
        {mini ? "TOP" : "MOST JOINED"}
      </Text>
    </LinearGradient>
  );
};

const styles = StyleSheet.create({
  base: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 5,
  },
  // Flush top-left corner ribbon matching the reference image
  overlay: {
    paddingHorizontal: 11,
    paddingVertical: 5.5,
    borderTopLeftRadius: 16,
    borderBottomRightRadius: 12,
    borderTopRightRadius: 0,
    borderBottomLeftRadius: 0,
  },
  overlayCompact: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    gap: 4,
    borderTopLeftRadius: 16,
    borderBottomRightRadius: 10,
  },
  overlayMini: {
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    gap: 3,
    borderTopLeftRadius: 10,
    borderBottomRightRadius: 7,
  },
  // Clean matching pill for inline use on SeriesOverview (locked & joined)
  inline: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 6,
    gap: 4.5,
  },
  inlineCompact: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    gap: 3.5,
  },
  label: {
    color: "#FFFFFF",
    fontSize: 10.5,
    fontWeight: "800",
    letterSpacing: 0.45,
  },
  compactLabel: {
    fontSize: 9,
    letterSpacing: 0.35,
  },
  miniLabel: {
    fontSize: 7.5,
    letterSpacing: 0.25,
  },
});

export default memo(MostJoinedBadge);
