import React from "react";
import { Composition } from "remotion";
import { calculateShortMetadata } from "./calculate-metadata";
import { ShortVideo } from "./ShortVideo";
import { VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH } from "./tokens";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="Short9x16"
      component={ShortVideo}
      width={VIDEO_WIDTH}
      height={VIDEO_HEIGHT}
      fps={VIDEO_FPS}
      durationInFrames={1}
      defaultProps={{
        timelineSrc: "active-run/timeline.json",
        timeline: null,
        showSafeZone: null,
        mediaAvailability: {},
      }}
      calculateMetadata={calculateShortMetadata}
    />
  );
};
