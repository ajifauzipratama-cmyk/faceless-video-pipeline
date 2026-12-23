import { SAFE_ZONE, VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH } from "../config/video";
import { MONO_FAMILY, SANS_FAMILY } from "./fonts";

export { SAFE_ZONE, VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH };

export const COLORS = {
  background: "#090A0D",
  surface: "#12151B",
  surfaceElevated: "#1A1F28",
  border: "#262C38",
  textPrimary: "#F4F5F7",
  textSecondary: "#9BA3B0",
  textMuted: "#9BA3B0",
  accentPrimary: "#FF4D2E",
  accentSecondary: "#38BDF8",
  accentAmber: "#F59E0B",
  accent: "#FF4D2E",
} as const;

export const FONTS = {
  sans: `${SANS_FAMILY}, system-ui, -apple-system, sans-serif`,
  mono: `${MONO_FAMILY}, ui-monospace, SFMono-Regular, Menlo, monospace`,
} as const;

export const TYPE = {
  headline: 108,
  subtitle: 44,
  kicker: 28,
  statValue: 212,
  statSuffix: 70,
  statLabel: 52,
  statContext: 28,
  bullet: 52,
  caption: 62,
} as const;

export const RADIUS = {
  card: 24,
  pill: 999,
} as const;

export const SPRING_SMOOTH = {
  damping: 200,
} as const;

export const LAYOUT = {
  progressBarHeight: 6,
  captionAreaHeight: 280,
  transitionFrames: 10,
} as const;

export const VISUAL_AREA = {
  top: SAFE_ZONE.top,
  bottom: SAFE_ZONE.bottom + LAYOUT.captionAreaHeight,
  left: SAFE_ZONE.left,
  right: SAFE_ZONE.right,
} as const;
