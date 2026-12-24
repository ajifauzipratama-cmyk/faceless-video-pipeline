import React, { useMemo } from "react";
import type { Caption } from "@remotion/captions";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { CaptionStyle } from "../../schema/manifest";
import { paginateCaptions } from "../lib/caption-pages";
import { COLORS, FONTS, LAYOUT, SAFE_ZONE, SPRING_SMOOTH, TYPE } from "../tokens";

export type KineticCaptionProps = {
  captions: Caption[];
  captionStyle?: CaptionStyle;
};

export const KineticCaption: React.FC<KineticCaptionProps> = ({
  captions,
  captionStyle = "pill_dark",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pages = useMemo(
    () => paginateCaptions(captions, { maxWords: 4, pauseThresholdMs: 300 }),
    [captions],
  );

  if (pages.length === 0) {
    return null;
  }

  const currentMs = (frame / fps) * 1000;

  let activePage = pages[0];
  for (const page of pages) {
    if (currentMs >= page.startMs && currentMs < page.endMs) {
      activePage = page;
      break;
    }
  }

  let activeCaptionIndex = -1;
  for (let i = 0; i < activePage.captions.length; i += 1) {
    if (activePage.captions[i].startMs <= currentMs) {
      activeCaptionIndex = i;
    }
  }

  const pageStartFrame = Math.floor((activePage.startMs / 1000) * fps);
  const entrance = spring({
    frame: Math.max(0, frame - pageStartFrame),
    fps,
    config: SPRING_SMOOTH,
  });

  if (captionStyle === "outline_yellow") {
    return (
      <div
        style={{
          position: "absolute",
          left: SAFE_ZONE.left,
          right: SAFE_ZONE.right,
          bottom: SAFE_ZONE.bottom,
          height: LAYOUT.captionAreaHeight,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            alignItems: "baseline",
            columnGap: 34,
            rowGap: 12,
            textAlign: "center",
            maxWidth: "100%",
            opacity: interpolate(entrance, [0, 1], [0.75, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            }),
            transform: `scale(${interpolate(entrance, [0, 1], [0.96, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })})`,
          }}
        >
          {activePage.captions.map((caption, idx) => {
            const isActive = idx === activeCaptionIndex;
            const wordStartFrame = Math.floor((caption.startMs / 1000) * fps);
            const pop = isActive
              ? spring({
                  frame: Math.max(0, frame - wordStartFrame),
                  fps,
                  config: { damping: 14, stiffness: 260, mass: 0.5 },
                })
              : 0;
            const wordScale = interpolate(pop, [0, 1], [1.0, 1.07], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });

            return (
              <span
                key={`${caption.startMs}-${idx}`}
                style={{
                  display: "inline-block",
                  fontFamily: FONTS.sans,
                  fontSize: 68,
                  fontWeight: 800,
                  lineHeight: 1.15,
                  letterSpacing: -0.5,
                  textTransform: "uppercase",
                  color: isActive ? "#FACC15" : "#FFFFFF",
                  WebkitTextStroke: "9px #090A0D",
                  paintOrder: "stroke fill",
                  transform: `scale(${wordScale})`,
                  transformOrigin: "center bottom",
                  textShadow: "0 6px 0 #090A0D, 0 10px 22px rgba(15, 23, 42, 0.45)",
                }}
              >
                {caption.text.trim()}
              </span>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        position: "absolute",
        left: SAFE_ZONE.left,
        right: SAFE_ZONE.right,
        bottom: SAFE_ZONE.bottom,
        height: LAYOUT.captionAreaHeight,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "baseline",
          columnGap: 28,
          rowGap: 10,
          textAlign: "center",
          backgroundColor: "rgba(9, 10, 13, 0.62)",
          border: "1px solid rgba(38, 44, 56, 0.72)",
          borderRadius: 20,
          padding: "16px 28px",
          maxWidth: "100%",
          boxSizing: "border-box",
          opacity: interpolate(entrance, [0, 1], [0.7, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
          transform: `scale(${interpolate(entrance, [0, 1], [0.97, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })})`,
        }}
      >
        {activePage.captions.map((caption, idx) => {
          const isActive = idx === activeCaptionIndex;
          const wordStartFrame = Math.floor((caption.startMs / 1000) * fps);
          const pop = isActive
            ? spring({
                frame: Math.max(0, frame - wordStartFrame),
                fps,
                config: { damping: 14, stiffness: 260, mass: 0.5 },
              })
            : 0;
          const wordScale = interpolate(pop, [0, 1], [1.0, 1.06], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });

          return (
            <span
              key={`${caption.startMs}-${idx}`}
              style={{
                display: "inline-block",
                fontFamily: FONTS.sans,
                fontSize: TYPE.caption,
                fontWeight: 800,
                lineHeight: 1.18,
                letterSpacing: -1.4,
                color: isActive ? COLORS.accentPrimary : COLORS.textPrimary,
                transform: `scale(${wordScale})`,
                transformOrigin: "center bottom",
                textShadow: isActive
                  ? "0 4px 20px rgba(255, 77, 46, 0.32), 0 3px 12px rgba(0, 0, 0, 0.85)"
                  : "0 4px 16px rgba(0, 0, 0, 0.9)",
              }}
            >
              {caption.text.trim()}
            </span>
          );
        })}
      </div>
    </div>
  );
};
