import React from "react";
import { AbsoluteFill, Html5Audio, Sequence, staticFile } from "remotion";
import type { Timeline } from "../schema/timeline";
import { KineticCaption } from "./components/KineticCaption";
import { ProgressBar } from "./components/ProgressBar";
import { SafeZoneGuide } from "./components/SafeZoneGuide";
import { SegmentVisual } from "./components/SegmentVisual";
import { COLORS, FONTS } from "./tokens";

export type ShortVideoProps = {
  timelineSrc: string;
  timeline: Timeline | null;
  showSafeZone: boolean | null;
};

export const ShortVideo: React.FC<ShortVideoProps> = ({ timeline, showSafeZone }) => {
  if (!timeline) {
    return (
      <AbsoluteFill
        style={{
          backgroundColor: COLORS.background,
          color: COLORS.textMuted,
          fontFamily: FONTS.mono,
          fontSize: 32,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 80,
          textAlign: "center",
        }}
      >
        timeline.json belum dimuat — jalankan npm run tts
      </AbsoluteFill>
    );
  }

  const showGuide = (showSafeZone ?? timeline.showSafeZone) === true;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.background,
        backgroundImage:
          "radial-gradient(circle at 50% 24%, rgba(229, 184, 105, 0.06) 0%, rgba(13, 15, 18, 0) 62%)",
      }}
    >
      {timeline.segments.map((segment) => (
        <Sequence
          key={segment.id}
          from={segment.startFrame}
          durationInFrames={segment.durationInFrames}
          name={`${segment.id} · ${segment.visualType}`}
        >
          <Html5Audio src={staticFile(segment.audioPath)} />
          <SegmentVisual segment={segment} />
          <KineticCaption captions={segment.captions} />
        </Sequence>
      ))}

      <ProgressBar />
      {showGuide ? <SafeZoneGuide /> : null}
    </AbsoluteFill>
  );
};
