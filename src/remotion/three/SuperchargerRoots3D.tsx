import React, { useMemo, useEffect } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { createSpurGearShape, createRingShape, extrudeClean, Z_LAYER_STEP } from "./helpers/geometry";

const ROTOR_LENGTH = 1.4;
const LOBE_COUNT = 3;

export const SuperchargerRoots3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeSec = frame / fps;

  const rotorAngle = timeSec * Math.PI * 1.5;

  // Generate refined 3-lobe rotor shape using spur gear profile with proper clearances
  const rotorShape = useMemo(() => {
    return createSpurGearShape({
      teeth: LOBE_COUNT,
      outerRadius: 0.40,
      rootRadius: 0.25,
      boreRadius: 0.08
    });
  }, []);

  const rotorGeom = useMemo(() => {
    return extrudeClean(rotorShape, ROTOR_LENGTH, 0.02);
  }, [rotorShape]);

  // Ring / flange helper shape for housing ends
  const flangeShape = useMemo(() => {
    return createRingShape(0.9, 0.45);
  }, []);

  const flangeGeom = useMemo(() => {
    return extrudeClean(flangeShape, 0.1, 0.01);
  }, [flangeShape]);

  useEffect(() => {
    return () => {
      rotorGeom.dispose();
      flangeGeom.dispose();
    };
  }, [rotorGeom, flangeGeom]);

  return (
    <group position={[0, -0.05, 0]} scale={0.9} rotation={[0.32, -0.38, 0]}>
      {/* Main Twin-Bore Supercharger Housing Casing (Machined Aluminum Body) */}
      <mesh position={[0, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
        <boxGeometry args={[1.5, 1.0, 1.7]} />
        <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.7} />
      </mesh>

      {/* Top Inlet Air Intake Scoop / Plenum with metallic fins */}
      <group position={[0, 0.65, 0]}>
        <mesh>
          <boxGeometry args={[1.3, 0.35, 1.5]} />
          <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.6} />
        </mesh>
        {/* Intake Flange Detail */}
        <mesh position={[0, 0.18, 0]}>
          <boxGeometry args={[1.4, 0.08, 1.6]} />
          <meshStandardMaterial color="#64748B" roughness={0.25} metalness={0.8} />
        </mesh>
      </group>

      {/* Bottom Outlet Discharge Flange connecting to intake manifold */}
      <group position={[0, -0.62, 0]}>
        <mesh>
          <boxGeometry args={[1.35, 0.28, 1.55]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
        </mesh>
      </group>

      {/* Left Helical Rotor (Orange metallic accent) with precise offset */}
      <group position={[-0.42, 0, 0]} rotation={[0, 0, rotorAngle]}>
        <mesh geometry={rotorGeom} rotation={[Math.PI / 2, 0, 0]}>
          <meshStandardMaterial color="#F97316" roughness={0.25} metalness={0.6} />
        </mesh>
        {/* Central High-Strength Steel Shaft */}
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.07, 0.07, ROTOR_LENGTH + 0.6, 24]} />
          <meshStandardMaterial color="#1E293B" roughness={0.2} metalness={0.9} />
        </mesh>
      </group>

      {/* Right Helical Rotor (Sky Blue accent, counter-rotating with correct meshing phase) */}
      <group position={[0.42, 0, 0]} rotation={[0, 0, -rotorAngle + Math.PI / LOBE_COUNT]}>
        <mesh geometry={rotorGeom} rotation={[Math.PI / 2, 0, 0]}>
          <meshStandardMaterial color="#38BDF8" roughness={0.25} metalness={0.6} />
        </mesh>
        {/* Central High-Strength Steel Shaft */}
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.07, 0.07, ROTOR_LENGTH + 0.6, 24]} />
          <meshStandardMaterial color="#1E293B" roughness={0.2} metalness={0.9} />
        </mesh>
      </group>

      {/* Front Timing Gearbox & Pulley Mount Plate (Shifted forward by Z_LAYER_STEP to eliminate z-fighting) */}
      <group position={[0, 0, ROTOR_LENGTH / 2 + Z_LAYER_STEP * 4]}>
        {/* Solid Machined Aluminum Front Cover Plate */}
        <mesh>
          <boxGeometry args={[1.45, 0.95, 0.12]} />
          <meshStandardMaterial color="#94A3B8" roughness={0.25} metalness={0.7} />
        </mesh>

        {/* Dual Timing Gear Hubs */}
        <mesh position={[-0.42, 0, 0.08]} geometry={flangeGeom}>
          <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.8} />
        </mesh>
        <mesh position={[0.42, 0, 0.08]} geometry={flangeGeom}>
          <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.8} />
        </mesh>

        {/* Supercharger Drive Pulley on Main Shaft */}
        <group position={[0, 0, 0.18]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.35, 0.35, 0.15, 32]} />
            <meshStandardMaterial color="#DC2626" roughness={0.2} metalness={0.85} />
          </mesh>
          {/* Pulley grooves */}
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.36, 0.36, 0.06, 32]} />
            <meshStandardMaterial color="#0F172A" roughness={0.5} metalness={0.9} />
          </mesh>
        </group>
      </group>

      {/* Rear Bearing Plate (Safely spaced backward) */}
      <group position={[0, 0, -(ROTOR_LENGTH / 2 + Z_LAYER_STEP * 4)]}>
        <mesh>
          <boxGeometry args={[1.45, 0.95, 0.1]} />
          <meshStandardMaterial color="#64748B" roughness={0.35} metalness={0.6} />
        </mesh>
      </group>

      {/* External Cooling / Mounting Fins on Housing Sides */} 
      {[-0.8, 0.8].map((xSign, i) => (
        <group key={i} position={[xSign * 0.78, 0, 0]}>
          {[-0.4, -0.2, 0, 0.2, 0.4].map((yPos, j) => (
            <mesh key={j} position={[0, yPos, 0]} rotation={[0, 0, 0]}>
              <boxGeometry args={[0.08, 0.08, 1.5]} />
              <meshStandardMaterial color="#475569" roughness={0.4} metalness={0.6} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
};
