import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import type { VideoTheme } from "../../schema/manifest";
import type { TimelineSegment } from "../../schema/timeline";
import { Scene3D } from "../three/Scene3D";
import { VISUAL_AREA } from "../tokens";
import { BulletList } from "./BulletList";
import { MediaFrame } from "./MediaFrame";
import { RevGauge } from "./RevGauge";
import { SpecCompare } from "./SpecCompare";
import { StatHighlight } from "./StatHighlight";
import { TitleCard } from "./TitleCard";

export type SegmentVisualProps = {
  segment: TimelineSegment;
  mediaAvailable?: boolean;
  photoAvailable?: boolean;
  theme?: VideoTheme;
  previewCameraAngle?: "front" | "three_quarter" | null;
};

export const SegmentVisual: React.FC<SegmentVisualProps> = ({
  segment,
  mediaAvailable = false,
  photoAvailable = false,
  theme = "dark_telemetry",
  previewCameraAngle = null,
}) => {
  const frame = useCurrentFrame();

  // MediaFrame and Scene3D manage their own full-bleed stage, camera motion, and safe-zone overlays
  if (segment.visualType === "media_frame") {
    return (
      <MediaFrame
        {...segment.props}
        resolvedMedia={segment.resolvedMedia}
        segmentDurationInFrames={segment.durationInFrames}
        mediaAvailable={mediaAvailable}
      />
    );
  }

  if (segment.visualType === "scene_3d") {
    return (
      <Scene3D
        {...segment.props}
        segmentDurationInFrames={segment.durationInFrames}
        modelAvailable={mediaAvailable}
        imageSrc={photoAvailable ? segment.imageSrc : undefined}
        cardPills={segment.cardPills}
        theme={theme}
        previewCameraAngle={previewCameraAngle}
      />
    );
  }

  // Subtle continuous drift so no frame feels frozen
  const driftScale = interpolate(
    frame,
    [0, Math.max(1, segment.durationInFrames - 1)],
    [1.0, 1.035],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    },
  );

  let content: React.ReactNode;
  switch (segment.visualType) {
    case "title_card":
      content = <TitleCard {...segment.props} />;
      break;
    case "stat_highlight":
      content = <StatHighlight {...segment.props} />;
      break;
    case "bullet_list":
      content = (
        <BulletList
          heading={segment.props.heading}
          items={segment.props.items}
          segmentDurationInFrames={segment.durationInFrames}
        />
      );
      break;
    case "rev_gauge":
      content = <RevGauge {...segment.props} />;
      break;
    case "spec_compare":
      content = <SpecCompare {...segment.props} />;
      break;
  }

  return (
    <AbsoluteFill
      style={{
        paddingTop: VISUAL_AREA.top,
        paddingBottom: VISUAL_AREA.bottom,
        paddingLeft: VISUAL_AREA.left + 18,
        paddingRight: VISUAL_AREA.right + 18,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "stretch",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          width: "100%",
          transform: `scale(${driftScale})`,
          transformOrigin: "center center",
        }}
      >
        {content}
      </div>
    </AbsoluteFill>
  );
};
