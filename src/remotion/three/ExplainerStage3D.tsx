import React, { useEffect, useMemo } from "react";
import { ThreeCanvas } from "@remotion/three";
import { AbsoluteFill, useVideoConfig } from "remotion";
import * as THREE from "three";

import type { VideoTheme } from "../../schema/manifest";

export type ExplainerStage3DProps = {
  theme?: VideoTheme;
  children: React.ReactNode;
};

function createContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
  grad.addColorStop(0.0, "rgba(15, 23, 42, 1.0)");
  grad.addColorStop(0.38, "rgba(15, 23, 42, 0.65)");
  grad.addColorStop(0.72, "rgba(30, 41, 59, 0.18)");
  grad.addColorStop(1.0, "rgba(30, 41, 59, 0.0)");

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

export const ExplainerStage3D: React.FC<ExplainerStage3DProps> = ({
  theme = "bright_explainer",
  children,
}) => {
  const { width, height } = useVideoConfig();
  const isBright = theme === "bright_explainer";

  const shadowTexture = useMemo(() => createContactShadowTexture(), []);

  useEffect(() => {
    return () => {
      shadowTexture?.dispose();
    };
  }, [shadowTexture]);

  return (
    <AbsoluteFill
      style={
        isBright
          ? {
              backgroundImage:
                "radial-gradient(circle at 50% 24%, rgba(255, 255, 255, 0.85) 0%, rgba(220, 238, 255, 0) 58%), " +
                "linear-gradient(180deg, #DCEEFF 0%, #EEF6FF 58%, #F7FAFC 100%)",
            }
          : undefined
      }
    >
      <ThreeCanvas
        width={width}
        height={height}
        dpr={1}
        gl={{ antialias: true, alpha: true, powerPreference: "default" }}
        camera={{ position: [0, 1.3, 8.6], fov: 42, near: 0.1, far: 100 }}
      >
        <hemisphereLight args={["#F0F8FF", "#B8CCE0", isBright ? 1.15 : 0.7]} />
        <directionalLight position={[5, 8, 6]} intensity={isBright ? 1.35 : 1.05} color="#FFFFFF" />
        <directionalLight position={[-5, 3, -4]} intensity={0.45} color="#BAE6FD" />

        {/* Clean matte studio platform with soft fake contact shadow (no shadow maps) */}
        <group position={[0, -1.65, 0]}>
          <mesh>
            <cylinderGeometry args={[2.1, 2.2, 0.16, 48]} />
            <meshStandardMaterial
              color={isBright ? "#E2E8F0" : "#1E293B"}
              roughness={0.85}
              metalness={0.05}
            />
          </mesh>
          <mesh position={[0, 0.08, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[2.08, 0.025, 10, 64]} />
            <meshStandardMaterial
              color={isBright ? "#CBD5E1" : "#334155"}
              roughness={0.6}
              metalness={0.1}
            />
          </mesh>
          {shadowTexture ? (
            <mesh position={[0, 0.088, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[3.4, 3.4]} />
              <meshBasicMaterial
                map={shadowTexture}
                transparent
                opacity={isBright ? 0.22 : 0.45}
                depthWrite={false}
              />
            </mesh>
          ) : null}
        </group>

        {/* Subject slightly elevated above bottom pill & caption zone */}
        <group position={[0, 0.35, 0]}>{children}</group>
      </ThreeCanvas>
    </AbsoluteFill>
  );
};
