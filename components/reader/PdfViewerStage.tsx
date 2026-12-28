import React, { memo, useRef, useCallback, useMemo, useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Animated,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import Pdf, { Source } from "react-native-pdf";
import Svg, { Polyline, Line } from "react-native-svg";
import Feather from "react-native-vector-icons/Feather";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  SharedValue,
  runOnJS,
  useAnimatedStyle,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import pallete from "../../lib/Colors";
import {
  AnnotationStroke,
  CanvasTheme,
  CARD_RADIUS,
  IS_LOW_END_DEVICE,
} from "../../types/Reader";
import { AnnotationOverlay } from "./AnnotationOverlay";

interface MemoizedPdfCanvasProps {
  pdfRef: React.MutableRefObject<any>;
  source: Source;
  initialPage: number;
  maxScaleTuned: number;
  antialiasingTuned: boolean;
  lowMemoryMode: boolean;
  canvasBgColor: string;
  windowWidth: number;
  onPageChanged: (page: number, numberOfPages: number) => void;
  onLoadComplete: (numberOfPages: number) => void;
  onPageSingleTap: () => void;
  onScaleChanged: (scale: number) => void;
  onError: (error: any) => void;
  onDeviceRam: (ramMb: number) => void;
  onScreenCaptureChange: (captured: boolean) => void;
  onLowMemory: () => void;
}

const MemoizedPdfCanvas = memo(
  ({
    pdfRef,
    source,
    initialPage,
    maxScaleTuned,
    antialiasingTuned,
    canvasBgColor,
    windowWidth,
    onPageChanged,
    onLoadComplete,
    onPageSingleTap,
    onScaleChanged,
    onError,
    onDeviceRam,
    onScreenCaptureChange,
    onLowMemory,
  }: MemoizedPdfCanvasProps) => {
    const callbacksRef = useRef({
      onPageChanged,
      onLoadComplete,
      onPageSingleTap,
      onScaleChanged,
      onError,
      onDeviceRam,
      onScreenCaptureChange,
      onLowMemory,
    });

    callbacksRef.current = {
      onPageChanged,
      onLoadComplete,
      onPageSingleTap,
      onScaleChanged,
      onError,
      onDeviceRam,
      onScreenCaptureChange,
      onLowMemory,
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

    const handleDeviceRam = useCallback((ram: number) => {
      callbacksRef.current.onDeviceRam(ram);
    }, []);

    const handleScreenCapture = useCallback((captured: boolean) => {
      callbacksRef.current.onScreenCaptureChange(captured);
    }, []);

    const handleLowMem = useCallback(() => {
      callbacksRef.current.onLowMemory();
    }, []);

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
        onDeviceRam={handleDeviceRam}
        onScreenCaptureChange={handleScreenCapture}
        onLowMemory={handleLowMem}
        style={[styles.singlePdfView, { width: windowWidth, backgroundColor: canvasBgColor }]}
      />
    );
  },
  (prevProps, nextProps) =>
    prevProps.source.uri === nextProps.source.uri &&
    prevProps.initialPage === nextProps.initialPage &&
    prevProps.canvasBgColor === nextProps.canvasBgColor &&
    prevProps.windowWidth === nextProps.windowWidth &&
    prevProps.maxScaleTuned === nextProps.maxScaleTuned &&
    prevProps.antialiasingTuned === nextProps.antialiasingTuned &&
    prevProps.lowMemoryMode === nextProps.lowMemoryMode
);

interface PdfViewerStageProps {
  pdfRef: React.MutableRefObject<any>;
  pdfSource: Source | null;
  incomingPage: number;
  fullHeight: number;
  deadBandHeight?: number;
  isLocked: boolean;
  canvasTheme: CanvasTheme;
  dimOpacityShared: SharedValue<number>;
  deviceRamMb: number | null;
  lowMemoryMode?: boolean;
  isScreenCaptured: boolean;
  hideExpandBadge: boolean;
  disableOuterTouches: boolean;
  currentBgColor: string;
  currentBorderColor: string;
  translateY: Animated.AnimatedInterpolation<string | number>;
  scale: Animated.AnimatedInterpolation<string | number>;
  expandOverlayOpacity: Animated.AnimatedInterpolation<string | number>;
  loadError: string | null;
  downloadPercent: number;
  downloadStatusText?: string | null;
  coverUri?: string | null;
  onRetryLoad: () => void;
  onDownloadOffline?: () => void;
  onExpandToRead: () => void;
  onCollapseReader: () => void;
  onPageChanged: (page: number, numberOfPages: number) => void;
  onLoadComplete: (numberOfPages: number) => void;
  onPageSingleTap: () => void;
  onScaleChanged: (scale: number) => void;
  onError: (err: any) => void;
  onDeviceRam: (ramMb: number) => void;
  onScreenCaptureChange: (captured: boolean) => void;
  onLowMemory: () => void;
  isAnnotating: boolean;
  onDrawBegin: (x: number, y: number) => void;
  onDrawMove: (x: number, y: number) => void;
  onDrawEnd: () => void;
  currentPageStrokes: AnnotationStroke[];
  activeSvgPathRef: React.MutableRefObject<any>;
  selectedColor: string;
  currentToolSize: number;
  currentToolOpacity: number;
}

/**
 * Pure Native-Driver Morph PDF Stage (0 JS frames during drag, 0 layout animations, 0 flicker).
 * Only GPU transform (translateY + scale) and opacity animate.
 * renderToHardwareTextureAndroid is intentionally omitted to avoid Android stale clip/texture bugs.
 */
export const PdfViewerStage = memo(
  ({
    pdfRef,
    pdfSource,
    incomingPage,
    fullHeight,
    deadBandHeight = 0,
    isLocked,
    canvasTheme,
    dimOpacityShared,
    deviceRamMb,
    lowMemoryMode = false,
    isScreenCaptured,
    hideExpandBadge,
    disableOuterTouches,
    currentBgColor,
    currentBorderColor,
    translateY,
    scale,
    expandOverlayOpacity,
    loadError,
    downloadPercent,
    downloadStatusText,
    coverUri,
    onRetryLoad,
    onDownloadOffline,
    onExpandToRead,
    onCollapseReader,
    onPageChanged,
    onLoadComplete,
    onPageSingleTap,
    onScaleChanged,
    onError,
    onDeviceRam,
    onScreenCaptureChange,
    onLowMemory,
    isAnnotating,
    onDrawBegin,
    onDrawMove,
    onDrawEnd,
    currentPageStrokes,
    activeSvgPathRef,
    selectedColor,
    currentToolSize,
    currentToolOpacity,
  }: PdfViewerStageProps) => {
    const insets = useSafeAreaInsets();
    const { width: windowWidth } = useWindowDimensions();
    const isLowRam =
      lowMemoryMode || (deviceRamMb !== null ? deviceRamMb < 3600 : IS_LOW_END_DEVICE);
    const isHighRam = !lowMemoryMode && deviceRamMb !== null && deviceRamMb >= 5500;
    const maxScaleTuned = lowMemoryMode ? 2.2 : isLowRam ? 3.0 : isHighRam ? 6.0 : 4.5;
    const antialiasingTuned = !isLowRam && !lowMemoryMode;
    const [isZoomed, setIsZoomed] = useState(false);
    const [isPageReady, setIsPageReady] = useState(false);
    const [isSlowStream, setIsSlowStream] = useState(false);
    const loadedUriRef = useRef<string | null>(null);

    useEffect(() => {
      const nextUri = pdfSource?.uri || null;
      if (nextUri !== loadedUriRef.current) {
        setIsPageReady(false);
        setIsSlowStream(false);
      }
    }, [pdfSource?.uri]);

    // 8-second watchdog while streaming remote PDFs so users never feel stuck on slow 4G
    useEffect(() => {
      const uri = pdfSource?.uri || "";
      const isRemoteStream = uri.startsWith("http://") || uri.startsWith("https://");
      if (!isRemoteStream || isPageReady || loadError) {
        setIsSlowStream(false);
        return;
      }
      const timer = setTimeout(() => {
        setIsSlowStream(true);
      }, 8000);
      return () => clearTimeout(timer);
    }, [pdfSource?.uri, isPageReady, loadError]);

    const handleCanvasLoadComplete = useCallback(
      (numPages: number) => {
        loadedUriRef.current = pdfSource?.uri || null;
        setIsPageReady(true);
        onLoadComplete(numPages);
      },
      [onLoadComplete, pdfSource?.uri]
    );

    const handleCanvasError = useCallback(
      (err: any) => {
        loadedUriRef.current = null;
        setIsPageReady(true);
        onError(err);
      },
      [onError]
    );

    const handleScaleUpdate = useCallback(
      (s: number) => {
        setIsZoomed(s > 1.05);
        onScaleChanged(s);
      },
      [onScaleChanged]
    );

    // Pull-to-collapse handle (disabled when zoomed in so vertical panning never collapses reader)
    const pullDownGesture = useMemo(
      () =>
        Gesture.Pan()
          .enabled(!isZoomed)
          .activeOffsetY(18)
          .failOffsetX([-16, 16])
          .onEnd((e) => {
            if (e.translationY > 55 || e.velocityY > 450) {
              runOnJS(onCollapseReader)();
            }
          }),
      [isZoomed, onCollapseReader]
    );

    const isDimOrDark = canvasTheme === "dim" || canvasTheme === "dark";
    const tintAnimStyle = useAnimatedStyle(() => ({
      opacity: isDimOrDark ? dimOpacityShared.value : 0,
    }));

    // Fullscreen reader backdrop stays completely invisible (0) in small card mode
    // so TopNav and the Title/Action bar are never covered, and fades in smoothly
    // synced 1:1 with the drag/expand gesture to fullscreen.
    const readerBgOpacity = useMemo(
      () =>
        expandOverlayOpacity.interpolate({
          inputRange: [0, 0.75, 1],
          outputRange: [1, 0.25, 0],
          extrapolate: "clamp",
        }),
      [expandOverlayOpacity]
    );

    return (
      <Animated.View
        pointerEvents={
          disableOuterTouches ? "none" : isLocked ? "box-none" : "auto"
        }
        style={[
          styles.morphFrame,
          {
            width: windowWidth,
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
          pointerEvents={isLocked ? "box-none" : "auto"}
          style={[
            styles.morphFrameInner,
            {
              width: windowWidth,
              height: fullHeight,
              backgroundColor: "transparent",
            },
          ]}
        >
          {/* Fullscreen reader background: hidden in small window, smoothly fades in while expanding */}
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              {
                backgroundColor: currentBgColor,
                opacity: readerBgOpacity,
              },
            ]}
          />

          {pdfSource ? (
            <>
              <View
                pointerEvents={isLocked ? "box-none" : "auto"}
                style={[
                  styles.pdfBackdropContainer,
                  {
                    top: deadBandHeight,
                    bottom: deadBandHeight,
                    borderRadius: isLocked ? CARD_RADIUS : 0,
                    overflow: "hidden",
                    backgroundColor: "transparent",
                  },
                ]}
              >
                <MemoizedPdfCanvas
                  key={pdfSource.uri}
                  pdfRef={pdfRef}
                  source={pdfSource}
                  initialPage={incomingPage}
                  maxScaleTuned={maxScaleTuned}
                  antialiasingTuned={antialiasingTuned}
                  lowMemoryMode={lowMemoryMode}
                  canvasBgColor="transparent"
                  windowWidth={windowWidth}
                  onPageChanged={onPageChanged}
                  onLoadComplete={handleCanvasLoadComplete}
                  onPageSingleTap={onPageSingleTap}
                  onScaleChanged={handleScaleUpdate}
                  onError={handleCanvasError}
                  onDeviceRam={onDeviceRam}
                  onScreenCaptureChange={onScreenCaptureChange}
                  onLowMemory={onLowMemory}
                />

                {/* Dim / Dark Eye-Comfort Tint (120fps Reanimated opacity; keeps diagrams natural) */}
                {isDimOrDark && (
                  <Reanimated.View
                    pointerEvents="none"
                    style={[
                      StyleSheet.absoluteFillObject,
                      { backgroundColor: "#04060d" },
                      tintAnimStyle,
                    ]}
                  />
                )}

                <AnnotationOverlay
                  visible={!isLocked && (!isZoomed || isAnnotating)}
                  isAnnotating={isAnnotating}
                  onDrawBegin={onDrawBegin}
                  onDrawMove={onDrawMove}
                  onDrawEnd={onDrawEnd}
                  strokes={currentPageStrokes}
                  activeSvgPathRef={activeSvgPathRef}
                  selectedColor={selectedColor}
                  currentToolSize={currentToolSize}
                  currentToolOpacity={currentToolOpacity}
                  fullHeight={Math.max(1, fullHeight - deadBandHeight * 2)}
                />
              </View>

              {/* Fullscreen Pull-to-Collapse Handle */}
              {!isLocked && !isAnnotating && (
                <GestureDetector gesture={pullDownGesture}>
                  <View
                    style={[
                      styles.pullHandleZone,
                      { top: insets.top + 4 },
                    ]}
                  >
                    <View
                      style={[
                        styles.pullHandleBar,
                        {
                          backgroundColor:
                            canvasTheme === "dark"
                              ? "rgba(255,255,255,0.28)"
                              : "rgba(0,0,0,0.22)",
                        },
                      ]}
                    />
                  </View>
                </GestureDetector>
              )}

              {/* iOS Screen Recording Shield */}
              {isScreenCaptured && (
                <View style={styles.screenCaptureShield} pointerEvents="auto">
                  <Feather name="shield" size={34} color="#00d2a0" />
                  <Text style={styles.shieldTitle}>Screen Recording Detected</Text>
                  <Text style={styles.shieldDesc}>
                    Protected content is hidden while screen recording or mirroring is active.
                  </Text>
                </View>
              )}

              {/* Perceived-speed cover backdrop + page skeleton + 8s streaming stall watchdog */}
              {!isPageReady && !loadError && (
                <View
                  style={[
                    styles.streamLoadingOverlay,
                    {
                      top: deadBandHeight,
                      bottom: deadBandHeight,
                      borderRadius: isLocked ? CARD_RADIUS : 0,
                      backgroundColor: currentBgColor,
                    },
                  ]}
                  pointerEvents={isSlowStream ? "auto" : "none"}
                >
                  {coverUri ? (
                    <Image
                      source={{ uri: coverUri }}
                      style={styles.streamCoverBackdrop}
                      contentFit="cover"
                      blurRadius={18}
                      cachePolicy="memory-disk"
                    />
                  ) : null}
                  <View style={styles.streamBackdropDim} pointerEvents="none" />

                  <View style={styles.pageSkeletonCard} pointerEvents="none">
                    <View style={[styles.skeletonLine, styles.skeletonLineTitle]} />
                    <View style={styles.skeletonLine} />
                    <View style={[styles.skeletonLine, styles.skeletonLineMed]} />
                    <View style={styles.skeletonLine} />
                    <View style={[styles.skeletonLine, styles.skeletonLineShort]} />
                  </View>

                  <View style={styles.streamStatusPill}>
                    <ActivityIndicator color={pallete.accent} size="small" />
                    <Text style={styles.loadingProgressText}>
                      {isSlowStream ? "Taking longer than usual" : "Loading document..."}
                    </Text>
                  </View>

                  {isSlowStream && (
                    <View style={styles.slowStreamActions}>
                      <TouchableOpacity
                        style={styles.retryButton}
                        onPress={onRetryLoad}
                        activeOpacity={0.85}
                      >
                        <Feather name="refresh-cw" size={14} color="#ffffff" />
                        <Text style={styles.retryButtonText}>Retry</Text>
                      </TouchableOpacity>
                      {onDownloadOffline && (
                        <TouchableOpacity
                          style={styles.downloadOfflineButton}
                          onPress={onDownloadOffline}
                          activeOpacity={0.85}
                        >
                          <Feather name="download" size={14} color="#ffffff" />
                          <Text style={styles.retryButtonText}>Download Offline</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </View>
              )}
            </>
          ) : loadError ? (
            <View
              style={[
                styles.pdfPlaceholder,
                {
                  top: isLocked ? deadBandHeight : 0,
                  bottom: isLocked ? deadBandHeight : 0,
                  borderRadius: isLocked ? CARD_RADIUS : 0,
                  backgroundColor: currentBgColor,
                },
              ]}
            >
              <Feather name="alert-circle" size={32} color="#f87171" />
              <Text
                style={[
                  styles.errorText,
                  { color: canvasTheme === "dark" ? "#e5e7eb" : "#1f2937" },
                ]}
              >
                {loadError}
              </Text>
              <TouchableOpacity
                style={styles.retryButton}
                onPress={onRetryLoad}
                activeOpacity={0.85}
              >
                <Feather name="refresh-cw" size={14} color="#ffffff" />
                <Text style={styles.retryButtonText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View
              style={[
                styles.pdfPlaceholder,
                {
                  top: isLocked ? deadBandHeight : 0,
                  bottom: isLocked ? deadBandHeight : 0,
                  borderRadius: isLocked ? CARD_RADIUS : 0,
                  backgroundColor: currentBgColor,
                },
              ]}
            >
              <ActivityIndicator color={pallete.accent} size="large" />
              <Text style={styles.loadingProgressText}>
                {downloadStatusText
                  ? downloadStatusText
                  : downloadPercent > 0 && downloadPercent < 100
                  ? `Preparing document... ${downloadPercent}%`
                  : "Preparing document..."}
              </Text>
            </View>
          )}

          {/* Smooth GPU-faded A4 card border (zero abrupt snap when isLocked toggles) */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.a4CardBorderOverlay,
              {
                top: deadBandHeight,
                bottom: deadBandHeight,
                borderColor: currentBorderColor,
                opacity: expandOverlayOpacity,
              },
            ]}
          />

          {isLocked && !hideExpandBadge && !loadError && (
            <Animated.View
              style={[
                styles.expandOverlay,
                {
                  top: deadBandHeight,
                  bottom: deadBandHeight,
                  opacity: expandOverlayOpacity,
                },
              ]}
            >
              <TouchableOpacity
                style={styles.expandHitArea}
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
            </Animated.View>
          )}
        </View>
      </Animated.View>
    );
  }
);

const styles = StyleSheet.create({
  morphFrame: {
    position: "absolute",
    top: 0,
    left: 0,
    zIndex: 10,
    elevation: 10,
  },
  morphFrameInner: {
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  pdfBackdropContainer: {
    position: "absolute",
    left: 0,
    right: 0,
  },
  singlePdfView: {
    flex: 1,
    height: "100%",
    backgroundColor: "transparent",
  },
  pullHandleZone: {
    position: "absolute",
    alignSelf: "center",
    width: 84,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 40,
  },
  pullHandleBar: {
    width: 42,
    height: 4.5,
    borderRadius: 3,
  },
  screenCaptureShield: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#090b10",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 10,
    zIndex: 999,
  },
  shieldTitle: {
    color: "#ffffff",
    fontSize: 17,
    fontWeight: "700",
    marginTop: 6,
  },
  shieldDesc: {
    color: "#9ca3af",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  pdfPlaceholder: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 12,
  },
  streamLoadingOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    zIndex: 5,
    overflow: "hidden",
  },
  streamCoverBackdrop: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.32,
  },
  streamBackdropDim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(9, 11, 16, 0.52)",
  },
  pageSkeletonCard: {
    width: "76%",
    maxWidth: 280,
    paddingVertical: 22,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    gap: 10,
  },
  skeletonLine: {
    height: 9,
    borderRadius: 5,
    backgroundColor: "rgba(255,255,255,0.18)",
    width: "100%",
  },
  skeletonLineTitle: {
    height: 14,
    width: "68%",
    marginBottom: 4,
    backgroundColor: "rgba(255,255,255,0.26)",
  },
  skeletonLineMed: {
    width: "84%",
  },
  skeletonLineShort: {
    width: "56%",
  },
  streamStatusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.68)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
  },
  slowStreamActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  downloadOfflineButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(255,255,255,0.16)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.24)",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: 4,
  },
  loadingProgressText: {
    color: "#e5e7eb",
    fontSize: 13,
    fontWeight: "600",
  },
  errorText: {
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
  a4CardBorderOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    borderRadius: CARD_RADIUS,
    borderWidth: 1,
    zIndex: 46,
  },
  expandOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    borderRadius: CARD_RADIUS,
    overflow: "hidden",
    backgroundColor: "rgba(0,0,0,0.22)",
    zIndex: 47,
  },
  expandHitArea: {
    flex: 1,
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
