import React, { memo, useMemo } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";
import {
  AnnotationStroke,
  buildSmoothSvgPath,
  PageViewMatrix,
} from "../../types/Reader";

const MemoizedStrokePath = memo(
  ({
    stroke,
    width,
    height,
    zoom,
  }: {
    stroke: AnnotationStroke;
    width: number;
    height: number;
    zoom: number;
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
        strokeWidth={stroke.strokeWidth * zoom}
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
  annotInteractionMode: "draw" | "pan";
  panHandlers: any;
  strokes: AnnotationStroke[];
  activeSvgPathRef: React.MutableRefObject<any>;
  selectedColor: string;
  currentToolSize: number;
  currentToolOpacity: number;
  pageRect: PageViewMatrix;
}

export const AnnotationOverlay = memo(
  ({
    visible,
    isAnnotating,
    annotInteractionMode,
    panHandlers,
    strokes,
    activeSvgPathRef,
    selectedColor,
    currentToolSize,
    currentToolOpacity,
    pageRect,
  }: AnnotationOverlayProps) => {
    if (!visible) return null;
    const canDraw = isAnnotating && annotInteractionMode === "draw";
    const zoom = pageRect.zoom > 0 ? pageRect.zoom : 1;

    return (
      <View
        style={{
          position: "absolute",
          left: pageRect.x,
          top: pageRect.y,
          width: pageRect.width,
          height: pageRect.height,
        }}
        pointerEvents={canDraw ? "auto" : "none"}
        {...(canDraw ? panHandlers : {})}
      >
        <Svg
          width={pageRect.width}
          height={pageRect.height}
          style={{ position: "absolute", left: 0, top: 0 }}
        >
          {strokes.map((stroke, index) => (
            <MemoizedStrokePath
              key={stroke.id || `stroke-${index}`}
              stroke={stroke}
              width={pageRect.width}
              height={pageRect.height}
              zoom={zoom}
            />
          ))}
          <Path
            ref={activeSvgPathRef}
            d=""
            fill="none"
            stroke={selectedColor}
            strokeWidth={currentToolSize * zoom}
            strokeOpacity={currentToolOpacity}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
    );
  }
);
