import { z } from "zod";

const idPattern = /^[a-z0-9][a-z0-9_-]*$/;

export const titleCardPropsSchema = z
  .object({
    kicker: z.string().trim().min(1).optional(),
    title: z.string().trim().min(1),
    subtitle: z.string().trim().min(1).optional(),
  })
  .strict();

export const statHighlightPropsSchema = z
  .object({
    value: z.string().trim().min(1),
    label: z.string().trim().min(1),
    context: z.string().trim().min(1).optional(),
  })
  .strict();

export const bulletListPropsSchema = z
  .object({
    heading: z.string().trim().min(1).optional(),
    items: z.array(z.string().trim().min(1)).min(2).max(3),
  })
  .strict();

const segmentBase = {
  id: z
    .string()
    .regex(
      idPattern,
      "id must start with alphanumeric and contain only lowercase letters, numbers, '_' or '-'",
    ),
  narration: z.string().trim().min(1),
  pauseAfterMs: z.number().int().min(0).max(5000).default(250),
};

export const titleCardSegmentSchema = z
  .object({
    ...segmentBase,
    visualType: z.literal("title_card"),
    props: titleCardPropsSchema,
  })
  .strict();

export const statHighlightSegmentSchema = z
  .object({
    ...segmentBase,
    visualType: z.literal("stat_highlight"),
    props: statHighlightPropsSchema,
  })
  .strict();

export const bulletListSegmentSchema = z
  .object({
    ...segmentBase,
    visualType: z.literal("bullet_list"),
    props: bulletListPropsSchema,
  })
  .strict();

export const segmentSchema = z.discriminatedUnion("visualType", [
  titleCardSegmentSchema,
  statHighlightSegmentSchema,
  bulletListSegmentSchema,
]);

export const manifestSchema = z
  .object({
    videoId: z
      .string()
      .regex(
        idPattern,
        "videoId must start with alphanumeric and contain only lowercase letters, numbers, '_' or '-'",
      ),
    language: z.string().trim().min(2).default("id"),
    status: z.enum(["draft", "approved"]),
    voice: z.string().trim().min(1).default("id-ID-ArdiNeural"),
    rate: z
      .string()
      .regex(/^[+-]\d{1,3}%$/, "rate must match format like '+0%', '+10%', or '-5%'")
      .default("+0%"),
    showSafeZone: z.boolean().default(false),
    segments: z.array(segmentSchema).min(1),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const seen = new Set<string>();
    manifest.segments.forEach((segment, index) => {
      if (seen.has(segment.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["segments", index, "id"],
          message: `Duplicate segment id "${segment.id}"`,
        });
      }
      seen.add(segment.id);
    });
  });

export type Manifest = z.infer<typeof manifestSchema>;
export type ManifestInput = z.input<typeof manifestSchema>;
export type Segment = z.infer<typeof segmentSchema>;
export type VisualType = Segment["visualType"];
