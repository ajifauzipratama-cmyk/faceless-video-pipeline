import { staticFile, type CalculateMetadataFunction } from "remotion";
import { timelineSchema } from "../schema/timeline";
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

  return {
    durationInFrames: timeline.totalDurationInFrames,
    fps: timeline.fps,
    width: timeline.width,
    height: timeline.height,
    props: {
      ...props,
      timeline,
    },
  };
};
