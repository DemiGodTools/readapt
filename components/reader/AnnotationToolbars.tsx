import React, { memo } from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import Svg, { Path, Line, Circle, Polyline } from "react-native-svg";
import Feather from "react-native-vector-icons/Feather";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import pallete from "../../lib/Colors";
import { ANNOTATION_COLORS, AnnotationTool } from "../../types/Reader";
import { VerticalSizeSlider } from "./VerticalSizeSlider";

interface AnnotationToolbarsProps {
  visible: boolean;
  annotInteractionMode: "draw" | "pan";
  onToggleInteractionMode: () => void;
  selectedTool: AnnotationTool;
  onSelectTool: (tool: AnnotationTool) => void;
  selectedColor: string;
  onSelectColor: (color: string) => void;
  currentToolSize: number;
  onChangeSize: (size: number) => void;
  showSizeSlider: boolean;
  onToggleSizeSlider: () => void;
  canUndo: boolean;
  canRedo: boolean;
  isSavedRecently: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onSave: () => void;
  onExit: () => void;
}

export const AnnotationToolbars = memo(
  ({
    visible,
    annotInteractionMode,
    onToggleInteractionMode,
    selectedTool,
    onSelectTool,
    selectedColor,
    onSelectColor,
    currentToolSize,
    onChangeSize,
    showSizeSlider,
    onToggleSizeSlider,
    canUndo,
    canRedo,
    isSavedRecently,
    onUndo,
    onRedo,
    onClear,
    onSave,
    onExit,
  }: AnnotationToolbarsProps) => {
    const insets = useSafeAreaInsets();
    if (!visible) return null;

    const isPanMode = annotInteractionMode === "pan";

    return (
      <View
        pointerEvents="box-none"
        style={[StyleSheet.absoluteFillObject, { zIndex: 600 }]}
      >
        <View
          style={[
            styles.annotationTopBar,
            { paddingTop: insets.top + 10 },
          ]}
        >
          {/* Toggle between Draw mode and Zoom/Pan mode */}
          <TouchableOpacity
            style={[
              styles.modePillBtn,
              isPanMode && styles.modePillBtnActive,
            ]}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              onToggleInteractionMode();
            }}
            activeOpacity={0.8}
          >
            <Feather
              name={isPanMode ? "move" : "edit-3"}
              size={14}
              color={isPanMode ? "#041511" : "#ffffff"}
            />
            <Text
              style={[
                styles.modePillText,
                isPanMode && styles.modePillTextActive,
              ]}
            >
              {isPanMode ? "Zoom / Pan" : "Draw"}
            </Text>
          </TouchableOpacity>

          <View style={styles.topRightActions}>
            <TouchableOpacity
              style={[styles.annotTopAction, !canUndo && styles.disabledBtn]}
              onPress={onUndo}
              disabled={!canUndo}
              activeOpacity={0.7}
            >
              <Svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.2"
              >
                <Polyline points="1 4 1 10 7 10" />
                <Path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
              </Svg>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.annotTopAction, !canRedo && styles.disabledBtn]}
              onPress={onRedo}
              disabled={!canRedo}
              activeOpacity={0.7}
            >
              <Svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.2"
              >
                <Polyline points="23 4 23 10 17 10" />
                <Path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </Svg>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.annotTopAction, !canUndo && styles.disabledBtn]}
              onPress={onClear}
              disabled={!canUndo}
              activeOpacity={0.7}
            >
              <Svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ff6b6b"
                strokeWidth="2"
              >
                <Polyline points="3 6 5 6 21 6" />
                <Path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </Svg>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.annotTopAction,
                styles.annotSaveAction,
                isSavedRecently && styles.annotSaveActionSuccess,
              ]}
              onPress={onSave}
              activeOpacity={0.7}
            >
              {isSavedRecently ? (
                <Svg
                  width={18}
                  height={18}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#00D2B4"
                  strokeWidth="3"
                >
                  <Polyline points="20 6 9 17 4 12" />
                </Svg>
              ) : (
                <Svg
                  width={18}
                  height={18}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#00D2B4"
                  strokeWidth="2"
                >
                  <Path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                  <Polyline points="17 21 17 13 7 13 7 21" />
                  <Polyline points="7 3 7 8 15 8" />
                </Svg>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.annotTopAction}
              onPress={onExit}
              activeOpacity={0.7}
            >
              <Svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.5"
              >
                <Line x1="18" y1="6" x2="6" y2="18" />
                <Line x1="6" y1="6" x2="18" y2="18" />
              </Svg>
            </TouchableOpacity>
          </View>
        </View>

        <VerticalSizeSlider
          visible={showSizeSlider}
          minSize={selectedTool === "highlighter" ? 10 : 1.5}
          maxSize={selectedTool === "highlighter" ? 42 : 16}
          currentSize={currentToolSize}
          color={selectedColor}
          onChangeSize={onChangeSize}
          bottomOffset={insets.bottom + 68}
        />

        <View
          style={[
            styles.annotationBottomBar,
            { paddingBottom: insets.bottom + 8 },
          ]}
        >
          <View style={styles.annotToolsGroup}>
            <TouchableOpacity
              style={[
                styles.toolChip,
                selectedTool === "marker" && styles.toolChipActive,
              ]}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                onSelectTool("marker");
              }}
              activeOpacity={0.8}
            >
              <Svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke={selectedTool === "marker" ? "#ffffff" : "#a0a5b5"}
                strokeWidth="2"
              >
                <Path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
              </Svg>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.toolChip,
                selectedTool === "highlighter" && styles.toolChipActive,
              ]}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                onSelectTool("highlighter");
              }}
              activeOpacity={0.8}
            >
              <Svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke={
                  selectedTool === "highlighter" ? "#ffffff" : "#a0a5b5"
                }
                strokeWidth="2"
              >
                <Path d="M9 11l-6 6v3h3l6-6" />
                <Path d="M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
              </Svg>
            </TouchableOpacity>
          </View>

          <View style={styles.annotDivider} />

          <View style={styles.annotRightControls}>
            <View style={styles.annotColorsGroup}>
              {ANNOTATION_COLORS.map((col) => {
                const isSelected = selectedColor === col.value;
                return (
                  <TouchableOpacity
                    key={col.id}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => {});
                      onSelectColor(col.value);
                    }}
                    activeOpacity={0.8}
                    style={[
                      styles.colorDotWrapper,
                      isSelected && styles.colorDotWrapperActive,
                    ]}
                  >
                    <View
                      style={[
                        styles.colorDot,
                        { backgroundColor: col.value },
                      ]}
                    />
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              style={[
                styles.sizeIconButton,
                showSizeSlider && styles.sizeIconButtonActive,
              ]}
              onPress={onToggleSizeSlider}
              activeOpacity={0.8}
            >
              <Svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke={showSizeSlider ? "#ffffff" : "#d1d5db"}
                strokeWidth="2"
              >
                <Circle cx="12" cy="12" r="9" strokeOpacity="0.45" />
                <Circle
                  cx="12"
                  cy="12"
                  r="4"
                  fill={showSizeSlider ? "#ffffff" : pallete.accent}
                  stroke="none"
                />
              </Svg>
              <Text style={styles.sizeBadgeLabel}>
                {Math.round(currentToolSize)}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  annotationTopBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(15, 15, 20, 0.95)",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  modePillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.1)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
  },
  modePillBtnActive: {
    backgroundColor: "#00D2B4",
    borderColor: "#00D2B4",
  },
  modePillText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
  },
  modePillTextActive: {
    color: "#041511",
  },
  topRightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  annotTopAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  disabledBtn: {
    opacity: 0.35,
  },
  annotSaveAction: {
    backgroundColor: "rgba(0, 210, 180, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 180, 0.3)",
    minWidth: 46,
    justifyContent: "center",
  },
  annotSaveActionSuccess: {
    backgroundColor: "rgba(0, 210, 180, 0.25)",
  },
  annotationBottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(15, 15, 20, 0.95)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
  },
  annotToolsGroup: {
    flexDirection: "row",
    gap: 8,
  },
  toolChip: {
    width: 40,
    height: 38,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  toolChipActive: {
    backgroundColor: pallete.accent,
    borderColor: pallete.accent,
  },
  annotDivider: {
    width: 1,
    height: 24,
    backgroundColor: "rgba(255,255,255,0.1)",
    marginHorizontal: 8,
  },
  annotRightControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  annotColorsGroup: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  colorDotWrapper: {
    padding: 2.5,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "transparent",
  },
  colorDotWrapperActive: {
    borderColor: "#ffffff",
  },
  colorDot: {
    width: 19,
    height: 19,
    borderRadius: 9.5,
  },
  sizeIconButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 36,
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  sizeIconButtonActive: {
    backgroundColor: pallete.accent,
    borderColor: pallete.accent,
  },
  sizeBadgeLabel: {
    color: "#ffffff",
    fontSize: 11,
    fontWeight: "700",
    minWidth: 14,
    textAlign: "center",
  },
});
