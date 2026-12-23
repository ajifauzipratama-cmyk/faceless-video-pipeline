import React from "react";
import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, RADIUS, SAFE_ZONE, SPRING_SMOOTH, TYPE, VISUAL_AREA } from "../tokens";

export type MediaFrameProps = {
  src: string;
  tag?: string;
  headline: string;
  caption?: string;
  kenBurns?: "zoom_in" | "zoom_out" | "pan_left" | "pan_right";
  segmentDurationInFrames: number;
  mediaAvailable: boolean;
};

export const MediaFrame: React.FC<MediaFrameProps> = ({
  src,
  tag,
  headline,
  caption,
  kenBurns = "zoom_in",
  segmentDurationInFrames,
  mediaAvailable,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const maxFrame = Math.max(1, segmentDurationInFrames - 1);
  const entrance = spring({ frame, fps, config: SPRING_SMOOTH });
  const wipe = spring({ frame: frame - 4, fps, config: SPRING_SMOOTH });

  let scale = 1;
  let translateX = 0;

  switch (kenBurns) {
    case "zoom_in":
      scale = interpolate(frame, [0, maxFrame], [1.0, 1.12], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      break;
    case "zoom_out":
      scale = interpolate(frame, [0, maxFrame], [1.14, 1.02], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      break;
    case "pan_left":
      scale = 1.12;
      translateX = interpolate(frame, [0, maxFrame], [24, -24], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      break;
    case "pan_right":
      scale = 1.12;
      translateX = interpolate(frame, [0, maxFrame], [-24, 24], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      break;
  }

  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: COLORS.background }}>
      {mediaAvailable ? (
        <AbsoluteFill
          style={{
            transform: `scale(${scale}) translateX(${translateX}px)`,
            transformOrigin: "center center",
          }}
        >
          <Img
            src={staticFile(`active-run/media/${src}`)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        </AbsoluteFill>
      ) : (
        <AbsoluteFill
          style={{
            backgroundColor: COLORS.surface,
            backgroundImage:
              "repeating-linear-gradient(135deg, rgba(255, 77, 46, 0.04) 0px, rgba(255, 77, 46, 0.04) 2px, transparent 2px, transparent 28px), " +
              "linear-gradient(to right, rgba(244, 245, 247, 0.04) 1px, transparent 1px), " +
              "linear-gradient(to bottom, rgba(244, 245, 247, 0.04) 1px, transparent 1px)",
            backgroundSize: "auto, 80px 80px, 80px 80px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              border: `1.5px dashed ${COLORS.border}`,
              backgroundColor: "rgba(9, 10, 13, 0.65)",
              borderRadius: RADIUS.card,
              padding: "36px 48px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 12,
              marginBottom: 200,
            }}
          >
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 24,
                fontWeight: 700,
                letterSpacing: 3,
                color: COLORS.accentPrimary,
              }}
            >
              TELEMETRY FEED // OFFLINE
            </span>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 22,
                color: COLORS.textSecondary,
              }}
            >
              {src}
            </span>
          </div>
        </AbsoluteFill>
      )}

      {/* Dark editorial gradient overlay */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(to bottom, rgba(9, 10, 13, 0.72) 0%, rgba(9, 10, 13, 0.18) 38%, rgba(9, 10, 13, 0.45) 62%, rgba(9, 10, 13, 0.92) 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Top-left monospace tag pill inside safe zone */}
      {tag ? (
        <div
          style={{
            position: "absolute",
            top: SAFE_ZONE.top + 16,
            left: SAFE_ZONE.left,
            opacity: entrance,
            transform: `translateY(${interpolate(entrance, [0, 1], [16, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })}px)`,
            display: "flex",
            alignItems: "center",
            gap: 12,
            backgroundColor: "rgba(18, 21, 27, 0.88)",
            border: `1.5px solid ${COLORS.border}`,
            borderRadius: RADIUS.pill,
            padding: "12px 24px",
          }}
        >
          <div
            style={{
              width: 10,
              height: 10,
              borderRadius: RADIUS.pill,
              backgroundColor: COLORS.accentPrimary,
            }}
          />
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: TYPE.kicker,
              fontWeight: 700,
              letterSpacing: 2.5,
              textTransform: "uppercase",
              color: COLORS.textPrimary,
            }}
          >
            {tag}
          </span>
        </div>
      ) : null}

      {/* Bottom headline inside VISUAL_AREA above caption zone */}
      <div
        style={{
          position: "absolute",
          left: VISUAL_AREA.left,
          right: VISUAL_AREA.right,
          bottom: VISUAL_AREA.bottom + 12,
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: 18,
          opacity: entrance,
          transform: `translateY(${interpolate(entrance, [0, 1], [28, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })}px)`,
        }}
      >
        <div
          style={{
            height: 5,
            width: interpolate(wipe, [0, 1], [0, 128], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            }),
            backgroundColor: COLORS.accentPrimary,
            borderRadius: RADIUS.pill,
          }}
        />
        <div
          style={{
            fontFamily: FONTS.sans,
            fontSize: 76,
            fontWeight: 800,
            lineHeight: 1.08,
            letterSpacing: -2,
            color: COLORS.textPrimary,
            textShadow: "0 6px 24px rgba(0, 0, 0, 0.7)",
          }}
        >
          {headline}
        </div>
        {caption ? (
          <div
            style={{
              fontFamily: FONTS.mono,
              fontSize: 28,
              fontWeight: 500,
              color: COLORS.textSecondary,
              letterSpacing: 0.4,
              textShadow: "0 2px 12px rgba(0, 0, 0, 0.8)",
            }}
          >
            {caption}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
