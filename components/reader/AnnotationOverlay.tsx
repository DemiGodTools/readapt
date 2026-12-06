import React, { memo, useMemo } from "react";
import { View, StyleSheet } from "react-native";
import Svg, { Path } from "react-native-svg";
import {
  AnnotationStroke,
  buildSmoothSvgPath,
  SCREEN_WIDTH,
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
  panHandlers: any;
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
    panHandlers,
    strokes,
    activeSvgPathRef,
    selectedColor,
    currentToolSize,
    currentToolOpacity,
    fullHeight,
  }: AnnotationOverlayProps) => {
    if (!visible) return null;

    return (
      <View
        style={StyleSheet.absoluteFillObject}
        pointerEvents={isAnnotating ? "auto" : "none"}
        {...(isAnnotating ? panHandlers : {})}
      >
        <Svg
          width={SCREEN_WIDTH}
          height={fullHeight}
          style={StyleSheet.absoluteFillObject}
        >
          {strokes.map((stroke, index) => (
            <MemoizedStrokePath
              key={stroke.id || `stroke-${index}`}
              stroke={stroke}
              width={SCREEN_WIDTH}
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
    );
  }
);
