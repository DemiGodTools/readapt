// File: components/props/BannerSkelly.tsx
import React, { useEffect } from "react";
import { View, StyleSheet, Dimensions, Platform } from "react-native";
import Shimmer from "./Shimmer";
import { LinearGradient } from "expo-linear-gradient";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
  Easing,
} from "react-native-reanimated";
import pallete from "../../lib/Colors";

const { width } = Dimensions.get("window");

export const BANNER_CARD_WIDTH = Math.min(Math.round(width * 0.86), 380);
export const BANNER_CARD_HEIGHT = Math.round((BANNER_CARD_WIDTH * 3) / 4);
export const BANNER_STACK_INTERVAL = 18;
export const BANNER_STACK_SCALE_INTERVAL = 0.05;

// Google Material Design 3 (MD3) Dark Tonal Surface & Shimmer Palette
const MD3_SURFACE_CONTAINER = "#111625";
const MD3_SHIMMER_BASE = ["#111625", "#1C2438", "#111625"];
const MD3_SHIMMER_ELEVATED = ["#171E30", "#25304A", "#171E30"];
const MD3_SHIMMER_ACCENT = ["#132630", "#1E3B4A", "#132630"];
const MD3_SHIMMER_SIDE = ["#0D121E", "#161E30", "#0D121E"];

// Peeking Side Card Geometry matching BannerSlider horizontal-stack modeConfig
const SIDE_CARD_TRANSLATE = width - BANNER_STACK_INTERVAL;

export default function BannerSkelly() {
  // Subtle MD3 tonal breathing wave across the skeleton slider
  const breatheOpacity = useSharedValue(0.88);

  useEffect(() => {
    breatheOpacity.value = withRepeat(
      withSequence(
        withTiming(1, {
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
        }),
        withTiming(0.82, {
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
        })
      ),
      -1,
      true
    );
  }, []);

  const animatedPulseStyle = useAnimatedStyle(() => ({
    opacity: breatheOpacity.value,
  }));

  return (
    <View style={styles.sliderWrapper}>
      <Animated.View
        style={[
          styles.carouselStage,
          { height: BANNER_CARD_HEIGHT + 8 },
          animatedPulseStyle,
        ]}
      >
        {/* Left Peeking Parallax Skeleton Card (Matches Carousel Neighbor) */}
        <View
          style={[
            styles.sideCard,
            styles.leftPeekCard,
            {
              width: BANNER_CARD_WIDTH,
              height: BANNER_CARD_HEIGHT,
              transform: [
                { translateX: -BANNER_STACK_INTERVAL },
                { scale: 1 - BANNER_STACK_SCALE_INTERVAL },
              ],
            },
          ]}
        >
          <Shimmer
            shimmerColors={MD3_SHIMMER_SIDE}
            duration={1650}
            style={StyleSheet.absoluteFillObject}
          />
          <View style={styles.sideCardBottom}>
            <Shimmer
              shimmerColors={MD3_SHIMMER_BASE}
              duration={1650}
              style={styles.sideTitleSkelly}
            />
            <Shimmer
              shimmerColors={MD3_SHIMMER_BASE}
              duration={1650}
              style={styles.sideSubSkelly}
            />
          </View>
        </View>

        {/* Right Peeking Parallax Skeleton Card (Matches Carousel Neighbor) */}
        <View
          style={[
            styles.sideCard,
            styles.rightPeekCard,
            {
              width: BANNER_CARD_WIDTH,
              height: BANNER_CARD_HEIGHT,
              transform: [
                { translateX: BANNER_STACK_INTERVAL },
                { scale: 1 - BANNER_STACK_SCALE_INTERVAL },
              ],
            },
          ]}
        >
          <Shimmer
            shimmerColors={MD3_SHIMMER_SIDE}
            duration={1650}
            style={StyleSheet.absoluteFillObject}
          />
          <View style={styles.sideCardBottom}>
            <Shimmer
              shimmerColors={MD3_SHIMMER_BASE}
              duration={1650}
              style={styles.sideTitleSkelly}
            />
            <Shimmer
              shimmerColors={MD3_SHIMMER_BASE}
              duration={1650}
              style={styles.sideSubSkelly}
            />
          </View>
        </View>

        {/* Center Focal 16:9 Card Skeleton (Exact BannerCard Anatomy) */}
        <View
          style={[
            styles.centerCard,
            { width: BANNER_CARD_WIDTH, height: BANNER_CARD_HEIGHT },
          ]}
        >
          {/* Base MD3 Surface Shimmer */}
          <Shimmer
            shimmerColors={MD3_SHIMMER_BASE}
            duration={1500}
            style={[
              styles.coverShimmer,
              { width: BANNER_CARD_WIDTH, height: BANNER_CARD_HEIGHT },
            ]}
          />

          {/* Subtle MD3 Bottom Scrim for Tonal Hierarchy */}
          <LinearGradient
            colors={[
              "rgba(11, 15, 23, 0.04)",
              "rgba(11, 15, 23, 0.55)",
              "rgba(11, 15, 23, 0.94)",
            ]}
            locations={[0, 0.55, 1]}
            style={StyleSheet.absoluteFillObject}
          />

          {/* Top-Left Type Pill Skeleton */}
          <View style={styles.topLeftPillWrap}>
            <Shimmer
              shimmerColors={MD3_SHIMMER_ELEVATED}
              duration={1500}
              style={styles.typePillSkelly}
            />
          </View>

          {/* Top-Right Circular Media Badge Skeleton (Matches chapterMediaBadge) */}
          <View style={styles.topRightBadgeWrap}>
            <Shimmer
              shimmerColors={MD3_SHIMMER_ELEVATED}
              duration={1500}
              style={styles.mediaIconSkelly}
            />
          </View>

          {/* Bottom Content Stack Skeleton (Matches bannerTitle, bannerAuthor, ctaButton) */}
          <View style={styles.bottomContent}>
            {/* Title Line */}
            <Shimmer
              shimmerColors={MD3_SHIMMER_ELEVATED}
              duration={1500}
              style={styles.titleLinePrimary}
            />

            {/* Author / Subtitle Metadata Line */}
            <Shimmer
              shimmerColors={MD3_SHIMMER_BASE}
              duration={1500}
              style={styles.subtitleSkelly}
            />

            {/* CTA Pill Button Skeleton */}
            <View style={styles.actionRow}>
              <Shimmer
                shimmerColors={MD3_SHIMMER_ACCENT}
                duration={1500}
                style={styles.ctaButtonSkelly}
              />
            </View>
          </View>
        </View>
      </Animated.View>

      {/* Pagination Dots Skeleton Row (Prevents vertical layout shift on load) */}
      <View style={styles.paginationRow}>
        <Shimmer
          shimmerColors={MD3_SHIMMER_ACCENT}
          duration={1500}
          style={styles.activeDotSkelly}
        />
        <View style={styles.inactiveDotSkelly} />
        <View style={styles.inactiveDotSkelly} />
        <View style={styles.inactiveDotSkelly} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sliderWrapper: {
    width: "100%",
    marginTop: 18,
    marginBottom: 8,
    alignItems: "center",
  },
  carouselStage: {
    width,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  sideCard: {
    position: "absolute",
    borderRadius: 16,
    backgroundColor: "#111625",
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.06)",
    opacity: 0.6,
  },
  leftPeekCard: {
    left: (width - BANNER_CARD_WIDTH) / 2,
    zIndex: 1,
  },
  rightPeekCard: {
    right: (width - BANNER_CARD_WIDTH) / 2,
    zIndex: 1,
  },
  sideCardBottom: {
    position: "absolute",
    bottom: 12,
    left: 14,
    right: 14,
    gap: 6,
    opacity: 0.5,
  },
  sideTitleSkelly: {
    width: "68%",
    height: 14,
    borderRadius: 7,
  },
  sideSubSkelly: {
    width: "42%",
    height: 10,
    borderRadius: 5,
  },
  centerCard: {
    borderRadius: 18,
    aspectRatio: 4 / 3,
    backgroundColor: pallete.bgcard || MD3_SURFACE_CONTAINER,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.11)",
    position: "relative",
    zIndex: 5,
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.34,
        shadowRadius: 14,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  coverShimmer: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 16,
  },
  topLeftPillWrap: {
    position: "absolute",
    top: 10,
    left: 12,
    zIndex: 10,
  },
  typePillSkelly: {
    width: 58,
    height: 18,
    borderRadius: 9,
  },
  topRightBadgeWrap: {
    position: "absolute",
    top: 10,
    right: 12,
    zIndex: 10,
  },
  mediaIconSkelly: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
  },
  bottomContent: {
    position: "absolute",
    bottom: 12,
    left: 14,
    right: 14,
    zIndex: 10,
  },
  titleLinePrimary: {
    width: "72%",
    height: 16,
    borderRadius: 8,
    marginBottom: 6,
  },
  subtitleSkelly: {
    width: "52%",
    height: 11,
    borderRadius: 6,
    marginBottom: 9,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  ctaButtonSkelly: {
    width: 104,
    height: 26,
    borderRadius: 13,
  },
  paginationRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    marginTop: 10,
    gap: 6,
  },
  activeDotSkelly: {
    width: 22,
    height: 5,
    borderRadius: 3,
  },
  inactiveDotSkelly: {
    width: 6,
    height: 5,
    borderRadius: 3,
    backgroundColor: "rgba(255, 255, 255, 0.16)",
  },
});
