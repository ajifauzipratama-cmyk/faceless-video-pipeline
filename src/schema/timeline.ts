import { z } from "zod";
import {
  bgmMoodSchema,
  bulletListSegmentSchema,
  captionStyleSchema,
  mediaFrameSegmentSchema,
  revGaugeSegmentSchema,
  scene3dSegmentSchema,
  specCompareSegmentSchema,
  statHighlightSegmentSchema,
  themeSchema,
  titleCardSegmentSchema,
} from "./manifest";

export const captionSchema = z.object({
  text: z.string(),
  startMs: z.number(),
  endMs: z.number(),
  timestampMs: z.number().nullable(),
  confidence: z.number().nullable(),
  pageBreakAfter: z.boolean().optional(),
});

export const resolvedMediaSchema = z
  .object({
    src: z.string().trim().min(1),
    mediaType: z.enum(["video", "image"]).default("video"),
    clipDurationSec: z.number().positive().nullable().optional(),
    source: z.enum(["pixabay", "local", "url"]),
    sourceId: z.union([z.number(), z.string()]).nullable().optional(),
    author: z.string().nullable().optional(),
    pageUrl: z.string().nullable().optional(),
    query: z.string().nullable().optional(),
  })
  .strict();

const timingFields = {
  audioPath: z.string().min(1),
  audioDurationMs: z.number().nonnegative(),
  startFrame: z.number().int().nonnegative(),
  durationInFrames: z.number().int().positive(),
  captionSource: z.enum(["WordBoundary", "fallback"]),
  captions: z.array(captionSchema),
  resolvedMedia: resolvedMediaSchema.optional(),
  resolvedBgMedia: resolvedMediaSchema.optional(),
  imageSrc: z.string().trim().min(1).optional(),
};

export const timelineSegmentSchema = z.discriminatedUnion("visualType", [
  titleCardSegmentSchema.extend(timingFields).strict(),
  statHighlightSegmentSchema.extend(timingFields).strict(),
  bulletListSegmentSchema.extend(timingFields).strict(),
  revGaugeSegmentSchema.extend(timingFields).strict(),
  specCompareSegmentSchema.extend(timingFields).strict(),
  mediaFrameSegmentSchema.extend(timingFields).strict(),
  scene3dSegmentSchema.extend(timingFields).strict(),
]);

export const timelineSchema = z.object({
  version: z.literal(1),
  videoId: z.string().min(1),
  language: z.string().min(2),
  voice: z.string().min(1),
  rate: z.string().min(1),
  fps: z.literal(30),
  width: z.literal(1080),
  height: z.literal(1920),
  theme: themeSchema.default("dark_telemetry"),
  captionStyle: captionStyleSchema.optional(),
  showSafeZone: z.boolean(),
  bgmMood: bgmMoodSchema.optional(),
  bgmVolumeDb: z.number().min(-40).max(0).default(-18),
  enableSfx: z.boolean().default(true),
  boundarySource: z.enum(["WordBoundary", "fallback", "mixed"]),
  totalDurationInFrames: z.number().int().positive(),
  segments: z.array(timelineSegmentSchema).min(1),
});

export type ResolvedMedia = z.infer<typeof resolvedMediaSchema>;
export type TimelineCaption = z.infer<typeof captionSchema>;
export type TimelineSegment = z.infer<typeof timelineSegmentSchema>;
export type Timeline = z.infer<typeof timelineSchema>;
