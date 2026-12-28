import React, { memo, useMemo } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Svg, { Path } from "react-native-svg";
import {
  AnnotationStroke,
  buildSmoothSvgPath,
} from "../../types/Reader";

const MemoizedStrokePath = memo(
  ({
    stroke,
    width,
    height,
  }: {
    stroke: AnnotationStroke;
    width: number;
    height: number;
  }) => {
    const d = useMemo(
      () => buildSmoothSvgPath(stroke.points, width, height),
      [stroke.points, width, height]
    );
    if (!d) return null;
    return (
      <Path
        d={d}
        fill="none"
        stroke={stroke.color}
        strokeWidth={stroke.strokeWidth}
        strokeOpacity={stroke.opacity}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  }
);

interface AnnotationOverlayProps {
  visible: boolean;
  isAnnotating: boolean;
  onDrawBegin: (x: number, y: number) => void;
  onDrawMove: (x: number, y: number) => void;
  onDrawEnd: () => void;
  strokes: AnnotationStroke[];
  activeSvgPathRef: React.MutableRefObject<any>;
  selectedColor: string;
  currentToolSize: number;
  currentToolOpacity: number;
  fullHeight: number;
}

export const AnnotationOverlay = memo(
  ({
    visible,
    isAnnotating,
    onDrawBegin,
    onDrawMove,
    onDrawEnd,
    strokes,
    activeSvgPathRef,
    selectedColor,
    currentToolSize,
    currentToolOpacity,
    fullHeight,
  }: AnnotationOverlayProps) => {
    const { width: windowWidth } = useWindowDimensions();
    const drawGesture = useMemo(
      () =>
        Gesture.Pan()
          .enabled(isAnnotating)
          .minDistance(0)
          .maxPointers(1)
          .averageTouches(false)
          .runOnJS(true)
          .onBegin((e) => {
            onDrawBegin(e.x, e.y);
          })
          .onUpdate((e) => {
            onDrawMove(e.x, e.y);
          })
          .onFinalize(() => {
            onDrawEnd();
          }),
      [isAnnotating, onDrawBegin, onDrawMove, onDrawEnd]
    );

    if (!visible || (!isAnnotating && strokes.length === 0)) return null;

    return (
      <GestureDetector gesture={drawGesture}>
        <View
          style={StyleSheet.absoluteFillObject}
          pointerEvents={isAnnotating ? "auto" : "none"}
          collapsable={false}
        >
          <Svg
            width={windowWidth}
            height={fullHeight}
            pointerEvents="none"
            style={StyleSheet.absoluteFillObject}
          >
            {strokes.map((stroke, index) => (
              <MemoizedStrokePath
                key={stroke.id || `stroke-${index}`}
                stroke={stroke}
                width={windowWidth}
                height={fullHeight}
              />
            ))}
            <Path
              ref={activeSvgPathRef}
              d=""
              fill="none"
              stroke={selectedColor}
              strokeWidth={currentToolSize}
              strokeOpacity={currentToolOpacity}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </View>
      </GestureDetector>
    );
  }
);
