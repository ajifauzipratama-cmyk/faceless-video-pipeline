import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";

const TUBE_COUNT = 6;
const FIN_COUNT = 10;
const PARTICLE_COUNT = 18;

const TUBE_Y_POSITIONS = Array.from({ length: TUBE_COUNT }, (_, i) => {
  const t = i / (TUBE_COUNT - 1);
  return -0.62 + t * 1.24;
});

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpColorHex(t: number): string {
  const clamped = Math.min(1, Math.max(0, t));
  // Smooth transition: red-orange (#EF4444) -> amber (#F59E0B) -> bright sky blue (#0EA5E9)
  let r: number;
  let g: number;
  let b: number;
  if (clamped < 0.45) {
    const p = clamped / 0.45;
    r = Math.round(lerp(239, 245, p));
    g = Math.round(lerp(68, 158, p));
    b = Math.round(lerp(68, 11, p));
  } else {
    const p = (clamped - 0.45) / 0.55;
    r = Math.round(lerp(245, 14, p));
    g = Math.round(lerp(158, 165, p));
    b = Math.round(lerp(11, 233, p));
  }
  return `rgb(${r}, ${g}, ${b})`;
}

export const IntercoolerFlow3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const timeSec = frame / fps;

  return (
    <group position={[0, 0.08, 0]} scale={0.9} rotation={[0.12, -0.16, 0]}>
      {/* Top & bottom aluminum frame rails */}
      <mesh position={[0, 0.78, 0]}>
        <boxGeometry args={[1.72, 0.09, 0.4]} />
        <meshStandardMaterial color="#94A3B8" roughness={0.3} metalness={0.62} />
      </mesh>
      <mesh position={[0, -0.78, 0]}>
        <boxGeometry args={[1.72, 0.09, 0.4]} />
        <meshStandardMaterial color="#94A3B8" roughness={0.3} metalness={0.62} />
      </mesh>

      {/* 6 horizontal cooling tubes */}
      {TUBE_Y_POSITIONS.map((ty, idx) => (
        <mesh key={`tube-${idx}`} position={[0, ty, 0]}>
          <boxGeometry args={[1.64, 0.11, 0.34]} />
          <meshStandardMaterial
            color={idx % 2 === 0 ? "#E2E8F0" : "#CBD5E1"}
            roughness={0.28}
            metalness={0.6}
          />
        </mesh>
      ))}

      {/* Vertical cooling fin ribs */}
      {Array.from({ length: FIN_COUNT }, (_, i) => {
        const fx = -0.72 + (i / (FIN_COUNT - 1)) * 1.44;
        return (
          <mesh key={`fin-${i}`} position={[fx, 0, 0]}>
            <boxGeometry args={[0.025, 1.46, 0.31]} />
            <meshStandardMaterial color="#94A3B8" roughness={0.36} metalness={0.55} />
          </mesh>
        );
      })}

      {/* Curved left end tank (hot side) */}
      <group position={[-0.94, 0, 0]}>
        <mesh>
          <cylinderGeometry args={[0.24, 0.24, 1.42, 24]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.62} />
        </mesh>
        <mesh position={[0, 0.71, 0]}>
          <sphereGeometry args={[0.24, 20, 14]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.62} />
        </mesh>
        <mesh position={[0, -0.71, 0]}>
          <sphereGeometry args={[0.24, 20, 14]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.62} />
        </mesh>
        {/* Warm inlet pipe */}
        <mesh position={[-0.34, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.17, 0.18, 0.52, 20]} />
          <meshStandardMaterial color="#EA580C" roughness={0.35} metalness={0.45} />
        </mesh>
      </group>

      {/* Curved right end tank (cool side) */}
      <group position={[0.94, 0, 0]}>
        <mesh>
          <cylinderGeometry args={[0.24, 0.24, 1.42, 24]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.62} />
        </mesh>
        <mesh position={[0, 0.71, 0]}>
          <sphereGeometry args={[0.24, 20, 14]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.62} />
        </mesh>
        <mesh position={[0, -0.71, 0]}>
          <sphereGeometry args={[0.24, 20, 14]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.62} />
        </mesh>
        {/* Cool outlet pipe */}
        <mesh position={[0.34, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.17, 0.18, 0.52, 20]} />
          <meshStandardMaterial color="#0284C7" roughness={0.3} metalness={0.48} />
        </mesh>
      </group>

      {/* 18 air particles: hot & spaced apart on left -> cool & tightly packed on right */}
      {Array.from({ length: PARTICLE_COUNT }, (_, i) => {
        const lane = i % TUBE_COUNT;
        const slotInLane = Math.floor(i / TUBE_COUNT);
        const lanePhaseOffset = (lane * 0.29) % 1;
        const u = (timeSec * 0.42 + slotInLane / 3 + lanePhaseOffset) % 1;
        // Nonlinear compression so particles bunch more tightly as they cool on the right
        const xNorm = 1 - Math.pow(1 - u, 1.55);
        const x = -1.58 + xNorm * 3.16;

        const tubeY = TUBE_Y_POSITIONS[lane];

        // Funnel smoothly from inlet pipe -> 6 tubes -> outlet pipe
        let y: number;
        if (x < -0.82) {
          const p = Math.min(1, Math.max(0, (x - -1.58) / (-0.82 - -1.58)));
          y = tubeY * p;
        } else if (x > 0.82) {
          const p = Math.min(1, Math.max(0, (x - 0.82) / (1.58 - 0.82)));
          y = tubeY * (1 - p);
        } else {
          y = tubeY + Math.sin(u * Math.PI * 6 + i) * 0.025;
        }

        const coolFactor = Math.min(1, Math.max(0, (x + 0.82) / 1.64));
        const color = lerpColorHex(coolFactor);
        const radius = lerp(0.085, 0.068, coolFactor);

        return (
          <mesh key={`ic-p-${i}`} position={[x, y, 0.27]}>
            <sphereGeometry args={[radius, 12, 12]} />
            <meshStandardMaterial
              color={color}
              emissive={color}
              emissiveIntensity={0.48}
              roughness={0.28}
            />
          </mesh>
        );
      })}
    </group>
  );
};
