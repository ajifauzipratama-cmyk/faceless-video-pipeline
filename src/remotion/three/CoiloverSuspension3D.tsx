import React, { useMemo, useEffect } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import * as THREE from "three";
import { createRingShape, createVentilatedDiscShape, extrudeClean, Z_LAYER_STEP } from "./helpers/geometry";

export const CoiloverSuspension3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const timeSec = frame / fps;
  const cycle = Math.sin(timeSec * Math.PI * 1.5);
  const suspensionTravel = cycle * 0.22;

  // Rotor shape from geometry helper
  const brakeRotorGeom = useMemo(() => {
    const shape = createVentilatedDiscShape({
      outerRadius: 0.95,
      innerRadius: 0.32,
      holeCount: 8,
      holeRadius: 0.05,
      holeRingRadius: 0.65,
    });
    const geom = extrudeClean(shape, 0.08, 0.01);
    return geom;
  }, []);

  // Flange ring shape from geometry helper
  const hubFlangeGeom = useMemo(() => {
    const shape = createRingShape(0.42, 0.18);
    const geom = extrudeClean(shape, 0.12, 0.015);
    return geom;
  }, []);

  useEffect(() => {
    return () => {
      brakeRotorGeom.dispose();
      hubFlangeGeom.dispose();
    };
  }, [brakeRotorGeom, hubFlangeGeom]);

  const springCoils = 9;
  const springPoints = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const segments = 120;
    const totalHeight = 1.1;
    const radius = 0.36;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const theta = t * Math.PI * 2 * springCoils;
      const y = -totalHeight / 2 + t * totalHeight;
      const x = Math.cos(theta) * radius;
      const z = Math.sin(theta) * radius;
      pts.push(new THREE.Vector3(x, y, z));
    }
    return pts;
  }, []);

  const springCurve = useMemo(() => {
    return new THREE.CatmullRomCurve3(springPoints);
  }, [springPoints]);

  return (
    <group position={[0, 0, 0]} scale={0.88} rotation={[0.28, -0.42, 0]}>
      {/* Upper chassis mounting tower & strut mount */}
      <group position={[0, 1.25, 0]}>
        <mesh>
          <boxGeometry args={[0.55, 0.2, 0.55]} />
          <meshStandardMaterial color="#475569" roughness={0.35} metalness={0.6} />
        </mesh>
        <mesh position={[0, -0.15, 0]}>
          <cylinderGeometry args={[0.18, 0.22, 0.1, 24]} />
          <meshStandardMaterial color="#334155" roughness={0.3} metalness={0.65} />
        </mesh>
      </group>

      {/* Strut damper body (Upper fixed outer casing) */}
      <group position={[0, 0.45, 0]}>
        <mesh>
          <cylinderGeometry args={[0.22, 0.22, 0.9, 24]} />
          <meshStandardMaterial color="#334155" roughness={0.25} metalness={0.7} />
        </mesh>
      </group>

      {/* Telescoping Damper Shaft & Piston (Moving with suspension travel) */}
      <group position={[0, suspensionTravel * 0.5, 0]}>
        {/* Shiny chrome piston rod */}
        <mesh position={[0, -0.25, 0]}>
          <cylinderGeometry args={[0.12, 0.12, 0.7, 24]} />
          <meshStandardMaterial color="#E2E8F0" roughness={0.12} metalness={0.92} />
        </mesh>
        {/* Lower damper body / hydraulic cylinder */}
        <mesh position={[0, -0.85, 0]}>
          <cylinderGeometry args={[0.26, 0.26, 0.75, 24]} />
          <meshStandardMaterial color="#1E293B" roughness={0.32} metalness={0.55} />
        </mesh>
      </group>

      {/* High-visibility Coilover Spring (Compresses and expands) */}
      <group position={[0, 0.12 + suspensionTravel * 0.3, 0]} scale={[1, 1 - suspensionTravel * 0.25, 1]}>
        <mesh geometry={new THREE.TubeGeometry(springCurve, 120, 0.045, 16, false)}>
          <meshStandardMaterial color="#F97316" roughness={0.28} metalness={0.45} />
        </mesh>
      </group>

      {/* Multi-link Control Arms (Upper & Lower wishbones) */}
      {/* Upper Control Arm */}
      <group position={[0.55, 0.35, 0]} rotation={[0, 0, -0.25 - suspensionTravel * 0.3]}>
        <mesh position={[-0.5, 0, 0]}>
          <boxGeometry args={[1.1, 0.1, 0.25]} />
          <meshStandardMaterial color="#64748B" roughness={0.32} metalness={0.55} />
        </mesh>
      </group>

      {/* Lower Control Arm */}
      <group position={[0.55, -0.75, 0]} rotation={[0, 0, 0.18 + suspensionTravel * 0.35]}>
        <mesh position={[-0.5, 0, 0]}>
          <boxGeometry args={[1.2, 0.14, 0.32]} />
          <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.6} />
        </mesh>
      </group>

      {/* Upright / Wheel Knuckle Assembly */}
      <group position={[1.1, -0.2 + suspensionTravel * 0.4, 0]}>
        <mesh>
          <boxGeometry args={[0.22, 0.95, 0.35]} />
          <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.5} />
        </mesh>

        {/* Brake Caliper */}
        <group position={[-0.22, 0.05, 0]}>
          <mesh>
            <boxGeometry args={[0.3, 0.38, 0.42]} />
            <meshStandardMaterial color="#DC2626" roughness={0.26} metalness={0.4} />
          </mesh>
        </group>

        {/* Ventilated Brake Disc Rotor (using createVentilatedDiscShape helper) */}
        <group position={[-0.08, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
          <mesh geometry={brakeRotorGeom} position={[0, 0, Z_LAYER_STEP]}>
            <meshStandardMaterial color="#94A3B8" roughness={0.28} metalness={0.75} />
          </mesh>
        </group>

        {/* Wheel Hub Flange (using createRingShape helper) */}
        <group position={[-0.14, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
          <mesh geometry={hubFlangeGeom} position={[0, 0, Z_LAYER_STEP * 2]}>
            <meshStandardMaterial color="#CBD5E1" roughness={0.22} metalness={0.82} />
          </mesh>
        </group>
      </group>
    </group>
  );
};
