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
