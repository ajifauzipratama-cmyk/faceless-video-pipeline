import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, RADIUS, SPRING_SMOOTH, TYPE } from "../tokens";

export type TitleCardProps = {
  kicker?: string;
  title: string;
  subtitle?: string;
};

export const TitleCard: React.FC<TitleCardProps> = ({ kicker, title, subtitle }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const kickerProgress = spring({ frame, fps, config: SPRING_SMOOTH });
  const wipeProgress = spring({ frame: frame - 3, fps, config: SPRING_SMOOTH });
  const titleProgress = spring({ frame: frame - 5, fps, config: SPRING_SMOOTH });
  const subtitleProgress = spring({ frame: frame - 11, fps, config: SPRING_SMOOTH });

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        justifyContent: "center",
        width: "100%",
        gap: 28,
      }}
    >
      {kicker ? (
        <div
          style={{
            opacity: kickerProgress,
            transform: `translateY(${interpolate(kickerProgress, [0, 1], [32, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })}px)`,
            display: "flex",
            alignItems: "center",
            gap: 12,
            fontFamily: FONTS.mono,
            fontSize: TYPE.kicker,
            fontWeight: 700,
            letterSpacing: 3,
            textTransform: "uppercase",
            color: COLORS.textPrimary,
            border: `1.5px solid ${COLORS.border}`,
            backgroundColor: COLORS.surfaceElevated,
            borderRadius: RADIUS.pill,
            padding: "12px 26px",
          }}
        >
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: RADIUS.pill,
              backgroundColor: COLORS.accentPrimary,
              display: "inline-block",
            }}
          />
          {kicker}
        </div>
      ) : null}

      <div
        style={{
          height: 5,
          width: interpolate(wipeProgress, [0, 1], [0, 140], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
          backgroundColor: COLORS.accentPrimary,
          borderRadius: RADIUS.pill,
        }}
      />

      <div
        style={{
          opacity: titleProgress,
          transform: `translateY(${interpolate(titleProgress, [0, 1], [40, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })}px)`,
          fontFamily: FONTS.sans,
          fontSize: TYPE.headline,
          fontWeight: 800,
          lineHeight: 1.04,
          letterSpacing: -3,
          color: COLORS.textPrimary,
          maxWidth: "100%",
          wordBreak: "break-word",
        }}
      >
        {title}
      </div>

      {subtitle ? (
        <div
          style={{
            opacity: subtitleProgress,
            transform: `translateY(${interpolate(subtitleProgress, [0, 1], [32, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })}px)`,
            fontFamily: FONTS.sans,
            fontSize: TYPE.subtitle,
            fontWeight: 500,
            lineHeight: 1.3,
            color: COLORS.textSecondary,
          }}
        >
          {subtitle}
        </div>
      ) : null}
    </div>
  );
};
