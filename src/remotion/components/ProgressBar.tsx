import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, LAYOUT } from "../tokens";

export const ProgressBar: React.FC = () => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();

  const widthPercent =
    durationInFrames > 1
      ? interpolate(frame, [0, durationInFrames - 1], [0, 100], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 100;

  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        height: LAYOUT.progressBarHeight,
        backgroundColor: COLORS.border,
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          height: "100%",
          width: `${widthPercent}%`,
          backgroundColor: COLORS.accentPrimary,
        }}
      />
    </div>
  );
};
