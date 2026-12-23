import { SAFE_ZONE, VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH } from "../config/video";
import { MONO_FAMILY, SANS_FAMILY } from "./fonts";

export { SAFE_ZONE, VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH };

export const COLORS = {
  background: "#0D0F12",
  surface: "#161A20",
  border: "#262C36",
  textPrimary: "#F3F4F6",
  textMuted: "#9CA3AF",
  accent: "#E5B869",
} as const;

export const FONTS = {
  sans: `${SANS_FAMILY}, system-ui, -apple-system, sans-serif`,
  mono: `${MONO_FAMILY}, ui-monospace, SFMono-Regular, Menlo, monospace`,
} as const;

export const TYPE = {
  headline: 112,
  subtitle: 46,
  kicker: 30,
  statValue: 220,
  statSuffix: 72,
  statLabel: 54,
  statContext: 30,
  bullet: 56,
  caption: 66,
} as const;

export const RADIUS = {
  card: 28,
  pill: 999,
} as const;

export const SPRING_SMOOTH = {
  damping: 200,
} as const;

export const LAYOUT = {
  progressBarHeight: 8,
  captionAreaHeight: 300,
  segmentExitFrames: 6,
} as const;

export const VISUAL_AREA = {
  top: SAFE_ZONE.top,
  bottom: SAFE_ZONE.bottom + LAYOUT.captionAreaHeight,
  left: SAFE_ZONE.left,
  right: SAFE_ZONE.right,
} as const;
