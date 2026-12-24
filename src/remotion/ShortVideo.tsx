import React, { useMemo } from "react";
import { AbsoluteFill, Html5Audio, Sequence, staticFile } from "remotion";
import { springTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import type { Timeline } from "../schema/timeline";
import { KineticCaption } from "./components/KineticCaption";
import { ProgressBar } from "./components/ProgressBar";
import { SafeZoneGuide } from "./components/SafeZoneGuide";
import { SegmentVisual } from "./components/SegmentVisual";
import { StockVideoLayer } from "./components/StockVideoLayer";
import { TelemetryBackdrop } from "./components/TelemetryBackdrop";
import { toActiveRunMediaPath } from "./lib/media-path";
import { computeSegmentPlacements } from "./lib/transition-plan";
import { COLORS, FONTS, SPRING_SMOOTH } from "./tokens";

export type ShortVideoProps = {
  timelineSrc: string;
  timeline: Timeline | null;
  showSafeZone: boolean | null;
  mediaAvailability?: Record<string, boolean>;
};

function getTransitionPresentation(index: number) {
  const mod = index % 3;
  if (mod === 1) {
    return slide({ direction: "from-right" });
  }
  if (mod === 2) {
    return slide({ direction: "from-bottom" });
  }
  return fade();
}

export const ShortVideo: React.FC<ShortVideoProps> = ({
  timeline,
  showSafeZone,
  mediaAvailability = {},
}) => {
  const plan = useMemo(
    () => (timeline ? computeSegmentPlacements(timeline.segments) : null),
    [timeline],
  );

  if (!timeline || !plan) {
    return (
      <AbsoluteFill
        style={{
          backgroundColor: COLORS.background,
          color: COLORS.textSecondary,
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
    <AbsoluteFill style={{ backgroundColor: COLORS.background }}>
      <TelemetryBackdrop />

      {/* Visual scenes, optional moving backgrounds, & captions with TransitionSeries */}
      <TransitionSeries>
        {timeline.segments.map((segment, idx) => {
          const placement = plan.placements[idx];
          const fgPath =
            segment.visualType === "media_frame"
              ? (segment.resolvedMedia?.src ?? segment.props.file ?? segment.props.src)
              : undefined;
          const fgAvailable = fgPath
            ? Boolean(mediaAvailability[toActiveRunMediaPath(fgPath)])
            : false;

          const bgStaticPath =
            segment.visualType !== "media_frame" && segment.resolvedBgMedia?.src
              ? toActiveRunMediaPath(segment.resolvedBgMedia.src)
              : null;
          const bgAvailable =
            bgStaticPath !== null &&
            segment.resolvedBgMedia?.mediaType === "video" &&
            Boolean(mediaAvailability[bgStaticPath]);
          const bgOpacity = segment.bgOpacity ?? 0.35;

          return (
            <React.Fragment key={segment.id}>
              {idx > 0 && placement.transitionInFrames > 0 ? (
                <TransitionSeries.Transition
                  presentation={getTransitionPresentation(idx)}
                  timing={springTiming({
                    config: SPRING_SMOOTH,
                    durationInFrames: placement.transitionInFrames,
                  })}
                />
              ) : null}
              <TransitionSeries.Sequence
                durationInFrames={placement.durationInFrames}
                name={`${segment.id} · ${segment.visualType}`}
              >
                <AbsoluteFill>
                  {bgAvailable && bgStaticPath ? (
                    <>
                      <AbsoluteFill style={{ opacity: bgOpacity, overflow: "hidden" }}>
                        <StockVideoLayer
                          staticPath={bgStaticPath}
                          clipDurationSec={segment.resolvedBgMedia?.clipDurationSec}
                          segmentDurationInFrames={placement.durationInFrames}
                          zoomFrom={1.02}
                          zoomTo={1.08}
                          filter="brightness(0.6) contrast(1.08)"
                        />
                      </AbsoluteFill>
                      <AbsoluteFill
                        style={{
                          backgroundImage:
                            "radial-gradient(circle at 50% 45%, rgba(9, 10, 13, 0.12) 0%, rgba(9, 10, 13, 0.72) 85%)",
                          pointerEvents: "none",
                        }}
                      />
                    </>
                  ) : null}

                  <SegmentVisual segment={segment} mediaAvailable={fgAvailable} />
                  <KineticCaption captions={segment.captions} />
                </AbsoluteFill>
              </TransitionSeries.Sequence>
            </React.Fragment>
          );
        })}
      </TransitionSeries>

      {/* Audio locked to each segment's effective TransitionSeries start frame */}
      {timeline.segments.map((segment, idx) => {
        const placement = plan.placements[idx];
        return (
          <Sequence
            key={`audio-${segment.id}`}
            from={placement.effectiveStartFrame}
            durationInFrames={placement.durationInFrames}
            layout="none"
          >
            <Html5Audio src={staticFile(segment.audioPath)} />
          </Sequence>
        );
      })}

      <ProgressBar />
      {showGuide ? <SafeZoneGuide /> : null}
    </AbsoluteFill>
  );
};
