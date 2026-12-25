import React, { useMemo } from "react";
import { AbsoluteFill, Html5Audio, Sequence, staticFile } from "remotion";
import { springTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import { resolveCaptionStyle } from "../schema/manifest";
import type { Timeline } from "../schema/timeline";
import { KineticCaption } from "./components/KineticCaption";
import { ProgressBar } from "./components/ProgressBar";
import { SafeZoneGuide } from "./components/SafeZoneGuide";
import { SegmentVisual } from "./components/SegmentVisual";
import { StockVideoLayer } from "./components/StockVideoLayer";
import { TelemetryBackdrop } from "./components/TelemetryBackdrop";
import { toActiveRunMediaPath } from "./lib/media-path";
import { computeSegmentPlacements, getThemeTransitionFrames } from "./lib/transition-plan";
import { COLORS, FONTS, SPRING_SMOOTH } from "./tokens";

export type ShortVideoProps = {
  timelineSrc: string;
  timeline: Timeline | null;
  showSafeZone: boolean | null;
  mediaAvailability?: Record<string, boolean>;
  previewCameraAngle?: "front" | "three_quarter" | null;
};

function getDarkTransitionPresentation(index: number) {
  const mod = index % 3;
  if (mod === 1) {
    return slide({ direction: "from-right" });
  }
  if (mod === 2) {
    return slide({ direction: "from-bottom" });
  }
  return fade();
}

function getBrightTransitionPresentation(index: number) {
  return index % 2 === 1 ? fade() : slide({ direction: "from-right" });
}

export const ShortVideo: React.FC<ShortVideoProps> = ({
  timeline,
  showSafeZone,
  mediaAvailability = {},
  previewCameraAngle = null,
}) => {
  const theme = timeline?.theme ?? "dark_telemetry";
  const isBright = theme === "bright_explainer";
  const captionStyle = resolveCaptionStyle(theme, timeline?.captionStyle);
  const transitionFrames = getThemeTransitionFrames(theme);

  const plan = useMemo(
    () => (timeline ? computeSegmentPlacements(timeline.segments, transitionFrames) : null),
    [timeline, transitionFrames],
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
    <AbsoluteFill
      style={
        isBright
          ? {
              backgroundImage: "linear-gradient(180deg, #DCEEFF 0%, #EEF6FF 58%, #F7FAFC 100%)",
            }
          : {
              backgroundColor: COLORS.background,
            }
      }
    >
      {!isBright ? <TelemetryBackdrop /> : null}

      {/* Visual scenes, optional moving backgrounds, & captions with TransitionSeries */}
      <TransitionSeries>
        {timeline.segments.map((segment, idx) => {
          const placement = plan.placements[idx];
          const fgPath =
            segment.visualType === "media_frame"
              ? (segment.resolvedMedia?.src ?? segment.props.file ?? segment.props.src)
              : segment.visualType === "scene_3d" && segment.props.preset === "glb_model"
                ? segment.props.modelFile
                : undefined;
          const fgAvailable = fgPath
            ? Boolean(mediaAvailability[toActiveRunMediaPath(fgPath)])
            : false;
          const photoStaticPath = segment.imageSrc
            ? toActiveRunMediaPath(segment.imageSrc)
            : undefined;
          const photoAvailable = photoStaticPath
            ? Boolean(mediaAvailability[photoStaticPath])
            : false;

          const bgStaticPath =
            !isBright &&
            segment.visualType !== "media_frame" &&
            segment.visualType !== "scene_3d" &&
            segment.resolvedBgMedia?.src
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
                  presentation={
                    isBright
                      ? getBrightTransitionPresentation(idx)
                      : getDarkTransitionPresentation(idx)
                  }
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

                  <SegmentVisual
                    segment={segment}
                    mediaAvailable={fgAvailable}
                    photoAvailable={photoAvailable}
                    theme={theme}
                    previewCameraAngle={previewCameraAngle}
                  />
                  <KineticCaption captions={segment.captions} captionStyle={captionStyle} />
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

      <ProgressBar theme={theme} />
      {showGuide ? <SafeZoneGuide /> : null}
    </AbsoluteFill>
  );
};
