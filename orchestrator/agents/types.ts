import { z } from "zod";

export const DEFAULT_VOICE = "en-US-AndrewNeural";
export const DEFAULT_RATE = "+4%";
export const DEFAULT_THEME = "bright_explainer" as const;

export type RssItem = {
  source: string;
  title: string;
  link?: string;
};

export type CatalogPreset = {
  id: string;
  type: string;
  description: string;
  physicalFacts?: string[];
  supportedProps: Record<string, string>;
  suitableTopics: string[];
};

export type PresetsCatalog = {
  version: number;
  description?: string;
  presets: CatalogPreset[];
};

export type TopicHistoryEntry = {
  videoId: string;
  topic: string;
  theme?: string;
  status: string;
  presetsUsed: string[];
  createdAt: string;
};

export type NeedsAssetEntry = {
  topic: string;
  source: string;
  missingAsset: string;
  discoveredAt: string;
};

export const unmatchedRssIdeaSchema = z.object({
  topic: z.string().trim().min(3),
  source: z.string().trim().min(1),
  missingAsset: z.string().trim().min(3),
});

export type UnmatchedRssIdea = z.infer<typeof unmatchedRssIdeaSchema>;

export const CODE_LEAK_DENYLIST_RE =
  /\b(cubic ramp|ramp delay|spool_up|spool up curve|transparent cylinder|bright cyan|cyan compressor|orange exhaust|metallic gray|three yellow rings|shader|mesh|keyway|preset|camera move|rev\/s)\b|#[0-9a-f]{3,6}\b/i;

export const CARD_PILL_HOT_RE =
  /(?:^|[^a-z])(hot|boost|heat|exhaust|fire|combustion|pressure|turbo)/i;

export const CARD_PILL_COOL_RE =
  /(?:^|[^a-z])(cool|cold|intake|dense|chill|intercool)/i;

export function findCodeLeakMatch(text: string): string | null {
  const match = CODE_LEAK_DENYLIST_RE.exec(text);
  return match ? match[0] : null;
}
