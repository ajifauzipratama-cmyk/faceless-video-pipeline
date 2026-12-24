import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { VideoTheme } from "../../schema/manifest";
import { COLORS, LAYOUT } from "../tokens";

export type ProgressBarProps = {
  theme?: VideoTheme;
};

export const ProgressBar: React.FC<ProgressBarProps> = ({ theme = "dark_telemetry" }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();

  const widthPercent =
    durationInFrames > 1
      ? interpolate(frame, [0, durationInFrames - 1], [0, 100], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 100;

  const isBright = theme === "bright_explainer";

  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        height: LAYOUT.progressBarHeight,
        backgroundColor: isBright ? "rgba(15, 23, 42, 0.12)" : COLORS.border,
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
