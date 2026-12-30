import React, { useMemo } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { createSpurGearShape, createRingGearShape, extrudeClean, Z_LAYER_STEP } from "./helpers/geometry";

export const ElectronicDoorLatch3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const time = frame / fps;

  // Deterministic cyclic motion for locking/unlocking
  const cycle = Math.sin(time * Math.PI * 1.5);
  const gearRot = cycle * 0.8;
  const boltOffset = cycle * 0.42;

  const spurShape = useMemo(() => createSpurGearShape({ teeth: 12, outerRadius: 0.5, rootRadius: 0.38, boreRadius: 0.12 }), []);
  const ringShape = useMemo(() => createRingGearShape({ teeth: 24, outerRadius: 0.9, innerRootRadius: 0.72, innerTipRadius: 0.65 }), []);

  const spurGeo = useMemo(() => extrudeClean(spurShape, 0.2, 0.02), [spurShape]);
  const ringGeo = useMemo(() => extrudeClean(ringShape, 0.18, 0.02), [ringShape]);

  return (
    <group position={[0, 0, 0]} scale={0.85} rotation={[0.32, -0.38, 0]}>
      {/* Main Latch Housing Base Plate */}
      <mesh position={[0, 0, -0.15]}>
        <boxGeometry args={[2.4, 1.8, 0.1]} />
        <meshStandardMaterial color="#475569" roughness={0.35} metalness={0.65} />
      </mesh>

      {/* Actuator Motor Housing */}
      <group position={[-0.7, 0.1, 0.1]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.35, 0.35, 0.8, 24]} />
          <meshStandardMaterial color="#334155" roughness={0.3} metalness={0.7} />
        </mesh>
        {/* Motor Output Shaft */}
        <mesh position={[0, 0.45, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.08, 0.08, 0.3, 16]} />
          <meshStandardMaterial color="#64748B" roughness={0.2} metalness={0.8} />
        </mesh>
      </group>

      {/* Spur Gear (Motor Driven) */}
      <group position={[-0.7, 0.1, 0.2 + Z_LAYER_STEP]} rotation={[0, 0, gearRot * 2]}>
        <mesh geometry={spurGeo}>
          <meshStandardMaterial color="#F97316" roughness={0.3} metalness={0.4} />
        </mesh>
      </group>

      {/* Ring Gear (Reducer / Cam Linkage) */}
      <group position={[0.2, 0.1, 0.2 + Z_LAYER_STEP * 2]} rotation={[0, 0, -gearRot]}>
        <mesh geometry={ringGeo}>
          <meshStandardMaterial color="#2563EB" roughness={0.3} metalness={0.4} />
        </mesh>
      </group>

      {/* Latch Bolt Mechanism */}
      <group position={[0.85 + boltOffset, -0.4, 0.2 + Z_LAYER_STEP * 3]}>
        {/* Sloped Catch Head */}
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[0.6, 0.35, 0.25]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.2} metalness={0.85} />
        </mesh>
        {/* Retaining Shaft */}
        <mesh position={[-0.5, 0, 0]}>
          <boxGeometry args={[0.8, 0.2, 0.2]} />
          <meshStandardMaterial color="#94A3B8" roughness={0.25} metalness={0.8} />
        </mesh>
      </group>

      {/* Status LED Indicator */}
      <group position={[-0.9, -0.7, 0.06]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.08, 0.08, 0.08, 16]} />
          <meshStandardMaterial
            color={cycle > 0 ? "#22C55E" : "#DC2626"}
            emissive={cycle > 0 ? "#22C55E" : "#DC2626"}
            emissiveIntensity={0.6}
            roughness={0.2}
          />
        </mesh>
      </group>
    </group>
  );
};
