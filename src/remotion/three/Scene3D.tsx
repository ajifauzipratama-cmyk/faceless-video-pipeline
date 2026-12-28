import React, { Suspense, useLayoutEffect } from "react";
import { useLoader, useThree } from "@react-three/fiber";
import {
  AbsoluteFill,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  CardPill,
  Scene3DFocusSide,
  Scene3DPreset,
  Scene3DSpeedMode,
  VideoTheme,
} from "../../schema/manifest";
import { PhotoCardStage } from "../components/PhotoCardStage";
import { toActiveRunMediaPath } from "../lib/media-path";
import { FONTS, LAYOUT, RADIUS, SAFE_ZONE } from "../tokens";
import { EnginePiston3D } from "./EnginePiston3D";
import { ExplainerStage3D } from "./ExplainerStage3D";
import { GearboxRatio3D } from "./GearboxRatio3D";
import { IntercoolerFlow3D } from "./IntercoolerFlow3D";
import { DirectInjectionFuel3D } from "./DirectInjectionFuel3D";
import { TurboCutaway3D } from "./TurboCutaway3D";

export type Scene3DProps = {
  preset: Scene3DPreset;
  modelFile?: string;
  badgeTop?: string;
  badgeBottom?: string;
  cutaway?: boolean;
  cameraMove?: "orbit_slow" | "zoom_in" | "pan_side";
  focusSide?: Scene3DFocusSide;
  speedMode?: Scene3DSpeedMode;
  calloutLabel?: string;
  boosted?: boolean;
  segmentDurationInFrames: number;
  modelAvailable?: boolean;
  imageSrc?: string;
  cardPills?: CardPill[];
  theme?: VideoTheme;
  previewCameraAngle?: "front" | "three_quarter" | null;
};

type CameraRigProps = {
  preset: Scene3DPreset;
  focusSide: Scene3DFocusSide;
  cameraMove: "orbit_slow" | "zoom_in" | "pan_side";
  segmentDurationInFrames: number;
  previewCameraAngle?: "front" | "three_quarter" | null;
};

const CameraRig: React.FC<CameraRigProps> = ({
  preset,
  focusSide,
  cameraMove,
  segmentDurationInFrames,
  previewCameraAngle = null,
}) => {
  const frame = useCurrentFrame();
  const { camera } = useThree();

  const maxFrame = Math.max(1, segmentDurationInFrames - 1);

  useLayoutEffect(() => {
    if (previewCameraAngle === "three_quarter") {
      camera.position.set(4.5, 2.45, 7.0);
      camera.lookAt(0, 0.15, 0);
      camera.updateMatrixWorld();
      return;
    }

    let x = 0;
    let y = 1.3;
    let z = 8.6;

    switch (cameraMove) {
      case "orbit_slow": {
        const angle = interpolate(frame, [0, maxFrame], [-0.35, 0.35], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        const radius = 8.6;
        x = Math.sin(angle) * radius;
        z = Math.cos(angle) * radius;
        y = 1.35;
        break;
      }
      case "zoom_in": {
        z = interpolate(frame, [0, maxFrame], [9.0, 6.9], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        y = interpolate(frame, [0, maxFrame], [1.45, 0.95], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        x = interpolate(frame, [0, maxFrame], [-0.6, 0.35], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        break;
      }
      case "pan_side": {
        x = interpolate(frame, [0, maxFrame], [-1.3, 1.3], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        y = 1.2;
        z = 8.4;
        break;
      }
    }

    let lookX = 0;
    let lookY = 0.15;
    if (preset === "turbo_cutaway" && focusSide !== "both") {
      if (focusSide === "hot") {
        lookX = -0.5;
        lookY = 0.25;
        x = x * 0.45 - 0.75;
        z *= 0.85;
      } else if (focusSide === "cold") {
        lookX = 0.5;
        lookY = 0.25;
        x = x * 0.45 + 0.75;
        z *= 0.85;
      } else if (focusSide === "shaft") {
        lookX = 0;
        lookY = 0.25;
        x *= 0.4;
        z *= 0.86;
      }
    }

    camera.position.set(x, y, z);
    camera.lookAt(lookX, lookY, 0);
    camera.updateMatrixWorld();
  }, [camera, cameraMove, focusSide, frame, maxFrame, preset, previewCameraAngle]);

  return null;
};

const GlbModel: React.FC<{ src: string }> = ({ src }) => {
  const gltf = useLoader(GLTFLoader, src);
  return <primitive object={gltf.scene} />;
};

type PillBadgeProps = {
  text: string;
  dotColor: string;
  delay: number;
  style: React.CSSProperties;
};

const PillBadge: React.FC<PillBadgeProps> = ({ text, dotColor, delay, style }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pop = spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: { damping: 16, stiffness: 200 },
  });

  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
        ...style,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          backgroundColor: "#FFFFFF",
          border: "1.5px solid rgba(15, 23, 42, 0.08)",
          borderRadius: RADIUS.pill,
          padding: "16px 34px",
          boxShadow: "0 12px 30px rgba(15, 23, 42, 0.12)",
          opacity: pop,
          transform: `scale(${interpolate(pop, [0, 1], [0.86, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })}) translateY(${interpolate(pop, [0, 1], [14, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })}px)`,
        }}
      >
        <span
          style={{
            width: 14,
            height: 14,
            borderRadius: RADIUS.pill,
            backgroundColor: dotColor,
            display: "inline-block",
          }}
        />
        <span
          style={{
            fontFamily: FONTS.mono,
            fontSize: 30,
            fontWeight: 700,
            letterSpacing: 2.5,
            color: "#0F172A",
            textTransform: "uppercase",
          }}
        >
          {text}
        </span>
      </div>
    </div>
  );
};

type CalloutAnnotationProps = {
  label: string;
  focusSide: Scene3DFocusSide;
  accentColor: string;
};

const CalloutAnnotation: React.FC<CalloutAnnotationProps> = ({
  label,
  focusSide,
  accentColor,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pop = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 16, stiffness: 210 },
  });

  const justifyContent =
    focusSide === "hot"
      ? "flex-start"
      : focusSide === "cold"
        ? "flex-end"
        : "center";

  const pointerAlign =
    focusSide === "hot"
      ? { alignSelf: "flex-start" as const, marginLeft: 44 }
      : focusSide === "cold"
        ? { alignSelf: "flex-end" as const, marginRight: 44 }
        : { alignSelf: "center" as const };

  return (
    <div
      style={{
        position: "absolute",
        top: SAFE_ZONE.top + 132,
        left: SAFE_ZONE.left + 32,
        right: SAFE_ZONE.right + 32,
        display: "flex",
        justifyContent,
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          opacity: pop,
          transform: `scale(${interpolate(pop, [0, 1], [0.9, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })}) translateY(${interpolate(pop, [0, 1], [10, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })}px)`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            backgroundColor: "rgba(255, 255, 255, 0.92)",
            border: `1.5px solid ${accentColor}`,
            borderRadius: RADIUS.pill,
            padding: "9px 22px",
            boxShadow: "0 8px 22px rgba(15, 23, 42, 0.1)",
          }}
        >
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: RADIUS.pill,
              backgroundColor: accentColor,
              display: "inline-block",
            }}
          />
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: 22,
              fontWeight: 700,
              letterSpacing: 2,
              color: "#0F172A",
              textTransform: "uppercase",
            }}
          >
            {label}
          </span>
        </div>

        {/* Thin pointer line + target dot toward 3D subject */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            ...pointerAlign,
          }}
        >
          <div
            style={{
              width: 2,
              height: 120,
              backgroundImage: `linear-gradient(180deg, ${accentColor} 0%, rgba(15, 23, 42, 0.25) 100%)`,
            }}
          />
          <div
            style={{
              width: 12,
              height: 12,
              borderRadius: RADIUS.pill,
              backgroundColor: accentColor,
              border: "2px solid #FFFFFF",
              boxShadow: "0 2px 6px rgba(15, 23, 42, 0.25)",
            }}
          />
        </div>
      </div>
    </div>
  );
};

export const Scene3D: React.FC<Scene3DProps> = ({
  preset,
  modelFile,
  badgeTop,
  badgeBottom,
  cutaway = false,
  cameraMove = "orbit_slow",
  focusSide = "both",
  speedMode = "steady",
  calloutLabel,
  boosted = false,
  segmentDurationInFrames,
  modelAvailable = false,
  imageSrc,
  cardPills,
  theme = "bright_explainer",
  previewCameraAngle = null,
}) => {
  const showPhotoCard = Boolean(imageSrc);

  let sceneNode: React.ReactNode = null;
  if (!showPhotoCard) {
    if (preset === "gearbox_ratio") {
      sceneNode = <GearboxRatio3D />;
    } else if (preset === "engine_piston") {
      sceneNode = <EnginePiston3D boosted={boosted} />;
    } else if (preset === "intercooler_flow") {
      sceneNode = <IntercoolerFlow3D />;
    } else if (preset === "direct_injection_fuel") {
      sceneNode = <DirectInjectionFuel3D />;
    } else if (preset === "glb_model" && modelFile && modelAvailable) {
      sceneNode = (
        <Suspense
          fallback={
            <TurboCutaway3D
              cutaway={cutaway}
              focusSide={focusSide}
              speedMode={speedMode}
              segmentDurationInFrames={segmentDurationInFrames}
            />
          }
        >
          <GlbModel src={staticFile(toActiveRunMediaPath(modelFile))} />
        </Suspense>
      );
    } else {
      sceneNode = (
        <TurboCutaway3D
          cutaway={cutaway}
          focusSide={focusSide}
          speedMode={speedMode}
          segmentDurationInFrames={segmentDurationInFrames}
        />
      );
    }
  }

  const accentColor =
    preset === "intercooler_flow" ||
    focusSide === "cold" ||
    (preset === "engine_piston" && boosted)
      ? "#0EA5E9"
      : preset === "gearbox_ratio"
        ? "#2563EB"
        : focusSide === "shaft"
          ? "#F59E0B"
          : "#FF4D2E";

  return (
    <AbsoluteFill>
      <ExplainerStage3D theme={theme}>
        <CameraRig
          preset={preset}
          focusSide={showPhotoCard ? "both" : focusSide}
          cameraMove={showPhotoCard ? "orbit_slow" : cameraMove}
          segmentDurationInFrames={segmentDurationInFrames}
          previewCameraAngle={showPhotoCard ? null : previewCameraAngle}
        />
        {!showPhotoCard ? sceneNode : null}
      </ExplainerStage3D>

      {showPhotoCard && imageSrc ? (
        <PhotoCardStage
          imageSrc={imageSrc}
          cardPills={cardPills}
          theme={theme}
          segmentDurationInFrames={segmentDurationInFrames}
        />
      ) : null}

      {badgeTop ? (
        <PillBadge
          text={badgeTop}
          dotColor={accentColor}
          delay={0}
          style={{ top: SAFE_ZONE.top + 28 }}
        />
      ) : null}

      {calloutLabel && !showPhotoCard ? (
        <CalloutAnnotation
          label={calloutLabel}
          focusSide={focusSide}
          accentColor={accentColor}
        />
      ) : null}

      {badgeBottom ? (
        <PillBadge
          text={badgeBottom}
          dotColor="#F59E0B"
          delay={6}
          style={{ bottom: SAFE_ZONE.bottom + LAYOUT.captionAreaHeight + 24 }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
