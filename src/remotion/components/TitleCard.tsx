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
  const titleProgress = spring({ frame: frame - 4, fps, config: SPRING_SMOOTH });
  const subtitleProgress = spring({ frame: frame - 10, fps, config: SPRING_SMOOTH });

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        justifyContent: "center",
        width: "100%",
        gap: 32,
      }}
    >
      {kicker ? (
        <div
          style={{
            opacity: kickerProgress,
            transform: `translateY(${interpolate(kickerProgress, [0, 1], [40, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })}px)`,
            fontFamily: FONTS.mono,
            fontSize: TYPE.kicker,
            fontWeight: 700,
            letterSpacing: 3,
            textTransform: "uppercase",
            color: COLORS.accent,
            border: `1.5px solid ${COLORS.border}`,
            backgroundColor: COLORS.surface,
            borderRadius: RADIUS.pill,
            padding: "12px 28px",
          }}
        >
          {kicker}
        </div>
      ) : null}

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
            transform: `translateY(${interpolate(subtitleProgress, [0, 1], [40, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })}px)`,
            fontFamily: FONTS.sans,
            fontSize: TYPE.subtitle,
            fontWeight: 500,
            lineHeight: 1.3,
            color: COLORS.textMuted,
          }}
        >
          {subtitle}
        </div>
      ) : null}
    </div>
  );
};
