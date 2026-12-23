import { z } from "zod";
import {
  bulletListSegmentSchema,
  statHighlightSegmentSchema,
  titleCardSegmentSchema,
} from "./manifest";

export const captionSchema = z.object({
  text: z.string(),
  startMs: z.number(),
  endMs: z.number(),
  timestampMs: z.number().nullable(),
  confidence: z.number().nullable(),
});

const timingFields = {
  audioPath: z.string().min(1),
  audioDurationMs: z.number().nonnegative(),
  startFrame: z.number().int().nonnegative(),
  durationInFrames: z.number().int().positive(),
  captionSource: z.enum(["WordBoundary", "fallback"]),
  captions: z.array(captionSchema),
};

export const timelineSegmentSchema = z.discriminatedUnion("visualType", [
  titleCardSegmentSchema.extend(timingFields).strict(),
  statHighlightSegmentSchema.extend(timingFields).strict(),
  bulletListSegmentSchema.extend(timingFields).strict(),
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
  showSafeZone: z.boolean(),
  boundarySource: z.enum(["WordBoundary", "fallback", "mixed"]),
  totalDurationInFrames: z.number().int().positive(),
  segments: z.array(timelineSegmentSchema).min(1),
});

export type TimelineCaption = z.infer<typeof captionSchema>;
export type TimelineSegment = z.infer<typeof timelineSegmentSchema>;
export type Timeline = z.infer<typeof timelineSchema>;
