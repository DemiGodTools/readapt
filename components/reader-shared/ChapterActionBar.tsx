import React, { memo } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import Feather from "react-native-vector-icons/Feather";
import Svg, { Path, Circle, Line, Polyline } from "react-native-svg";
import Reanimated from "react-native-reanimated";
import PopButton from "../props/PopButton";

const colors = {
  accent: "#01796F",
  textGray: "#9ca3af",
};

interface ChapterActionBarProps {
  isLiked: boolean;
  heartAnimStyle: any;
  onLike: () => void;
  onOpenComments: () => void;
  onShare: () => void;
  onDownload: () => void;
  isDownloading: boolean;
  downloadProgress: number;
  isDownloadedRecently: boolean;
  onOpenDetails: () => void;
  onOpenQna: () => void;
  qnaBadgeCount: number;
}

export const ChapterActionBar = memo(
  ({
    isLiked,
    heartAnimStyle,
    onLike,
    onOpenComments,
    onShare,
    onDownload,
    isDownloading,
    downloadProgress,
    isDownloadedRecently,
    onOpenDetails,
    onOpenQna,
    qnaBadgeCount,
  }: ChapterActionBarProps) => {
    return (
      <View style={styles.controlStatsBar}>
        <View style={styles.leftControlsGroup}>
          <Pressable style={styles.controlItem} onPress={onLike}>
            <Reanimated.View style={heartAnimStyle}>
              <Svg
                width={20}
                height={20}
                viewBox="0 0 24 24"
                fill={isLiked ? "#eb4040" : "none"}
                stroke={isLiked ? "#eb4040" : colors.textGray}
                strokeWidth="2"
              >
                <Path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
              </Svg>
            </Reanimated.View>
          </Pressable>

          <Pressable style={styles.controlItem} onPress={onOpenComments}>
            <Svg
              width={20}
              height={20}
              viewBox="0 0 24 24"
              fill="none"
              stroke={colors.textGray}
              strokeWidth="2"
            >
              <Path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
            </Svg>
          </Pressable>

          <Pressable style={styles.controlItem} onPress={onShare}>
            <Svg
              width={20}
              height={20}
              viewBox="0 0 24 24"
              fill="none"
              stroke={colors.textGray}
              strokeWidth="2"
            >
              <Circle cx="18" cy="5" r="3" />
              <Circle cx="6" cy="12" r="3" />
              <Circle cx="18" cy="19" r="3" />
              <Line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
              <Line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
            </Svg>
          </Pressable>

          <Pressable style={styles.controlItem} onPress={onDownload}>
            {isDownloading ? (
              <View style={styles.circularProgressWrapper}>
                <Svg width={24} height={24} viewBox="0 0 24 24">
                  <Circle
                    cx="12"
                    cy="12"
                    r="9"
                    stroke="rgba(255,255,255,0.15)"
                    strokeWidth="2.5"
                    fill="none"
                  />
                  <Circle
                    cx="12"
                    cy="12"
                    r="9"
                    stroke={colors.accent}
                    strokeWidth="2.5"
                    fill="none"
                    strokeDasharray={56.54}
                    strokeDashoffset={56.54 * (1 - downloadProgress)}
                    strokeLinecap="round"
                  />
                </Svg>
              </View>
            ) : isDownloadedRecently ? (
              <View style={styles.circularProgressWrapper}>
                <Svg
                  width={22}
                  height={22}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#00D2B4"
                  strokeWidth="2.5"
                >
                  <Polyline points="20 6 9 17 4 12" />
                </Svg>
              </View>
            ) : (
              <Svg
                width={20}
                height={20}
                viewBox="0 0 24 24"
                fill="none"
                stroke={colors.textGray}
                strokeWidth="2"
              >
                <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <Polyline points="7 10 12 15 17 10" />
                <Line x1="12" y1="15" x2="12" y2="3" />
              </Svg>
            )}
          </Pressable>
        </View>

        <View style={styles.rightActionsGroup}>
          <PopButton onPress={onOpenDetails}>
            <View style={styles.controlItem}>
              <Feather name="info" size={22} color="#9ca3af" />
            </View>
          </PopButton>

          <PopButton onPress={onOpenQna}>
            <View style={styles.controlItem}>
              <Feather name="help-circle" size={22} color="#e5e7eb" />
              {qnaBadgeCount > 0 ? (
                <View style={styles.qnaCountBadge}>
                  <Text style={styles.qnaCountBadgeText}>{qnaBadgeCount}</Text>
                </View>
              ) : null}
            </View>
          </PopButton>
        </View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  controlStatsBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    marginBottom: 20,
  },
  leftControlsGroup: { flexDirection: "row", alignItems: "center", gap: 18 },
  rightActionsGroup: { flexDirection: "row", alignItems: "center", gap: 14 },
  controlItem: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.06)",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  circularProgressWrapper: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  qnaCountBadge: {
    position: "absolute",
    top: -6,
    right: -10,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    backgroundColor: "#eb4040",
    alignItems: "center",
    justifyContent: "center",
  },
  qnaCountBadgeText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "700",
  },
});

export default ChapterActionBar;
