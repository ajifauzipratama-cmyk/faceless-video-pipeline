import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import type { TimelineSegment } from "../../schema/timeline";
import { LAYOUT, VISUAL_AREA } from "../tokens";
import { BulletList } from "./BulletList";
import { StatHighlight } from "./StatHighlight";
import { TitleCard } from "./TitleCard";

export type SegmentVisualProps = {
  segment: TimelineSegment;
};

export const SegmentVisual: React.FC<SegmentVisualProps> = ({ segment }) => {
  const frame = useCurrentFrame();
  const exitStart = Math.max(0, segment.durationInFrames - LAYOUT.segmentExitFrames);
  const exitOpacity =
    segment.durationInFrames > LAYOUT.segmentExitFrames
      ? interpolate(frame, [exitStart, segment.durationInFrames - 1], [1, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 1;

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
  }

  return (
    <AbsoluteFill
      style={{
        paddingTop: VISUAL_AREA.top,
        paddingBottom: VISUAL_AREA.bottom,
        paddingLeft: VISUAL_AREA.left,
        paddingRight: VISUAL_AREA.right,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "stretch",
        boxSizing: "border-box",
        opacity: exitOpacity,
      }}
    >
      {content}
    </AbsoluteFill>
  );
};
