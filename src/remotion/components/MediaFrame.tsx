import React from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { ResolvedMedia } from "../../schema/timeline";
import { isVideoMediaPath, toActiveRunMediaPath } from "../lib/media-path";
import { COLORS, FONTS, RADIUS, SAFE_ZONE, SPRING_SMOOTH, TYPE, VISUAL_AREA } from "../tokens";
import { StockVideoLayer } from "./StockVideoLayer";

export type MediaFrameProps = {
  file?: string;
  src?: string;
  mediaQuery?: string;
  mediaUrl?: string;
  pexelsQuery?: string;
  tag?: string;
  headline: string;
  caption?: string;
  kenBurns?: "zoom_in" | "zoom_out" | "pan_left" | "pan_right";
  resolvedMedia?: ResolvedMedia;
  segmentDurationInFrames: number;
  mediaAvailable: boolean;
};

export const MediaFrame: React.FC<MediaFrameProps> = ({
  file,
  src,
  mediaQuery,
  pexelsQuery,
  tag,
  headline,
  caption,
  kenBurns = "zoom_in",
  resolvedMedia,
  segmentDurationInFrames,
  mediaAvailable,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const maxFrame = Math.max(1, segmentDurationInFrames - 1);
  const entrance = spring({ frame, fps, config: SPRING_SMOOTH });
  const wipe = spring({ frame: frame - 4, fps, config: SPRING_SMOOTH });

  const activePath = resolvedMedia?.src ?? file ?? src;
  const activeStaticPath = activePath ? toActiveRunMediaPath(activePath) : null;
  const isVideo =
    activePath !== undefined &&
    (resolvedMedia?.mediaType === "video" || isVideoMediaPath(activePath));
  const fallbackLabel = mediaQuery ?? pexelsQuery ?? file ?? src ?? "NO MEDIA";

  let imgScale = 1;
  let imgTranslateX = 0;

  switch (kenBurns) {
    case "zoom_in":
      imgScale = interpolate(frame, [0, maxFrame], [1.0, 1.12], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      break;
    case "zoom_out":
      imgScale = interpolate(frame, [0, maxFrame], [1.14, 1.02], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      break;
    case "pan_left":
      imgScale = 1.12;
      imgTranslateX = interpolate(frame, [0, maxFrame], [24, -24], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      break;
    case "pan_right":
      imgScale = 1.12;
      imgTranslateX = interpolate(frame, [0, maxFrame], [-24, 24], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      break;
  }

  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: COLORS.background }}>
      {activeStaticPath && mediaAvailable ? (
        isVideo ? (
          <StockVideoLayer
            staticPath={activeStaticPath}
            clipDurationSec={resolvedMedia?.clipDurationSec}
            segmentDurationInFrames={segmentDurationInFrames}
            zoomFrom={1.04}
            zoomTo={1.12}
          />
        ) : (
          <AbsoluteFill
            style={{
              transform: `scale(${imgScale}) translateX(${imgTranslateX}px)`,
              transformOrigin: "center center",
            }}
          >
            <Img
              src={staticFile(activeStaticPath)}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }}
            />
          </AbsoluteFill>
        )
      ) : (
        <AbsoluteFill
          style={{
            backgroundColor: COLORS.surface,
            backgroundImage:
              "repeating-linear-gradient(135deg, rgba(255, 77, 46, 0.05) 0px, rgba(255, 77, 46, 0.05) 2px, transparent 2px, transparent 28px), " +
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
              backgroundColor: "rgba(9, 10, 13, 0.72)",
              borderRadius: RADIUS.card,
              padding: "36px 48px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 12,
              marginBottom: 240,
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
              TELEMETRY FEED // STANDBY
            </span>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 22,
                color: COLORS.textSecondary,
              }}
            >
              {fallbackLabel}
            </span>
          </div>
        </AbsoluteFill>
      )}

      {/* Dark top & bottom editorial gradient overlay for crisp legibility */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(to bottom, rgba(9, 10, 13, 0.82) 0%, rgba(9, 10, 13, 0.24) 36%, rgba(9, 10, 13, 0.42) 60%, rgba(9, 10, 13, 0.94) 100%)",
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
          bottom: VISUAL_AREA.bottom + 18,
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
            textShadow: "0 6px 24px rgba(0, 0, 0, 0.78)",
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
              textShadow: "0 2px 12px rgba(0, 0, 0, 0.85)",
            }}
          >
            {caption}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
