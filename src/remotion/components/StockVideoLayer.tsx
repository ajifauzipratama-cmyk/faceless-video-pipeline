import React from "react";
import {
  AbsoluteFill,
  interpolate,
  Loop,
  OffthreadVideo,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export type StockVideoLayerProps = {
  staticPath: string;
  clipDurationSec?: number | null;
  segmentDurationInFrames: number;
  zoomFrom?: number;
  zoomTo?: number;
  filter?: string;
};

export const StockVideoLayer: React.FC<StockVideoLayerProps> = ({
  staticPath,
  clipDurationSec,
  segmentDurationInFrames,
  zoomFrom = 1.04,
  zoomTo = 1.12,
  filter,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const scale = interpolate(
    frame,
    [0, Math.max(1, segmentDurationInFrames - 1)],
    [zoomFrom, zoomTo],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    },
  );

  const videoEl = (
    <OffthreadVideo
      src={staticFile(staticPath)}
      muted
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        filter,
      }}
    />
  );

  const clipFrames =
    clipDurationSec && clipDurationSec > 0
      ? Math.max(1, Math.floor(clipDurationSec * fps))
      : null;

  const shouldLoop = clipFrames !== null && clipFrames < segmentDurationInFrames;

  return (
    <AbsoluteFill
      style={{
        overflow: "hidden",
        transform: `scale(${scale})`,
        transformOrigin: "center center",
      }}
    >
      {shouldLoop && clipFrames !== null ? (
        <Loop durationInFrames={clipFrames}>{videoEl}</Loop>
      ) : (
        videoEl
      )}
    </AbsoluteFill>
  );
};
