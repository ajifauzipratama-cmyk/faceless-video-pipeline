import React, { useMemo, useEffect } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { createRingGearShape, createSpurGearShape, extrudeClean, Z_LAYER_STEP } from "./helpers/geometry";

export const AwdDifferential3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const time = frame / fps;

  // Spin angles for crown gear, side gears, and axle shafts
  const crownAngle = time * Math.PI * 1.2;
  const differentialDiff = Math.sin(time * Math.PI * 2) * 0.8;
  const leftAxleAngle = crownAngle * 1.3 + differentialDiff;
  const rightAxleAngle = crownAngle * 1.3 - differentialDiff;

  // Memoize geometries
  const { ringGearGeo, pinionGeo, sideGearGeo } = useMemo(() => {
    const ringShape = createRingGearShape({ teeth: 36, outerRadius: 1.2, innerRootRadius: 0.9, innerTipRadius: 0.95 });
    const ringGeo = extrudeClean(ringShape, 0.3, 0.02);

    const pinionShape = createSpurGearShape({ teeth: 12, outerRadius: 0.45, rootRadius: 0.38, boreRadius: 0.1 });
    const pinGeo = extrudeClean(pinionShape, 0.28, 0.02);

    const sideShape = createSpurGearShape({ teeth: 16, outerRadius: 0.55, rootRadius: 0.46, boreRadius: 0.12 });
    const sGeo = extrudeClean(sideShape, 0.25, 0.02);

    return {
      ringGearGeo: ringGeo,
      pinionGeo: pinGeo,
      sideGearGeo: sGeo,
    };
  }, []);

  useEffect(() => {
    return () => {
      ringGearGeo.dispose();
      pinionGeo.dispose();
      sideGearGeo.dispose();
    };
  }, [ringGearGeo, pinionGeo, sideGearGeo]);

  return (
    <group position={[0, 0, 0]} scale={0.78} rotation={[0.32, -0.38, 0]}>
      {/* Aluminum Differential Carrier / Housing */}
      <mesh position={[0, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
        <cylinderGeometry args={[1.35, 1.35, 0.85, 32]} />
        <meshStandardMaterial color="#64748B" roughness={0.35} metalness={0.65} />
      </mesh>

      {/* Carrier Flange & Cap details */}
      <mesh position={[0, 0, 0.45 + Z_LAYER_STEP]} rotation={[0, Math.PI / 2, 0]}>
        <cylinderGeometry args={[1.38, 1.38, 0.08, 32]} />
        <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.7} />
      </mesh>
      <mesh position={[0, 0, -0.45 - Z_LAYER_STEP]} rotation={[0, Math.PI / 2, 0]}>
        <cylinderGeometry args={[1.38, 1.38, 0.08, 32]} />
        <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.7} />
      </mesh>

      {/* Main Ring/Crown Gear with internal teeth */}
      <group rotation={[0, 0, crownAngle]}>
        <mesh geometry={ringGearGeo} rotation={[Math.PI / 2, 0, 0]}>
          <meshStandardMaterial color="#F97316" roughness={0.28} metalness={0.75} />
        </mesh>
      </group>

      {/* Input Drive Pinion (Worm/Bevel drive shaft) */}
      <group position={[0, 1.45, 0]} rotation={[crownAngle * 3, 0, 0]}>
        <mesh geometry={pinionGeo} rotation={[0, 0, 0]}>
          <meshStandardMaterial color="#38BDF8" roughness={0.25} metalness={0.8} />
        </mesh>
        {/* Drive shaft rod */}
        <mesh position={[0, 0.8, 0]}>
          <cylinderGeometry args={[0.12, 0.12, 1.4, 16]} />
          <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.85} />
        </mesh>
      </group>

      {/* Left Output Side Gear */}
      <group position={[-0.55, 0, 0]} rotation={[0, 0, leftAxleAngle]}>
        <mesh geometry={sideGearGeo} rotation={[0, Math.PI / 2, 0]}>
          <meshStandardMaterial color="#2563EB" roughness={0.3} metalness={0.7} />
        </mesh>
        {/* Left Axle Shaft */}
        <mesh position={[-0.9, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.16, 0.16, 1.6, 16]} />
          <meshStandardMaterial color="#334155" roughness={0.32} metalness={0.75} />
        </mesh>
      </group>

      {/* Right Output Side Gear */}
      <group position={[0.55, 0, 0]} rotation={[0, 0, rightAxleAngle]}>
        <mesh geometry={sideGearGeo} rotation={[0, Math.PI / 2, 0]}>
          <meshStandardMaterial color="#2563EB" roughness={0.3} metalness={0.7} />
        </mesh>
        {/* Right Axle Shaft */}
        <mesh position={[0.9, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.16, 0.16, 1.6, 16]} />
          <meshStandardMaterial color="#334155" roughness={0.32} metalness={0.75} />
        </mesh>
      </group>

      {/* Dual Motor Electric Axle Housings / End Caps */}
      <group position={[-1.75, 0, 0]}>
        <mesh rotation={[0, Math.PI / 2, 0]}>
          <cylinderGeometry args={[0.8, 0.8, 0.9, 24]} />
          <meshStandardMaterial color="#0F172A" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0.45, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[0.8, 0.05, 16, 32]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.25} metalness={0.8} />
        </mesh>
      </group>

      <group position={[1.75, 0, 0]}>
        <mesh rotation={[0, Math.PI / 2, 0]}>
          <cylinderGeometry args={[0.8, 0.8, 0.9, 24]} />
          <meshStandardMaterial color="#0F172A" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[-0.45, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[0.8, 0.05, 16, 32]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.25} metalness={0.8} />
        </mesh>
      </group>
    </group>
  );
};
