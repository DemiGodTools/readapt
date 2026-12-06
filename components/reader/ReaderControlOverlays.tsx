import React, { memo } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Animated,
  StyleSheet,
} from "react-native";
import Svg, { Path, Line, Circle, Polyline } from "react-native-svg";
import Feather from "react-native-vector-icons/Feather";
import Reanimated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import pallete from "../../lib/Colors";
import { SCREEN_WIDTH } from "../../types/Reader";

interface ReaderControlOverlaysProps {
  showFullscreenControls: boolean;
  overlayControlsOpacity: Animated.AnimatedInterpolation<string | number>;
  canvasTheme: "dark" | "light";
  onToggleTheme: () => void;
  onCollapseReader: () => void;
  pageCountLabel: string;
  canAnnotate: boolean;
  onPressAnnotate: () => void;
  onOpenToc: () => void;
  resumeBanner: { visible: boolean; page: number };
  onAcceptResume: () => void;
  onDismissResume: () => void;
  showQnaNoticeToast: boolean;
  qnaToastAnimStyle: any;
  onDismissQnaToast: () => void;
}

export const ReaderControlOverlays = memo(
  ({
    showFullscreenControls,
    overlayControlsOpacity,
    canvasTheme,
    onToggleTheme,
    onCollapseReader,
    pageCountLabel,
    canAnnotate,
    onPressAnnotate,
    onOpenToc,
    resumeBanner,
    onAcceptResume,
    onDismissResume,
    showQnaNoticeToast,
    qnaToastAnimStyle,
    onDismissQnaToast,
  }: ReaderControlOverlaysProps) => {
    const insets = useSafeAreaInsets();
    const isDark = canvasTheme === "dark";
    const controlIconColor = isDark ? "#ffffff" : "#1f2937";
    const controlButtonBg = isDark
      ? "rgba(0,0,0,0.65)"
      : "rgba(255,255,255,0.92)";

    return (
      <>
        {showQnaNoticeToast && (
          <Reanimated.View
            style={[
              styles.qnaRequirementBanner,
              { bottom: insets.bottom + 16 },
              qnaToastAnimStyle,
            ]}
          >
            <View style={styles.qnaBannerIconWrap}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Circle
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="#2dd4bf"
                  strokeWidth={2}
                />
                <Line
                  x1="12"
                  y1="16"
                  x2="12"
                  y2="12"
                  stroke="#2dd4bf"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
                <Circle cx="12" cy="8" r="1" fill="#2dd4bf" />
              </Svg>
            </View>
            <Text style={styles.qnaBannerText}>
              Note: This chapter will only be marked as completed once you finish
              all the questions and answers (Q&A) at the end.
            </Text>
            <TouchableOpacity
              style={styles.qnaBannerCloseBtn}
              onPress={onDismissQnaToast}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M18 6L6 18M6 6L18 18"
                  stroke="#94a3b8"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              </Svg>
            </TouchableOpacity>
          </Reanimated.View>
        )}

        {showFullscreenControls && (
          <Animated.View
            pointerEvents="box-none"
            style={[
              StyleSheet.absoluteFillObject,
              {
                zIndex: 500,
                elevation: 500,
                opacity: overlayControlsOpacity,
              },
            ]}
          >
            <TouchableOpacity
              style={[
                styles.themeButton,
                {
                  top: insets.top + 16,
                  backgroundColor: controlButtonBg,
                },
              ]}
              onPress={onToggleTheme}
              activeOpacity={0.8}
            >
              <Svg
                width={20}
                height={20}
                viewBox="0 0 24 24"
                fill="none"
                stroke={controlIconColor}
                strokeWidth="2"
              >
                {canvasTheme === "dark" ? (
                  <>
                    <Circle cx="12" cy="12" r="5" />
                    <Line x1="12" y1="1" x2="12" y2="3" />
                    <Line x1="12" y1="21" x2="12" y2="23" />
                    <Line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                    <Line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                    <Line x1="1" y1="12" x2="3" y2="12" />
                    <Line x1="21" y1="12" x2="23" y2="12" />
                    <Line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                    <Line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                  </>
                ) : (
                  <Path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                )}
              </Svg>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.fullscreenClose,
                {
                  top: insets.top + 16,
                  backgroundColor: controlButtonBg,
                },
              ]}
              onPress={onCollapseReader}
              activeOpacity={0.8}
            >
              <Text style={[styles.closeText, { color: controlIconColor }]}>
                ×
              </Text>
            </TouchableOpacity>

            <View
              style={[
                styles.bottomReadBar,
                {
                  paddingBottom: insets.bottom + 8,
                  backgroundColor: isDark ? "rgb(15, 15, 17)" : "#ffffff",
                  borderTopWidth: isDark ? 0 : 1,
                  borderTopColor: isDark
                    ? "transparent"
                    : "rgba(0,0,0,0.08)",
                },
              ]}
            >
              <Text
                style={[
                  styles.bottomReadBarText,
                  { color: isDark ? pallete.textwhite : "#1f2937" },
                ]}
              >
                {pageCountLabel}
              </Text>

              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <TouchableOpacity
                  style={[
                    styles.annotateButton,
                    {
                      backgroundColor: isDark
                        ? "rgba(255,255,255,0.08)"
                        : "rgba(0,0,0,0.06)",
                      borderColor: isDark
                        ? "rgba(255,255,255,0.15)"
                        : "rgba(0,0,0,0.12)",
                      opacity: canAnnotate ? 1 : 0.5,
                    },
                  ]}
                  onPress={onPressAnnotate}
                  activeOpacity={0.85}
                >
                  {!canAnnotate ? (
                    <Feather
                      name="lock"
                      size={16}
                      color={controlIconColor}
                    />
                  ) : (
                    <Svg
                      width={16}
                      height={16}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke={controlIconColor}
                      strokeWidth="2"
                    >
                      <Path d="M12 20h9" />
                      <Path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                    </Svg>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.tocButton}
                  onPress={onOpenToc}
                  activeOpacity={0.9}
                >
                  <Svg
                    width={22}
                    height={22}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#fff"
                    strokeWidth="2"
                  >
                    <Line x1="8" y1="6" x2="21" y2="6" />
                    <Line x1="8" y1="12" x2="21" y2="12" />
                    <Line x1="8" y1="18" x2="21" y2="18" />
                    <Circle cx="3" cy="6" r="1" fill="#fff" />
                    <Path d="M3 10 v4" stroke="#fff" />
                    <Circle cx="3" cy="18" r="1" fill="#fff" />
                  </Svg>
                </TouchableOpacity>
              </View>
            </View>
          </Animated.View>
        )}

        {resumeBanner.visible && (
          <View style={styles.resumeBanner}>
            <Text style={styles.resumeBannerText}>
              Continue from page {resumeBanner.page}?
            </Text>

            <TouchableOpacity
              onPress={onAcceptResume}
              style={styles.resumeBannerIconBtn}
              activeOpacity={0.8}
            >
              <Svg
                width={20}
                height={20}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#4ade80"
                strokeWidth="2.5"
              >
                <Polyline points="20 6 9 17 4 12" />
              </Svg>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={onDismissResume}
              style={styles.resumeBannerIconBtn}
              activeOpacity={0.8}
            >
              <Svg
                width={20}
                height={20}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#9ca3af"
                strokeWidth="2.5"
              >
                <Line x1="18" y1="6" x2="6" y2="18" />
                <Line x1="6" y1="6" x2="18" y2="18" />
              </Svg>
            </TouchableOpacity>
          </View>
        )}
      </>
    );
  }
);

const styles = StyleSheet.create({
  bottomReadBar: {
    position: "absolute",
    bottom: 0,
    margin: 0,
    width: SCREEN_WIDTH,
    backgroundColor: "rgb(15, 15, 17)",
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  bottomReadBarText: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  annotateButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  tocButton: {
    backgroundColor: pallete.accent,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  fullscreenClose: {
    position: "absolute",
    right: 16,
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  themeButton: {
    position: "absolute",
    left: 16,
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: {
    fontSize: 30,
    fontWeight: "300",
    lineHeight: 32,
  },
  resumeBanner: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(15, 15, 17, 0.98)",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.14)",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
    zIndex: 9999,
    elevation: 12,
  },
  resumeBannerText: {
    flex: 1,
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "600",
  },
  resumeBannerIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  qnaRequirementBanner: {
    position: "absolute",
    left: 16,
    right: 16,
    backgroundColor: "#161d2d",
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.35)",
    borderLeftWidth: 4,
    borderLeftColor: "#2dd4bf",
    zIndex: 99999,
    elevation: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
  },
  qnaBannerIconWrap: {
    marginRight: 10,
  },
  qnaBannerText: {
    flex: 1,
    color: "#ffffff",
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: "500",
  },
  qnaBannerCloseBtn: {
    padding: 4,
    marginLeft: 8,
  },
});
