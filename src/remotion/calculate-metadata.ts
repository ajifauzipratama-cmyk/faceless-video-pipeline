import { staticFile, type CalculateMetadataFunction } from "remotion";
import { timelineSchema } from "../schema/timeline";
import { computeSegmentPlacements } from "./lib/transition-plan";
import type { ShortVideoProps } from "./ShortVideo";

export const calculateShortMetadata: CalculateMetadataFunction<ShortVideoProps> = async ({
  props,
  abortSignal,
}) => {
  const res = await fetch(staticFile(props.timelineSrc), { signal: abortSignal });
  if (!res.ok) {
    throw new Error(
      `Tidak dapat memuat ${props.timelineSrc} (HTTP ${res.status}). ` +
        "Jalankan: npm run tts -- --manifest runs/<id>/manifest.json",
    );
  }

  const timeline = timelineSchema.parse(await res.json());
  const plan = computeSegmentPlacements(timeline.segments);

  const mediaAvailability: Record<string, boolean> = {};
  const mediaSegments = timeline.segments.filter((s) => s.visualType === "media_frame");
  await Promise.all(
    mediaSegments.map(async (seg) => {
      if (seg.visualType !== "media_frame") {
        return;
      }
      const key = seg.props.src;
      if (key in mediaAvailability) {
        return;
      }
      try {
        const mediaRes = await fetch(staticFile(`active-run/media/${key}`), {
          method: "HEAD",
          signal: abortSignal,
        });
        mediaAvailability[key] = mediaRes.ok;
      } catch {
        mediaAvailability[key] = false;
      }
    }),
  );

  return {
    durationInFrames: plan.effectiveTotalFrames,
    fps: timeline.fps,
    width: timeline.width,
    height: timeline.height,
    props: {
      ...props,
      timeline,
      mediaAvailability,
    },
  };
};
