import React, { memo, useRef, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Animated,
  StyleSheet,
} from "react-native";
import Pdf, { Source } from "react-native-pdf";
import Svg, { Polyline, Line } from "react-native-svg";
import Feather from "react-native-vector-icons/Feather";
import pallete from "../../lib/Colors";
import {
  AnnotationStroke,
  CARD_RADIUS,
  IS_LOW_END_DEVICE,
  SCREEN_WIDTH,
} from "../../types/Reader";
import { AnnotationOverlay } from "./AnnotationOverlay";

interface MemoizedPdfCanvasProps {
  pdfRef: React.MutableRefObject<any>;
  source: Source;
  initialPage: number;
  onPageChanged: (page: number, numberOfPages: number) => void;
  onLoadComplete: (numberOfPages: number) => void;
  onPageSingleTap: () => void;
  onScaleChanged: (scale: number) => void;
  onError: (error: any) => void;
}

const MemoizedPdfCanvas = memo(
  ({
    pdfRef,
    source,
    initialPage,
    onPageChanged,
    onLoadComplete,
    onPageSingleTap,
    onScaleChanged,
    onError,
  }: MemoizedPdfCanvasProps) => {
    const callbacksRef = useRef({
      onPageChanged,
      onLoadComplete,
      onPageSingleTap,
      onScaleChanged,
      onError,
    });

    callbacksRef.current = {
      onPageChanged,
      onLoadComplete,
      onPageSingleTap,
      onScaleChanged,
      onError,
    };

    const handlePageChanged = useCallback((page: number, total: number) => {
      callbacksRef.current.onPageChanged(page, total);
    }, []);

    const handleLoadComplete = useCallback((total: number) => {
      callbacksRef.current.onLoadComplete(total);
    }, []);

    const handleSingleTap = useCallback(() => {
      callbacksRef.current.onPageSingleTap();
    }, []);

    const handleScaleChanged = useCallback((scale: number) => {
      callbacksRef.current.onScaleChanged(scale);
    }, []);

    const handleError = useCallback((err: any) => {
      callbacksRef.current.onError(err);
    }, []);

    const maxScaleTuned = IS_LOW_END_DEVICE ? 2.0 : 3.0;
    const antialiasingTuned = !IS_LOW_END_DEVICE;

    return (
      <Pdf
        ref={pdfRef}
        source={source}
        page={initialPage}
        horizontal={true}
        enablePaging={true}
        fitPolicy={0}
        spacing={0}
        minScale={1.0}
        maxScale={maxScaleTuned}
        enableAntialiasing={antialiasingTuned}
        enableAnnotationRendering={false}
        enableRTL={false}
        singlePage={false}
        trustAllCerts={false}
        onPageChanged={handlePageChanged}
        onLoadComplete={handleLoadComplete}
        onPageSingleTap={handleSingleTap}
        onScaleChanged={handleScaleChanged}
        onError={handleError}
        style={styles.singlePdfView}
      />
    );
  },
  (prevProps, nextProps) =>
    prevProps.source.uri === nextProps.source.uri &&
    prevProps.initialPage === nextProps.initialPage
);

interface PdfViewerStageProps {
  pdfRef: React.MutableRefObject<any>;
  pdfSource: Source | null;
  incomingPage: number;
  fullHeight: number;
  isLocked: boolean;
  hideExpandBadge: boolean;
  disableOuterTouches: boolean;
  currentBgColor: string;
  currentBorderColor: string;
  translateY: Animated.AnimatedInterpolation<string | number>;
  scale: Animated.AnimatedInterpolation<string | number>;
  loadError: string | null;
  downloadPercent: number;
  onRetryLoad: () => void;
  onExpandToRead: () => void;
  onPageChanged: (page: number, numberOfPages: number) => void;
  onLoadComplete: (numberOfPages: number) => void;
  onPageSingleTap: () => void;
  onScaleChanged: (scale: number) => void;
  onError: (err: any) => void;
  isAnnotating: boolean;
  panHandlers: any;
  currentPageStrokes: AnnotationStroke[];
  activeSvgPathRef: React.MutableRefObject<any>;
  selectedColor: string;
  currentToolSize: number;
  currentToolOpacity: number;
}

export const PdfViewerStage = memo(
  ({
    pdfRef,
    pdfSource,
    incomingPage,
    fullHeight,
    isLocked,
    hideExpandBadge,
    disableOuterTouches,
    currentBgColor,
    currentBorderColor,
    translateY,
    scale,
    loadError,
    downloadPercent,
    onRetryLoad,
    onExpandToRead,
    onPageChanged,
    onLoadComplete,
    onPageSingleTap,
    onScaleChanged,
    onError,
    isAnnotating,
    panHandlers,
    currentPageStrokes,
    activeSvgPathRef,
    selectedColor,
    currentToolSize,
    currentToolOpacity,
  }: PdfViewerStageProps) => {
    return (
      <Animated.View
        pointerEvents={
          disableOuterTouches ? "none" : isLocked ? "box-none" : "auto"
        }
        style={[
          styles.morphFrame,
          {
            height: fullHeight,
            transform: [
              { translateY },
              { scaleX: scale },
              { scaleY: scale },
            ],
          },
        ]}
      >
        <View
          style={[
            styles.morphFrameInner,
            {
              borderRadius: isLocked ? CARD_RADIUS : 0,
              height: fullHeight,
              backgroundColor: currentBgColor,
              borderColor: currentBorderColor,
            },
          ]}
        >
          {pdfSource ? (
            <View
              style={[styles.pdfBackdropContainer, { height: fullHeight }]}
              pointerEvents={isLocked ? "none" : "auto"}
            >
              <MemoizedPdfCanvas
                key={pdfSource.uri}
                pdfRef={pdfRef}
                source={pdfSource}
                initialPage={incomingPage}
                onPageChanged={onPageChanged}
                onLoadComplete={onLoadComplete}
                onPageSingleTap={onPageSingleTap}
                onScaleChanged={onScaleChanged}
                onError={onError}
              />

              <AnnotationOverlay
                visible={!isLocked}
                isAnnotating={isAnnotating}
                panHandlers={panHandlers}
                strokes={currentPageStrokes}
                activeSvgPathRef={activeSvgPathRef}
                selectedColor={selectedColor}
                currentToolSize={currentToolSize}
                currentToolOpacity={currentToolOpacity}
                fullHeight={fullHeight}
              />
            </View>
          ) : loadError ? (
            <View
              style={[
                styles.pdfPlaceholder,
                { backgroundColor: currentBgColor },
              ]}
            >
              <Feather name="alert-circle" size={32} color="#f87171" />
              <Text style={styles.errorText}>{loadError}</Text>
              <TouchableOpacity
                style={styles.retryButton}
                onPress={onRetryLoad}
                activeOpacity={0.85}
              >
                <Feather name="refresh-cw" size={14} color="#041511" />
                <Text style={styles.retryButtonText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View
              style={[
                styles.pdfPlaceholder,
                { backgroundColor: currentBgColor },
              ]}
            >
              <ActivityIndicator color={pallete.accent} size="large" />
              {downloadPercent > 0 && downloadPercent < 100 && (
                <Text style={styles.loadingProgressText}>
                  Preparing document... {downloadPercent}%
                </Text>
              )}
            </View>
          )}

          {isLocked && !hideExpandBadge && !loadError && (
            <TouchableOpacity
              style={styles.expandOverlay}
              activeOpacity={0.9}
              onPress={onExpandToRead}
            >
              <View style={styles.expandBadge}>
                <Svg
                  width={14}
                  height={14}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="2.5"
                >
                  <Polyline points="15 3 21 3 21 9" />
                  <Polyline points="9 21 3 21 3 15" />
                  <Line x1="21" y1="3" x2="14" y2="10" />
                  <Line x1="3" y1="21" x2="10" y2="14" />
                </Svg>
                <Text style={styles.expandBadgeText}>Tap to Read</Text>
              </View>
            </TouchableOpacity>
          )}
        </View>
      </Animated.View>
    );
  }
);

const styles = StyleSheet.create({
  morphFrame: {
    position: "absolute",
    zIndex: 10,
    elevation: 10,
    left: 0,
    width: SCREEN_WIDTH,
  },
  morphFrameInner: {
    width: SCREEN_WIDTH,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  pdfBackdropContainer: {
    width: SCREEN_WIDTH,
  },
  singlePdfView: {
    flex: 1,
    width: SCREEN_WIDTH,
    height: "100%",
    backgroundColor: "transparent",
  },
  pdfPlaceholder: {
    flex: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 12,
  },
  loadingProgressText: {
    color: "#9ca3af",
    fontSize: 13,
    fontWeight: "600",
    marginTop: 4,
  },
  errorText: {
    color: "#e5e7eb",
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
  },
  retryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: pallete.accent,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: 4,
  },
  retryButtonText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
  },
  expandOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.22)",
    alignItems: "center",
    justifyContent: "flex-end",
    paddingBottom: 16,
  },
  expandBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.78)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
  },
  expandBadgeText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "600",
  },
});
