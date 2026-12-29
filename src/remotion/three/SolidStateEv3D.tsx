import React, { useMemo } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { extrudeClean, createRingShape, Z_LAYER_STEP } from "./helpers/geometry";

const CELL_COUNT = 4;

export const SolidStateEv3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeSec = frame / fps;

  // Pulsing thermal dissipation wave across cells
  const thermalPulse = Math.sin(timeSec * Math.PI * 1.5) * 0.5 + 0.5;

  const ringShape = useMemo(() => createRingShape(0.48, 0.42), []);
  const ringGeom = useMemo(() => extrudeClean(ringShape, 0.08, 0.01), [ringShape]);

  return (
    <group position={[0, 0, 0]} scale={0.88} rotation={[0.28, -0.34, 0]}>
      {/* Bottom cooling plate base */} 
      <mesh position={[0, -1.02, 0]}>
        <boxGeometry args={[2.2, 0.12, 1.2]} />
        <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.65} />
      </mesh>

      {/* Liquid cooling channels embedded in base */} 
      {[-0.35, 0, 0.35].map((zPos, idx) => (
        <mesh key={`channel-${idx}`} position={[0, -0.95, zPos]} rotation={[0, Math.PI / 2, 0]}>
          <cylinderGeometry args={[0.07, 0.07, 1.9, 16]} />
          <meshStandardMaterial 
            color={idx % 2 === 0 ? "#0284C7" : "#38BDF8"} 
            emissive="#0284C7"
            emissiveIntensity={0.3}
            roughness={0.2}
            metalness={0.8}
          />
        </mesh>
      ))}

      {/* 4 Solid-State Battery Cells stacked with Z_LAYER_STEP spacing */} 
      {Array.from({ length: CELL_COUNT }, (_, i) => {
        const xPos = -0.9 + i * 0.6;
        const cellTempColor = i === 1 || i === 2 ? (
          thermalPulse > 0.6 ? "#EF4444" : "#F59E0B"
        ) : "#10B981";

        return (
          <group key={`cell-${i}`} position={[xPos, 0, 0]}>
            {/* Anode current collector */} 
            <mesh position={[-0.22, 0, Z_LAYER_STEP]}>
              <boxGeometry args={[0.06, 1.3, 0.85]} />
              <meshStandardMaterial color="#94A3B8" roughness={0.25} metalness={0.85} />
            </mesh>

            {/* Solid electrolyte separator layer */} 
            <mesh position={[-0.07, 0, Z_LAYER_STEP * 2]}>
              <boxGeometry args={[0.12, 1.34, 0.89]} />
              <meshStandardMaterial 
                color="#E2E8F0" 
                roughness={0.15} 
                metalness={0.1} 
                transparent 
                opacity={0.88} 
              />
            </mesh>

            {/* Cathode active material layer */} 
            <mesh position={[0.1, 0, Z_LAYER_STEP * 3]}>
              <boxGeometry args={[0.2, 1.3, 0.85]} />
              <meshStandardMaterial 
                color={cellTempColor} 
                roughness={0.35} 
                metalness={0.4} 
                emissive={cellTempColor}
                emissiveIntensity={i === 1 ? thermalPulse * 0.4 : 0.1}
              />
            </mesh>

            {/* Outer ceramic pouch / casing frame */} 
            <mesh position={[0, 0, 0]}>
              <boxGeometry args={[0.54, 1.42, 0.96]} />
              <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
            </mesh>
          </group>
        );
      })}

      {/* Top busbar power connectors */} 
      <mesh position={[0, 0.82, 0]}>
        <boxGeometry args={[2.0, 0.08, 0.8]} />
        <meshStandardMaterial color="#F59E0B" roughness={0.2} metalness={0.85} />
      </mesh>

      {/* Thermal sensor module utilizing extruded ring helper */} 
      <group position={[0.75, 0.65, 0.5]} rotation={[Math.PI / 2, 0, 0]}>
        <mesh geometry={ringGeom}>
          <meshStandardMaterial color="#DC2626" roughness={0.3} metalness={0.6} />
        </mesh>
        <mesh position={[0, 0, 0]}>
          <cylinderGeometry args={[0.12, 0.12, 0.1, 16]} />
          <meshStandardMaterial color="#F1F5F9" roughness={0.2} metalness={0.3} />
        </mesh>
      </group>
    </group>
  );
};
