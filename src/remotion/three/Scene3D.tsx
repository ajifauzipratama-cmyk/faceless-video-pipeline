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
import { toActiveRunMediaPath } from "../lib/media-path";
import { FONTS, LAYOUT, RADIUS, SAFE_ZONE } from "../tokens";
import { ExplainerStage3D } from "./ExplainerStage3D";
import { GearboxRatio3D } from "./GearboxRatio3D";
import { TurboCutaway3D } from "./TurboCutaway3D";

export type Scene3DProps = {
  preset: "turbo_cutaway" | "gearbox_ratio" | "glb_model";
  modelFile?: string;
  badgeTop?: string;
  badgeBottom?: string;
  cutaway?: boolean;
  cameraMove?: "orbit_slow" | "zoom_in" | "pan_side";
  segmentDurationInFrames: number;
  modelAvailable?: boolean;
};

type CameraRigProps = {
  cameraMove: "orbit_slow" | "zoom_in" | "pan_side";
  segmentDurationInFrames: number;
};

const CameraRig: React.FC<CameraRigProps> = ({ cameraMove, segmentDurationInFrames }) => {
  const frame = useCurrentFrame();
  const { camera } = useThree();

  const maxFrame = Math.max(1, segmentDurationInFrames - 1);

  useLayoutEffect(() => {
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

    camera.position.set(x, y, z);
    camera.lookAt(0, 0.15, 0);
    camera.updateMatrixWorld();
  }, [camera, cameraMove, frame, maxFrame]);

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

export const Scene3D: React.FC<Scene3DProps> = ({
  preset,
  modelFile,
  badgeTop,
  badgeBottom,
  cutaway = false,
  cameraMove = "orbit_slow",
  segmentDurationInFrames,
  modelAvailable = false,
}) => {
  let sceneNode: React.ReactNode;
  if (preset === "gearbox_ratio") {
    sceneNode = <GearboxRatio3D />;
  } else if (preset === "glb_model" && modelFile && modelAvailable) {
    sceneNode = (
      <Suspense fallback={<TurboCutaway3D cutaway={cutaway} />}>
        <GlbModel src={staticFile(toActiveRunMediaPath(modelFile))} />
      </Suspense>
    );
  } else {
    sceneNode = <TurboCutaway3D cutaway={cutaway} />;
  }

  return (
    <AbsoluteFill>
      <ExplainerStage3D>
        <CameraRig
          cameraMove={cameraMove}
          segmentDurationInFrames={segmentDurationInFrames}
        />
        {sceneNode}
      </ExplainerStage3D>

      {badgeTop ? (
        <PillBadge
          text={badgeTop}
          dotColor={preset === "gearbox_ratio" ? "#2563EB" : "#FF4D2E"}
          delay={0}
          style={{ top: SAFE_ZONE.top + 28 }}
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
