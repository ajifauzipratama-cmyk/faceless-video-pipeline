import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, RADIUS, SPRING_SMOOTH, TYPE } from "../tokens";

export type BulletListProps = {
  heading?: string;
  items: string[];
  segmentDurationInFrames: number;
};

export const BulletList: React.FC<BulletListProps> = ({
  heading,
  items,
  segmentDurationInFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const visibleItems = items.slice(0, 3);
  const count = Math.max(1, visibleItems.length);
  const headingProgress = spring({ frame, fps, config: SPRING_SMOOTH });

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        gap: 32,
      }}
    >
      {heading ? (
        <div
          style={{
            opacity: headingProgress,
            transform: `translateY(${interpolate(headingProgress, [0, 1], [24, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })}px)`,
            fontFamily: FONTS.mono,
            fontSize: TYPE.kicker + 4,
            fontWeight: 700,
            letterSpacing: 3,
            textTransform: "uppercase",
            color: COLORS.accent,
          }}
        >
          {heading}
        </div>
      ) : null}

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 24,
        }}
      >
        {visibleItems.map((item, idx) => {
          const revealFrame = 6 + Math.round((idx * (segmentDurationInFrames * 0.6)) / count);
          const progress = spring({
            frame: frame - revealFrame,
            fps,
            config: SPRING_SMOOTH,
          });
          const indexLabel = String(idx + 1).padStart(2, "0");

          return (
            <div
              key={`${indexLabel}-${item}`}
              style={{
                opacity: progress,
                transform: `translateX(${interpolate(progress, [0, 1], [-30, 0], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                })}px)`,
                display: "flex",
                alignItems: "center",
                gap: 32,
                backgroundColor: COLORS.surface,
                border: `1.5px solid ${COLORS.border}`,
                borderRadius: RADIUS.card,
                padding: "36px 40px",
                boxSizing: "border-box",
              }}
            >
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: TYPE.bullet - 6,
                  fontWeight: 700,
                  color: COLORS.accent,
                  minWidth: 72,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {indexLabel}
              </span>
              <span
                style={{
                  fontFamily: FONTS.sans,
                  fontSize: TYPE.bullet,
                  fontWeight: 700,
                  lineHeight: 1.2,
                  color: COLORS.textPrimary,
                }}
              >
                {item}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
