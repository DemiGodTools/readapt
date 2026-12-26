import React from "react";
import { View, StyleSheet } from "react-native";
import Shimmer from "./Shimmer";

const SHIMMER_COLORS: [string, string, string] = [
  "rgba(255,255,255,0.04)",
  "rgba(255,255,255,0.09)",
  "rgba(255,255,255,0.04)",
];

export default function NextChapterSkelly() {
  return (
    <View style={styles.queueItem}>
      <View style={styles.queueWrapper}>
        <View style={styles.queueThumbContainer}>
          <Shimmer shimmerColors={SHIMMER_COLORS} style={styles.queueThumb} />
        </View>
        <View style={styles.queueInfo}>
          <Shimmer shimmerColors={SHIMMER_COLORS} style={styles.queueTitle} />
          <Shimmer shimmerColors={SHIMMER_COLORS} style={styles.queueAuthor} />
          <Shimmer shimmerColors={SHIMMER_COLORS} style={styles.pages} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  queueItem: {
    backgroundColor: "rgba(20, 20, 20, 0.6)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: 14,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  queueWrapper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    flex: 1,
  },
  queueThumbContainer: {
    width: 54,
    height: 54,
    borderRadius: 10,
    overflow: "hidden",
  },
  queueThumb: {
    width: "100%",
    height: "100%",
    borderRadius: 10,
  },
  queueInfo: {
    flex: 1,
  },
  queueTitle: {
    height: 15,
    width: "68%",
    borderRadius: 4,
    marginBottom: 6,
  },
  queueAuthor: {
    height: 11,
    width: "36%",
    borderRadius: 4,
    marginBottom: 6,
  },
  pages: {
    height: 10,
    width: 52,
    borderRadius: 4,
  },
});
