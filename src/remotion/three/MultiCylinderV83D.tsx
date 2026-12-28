import React, { useMemo, useEffect } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { extrudeClean, createVentilatedDiscShape, Z_LAYER_STEP } from "./helpers/geometry";

export const MultiCylinderV83D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const time = (frame / fps) * Math.PI;

  const flywheelShape = useMemo(() => {
    return createVentilatedDiscShape({
      outerRadius: 0.65,
      innerRadius: 0.18,
      holeCount: 6,
      holeRadius: 0.06,
      holeRingRadius: 0.4,
    });
  }, []);

  const flywheelGeo = useMemo(() => {
    return extrudeClean(flywheelShape, 0.12, 0.02);
  }, [flywheelShape]);

  useEffect(() => {
    return () => {
      flywheelGeo.dispose();
    };
  }, [flywheelGeo]);

  const pistonPositions = [-0.9, -0.5, -0.1, 0.3, 0.7, 1.1];

  return (
    <group position={[0, -0.1, 0]} scale={0.78} rotation={[0.32, -0.38, 0]}>
      {/* V8 Engine Block Main Castings */}
      <mesh position={[0, 0.05, 0]}>
        <boxGeometry args={[2.5, 0.9, 1.2]} />
        <meshStandardMaterial color="#475569" roughness={0.35} metalness={0.6} />
      </mesh>

      {/* Crankshaft & Main Bearings Center Hub */}
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.32, 0.32, 2.7, 24]} />
        <meshStandardMaterial color="#64748B" roughness={0.25} metalness={0.75} />
      </mesh>

      {/* Flywheel / Harmonic Balancer */}
      <mesh geometry={flywheelGeo} position={[-1.35 - Z_LAYER_STEP * 2, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
        <meshStandardMaterial color="#F97316" roughness={0.3} metalness={0.5} />
      </mesh>

      {/* V-Bank Cylinders and Reciprocating Pistons */}
      {pistonPositions.map((xPos, idx) => {
        const bankAngle = idx % 2 === 0 ? 0.45 : -0.45;
        const strokeOffset = Math.sin(time * 2 + idx * 0.8) * 0.22;

        return (
          <group key={`cylinder-bank-${idx}`} position={[xPos, 0.2, 0]} rotation={[bankAngle, 0, 0]}>
            {/* Cylinder Sleeve */}
            <mesh position={[0, 0.4, 0]}>
              <cylinderGeometry args={[0.22, 0.22, 0.7, 20]} />
              <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
            </mesh>

            {/* Moving Piston */}
            <group position={[0, 0.25 + strokeOffset, 0]}>
              <mesh>
                <cylinderGeometry args={[0.19, 0.19, 0.28, 20]} />
                <meshStandardMaterial color="#38BDF8" roughness={0.2} metalness={0.8} />
              </mesh>
              {/* Piston pin ring */}
              <mesh position={[0, 0, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.07, 0.07, 0.22, 16]} />
                <meshStandardMaterial color="#CBD5E1" roughness={0.15} metalness={0.85} />
              </mesh>
            </group>
          </group>
        );
      })}

      {/* Intake / Exhaust Manifolds (Side rails) */}
      <mesh position={[0, 0.55, 0.75]}>
        <boxGeometry args={[2.4, 0.2, 0.25]} />
        <meshStandardMaterial color="#DC2626" roughness={0.3} metalness={0.4} />
      </mesh>
      <mesh position={[0, 0.55, -0.75]}>
        <boxGeometry args={[2.4, 0.2, 0.25]} />
        <meshStandardMaterial color="#2563EB" roughness={0.3} metalness={0.4} />
      </mesh>
    </group>
  );
};
