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
  const wipeProgress = spring({ frame: frame - 3, fps, config: SPRING_SMOOTH });

  const revealFrames = visibleItems.map(
    (_, idx) => 6 + Math.round((idx * (segmentDurationInFrames * 0.65)) / count),
  );

  let activeIndex = -1;
  for (let i = 0; i < revealFrames.length; i += 1) {
    if (frame >= revealFrames[i]) {
      activeIndex = i;
    }
  }

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        gap: 28,
      }}
    >
      {heading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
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
              color: COLORS.accentPrimary,
            }}
          >
            {heading}
          </div>
          <div
            style={{
              height: 4,
              width: interpolate(wipeProgress, [0, 1], [0, 110], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
              }),
              backgroundColor: COLORS.accentPrimary,
              borderRadius: RADIUS.pill,
            }}
          />
        </div>
      ) : null}

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 22,
        }}
      >
        {visibleItems.map((item, idx) => {
          const revealFrame = revealFrames[idx];
          const progress = spring({
            frame: frame - revealFrame,
            fps,
            config: SPRING_SMOOTH,
          });
          const isActive = idx === activeIndex;
          const indexLabel = String(idx + 1).padStart(2, "0");

          return (
            <div
              key={`${indexLabel}-${item}`}
              style={{
                position: "relative",
                overflow: "hidden",
                opacity: progress,
                transform: `translateX(${interpolate(progress, [0, 1], [-30, 0], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                })}px)`,
                display: "flex",
                alignItems: "center",
                gap: 30,
                backgroundColor: isActive ? COLORS.surfaceElevated : COLORS.surface,
                border: `1.5px solid ${isActive ? COLORS.accentPrimary : COLORS.border}`,
                borderRadius: RADIUS.card,
                padding: "36px 40px",
                boxSizing: "border-box",
              }}
            >
              {/* Left active indicator bar */}
              <div
                style={{
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  left: 0,
                  width: 6,
                  backgroundColor: isActive ? COLORS.accentPrimary : "transparent",
                }}
              />

              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: TYPE.bullet - 4,
                  fontWeight: 700,
                  color: isActive ? COLORS.accentPrimary : COLORS.textSecondary,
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
