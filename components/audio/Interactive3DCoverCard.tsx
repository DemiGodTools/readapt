import React, { useMemo, memo } from "react";
import { View, ActivityIndicator, StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import { Image as ExpoImage } from "expo-image";
import { triggerTactileHaptic } from "../props/SmoothAudioSlider";

interface Interactive3DCoverCardProps {
  coverUri?: string;
  isLoading?: boolean;
  style?: any;
}

export const Interactive3DCoverCard = memo(
  ({ coverUri, isLoading, style }: Interactive3DCoverCardProps) => {
    const tiltX = useSharedValue(0);
    const tiltY = useSharedValue(0);
    const cardScale = useSharedValue(1);
    const glareOpacity = useSharedValue(0);

    const panGesture = useMemo(
      () =>
        Gesture.Pan()
          .onBegin(() => {
            "worklet";
            cardScale.value = withTiming(1.03, { duration: 120 });
            runOnJS(triggerTactileHaptic)("light");
          })
          .onUpdate((e) => {
            "worklet";
            const normY = Math.max(-1, Math.min(1, e.translationX / 120));
            const normX = Math.max(-1, Math.min(1, -e.translationY / 120));
            tiltX.value = normX;
            tiltY.value = normY;
            glareOpacity.value = Math.min(1, Math.hypot(normX, normY) * 0.35);
          })
          .onFinalize(() => {
            "worklet";
            tiltX.value = withTiming(0, { duration: 180 });
            tiltY.value = withTiming(0, { duration: 180 });
            cardScale.value = withTiming(1, { duration: 180 });
            glareOpacity.value = withTiming(0, { duration: 180 });
            runOnJS(triggerTactileHaptic)("light");
          }),
      [tiltX, tiltY, cardScale, glareOpacity]
    );

    const animatedCardStyle = useAnimatedStyle(() => ({
      transform: [
        { perspective: 900 },
        { rotateX: `${tiltX.value * 24}deg` },
        { rotateY: `${tiltY.value * 24}deg` },
        { scale: cardScale.value },
      ],
    }));

    const animatedGlareStyle = useAnimatedStyle(() => ({
      opacity: glareOpacity.value,
    }));

    return (
      <View style={styles.fs3DCardStage}>
        <GestureDetector gesture={panGesture}>
          <Reanimated.View style={[style, styles.fs3DCardInner, animatedCardStyle]}>
            {coverUri ? (
              <ExpoImage
                source={{ uri: coverUri }}
                style={styles.fsCoverImg}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={0}
                priority="high"
              />
            ) : (
              <View style={[styles.fsCoverImg, styles.coverPlaceholder]}>
                {isLoading && <ActivityIndicator color="#01796F" />}
              </View>
            )}
            <Reanimated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFillObject, styles.card3DGlare, animatedGlareStyle]}
            />
          </Reanimated.View>
        </GestureDetector>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  fs3DCardStage: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  fs3DCardInner: { width: "100%", height: "100%" },
  fsCoverImg: { width: "100%", height: "100%", resizeMode: "cover" },
  coverPlaceholder: {
    backgroundColor: "#181424",
    alignItems: "center",
    justifyContent: "center",
  },
  card3DGlare: { backgroundColor: "rgba(255, 255, 255, 0.16)" },
});

export default Interactive3DCoverCard;
