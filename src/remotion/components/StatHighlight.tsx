import React from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { formatStat, parseStatValue } from "../lib/parse-stat";
import { COLORS, FONTS, RADIUS, SPRING_SMOOTH, TYPE } from "../tokens";

export type StatHighlightProps = {
  value: string;
  label: string;
  context?: string;
};

export const StatHighlight: React.FC<StatHighlightProps> = ({ value, label, context }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cardProgress = spring({ frame, fps, config: SPRING_SMOOTH });
  const labelProgress = spring({ frame: frame - 8, fps, config: SPRING_SMOOTH });
  const parsed = parseStatValue(value);

  const animatedNumber =
    parsed.number !== null
      ? interpolate(frame, [0, 36], [0, parsed.number], {
          easing: Easing.out(Easing.cubic),
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : null;

  const trimmedSuffix = parsed.suffix.trim();
  const hasLeadingSpaceSuffix = parsed.suffix.startsWith(" ");

  return (
    <div
      style={{
        width: "100%",
        backgroundColor: COLORS.surface,
        border: `1.5px solid ${COLORS.border}`,
        borderRadius: RADIUS.card,
        padding: "64px 56px",
        boxSizing: "border-box",
        opacity: cardProgress,
        transform: `translateY(${interpolate(cardProgress, [0, 1], [36, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })}px)`,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 28,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          flexWrap: "wrap",
          columnGap: hasLeadingSpaceSuffix ? 20 : 4,
          rowGap: 4,
          width: "100%",
        }}
      >
        {parsed.number !== null && animatedNumber !== null ? (
          <>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: TYPE.statValue,
                fontWeight: 700,
                lineHeight: 0.95,
                letterSpacing: -6,
                color: COLORS.accent,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {parsed.prefix}
              {formatStat(animatedNumber, parsed.decimals, parsed.decimalSep)}
            </span>
            {trimmedSuffix ? (
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: TYPE.statSuffix,
                  fontWeight: 500,
                  color: COLORS.textMuted,
                  lineHeight: 1.05,
                }}
              >
                {trimmedSuffix}
              </span>
            ) : null}
          </>
        ) : (
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: TYPE.headline,
              fontWeight: 700,
              color: COLORS.accent,
              lineHeight: 1.05,
            }}
          >
            {value}
          </span>
        )}
      </div>

      <div
        style={{
          width: 96,
          height: 4,
          backgroundColor: COLORS.accent,
          borderRadius: RADIUS.pill,
          opacity: 0.85,
        }}
      />

      <div
        style={{
          opacity: labelProgress,
          transform: `translateY(${interpolate(labelProgress, [0, 1], [24, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })}px)`,
          fontFamily: FONTS.sans,
          fontSize: TYPE.statLabel,
          fontWeight: 700,
          lineHeight: 1.22,
          color: COLORS.textPrimary,
        }}
      >
        {label}
      </div>

      {context ? (
        <div
          style={{
            opacity: labelProgress,
            fontFamily: FONTS.mono,
            fontSize: TYPE.statContext,
            fontWeight: 500,
            color: COLORS.textMuted,
            letterSpacing: 0.5,
          }}
        >
          {context}
        </div>
      ) : null}
    </div>
  );
};
