import React, { useMemo } from "react";
import type { Caption } from "@remotion/captions";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { paginateCaptions } from "../lib/caption-pages";
import { COLORS, FONTS, LAYOUT, SAFE_ZONE, SPRING_SMOOTH, TYPE } from "../tokens";

export type KineticCaptionProps = {
  captions: Caption[];
};

export const KineticCaption: React.FC<KineticCaptionProps> = ({ captions }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pages = useMemo(
    () => paginateCaptions(captions, { target: 4, min: 3, max: 5 }),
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
          columnGap: 20,
          rowGap: 10,
          textAlign: "center",
          opacity: interpolate(entrance, [0, 1], [0.6, 1], {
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
          return (
            <span
              key={`${caption.startMs}-${idx}`}
              style={{
                fontFamily: FONTS.sans,
                fontSize: TYPE.caption,
                fontWeight: 800,
                lineHeight: 1.15,
                letterSpacing: -1.5,
                color: isActive ? COLORS.accent : COLORS.textPrimary,
                textShadow: "0 4px 20px rgba(0, 0, 0, 0.75)",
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
