import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, RADIUS, SPRING_SMOOTH, TYPE } from "../tokens";

export type SpecCompareMetric = {
  label: string;
  leftValue: number;
  rightValue: number;
  leftDisplay?: string;
  rightDisplay?: string;
};

export type SpecCompareProps = {
  heading?: string;
  leftLabel: string;
  rightLabel: string;
  metrics: SpecCompareMetric[];
  footnote?: string;
};

export const SpecCompare: React.FC<SpecCompareProps> = ({
  heading,
  leftLabel,
  rightLabel,
  metrics,
  footnote,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerProgress = spring({ frame, fps, config: SPRING_SMOOTH });
  const wipeProgress = spring({ frame: frame - 3, fps, config: SPRING_SMOOTH });
  const visibleMetrics = metrics.slice(0, 4);

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        flexDirection: "column",
        gap: 26,
      }}
    >
      {heading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div
            style={{
              opacity: headerProgress,
              transform: `translateY(${interpolate(headerProgress, [0, 1], [20, 0], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
              })}px)`,
              fontFamily: FONTS.mono,
              fontSize: TYPE.kicker + 2,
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
              width: interpolate(wipeProgress, [0, 1], [0, 128], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
              }),
              backgroundColor: COLORS.accentPrimary,
              borderRadius: RADIUS.pill,
            }}
          />
        </div>
      ) : null}

      {/* Legend */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 24,
          padding: "0 4px",
          opacity: headerProgress,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div
            style={{
              width: 14,
              height: 14,
              borderRadius: RADIUS.pill,
              backgroundColor: COLORS.accentPrimary,
            }}
          />
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: 28,
              fontWeight: 700,
              color: COLORS.textPrimary,
              letterSpacing: 1,
            }}
          >
            {leftLabel}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div
            style={{
              width: 14,
              height: 14,
              borderRadius: RADIUS.pill,
              backgroundColor: COLORS.accentSecondary,
            }}
          />
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: 28,
              fontWeight: 700,
              color: COLORS.textPrimary,
              letterSpacing: 1,
            }}
          >
            {rightLabel}
          </span>
        </div>
      </div>

      {/* Metric comparison rows */}
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        {visibleMetrics.map((metric, idx) => {
          const delay = 6 + idx * 7;
          const rowProgress = spring({ frame: frame - delay, fps, config: SPRING_SMOOTH });
          const barProgress = spring({
            frame: frame - (delay + 4),
            fps,
            config: { damping: 24, stiffness: 120 },
          });

          const leftPct = Math.min(
            100,
            Math.max(
              0,
              interpolate(barProgress, [0, 1], [0, metric.leftValue], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
              }),
            ),
          );
          const rightPct = Math.min(
            100,
            Math.max(
              0,
              interpolate(barProgress, [0, 1], [0, metric.rightValue], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
              }),
            ),
          );

          return (
            <div
              key={`${metric.label}-${idx}`}
              style={{
                backgroundColor: COLORS.surface,
                border: `1.5px solid ${COLORS.border}`,
                borderRadius: 20,
                padding: "26px 32px",
                boxSizing: "border-box",
                opacity: rowProgress,
                transform: `translateY(${interpolate(rowProgress, [0, 1], [24, 0], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                })}px)`,
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "baseline",
                  gap: 16,
                }}
              >
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 26,
                    fontWeight: 700,
                    color: COLORS.accentPrimary,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {metric.leftDisplay ?? `${metric.leftValue}`}
                </span>
                <span
                  style={{
                    fontFamily: FONTS.sans,
                    fontSize: 32,
                    fontWeight: 700,
                    color: COLORS.textPrimary,
                    textAlign: "center",
                  }}
                >
                  {metric.label}
                </span>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 26,
                    fontWeight: 700,
                    color: COLORS.accentSecondary,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {metric.rightDisplay ?? `${metric.rightValue}`}
                </span>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div
                  style={{
                    width: "100%",
                    height: 16,
                    backgroundColor: COLORS.surfaceElevated,
                    borderRadius: RADIUS.pill,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${leftPct}%`,
                      height: "100%",
                      backgroundColor: COLORS.accentPrimary,
                      borderRadius: RADIUS.pill,
                    }}
                  />
                </div>

                <div
                  style={{
                    width: "100%",
                    height: 16,
                    backgroundColor: COLORS.surfaceElevated,
                    borderRadius: RADIUS.pill,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${rightPct}%`,
                      height: "100%",
                      backgroundColor: COLORS.accentSecondary,
                      borderRadius: RADIUS.pill,
                    }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {footnote ? (
        <div
          style={{
            opacity: headerProgress,
            fontFamily: FONTS.mono,
            fontSize: 26,
            fontWeight: 500,
            color: COLORS.textSecondary,
            letterSpacing: 0.4,
          }}
        >
          {footnote}
        </div>
      ) : null}
    </div>
  );
};
