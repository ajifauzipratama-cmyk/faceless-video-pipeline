import React, { useMemo } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { createRingShape, createSpurGearShape, extrudeClean, Z_LAYER_STEP } from "./helpers/geometry";

const CYLINDER_COUNT = 4;

export const DirectInjectionFuel3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeSec = frame / fps;

  const cycleProgress = (timeSec * 1.5) % 1;
  const railPressurePulse = Math.sin(timeSec * 8) * 0.05;

  const railFlangeShape = useMemo(() => createRingShape(0.32, 0.22), []);
  const railFlangeGeo = useMemo(() => extrudeClean(railFlangeShape, 0.15), [railFlangeShape]);

  const pumpGearShape = useMemo(() => createSpurGearShape({ teeth: 14, outerRadius: 0.42, rootRadius: 0.32, boreRadius: 0.12 }), []);
  const pumpGearGeo = useMemo(() => extrudeClean(pumpGearShape, 0.2), [pumpGearShape]);

  return (
    <group position={[0, -0.1, 0]} scale={0.82} rotation={[0.32, -0.38, 0]}>
      {/* Aluminum Engine Block Cutaway Base */}
      <mesh position={[0, -0.72, 0]}>
        <boxGeometry args={[3.2, 0.9, 1.4]} />
        <meshStandardMaterial color="#64748B" roughness={0.35} metalness={0.55} />
      </mesh>

      {/* Cylinder Bores (4 inline) */}
      {Array.from({ length: CYLINDER_COUNT }, (_, i) => {
        const xPos = -1.1 + i * 0.73;
        return (
          <group key={`cylinder-${i}`} position={[xPos, -0.22, 0]}>
            {/* Cylinder bore cavity wall */}
            <mesh position={[0, 0, 0]}>
              <cylinderGeometry args={[0.28, 0.28, 0.9, 24, 1, true]} />
              <meshStandardMaterial color="#334155" roughness={0.25} metalness={0.7} side={2} />
            </mesh>

            {/* Moving Piston */}
            {(() => {
              const pistonPhase = cycleProgress * Math.PI * 2 + i * 1.57;
              const pistonY = Math.sin(pistonPhase) * 0.22;
              return (
                <group position={[0, pistonY, 0]}>
                  {/* Piston head */}
                  <mesh position={[0, 0, 0]}>
                    <cylinderGeometry args={[0.26, 0.26, 0.24, 24]} />
                    <meshStandardMaterial color="#94A3B8" roughness={0.3} metalness={0.65} />
                  </mesh>
                  {/* Piston crown combustion bowl */}
                  <mesh position={[0, 0.13 + Z_LAYER_STEP, 0]} rotation={[Math.PI / 2, 0, 0]}>
                    <cylinderGeometry args={[0.16, 0.16, 0.05, 18]} />
                    <meshStandardMaterial color="#475569" roughness={0.4} metalness={0.5} />
                  </mesh>
                </group>
              );
            })()}

            {/* Direct Fuel Injector (angled nozzle into combustion chamber) */}
            <group position={[0.12, 0.52, 0]} rotation={[0, 0, -0.25]}>
              {/* Injector body */}
              <mesh>
                <cylinderGeometry args={[0.07, 0.09, 0.45, 16]} />
                <meshStandardMaterial color="#1E293B" roughness={0.3} metalness={0.8} />
              </mesh>
              {/* Solenoid connector head */}
              <mesh position={[0, 0.26, 0]}>
                <boxGeometry args={[0.14, 0.12, 0.14]} />
                <meshStandardMaterial color="#2563EB" roughness={0.4} metalness={0.3} />
              </mesh>
              {/* High-pressure fuel mist spray pulse */}
              {(() => {
                const sprayPulse = (cycleProgress * 3 + i * 0.25) % 1;
                const sprayScale = 0.4 + sprayPulse * 0.8;
                const sprayOpacity = Math.max(0, 1 - sprayPulse);
                if (sprayOpacity <= 0) return null;
                return (
                  <mesh position={[0, -0.32, 0]} scale={[sprayScale, sprayScale * 1.5, sprayScale]} rotation={[Math.PI, 0, 0]}>
                    <coneGeometry args={[0.18, 0.5, 16]} />
                    <meshStandardMaterial
                      color="#38BDF8"
                      emissive="#0284C7"
                      emissiveIntensity={0.8}
                      transparent
                      opacity={sprayOpacity * 0.65}
                      roughness={0.1}
                    />
                  </mesh>
                );
              })()}
            </group>
          </group>
        );
      })}

      {/* High Pressure Fuel Rail (Main horizontal conduit tube) */}
      <group position={[0, 0.82 + railPressurePulse, 0]}>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.2, 0.2, 3.2, 28]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.22} metalness={0.85} />
        </mesh>

        {/* Rail mounting flanges & sensor brackets */}
        {[-1.2, -0.4, 0.4, 1.2].map((fx, idx) => (
          <mesh key={`rail-flange-${idx}`} position={[fx, 0, 0]} rotation={[Math.PI / 2, 0, 0]} geometry={railFlangeGeo}>
            <meshStandardMaterial color="#94A3B8" roughness={0.28} metalness={0.65} />
          </mesh>
        ))}

        {/* Fuel Pressure Sensor Unit */}
        <group position={[0.8, 0.24, 0]}>
          <mesh>
            <cylinderGeometry args={[0.12, 0.12, 0.28, 16]} />
            <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.75} />
          </mesh>
          <mesh position={[0, 0.18, 0]}>
            <boxGeometry args={[0.16, 0.1, 0.16]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.35} metalness={0.3} />
          </mesh>
        </group>
      </group>

      {/* High Pressure Mechanical Fuel Pump (driven by camshaft) */}
      <group position={[-1.65, 0.28, 0]}>
        {/* Pump housing body */}
        <mesh position={[0, 0, 0]}>
          <cylinderGeometry args={[0.34, 0.34, 0.65, 24]} />
          <meshStandardMaterial color="#94A3B8" roughness={0.3} metalness={0.6} />
        </mesh>

        {/* Mechanical Pump Drive Spur Gear */}
        <mesh position={[0, 0.42 + Z_LAYER_STEP, 0]} rotation={[Math.PI / 2, 0, timeSec * 3]} geometry={pumpGearGeo}>
          <meshStandardMaterial color="#F97316" roughness={0.28} metalness={0.45} />
        </mesh>

        {/* Inlet & outlet high pressure fittings */}
        <mesh position={[-0.32, 0.15, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.09, 0.09, 0.3, 16]} />
          <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.7} />
        </mesh>
        <mesh position={[0.32, 0.25, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.08, 0.08, 0.3, 16]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.25} metalness={0.8} />
        </mesh>
      </group>
    </group>
  );
};
