import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, RADIUS, SPRING_SMOOTH, TYPE } from "../tokens";

export type RevGaugeProps = {
  value: number;
  max: number;
  min?: number;
  unit: string;
  label: string;
  subtext?: string;
  redlineStart?: number;
  decimals?: number;
};

const CX = 410;
const CY = 390;
const RADIUS_ARC = 310;
const TOTAL_TICKS = 24;
const ARC_LENGTH = Math.PI * RADIUS_ARC;
const ARC_PATH = `M ${CX - RADIUS_ARC} ${CY} A ${RADIUS_ARC} ${RADIUS_ARC} 0 0 1 ${CX + RADIUS_ARC} ${CY}`;

export const RevGauge: React.FC<RevGaugeProps> = ({
  value,
  max,
  min = 0,
  unit,
  label,
  subtext,
  redlineStart,
  decimals = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cardProgress = spring({ frame, fps, config: SPRING_SMOOTH });
  const wipeProgress = spring({ frame: frame - 2, fps, config: { damping: 200 } });
  const sweepProgress = spring({
    frame: frame - 4,
    fps,
    config: { damping: 24, stiffness: 100 },
  });

  const safeSpan = Math.max(1e-6, max - min);
  const clampedValue = Math.min(max, Math.max(min, value));
  const targetRatio = (clampedValue - min) / safeSpan;
  const animatedRatio = Math.max(
    0,
    Math.min(1, interpolate(sweepProgress, [0, 1], [0, targetRatio], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    })),
  );
  const animatedValue = interpolate(sweepProgress, [0, 1], [min, clampedValue], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const dashOffset = ARC_LENGTH * (1 - animatedRatio);

  const effectiveRedline = redlineStart ?? min + safeSpan * 0.8;

  const formattedValue =
    decimals > 0
      ? animatedValue.toFixed(decimals)
      : Math.round(animatedValue).toLocaleString("en-US");

  const ticks = Array.from({ length: TOTAL_TICKS + 1 }, (_, i) => {
    const t = i / TOTAL_TICKS;
    const angleRad = Math.PI - t * Math.PI;
    const tickVal = min + t * safeSpan;
    const isMajor = i % 4 === 0;
    const isRedline = tickVal >= effectiveRedline;
    const outerR = RADIUS_ARC - 26;
    const innerR = outerR - (isMajor ? 28 : 14);

    return {
      key: i,
      x1: CX + outerR * Math.cos(angleRad),
      y1: CY - outerR * Math.sin(angleRad),
      x2: CX + innerR * Math.cos(angleRad),
      y2: CY - innerR * Math.sin(angleRad),
      stroke: isRedline ? COLORS.accentPrimary : COLORS.textSecondary,
      strokeWidth: isMajor ? 5 : 2.5,
      opacity: isRedline ? 0.95 : isMajor ? 0.75 : 0.4,
    };
  });

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        backgroundColor: COLORS.surface,
        border: `1.5px solid ${COLORS.border}`,
        borderRadius: RADIUS.card,
        padding: "56px 44px 52px",
        boxSizing: "border-box",
        overflow: "hidden",
        opacity: cardProgress,
        transform: `translateY(${interpolate(cardProgress, [0, 1], [34, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })}px)`,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 20,
      }}
    >
      {/* Top animated accent wipe */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          height: 4,
          width: `${interpolate(wipeProgress, [0, 1], [0, 100], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })}%`,
          backgroundColor: COLORS.accentPrimary,
        }}
      />

      <div style={{ width: "100%", maxWidth: 820, position: "relative" }}>
        <svg viewBox="0 0 820 450" style={{ width: "100%", height: "auto", display: "block" }}>
          {/* Background track arc */}
          <path
            d={ARC_PATH}
            fill="none"
            stroke={COLORS.surfaceElevated}
            strokeWidth={26}
            strokeLinecap="round"
          />

          {/* Subtle glow behind progress arc */}
          <path
            d={ARC_PATH}
            fill="none"
            stroke={COLORS.accentPrimary}
            strokeWidth={42}
            strokeLinecap="round"
            strokeDasharray={ARC_LENGTH}
            strokeDashoffset={dashOffset}
            opacity={0.18}
          />

          {/* Active progress arc */}
          <path
            d={ARC_PATH}
            fill="none"
            stroke={COLORS.accentPrimary}
            strokeWidth={26}
            strokeLinecap="round"
            strokeDasharray={ARC_LENGTH}
            strokeDashoffset={dashOffset}
          />

          {/* Tick marks */}
          {ticks.map((tick) => (
            <line
              key={tick.key}
              x1={tick.x1}
              y1={tick.y1}
              x2={tick.x2}
              y2={tick.y2}
              stroke={tick.stroke}
              strokeWidth={tick.strokeWidth}
              strokeLinecap="round"
              opacity={tick.opacity}
            />
          ))}
        </svg>

        {/* Centered numeric readout */}
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 34,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 8,
          }}
        >
          <div
            style={{
              fontFamily: FONTS.mono,
              fontSize: formattedValue.length >= 6 ? 112 : 136,
              fontWeight: 700,
              lineHeight: 0.95,
              letterSpacing: -4,
              color: COLORS.textPrimary,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {formattedValue}
          </div>
          <div
            style={{
              fontFamily: FONTS.mono,
              fontSize: 32,
              fontWeight: 700,
              letterSpacing: 4,
              textTransform: "uppercase",
              color: COLORS.accentAmber,
            }}
          >
            {unit}
          </div>
        </div>
      </div>

      <div
        style={{
          fontFamily: FONTS.sans,
          fontSize: TYPE.statLabel,
          fontWeight: 800,
          color: COLORS.textPrimary,
          textAlign: "center",
          lineHeight: 1.15,
        }}
      >
        {label}
      </div>

      {subtext ? (
        <div
          style={{
            fontFamily: FONTS.mono,
            fontSize: TYPE.statContext,
            fontWeight: 500,
            color: COLORS.textSecondary,
            textAlign: "center",
            letterSpacing: 0.5,
          }}
        >
          {subtext}
        </div>
      ) : null}
    </div>
  );
};
