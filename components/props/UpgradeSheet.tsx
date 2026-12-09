import React, { useEffect, useRef, useState, useMemo } from "react";
import {
  Dimensions,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
  interpolate,
  Extrapolation,
} from "react-native-reanimated";
import pallete from "../../lib/Colors";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const { height: SCREEN_HEIGHT } = Dimensions.get("window");

type Props = {
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
};

/**
 * Dark, native bottom sheet (standard Upgrade Plan / info panel).
 * Rendered inside a React Native Modal so it always floats above
 * tab bars / nav bars and runs in its own native layer.
 * - Spring slide-in / smooth slide-out
 * - Drag handle (and header) to drag down and close
 * - Closes on outside tap or Android hardware back
 */
const UpgradeSheet = ({
  visible,
  onClose,
  onClosed,
  title,
  subtitle,
  children,
}: Props) => {
  const insets = useSafeAreaInsets();
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetOpenRef = useRef(false);

  // Always call the latest onClosed after the exit animation finishes
  const onClosedRef = useRef(onClosed);
  useEffect(() => {
    onClosedRef.current = onClosed;
  }, [onClosed]);

  const setSheetOpenSafe = (val: boolean) => {
    sheetOpenRef.current = val;
    setSheetOpen(val);
  };

  const translateY = useSharedValue(SCREEN_HEIGHT);
  const startY = useSharedValue(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Single animation lifecycle (prevents blink on open/close)
  useEffect(() => {
    const hideSheet = () => {
      if (!mountedRef.current) return;
      sheetOpenRef.current = false;
      setSheetOpen(false);
      onClosedRef.current?.();
    };

    if (visible) {
      setSheetOpenSafe(true);
      translateY.value = SCREEN_HEIGHT;
      translateY.value = withSpring(0, { damping: 85, stiffness: 300, mass: 0.9 });
    } else if (sheetOpenRef.current) {
      translateY.value = withTiming(SCREEN_HEIGHT, { duration: 200 }, (finished) => {
        if (finished) runOnJS(hideSheet)();
      });
    }
  }, [visible, translateY]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(12)
        .failOffsetY(-8)
        .onStart(() => {
          startY.value = translateY.value;
        })
        .onUpdate((event) => {
          const newY = startY.value + event.translationY;
          translateY.value = Math.min(SCREEN_HEIGHT, Math.max(0, newY));
        })
        .onEnd((event) => {
          if (event.translationY > 90 || event.velocityY > 650) {
            runOnJS(onClose)();
          } else {
            translateY.value = withSpring(0, { damping: 85, stiffness: 300, mass: 0.9 });
          }
        }),
    [onClose, startY, translateY]
  );

  const panelAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateY.value,
      [0, SCREEN_HEIGHT],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  return (
    <Modal
      visible={sheetOpen}
      transparent
      animationType="none"
      hardwareAccelerated
      statusBarTranslucent
      navigationBarTranslucent={Platform.OS === "android"}
      onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.root}>
        {/* Backdrop – tap anywhere outside to close */}
        <Animated.View style={[styles.backdrop, backdropAnimatedStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        </Animated.View>

        {/* Sheet */}
        <GestureDetector gesture={panGesture}>
          <Animated.View
            style={[
              styles.panel,
              panelAnimatedStyle,
              { paddingBottom: Math.max(insets.bottom + 16, 28) },
            ]}
          >
            <View style={styles.grabberArea}>
              <View style={styles.grabHandle} />
            </View>

            {Boolean(title) ? (
              <View style={styles.headerRow}>
                <View style={styles.headerTextWrap}>
                  <Text style={styles.title}>{title}</Text>
                  {subtitle ? (
                    <Text style={styles.subtitle}>{subtitle}</Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            {children}
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  panel: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: pallete.panelbg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.1)",
    paddingTop: 6,
    paddingBottom: 28,
    maxHeight: SCREEN_HEIGHT * 0.86,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -10 },
    shadowOpacity: 0.6,
    shadowRadius: 40,
    elevation: 20,
  },
  grabberArea: {
    paddingTop: 10,
    paddingBottom: 6,
  },
  grabHandle: {
    width: 44,
    height: 5,
    borderRadius: 999,
    alignSelf: "center",
    backgroundColor: "rgba(255, 255, 255, 0.22)",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 4,
    gap: 12,
  },
  headerTextWrap: {
    flex: 1,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    color: "#ffffff",
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 19,
    color: pallete.textgray,
    marginTop: 6,
  },
});

export default UpgradeSheet;
