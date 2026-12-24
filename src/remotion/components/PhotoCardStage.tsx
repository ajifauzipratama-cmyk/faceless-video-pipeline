import React from "react";
import {
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { CardPill, VideoTheme } from "../../schema/manifest";
import { FONTS, LAYOUT, RADIUS, SAFE_ZONE } from "../tokens";

export type PhotoCardStageProps = {
  imageSrc: string;
  cardPills?: CardPill[];
  theme: VideoTheme;
  segmentDurationInFrames: number;
};

const PILL_TONE_STYLES: Record<
  CardPill["tone"],
  { backgroundColor: string; color: string; borderColor: string }
> = {
  hot: {
    backgroundColor: "#FFF7ED",
    color: "#C2410C",
    borderColor: "rgba(194, 65, 12, 0.2)",
  },
  cool: {
    backgroundColor: "#EFF6FF",
    color: "#1D4ED8",
    borderColor: "rgba(29, 78, 216, 0.2)",
  },
  neutral: {
    backgroundColor: "rgba(255, 255, 255, 0.92)",
    color: "#0F172A",
    borderColor: "rgba(15, 23, 42, 0.12)",
  },
};

export const PhotoCardStage: React.FC<PhotoCardStageProps> = ({
  imageSrc,
  cardPills,
  theme,
  segmentDurationInFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const maxFrame = Math.max(1, segmentDurationInFrames - 1);
  const isBright = theme === "bright_explainer";

  const enter = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 170 },
  });

  const exitStart = Math.max(0, segmentDurationInFrames - 6);
  const exitProgress =
    segmentDurationInFrames > 10
      ? interpolate(frame, [exitStart, maxFrame], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 0;

  const cardScale =
    interpolate(enter, [0, 1], [0.9, 1.0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }) *
    interpolate(exitProgress, [0, 1], [1.0, 0.97], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });

  const cardTranslateY = interpolate(enter, [0, 1], [28, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const cardOpacity =
    interpolate(enter, [0, 1], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }) *
    interpolate(exitProgress, [0, 1], [1.0, 0.85], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });

  const kenBurnsScale = interpolate(frame, [0, maxFrame], [1.0, 1.06], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const kenBurnsX = interpolate(frame, [0, maxFrame], [-8, 8], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const kenBurnsY = interpolate(frame, [0, maxFrame], [4, -4], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const visiblePills = (cardPills ?? []).slice(0, 2);

  return (
    <div
      style={{
        position: "absolute",
        top: SAFE_ZONE.top + 116,
        bottom: SAFE_ZONE.bottom + LAYOUT.captionAreaHeight + 114,
        left: SAFE_ZONE.left,
        right: SAFE_ZONE.right,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          width: 880,
          aspectRatio: "6 / 5",
          borderRadius: 34,
          overflow: "hidden",
          position: "relative",
          boxSizing: "border-box",
          backgroundColor: isBright ? "#FFFFFF" : "#12151B",
          border: isBright
            ? "8px solid #FFFFFF"
            : "3px solid rgba(148, 163, 184, 0.35)",
          boxShadow: isBright
            ? "0 28px 60px rgba(15, 23, 42, 0.22), 0 10px 22px rgba(15, 23, 42, 0.12)"
            : "0 28px 60px rgba(0, 0, 0, 0.55), 0 10px 24px rgba(0, 0, 0, 0.35)",
          opacity: cardOpacity,
          transform: `translateY(${cardTranslateY}px) scale(${cardScale})`,
        }}
      >
        <Img
          src={staticFile(imageSrc)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            display: "block",
            transform: `scale(${kenBurnsScale}) translate(${kenBurnsX}px, ${kenBurnsY}px)`,
            transformOrigin: "center center",
          }}
        />

        {visiblePills.map((pill, idx) => {
          const toneStyle = PILL_TONE_STYLES[pill.tone ?? "neutral"];
          const pillPop = spring({
            frame: Math.max(0, frame - (idx === 0 ? 6 : 11)),
            fps,
            config: { damping: 16, stiffness: 210 },
          });
          const positionStyle: React.CSSProperties =
            idx === 0 ? { top: 22, left: 22 } : { bottom: 22, right: 22 };

          return (
            <div
              key={`${pill.label}-${idx}`}
              style={{
                position: "absolute",
                ...positionStyle,
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 20px",
                borderRadius: RADIUS.pill,
                backgroundColor: toneStyle.backgroundColor,
                border: `1.5px solid ${toneStyle.borderColor}`,
                boxShadow: "0 8px 20px rgba(15, 23, 42, 0.16)",
                opacity: pillPop,
                transform: `scale(${interpolate(pillPop, [0, 1], [0.85, 1], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                })})`,
              }}
            >
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 22,
                  fontWeight: 700,
                  letterSpacing: 1.8,
                  color: toneStyle.color,
                  textTransform: "uppercase",
                  lineHeight: 1,
                }}
              >
                {pill.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
