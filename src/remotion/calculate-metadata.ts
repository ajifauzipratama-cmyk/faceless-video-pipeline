import { staticFile, type CalculateMetadataFunction } from "remotion";
import { timelineSchema } from "../schema/timeline";
import { toActiveRunMediaPath } from "./lib/media-path";
import { computeSegmentPlacements, getThemeTransitionFrames } from "./lib/transition-plan";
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
  const plan = computeSegmentPlacements(
    timeline.segments,
    getThemeTransitionFrames(timeline.theme),
  );

  const candidatePaths = new Set<string>();
  for (const seg of timeline.segments) {
    if (seg.resolvedMedia?.src) {
      candidatePaths.add(toActiveRunMediaPath(seg.resolvedMedia.src));
    }
    if (seg.resolvedBgMedia?.src) {
      candidatePaths.add(toActiveRunMediaPath(seg.resolvedBgMedia.src));
    }
    if (seg.imageSrc) {
      candidatePaths.add(toActiveRunMediaPath(seg.imageSrc));
    }
    if (seg.visualType === "media_frame") {
      const localRef = seg.props.file ?? seg.props.src;
      if (localRef) {
        candidatePaths.add(toActiveRunMediaPath(localRef));
      }
    }
    if (
      seg.visualType === "scene_3d" &&
      seg.props.preset === "glb_model" &&
      seg.props.modelFile
    ) {
      candidatePaths.add(toActiveRunMediaPath(seg.props.modelFile));
    }
  }

  const mediaAvailability: Record<string, boolean> = {};
  await Promise.all(
    Array.from(candidatePaths).map(async (normPath) => {
      try {
        const mediaRes = await fetch(staticFile(normPath), {
          method: "HEAD",
          signal: abortSignal,
        });
        mediaAvailability[normPath] = mediaRes.ok;
      } catch {
        mediaAvailability[normPath] = false;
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
