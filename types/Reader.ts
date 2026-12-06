import { Dimensions, PixelRatio, Platform } from "react-native";
import { SubscriptionPlan } from "../enums";

export const { height: SCREEN_HEIGHT, width: SCREEN_WIDTH } = Dimensions.get("window");

export const MORPH_DISTANCE = 120;
export const CONTAINER_PADDING_TOP = 75;
export const SCROLLVIEW_MARGIN_TOP = 20;
export const PLAYER_CONTAINER_PADDING = 16;
export const PDF_FRAME_MARGIN_TOP = 12;
export const CARD_SCALE = 0.62;
export const CARD_WIDTH = SCREEN_WIDTH * CARD_SCALE;
export const CARD_HEIGHT = SCREEN_HEIGHT * CARD_SCALE;
export const CARD_RADIUS = 12;
export const CARD_HORIZONTAL_MARGIN =
  (SCREEN_WIDTH - PLAYER_CONTAINER_PADDING * 2 - CARD_WIDTH) / 2;
export const SHEET_HEIGHT = 400;
export const TOC_WIDTH = Math.min(SCREEN_WIDTH * 0.84, 350);
export const SLIDER_TRACK_HEIGHT = 132;
export const INITIAL_CONTENT_OFFSET = { x: 0, y: MORPH_DISTANCE };

export const DEVICE_PIXEL_RATIO = PixelRatio.get();
export const IS_LOW_END_DEVICE =
  Platform.OS === "android" &&
  (SCREEN_WIDTH < 380 || SCREEN_HEIGHT < 750 || DEVICE_PIXEL_RATIO < 2.0);

export type CanvasTheme = "light" | "dim" | "dark";

export type PageViewMatrix = {
  page: number;
  zoom: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BookmarkItem = {
  page: number;
  createdAt: number;
};

export type AnnotationTool = "marker" | "highlighter";
export type AnnotationPoint = { x: number; y: number };
export type AnnotationStroke = {
  id?: string;
  tool: AnnotationTool;
  color: string;
  opacity: number;
  strokeWidth: number;
  points: AnnotationPoint[];
};

export type ChapterAnnotations = {
  contentId: string;
  pages: { [page: string]: AnnotationStroke[] };
};

export const ANNOTATION_COLORS = [
  { id: "teal", value: "#00D2B4" },
  { id: "yellow", value: "#FFD84D" },
  { id: "pink", value: "#FF5376" },
  { id: "black", value: "#000000" },
];

/**
 * Builds smooth quadratic Bezier curves for SVG rendering.
 * Uses 1 decimal precision to minimize string allocations.
 */
export const buildSmoothSvgPath = (
  points: AnnotationPoint[],
  width: number,
  height: number
): string => {
  const len = points.length;
  if (len === 0) return "";
  const p0x = (points[0].x * width).toFixed(1);
  const p0y = (points[0].y * height).toFixed(1);
  if (len === 1) return `M ${p0x} ${p0y} L ${p0x} ${p0y}`;
  if (len === 2) {
    const p1x = (points[1].x * width).toFixed(1);
    const p1y = (points[1].y * height).toFixed(1);
    return `M ${p0x} ${p0y} L ${p1x} ${p1y}`;
  }
  let d = `M ${p0x} ${p0y}`;
  for (let i = 1; i < len - 1; i++) {
    const cx = points[i].x * width;
    const cy = points[i].y * height;
    const nx = points[i + 1].x * width;
    const ny = points[i + 1].y * height;
    const midX = ((cx + nx) * 0.5).toFixed(1);
    const midY = ((cy + ny) * 0.5).toFixed(1);
    d += ` Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${midX} ${midY}`;
  }
  const last = points[len - 1];
  d += ` L ${(last.x * width).toFixed(1)} ${(last.y * height).toFixed(1)}`;
  return d;
};

export type BookPopulated = {
  _id: string;
  title: string;
  details?: string;
  sources?: string;
  media: string;
  type: "pdf" | "audio";
  for: SubscriptionPlan;
  isTrending: boolean;
  isProtected?: boolean;
  comments:
    | number
    | {
        _id: string;
        by: {
          _id: string;
          name?: string;
          username?: string;
          avatar?: string;
        };
        text: string;
        createdAt: string;
      }[];
  commentsCount?: number;
  qnaCommentsCount?: number;
  qnaComments?: any;
  cover: string;
  questions?: any[];
  category: any;
  series?: any;
  likes: number;
  isLiked?: boolean;
  author: string;
  total: number;
  isDownloadable: boolean;
  toc: { cut: string; title: string }[];
  createdAt: Date | string;
  updatedAt: Date | string;
};
