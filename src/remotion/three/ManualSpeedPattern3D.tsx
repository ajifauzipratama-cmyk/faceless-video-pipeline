import React, { useMemo, useEffect } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import * as THREE from "three";
import { extrudeClean, Z_LAYER_STEP } from "./helpers/geometry";

export const ManualSpeedPattern3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const timeSec = frame / fps;

  // Deterministic shifting cycle through neutral, 1st, 2nd, 3rd, 4th
  const cycle = (timeSec * 0.8) % 5;
  let shiftX = 0;
  let shiftY = 0;

  if (cycle < 1) {
    // Neutral to 1st
    const p = cycle;
    shiftX = -0.4;
    shiftY = p * 0.5;
  } else if (cycle < 2) {
    // 1st to 2nd
    const p = cycle - 1;
    shiftX = -0.4;
    shiftY = 0.5 - p * 1.0;
  } else if (cycle < 3) {
    // 2nd to Neutral / 3rd
    const p = cycle - 2;
    shiftX = -0.4 + p * 0.8;
    shiftY = -0.5 + p * 0.5;
  } else if (cycle < 4) {
    // 3rd to 4th
    const p = cycle - 3;
    shiftX = 0.4;
    shiftY = 0.5 - p * 1.0;
  } else {
    // 4th back to Neutral
    const p = cycle - 4;
    shiftX = 0.4 - p * 0.4;
    shiftY = -0.5 + p * 0.5;
  }

  // Gate plate shape helper
  const gateShape = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.7, -0.7);
    shape.lineTo(0.7, -0.7);
    shape.lineTo(0.7, 0.7);
    shape.lineTo(-0.7, 0.7);
    shape.closePath();
    return shape;
  }, []);

  const gateGeo = useMemo(() => {
    const geo = extrudeClean(gateShape, 0.12, 0.02);
    return geo;
  }, [gateShape]);

  useEffect(() => {
    return () => {
      gateGeo.dispose();
    };
  }, [gateGeo]);

  return (
    <group position={[0, 0, 0]} scale={0.85} rotation={[0.32, -0.38, 0]}>
      {/* Transmission Base Housing Cutaway */}
      <mesh position={[0, -0.9 - Z_LAYER_STEP, 0]}>
        <boxGeometry args={[2.2, 0.3, 1.8]} />
        <meshStandardMaterial color="#475569" roughness={0.35} metalness={0.6} />
      </mesh>

      {/* H-Pattern Gate Plate Top */}
      <group position={[0, 0.8, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <mesh geometry={gateGeo}>
          <meshStandardMaterial color="#64748B" roughness={0.3} metalness={0.7} />
        </mesh>
        {/* H-Slot Guide Cutouts visualized with dark recessed bars */}
        <mesh position={[-0.4, 0, 0.07]}>
          <boxGeometry args={[0.12, 1.2, 0.05]} />
          <meshStandardMaterial color="#1E293B" roughness={0.9} />
        </mesh>
        <mesh position={[0.4, 0, 0.07]}>
          <boxGeometry args={[0.12, 1.2, 0.05]} />
          <meshStandardMaterial color="#1E293B" roughness={0.9} />
        </mesh>
        <mesh position={[0, 0, 0.07]}>
          <boxGeometry args={[0.9, 0.12, 0.05]} />
          <meshStandardMaterial color="#1E293B" roughness={0.9} />
        </mesh>
      </group>

      {/* Shift Lever Assembly (Articulated spherical pivot) */}
      <group position={[shiftX, 0.8, shiftY]}>
        {/* Knob */}
        <mesh position={[0, 1.2, 0]}>
          <sphereGeometry args={[0.22, 24, 24]} />
          <meshStandardMaterial color="#EF4444" roughness={0.25} metalness={0.4} />
        </mesh>
        {/* Chrome Shaft */}
        <mesh position={[0, 0.5, 0]}>
          <cylinderGeometry args={[0.06, 0.08, 1.2, 16]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.15} metalness={0.85} />
        </mesh>
        {/* Pivot Ball */}
        <mesh position={[0, 0, 0]}>
          <sphereGeometry args={[0.18, 20, 20]} />
          <meshStandardMaterial color="#94A3B8" roughness={0.3} metalness={0.7} />
        </mesh>
      </group>

      {/* Linkage Rod & Selector Forks inside housing */}
      <group position={[0, -0.2, 0]}>
        {/* Main Selector Rod moving with shiftX */}
        <mesh position={[shiftX * 0.7, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.07, 0.07, 1.6, 16]} />
          <meshStandardMaterial color="#3B82F6" roughness={0.3} metalness={0.6} />
        </mesh>

        {/* Shift Fork 1-2 */}
        <group position={[-0.4, -0.2, shiftY * 0.4]}>
          <mesh>
            <boxGeometry args={[0.15, 0.35, 0.4]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.3} metalness={0.5} />
          </mesh>
          {/* Synchronizer Collar Ring */}
          <mesh position={[0, -0.3, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.45, 0.45, 0.25, 24]} />
            <meshStandardMaterial color="#64748B" roughness={0.25} metalness={0.75} wireframe={false} />
          </mesh>
        </group>

        {/* Shift Fork 3-4 */}
        <group position={[0.4, -0.2, -shiftY * 0.4]}>
          <mesh>
            <boxGeometry args={[0.15, 0.35, 0.4]} />
            <meshStandardMaterial color="#10B981" roughness={0.3} metalness={0.5} />
          </mesh>
          {/* Synchronizer Collar Ring */}
          <mesh position={[0, -0.3, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.45, 0.45, 0.25, 24]} />
            <meshStandardMaterial color="#64748B" roughness={0.25} metalness={0.75} />
          </mesh>
        </group>
      </group>
    </group>
  );
};
