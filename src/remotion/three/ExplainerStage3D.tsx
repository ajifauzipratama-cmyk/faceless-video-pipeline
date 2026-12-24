import React from "react";
import { ThreeCanvas } from "@remotion/three";
import { AbsoluteFill, useVideoConfig } from "remotion";

export type ExplainerStage3DProps = {
  children: React.ReactNode;
};

export const ExplainerStage3D: React.FC<ExplainerStage3DProps> = ({ children }) => {
  const { width, height } = useVideoConfig();

  return (
    <AbsoluteFill
      style={{
        backgroundImage:
          "radial-gradient(circle at 50% 24%, rgba(255, 255, 255, 0.85) 0%, rgba(220, 238, 255, 0) 58%), " +
          "linear-gradient(180deg, #DCEEFF 0%, #EEF6FF 58%, #F7FAFC 100%)",
      }}
    >
      <ThreeCanvas
        width={width}
        height={height}
        dpr={1}
        gl={{ antialias: true, alpha: true, powerPreference: "default" }}
        camera={{ position: [0, 1.3, 8.6], fov: 42, near: 0.1, far: 100 }}
      >
        <hemisphereLight args={["#F0F8FF", "#B8CCE0", 1.15]} />
        <directionalLight position={[5, 8, 6]} intensity={1.35} color="#FFFFFF" />
        <directionalLight position={[-5, 3, -4]} intensity={0.45} color="#BAE6FD" />

        {/* Clean matte studio platform */}
        <group position={[0, -1.65, 0]}>
          <mesh>
            <cylinderGeometry args={[2.1, 2.2, 0.16, 48]} />
            <meshStandardMaterial color="#E2E8F0" roughness={0.85} metalness={0.05} />
          </mesh>
          <mesh position={[0, 0.08, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[2.08, 0.025, 10, 64]} />
            <meshStandardMaterial color="#CBD5E1" roughness={0.6} metalness={0.1} />
          </mesh>
          <mesh position={[0, 0.09, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[1.45, 48]} />
            <meshBasicMaterial color="#94A3B8" transparent opacity={0.22} />
          </mesh>
        </group>

        {/* Subject slightly elevated above bottom pill & caption zone */}
        <group position={[0, 0.35, 0]}>{children}</group>
      </ThreeCanvas>
    </AbsoluteFill>
  );
};
