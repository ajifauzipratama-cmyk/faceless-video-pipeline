import { z } from "zod";

const idPattern = /^[a-z0-9][a-z0-9_-]*$/;
const safeRelativePathPattern = /^(?!\/)(?!.*\.\.)[^\0]+$/;

export const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (u) => u.startsWith("https://") || u.startsWith("http://"),
    "URL must start with http:// or https://",
  );

export const themeSchema = z.enum(["dark_telemetry", "bright_explainer"]);
export const captionStyleSchema = z.enum(["pill_dark", "outline_yellow"]);
export const bgmMoodSchema = z.enum(["upbeat", "tech", "chill", "none"]);

export type VideoTheme = z.infer<typeof themeSchema>;
export type CaptionStyle = z.infer<typeof captionStyleSchema>;
export type BgmMood = z.infer<typeof bgmMoodSchema>;

export function resolveCaptionStyle(
  theme: VideoTheme,
  captionStyle?: CaptionStyle,
): CaptionStyle {
  return captionStyle ?? (theme === "bright_explainer" ? "outline_yellow" : "pill_dark");
}

export function resolveBgmMood(theme: VideoTheme, bgmMood?: BgmMood): BgmMood {
  return bgmMood ?? (theme === "bright_explainer" ? "upbeat" : "tech");
}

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

export const revGaugePropsSchema = z
  .object({
    value: z.number().finite(),
    max: z.number().positive(),
    min: z.number().finite().default(0),
    unit: z.string().trim().min(1),
    label: z.string().trim().min(1),
    subtext: z.string().trim().min(1).optional(),
    redlineStart: z.number().finite().optional(),
    decimals: z.number().int().min(0).max(2).optional(),
  })
  .strict();

export const specCompareMetricSchema = z
  .object({
    label: z.string().trim().min(1),
    leftValue: z.number().min(0).max(100),
    rightValue: z.number().min(0).max(100),
    leftDisplay: z.string().trim().min(1).optional(),
    rightDisplay: z.string().trim().min(1).optional(),
  })
  .strict();

export const specComparePropsSchema = z
  .object({
    heading: z.string().trim().min(1).optional(),
    leftLabel: z.string().trim().min(1),
    rightLabel: z.string().trim().min(1),
    metrics: z.array(specCompareMetricSchema).min(2).max(4),
    footnote: z.string().trim().min(1).optional(),
  })
  .strict();

export const mediaFramePropsSchema = z
  .object({
    file: z
      .string()
      .trim()
      .min(1)
      .regex(safeRelativePathPattern, "file must be a relative path without '..'")
      .optional(),
    src: z
      .string()
      .trim()
      .min(1)
      .regex(safeRelativePathPattern, "src must be a relative path without '..'")
      .optional(),
    mediaQuery: z.string().trim().min(1).optional(),
    mediaUrl: httpUrlSchema.optional(),
    pexelsQuery: z.string().trim().min(1).optional(),
    tag: z.string().trim().min(1).optional(),
    headline: z.string().trim().min(1),
    caption: z.string().trim().min(1).optional(),
    kenBurns: z.enum(["zoom_in", "zoom_out", "pan_left", "pan_right"]).default("zoom_in"),
  })
  .strict();

export const scene3dPresetSchema = z.enum([
  "turbo_cutaway",
  "gearbox_ratio",
  "engine_piston",
  "intercooler_flow",
  "direct_injection_fuel",
  "glb_model",
]);
export const scene3dFocusSideSchema = z.enum(["both", "hot", "cold", "shaft"]);
export const scene3dSpeedModeSchema = z.enum(["steady", "spool_up"]);

export type Scene3DPreset = z.infer<typeof scene3dPresetSchema>;
export type Scene3DFocusSide = z.infer<typeof scene3dFocusSideSchema>;
export type Scene3DSpeedMode = z.infer<typeof scene3dSpeedModeSchema>;

export const scene3dPropsSchema = z
  .object({
    preset: scene3dPresetSchema,
    modelFile: z
      .string()
      .trim()
      .min(1)
      .regex(safeRelativePathPattern, "modelFile must be a relative path without '..'")
      .optional(),
    badgeTop: z.string().trim().min(1).optional(),
    badgeBottom: z.string().trim().min(1).optional(),
    cutaway: z.boolean().default(false),
    cameraMove: z.enum(["orbit_slow", "zoom_in", "pan_side"]).default("orbit_slow"),
    focusSide: scene3dFocusSideSchema.default("both"),
    speedMode: scene3dSpeedModeSchema.default("steady"),
    calloutLabel: z.string().trim().min(1).optional(),
    boosted: z.boolean().default(false),
  })
  .strict();

export const cardPillSchema = z
  .object({
    label: z.string().trim().min(1).max(16),
    tone: z.enum(["hot", "cool", "neutral"]).default("neutral"),
  })
  .strict();

export type CardPill = z.infer<typeof cardPillSchema>;

const segmentBase = {
  id: z
    .string()
    .regex(
      idPattern,
      "id must start with alphanumeric and contain only lowercase letters, numbers, '_' or '-'",
    ),
  narration: z.string().trim().min(1),
  pauseAfterMs: z.number().int().min(0).max(5000).default(250),
  bgMediaQuery: z.string().trim().min(1).optional(),
  bgMediaUrl: httpUrlSchema.optional(),
  bgOpacity: z.number().min(0).max(1).default(0.35),
  bgPexelsQuery: z.string().trim().min(1).optional(),
  sfxQuery: z.string().trim().min(1).max(40).optional(),
  imageQuery: z.string().trim().min(1).max(60).optional(),
  imageQueryFallback: z.string().trim().min(1).max(60).optional(),
  cardPills: z.array(cardPillSchema).max(2).optional(),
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

export const revGaugeSegmentSchema = z
  .object({
    ...segmentBase,
    visualType: z.literal("rev_gauge"),
    props: revGaugePropsSchema,
  })
  .strict();

export const specCompareSegmentSchema = z
  .object({
    ...segmentBase,
    visualType: z.literal("spec_compare"),
    props: specComparePropsSchema,
  })
  .strict();

export const mediaFrameSegmentSchema = z
  .object({
    ...segmentBase,
    visualType: z.literal("media_frame"),
    props: mediaFramePropsSchema,
  })
  .strict();

export const scene3dSegmentSchema = z
  .object({
    ...segmentBase,
    visualType: z.literal("scene_3d"),
    props: scene3dPropsSchema,
  })
  .strict();

export const segmentSchema = z.discriminatedUnion("visualType", [
  titleCardSegmentSchema,
  statHighlightSegmentSchema,
  bulletListSegmentSchema,
  revGaugeSegmentSchema,
  specCompareSegmentSchema,
  mediaFrameSegmentSchema,
  scene3dSegmentSchema,
]);

export const manifestSchema = z
  .object({
    videoId: z
      .string()
      .regex(
        idPattern,
        "videoId must start with alphanumeric and contain only lowercase letters, numbers, '_' or '-'",
      ),
    language: z.string().trim().min(2).default("en"),
    status: z.enum(["draft", "approved"]),
    voice: z.string().trim().min(1).default("en-US-ChristopherNeural"),
    rate: z
      .string()
      .regex(/^[+-]\d{1,3}%$/, "rate must match format like '+0%', '+10%', or '-5%'")
      .default("+0%"),
    theme: themeSchema.default("dark_telemetry"),
    captionStyle: captionStyleSchema.optional(),
    showSafeZone: z.boolean().default(false),
    bgmMood: bgmMoodSchema.optional(),
    bgmVolumeDb: z.number().min(-40).max(0).default(-18),
    enableSfx: z.boolean().default(true),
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
