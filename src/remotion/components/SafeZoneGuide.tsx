import React from "react";
import { AbsoluteFill } from "remotion";
import { FONTS, SAFE_ZONE } from "../tokens";

const GUIDE_BORDER = "2px dashed rgba(56, 189, 248, 0.65)";
const GUIDE_FILL = "rgba(56, 189, 248, 0.08)";

const labelStyle: React.CSSProperties = {
  fontFamily: FONTS.mono,
  fontSize: 22,
  fontWeight: 700,
  color: "rgba(186, 230, 253, 0.9)",
  letterSpacing: 1,
};

export const SafeZoneGuide: React.FC = () => {
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: SAFE_ZONE.top,
          backgroundColor: GUIDE_FILL,
          borderBottom: GUIDE_BORDER,
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "center",
          paddingBottom: 12,
          boxSizing: "border-box",
        }}
      >
        <span style={labelStyle}>SAFE TOP {SAFE_ZONE.top}px</span>
      </div>

      <div
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          height: SAFE_ZONE.bottom,
          backgroundColor: GUIDE_FILL,
          borderTop: GUIDE_BORDER,
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "center",
          paddingTop: 12,
          boxSizing: "border-box",
        }}
      >
        <span style={labelStyle}>SAFE BOTTOM {SAFE_ZONE.bottom}px</span>
      </div>

      <div
        style={{
          position: "absolute",
          top: SAFE_ZONE.top,
          bottom: SAFE_ZONE.bottom,
          left: 0,
          width: SAFE_ZONE.left,
          backgroundColor: GUIDE_FILL,
          borderRight: GUIDE_BORDER,
          boxSizing: "border-box",
        }}
      />

      <div
        style={{
          position: "absolute",
          top: SAFE_ZONE.top,
          bottom: SAFE_ZONE.bottom,
          right: 0,
          width: SAFE_ZONE.right,
          backgroundColor: GUIDE_FILL,
          borderLeft: GUIDE_BORDER,
          boxSizing: "border-box",
        }}
      />
    </AbsoluteFill>
  );
};
