import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, SAFE_ZONE } from "../tokens";

const BRACKET_SIZE = 28;
const BRACKET_BORDER = `2px solid ${COLORS.border}`;

export const TelemetryBackdrop: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const offsetX = (frame * 0.35) % 60;
  const offsetY = (frame * 0.5) % 60;
  const majorOffsetX = (frame * 0.35) % 240;
  const majorOffsetY = (frame * 0.5) % 240;

  const glowOpacity = 0.13 + 0.03 * Math.sin((frame / fps) * Math.PI * 0.65);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.background,
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      {/* Slowly drifting technical minor grid */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(244, 245, 247, 0.035) 1px, transparent 1px), " +
            "linear-gradient(to bottom, rgba(244, 245, 247, 0.035) 1px, transparent 1px)",
          backgroundSize: "60px 60px",
          backgroundPosition: `${offsetX}px ${offsetY}px`,
        }}
      />

      {/* Slowly drifting major telemetry grid */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(244, 245, 247, 0.06) 1px, transparent 1px), " +
            "linear-gradient(to bottom, rgba(244, 245, 247, 0.06) 1px, transparent 1px)",
          backgroundSize: "240px 240px",
          backgroundPosition: `${majorOffsetX}px ${majorOffsetY}px`,
        }}
      />

      {/* Pulsing racing red-orange radial glow */}
      <AbsoluteFill
        style={{
          backgroundImage: `radial-gradient(circle at 50% 28%, rgba(255, 77, 46, ${glowOpacity.toFixed(
            3,
          )}) 0%, rgba(255, 77, 46, 0.02) 42%, rgba(9, 10, 13, 0) 70%)`,
        }}
      />

      {/* Subtle cool secondary vignette wash at lower right */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "radial-gradient(circle at 86% 78%, rgba(56, 189, 248, 0.06) 0%, rgba(9, 10, 13, 0) 50%)",
        }}
      />

      {/* HUD Corner Brackets aligned to SAFE_ZONE */}
      <div
        style={{
          position: "absolute",
          top: SAFE_ZONE.top,
          left: SAFE_ZONE.left,
          width: BRACKET_SIZE,
          height: BRACKET_SIZE,
          borderTop: BRACKET_BORDER,
          borderLeft: BRACKET_BORDER,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: -2,
            left: -2,
            width: 5,
            height: 5,
            backgroundColor: COLORS.accentPrimary,
          }}
        />
      </div>

      <div
        style={{
          position: "absolute",
          top: SAFE_ZONE.top,
          right: SAFE_ZONE.right,
          width: BRACKET_SIZE,
          height: BRACKET_SIZE,
          borderTop: BRACKET_BORDER,
          borderRight: BRACKET_BORDER,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: -2,
            right: -2,
            width: 5,
            height: 5,
            backgroundColor: COLORS.accentPrimary,
          }}
        />
      </div>

      <div
        style={{
          position: "absolute",
          bottom: SAFE_ZONE.bottom,
          left: SAFE_ZONE.left,
          width: BRACKET_SIZE,
          height: BRACKET_SIZE,
          borderBottom: BRACKET_BORDER,
          borderLeft: BRACKET_BORDER,
        }}
      >
        <div
          style={{
            position: "absolute",
            bottom: -2,
            left: -2,
            width: 5,
            height: 5,
            backgroundColor: COLORS.accentPrimary,
          }}
        />
      </div>

      <div
        style={{
          position: "absolute",
          bottom: SAFE_ZONE.bottom,
          right: SAFE_ZONE.right,
          width: BRACKET_SIZE,
          height: BRACKET_SIZE,
          borderBottom: BRACKET_BORDER,
          borderRight: BRACKET_BORDER,
        }}
      >
        <div
          style={{
            position: "absolute",
            bottom: -2,
            right: -2,
            width: 5,
            height: 5,
            backgroundColor: COLORS.accentPrimary,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
