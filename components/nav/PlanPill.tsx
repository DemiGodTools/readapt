// File: components/nav/PlanPill.tsx
import React, { useEffect, useState, useRef } from "react";
import { View, Text, StyleSheet, Modal, Pressable, Dimensions, Animated } from "react-native";
import { BlurView } from "expo-blur";
import Svg, { Path } from "react-native-svg";
import { useUser } from "../../hooks/useUser";
import { getEntitlementState } from "../../lib/entitlements";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * Clean, minimal Early Access icon (crisp 4-point sparkle/diamond)
 */
export const LockClockIcon = ({
  size = 18,
  color = "#00D2B4",
}: {
  size?: number;
  color?: string;
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 2.5L14.3 9.7L21.5 12L14.3 14.3L12 21.5L9.7 14.3L2.5 12L9.7 9.7L12 2.5Z"
      fill={color}
    />
  </Svg>
);

interface PlanPillProps {
  iconOnly?: boolean;
  chipVisible?: boolean;
  onDismissChip?: () => void;
}

const PlanPill: React.FC<PlanPillProps> = ({
  iconOnly = true,
  chipVisible = false,
  onDismissChip,
}) => {
  const { user } = useUser();
  const insets = useSafeAreaInsets();
  const [now, setNow] = useState(Date.now());
  const iconRef = useRef<View>(null);
  const chipAnim = useRef(new Animated.Value(0)).current;
  const [chipPos, setChipPos] = useState<{
    top: number;
    right: number;
    arrowRight: number;
  }>({
    top: 84,
    right: 16,
    arrowRight: 12,
  });

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (chipVisible) {
      chipAnim.setValue(0);
      Animated.timing(chipAnim, {
        toValue: 1,
        duration: 120,
        useNativeDriver: true,
      }).start();
    }
  }, [chipVisible, chipAnim]);

  useEffect(() => {
    if (chipVisible && iconRef.current) {
      const screenWidth = Dimensions.get("window").width;
      iconRef.current.measureInWindow((x, y, w, h) => {
        const chipRight = Math.max(12, screenWidth - (x + w) - 4);
        const iconCenterFromRight = screenWidth - (x + w / 2);
        const arrowRight = Math.max(12, iconCenterFromRight - chipRight - 5);
        // TopNav is 70 + insets.top tall and centers the 32px pill inside 70px (~19px below pill),
        // so place the chip cleanly below the navbar bottom border.
        const belowNavTop = Math.max(y + h + 22, insets.top + 54);
        setChipPos({
          top: belowNavTop,
          right: chipRight,
          arrowRight,
        });
      });
    }
  }, [chipVisible]);

  const { effectivePlanName } = getEntitlementState(user, now);
  const isEarlyAccess = effectivePlanName === "Early Access";
  const iconColor = isEarlyAccess ? "#00D2B4" : "#ffffff";

  if (iconOnly) {
    return (
      <>
        <View
          ref={iconRef}
          collapsable={false}
          style={[
            styles.iconContainer,
            isEarlyAccess ? styles.earlyIconBorder : styles.standardIconBorder,
          ]}
        >
          <BlurView intensity={35} tint="dark" style={StyleSheet.absoluteFill}>
            <View
              style={[
                styles.iconGlass,
                isEarlyAccess && styles.earlyIconGlass,
              ]}
            />
          </BlurView>
          <LockClockIcon size={17} color={iconColor} />
        </View>

        <Modal
          visible={chipVisible}
          transparent
          statusBarTranslucent
          animationType="none"
          onRequestClose={onDismissChip}
        >
          <Pressable style={styles.modalBackdrop} onPress={onDismissChip}>
            <Animated.View
              style={[
                styles.floatingChipWrapper,
                {
                  top: chipPos.top,
                  right: chipPos.right,
                  opacity: chipAnim,
                  transform: [
                    {
                      translateY: chipAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [-4, 0],
                      }),
                    },
                    {
                      scale: chipAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.94, 1],
                      }),
                    },
                  ],
                },
              ]}
            >
              <View
                style={[styles.chipArrow, { marginRight: chipPos.arrowRight }]}
              />
              <View style={styles.floatingChip}>
                <Text style={styles.floatingChipText} numberOfLines={1}>
                  {isEarlyAccess ? "Early Access Active" : effectivePlanName}
                </Text>
              </View>
            </Animated.View>
          </Pressable>
        </Modal>
      </>
    );
  }

  return (
    <View style={styles.container}>
      <BlurView intensity={35} tint="dark" style={StyleSheet.absoluteFill}>
        <View style={[styles.glass, isEarlyAccess && styles.earlyGlass]} />
      </BlurView>
      <View style={styles.pill}>
        <Text style={[styles.planText, isEarlyAccess && styles.earlyText]}>
          {effectivePlanName}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  // --- Icon Mode Styles (MD3 Lock-Clock Button) ---
  iconContainer: {
    width: 34,
    height: 32,
    borderRadius: 16,
    overflow: "hidden",
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
  },
  earlyIconBorder: {
    borderColor: "rgba(0, 210, 180, 0.38)",
    backgroundColor: "rgba(0, 210, 180, 0.12)",
  },
  standardIconBorder: {
    borderColor: "rgba(255, 255, 255, 0.20)",
    backgroundColor: "rgba(15, 23, 42, 0.48)",
  },
  iconGlass: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 16,
    backgroundColor: "rgba(15, 23, 42, 0.35)",
  },
  earlyIconGlass: {
    backgroundColor: "rgba(0, 210, 180, 0.08)",
  },

  // --- Text Pill Legacy Mode Styles ---
  container: {
    borderRadius: 999,
    overflow: "hidden",
  },
  glass: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.22)",
    backgroundColor: "rgba(15, 23, 42, 0.48)",
  },
  earlyGlass: {
    borderColor: "rgba(0, 210, 180, 0.4)",
    backgroundColor: "rgba(0, 210, 180, 0.12)",
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  planText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  earlyText: {
    color: "#00D2B4",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "transparent",
  },
  floatingChipWrapper: {
    position: "absolute",
    alignItems: "flex-end",
  },
  chipArrow: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderBottomWidth: 6,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: "#FFFFFF",
    marginBottom: -1,
  },
  floatingChip: {
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 6,
  },
  floatingChipText: {
    color: "#0F172A",
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
});

export default PlanPill;
