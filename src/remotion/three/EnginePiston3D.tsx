import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";

export type EnginePiston3DProps = {
  boosted?: boolean;
};

const CRANK_Y = -0.82;
const CRANK_RADIUS = 0.34;
const ROD_LENGTH = 1.02;
const HEAD_Y = 1.18;

const EXHAUST_PARTICLE_COUNT = 8;

export const EnginePiston3D: React.FC<EnginePiston3DProps> = ({ boosted = false }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const timeSec = frame / fps;
  // 1.5x faster cycle when boosted
  const cyclesPerSec = boosted ? 2.4 : 1.6;
  const crankAngle = timeSec * Math.PI * 2 * cyclesPerSec;
  const cycleAngle = ((crankAngle % (Math.PI * 4)) + Math.PI * 4) % (Math.PI * 4);

  // Articulated crank-slider kinematics (deterministic)
  const crankPinX = Math.sin(crankAngle) * CRANK_RADIUS;
  const crankPinY = CRANK_Y + Math.cos(crankAngle) * CRANK_RADIUS;
  const pistonPinY =
    crankPinY + Math.sqrt(Math.max(0.01, ROD_LENGTH * ROD_LENGTH - crankPinX * crankPinX));
  const rodMidX = crankPinX * 0.5;
  const rodMidY = (crankPinY + pistonPinY) * 0.5;
  const rodAngle = Math.atan2(crankPinX, pistonPinY - crankPinY);

  // Piston crown top sits slightly above wrist pin
  const pistonCenterY = pistonPinY + 0.14;

  // 4-stroke valve timing: intake (0..PI), exhaust (3PI..4PI)
  const intakeLift =
    cycleAngle < Math.PI ? Math.sin(cycleAngle) * 0.13 : 0;
  const exhaustLift =
    cycleAngle > Math.PI * 3 ? Math.sin(cycleAngle - Math.PI * 3) * 0.13 : 0;

  // Combustion glow flash near TDC on power stroke (1.85PI..2.85PI)
  const combStart = Math.PI * 1.85;
  const combEnd = Math.PI * 2.85;
  const combStrength =
    cycleAngle >= combStart && cycleAngle <= combEnd
      ? Math.sin(((cycleAngle - combStart) / (combEnd - combStart)) * Math.PI)
      : 0;

  const combCoreRadius = (boosted ? 0.34 : 0.23) * (0.55 + combStrength * 0.75);
  const combHaloRadius = (boosted ? 0.56 : 0.4) * (0.55 + combStrength * 0.65);

  // Exhaust particle push speed & intake count
  const intakeParticleCount = boosted ? 12 : 4;

  return (
    <group position={[0, 0.28, 0]} scale={0.78} rotation={[0.08, -0.18, 0]}>
      {/* Transparent glass-like cylinder wall */}
      <mesh position={[0, 0.44, 0]}>
        <cylinderGeometry args={[0.64, 0.64, 1.48, 32, 1, true]} />
        <meshStandardMaterial
          color={boosted ? "#7DD3FC" : "#93C5FD"}
          roughness={0.18}
          metalness={0.1}
          transparent
          opacity={0.25}
          depthWrite={false}
          side={2}
        />
      </mesh>

      {/* Top & bottom cylinder flange rings */}
      <mesh position={[0, 1.16, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.66, 0.045, 12, 36]} />
        <meshStandardMaterial color="#64748B" roughness={0.35} metalness={0.55} />
      </mesh>
      <mesh position={[0, -0.3, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.66, 0.045, 12, 36]} />
        <meshStandardMaterial color="#64748B" roughness={0.35} metalness={0.55} />
      </mesh>

      {/* Cylinder head cap */}
      <mesh position={[0, HEAD_Y + 0.09, 0]}>
        <cylinderGeometry args={[0.72, 0.72, 0.18, 32]} />
        <meshStandardMaterial color="#475569" roughness={0.42} metalness={0.45} />
      </mesh>

      {/* Spark plug */}
      <group position={[0, HEAD_Y + 0.25, 0]}>
        <mesh position={[0, 0.14, 0]}>
          <cylinderGeometry args={[0.065, 0.075, 0.26, 16]} />
          <meshStandardMaterial color="#F8FAFC" roughness={0.35} metalness={0.1} />
        </mesh>
        <mesh position={[0, 0.0, 0]}>
          <cylinderGeometry args={[0.085, 0.085, 0.08, 16]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.3} metalness={0.5} />
        </mesh>
        <mesh position={[0, -0.22, 0]}>
          <cylinderGeometry args={[0.025, 0.025, 0.16, 10]} />
          <meshStandardMaterial
            color="#FDE047"
            emissive="#F59E0B"
            emissiveIntensity={0.4 + combStrength * 1.1}
            roughness={0.25}
          />
        </mesh>
      </group>

      {/* Intake poppet valve (left) */}
      <group position={[-0.25, HEAD_Y - intakeLift, 0]}>
        <mesh position={[0, 0.2, 0]}>
          <cylinderGeometry args={[0.028, 0.028, 0.42, 12]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.3} metalness={0.6} />
        </mesh>
        <mesh position={[0, -0.02, 0]}>
          <cylinderGeometry args={[0.14, 0.16, 0.045, 18]} />
          <meshStandardMaterial
            color={boosted ? "#38BDF8" : "#94A3B8"}
            emissive={boosted && intakeLift > 0.01 ? "#0EA5E9" : "#000000"}
            emissiveIntensity={boosted && intakeLift > 0.01 ? 0.4 : 0}
            roughness={0.32}
            metalness={0.55}
          />
        </mesh>
      </group>

      {/* Exhaust poppet valve (right) */}
      <group position={[0.25, HEAD_Y - exhaustLift, 0]}>
        <mesh position={[0, 0.2, 0]}>
          <cylinderGeometry args={[0.028, 0.028, 0.42, 12]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.3} metalness={0.6} />
        </mesh>
        <mesh position={[0, -0.02, 0]}>
          <cylinderGeometry args={[0.14, 0.16, 0.045, 18]} />
          <meshStandardMaterial
            color="#EA580C"
            emissive={exhaustLift > 0.01 ? "#EA580C" : "#000000"}
            emissiveIntensity={exhaustLift > 0.01 ? 0.45 : 0}
            roughness={0.35}
            metalness={0.5}
          />
        </mesh>
      </group>

      {/* Left intake runner pipe */}
      <group position={[-0.98, 1.02, 0]} rotation={[0, 0, Math.PI / 2 - 0.18]}>
        <mesh>
          <cylinderGeometry args={[0.18, 0.2, 0.85, 20]} />
          <meshStandardMaterial
            color={boosted ? "#60A5FA" : "#94A3B8"}
            roughness={0.3}
            metalness={0.5}
          />
        </mesh>
      </group>

      {/* Right exhaust pipe */}
      <group position={[0.98, 1.02, 0]} rotation={[0, 0, -Math.PI / 2 + 0.18]}>
        <mesh>
          <cylinderGeometry args={[0.19, 0.17, 0.88, 20]} />
          <meshStandardMaterial color="#C2410C" roughness={0.44} metalness={0.42} />
        </mesh>
      </group>

      {/* Metallic piston */}
      <group position={[0, pistonCenterY, 0]}>
        <mesh>
          <cylinderGeometry args={[0.58, 0.58, 0.44, 28]} />
          <meshStandardMaterial color="#94A3B8" roughness={0.28} metalness={0.62} />
        </mesh>
        {/* Top crown highlight */}
        <mesh position={[0, 0.225, 0]}>
          <cylinderGeometry args={[0.55, 0.55, 0.02, 28]} />
          <meshStandardMaterial
            color={combStrength > 0.1 ? "#FDE68A" : "#CBD5E1"}
            emissive="#F97316"
            emissiveIntensity={combStrength * (boosted ? 0.7 : 0.4)}
            roughness={0.25}
            metalness={0.65}
          />
        </mesh>
        {/* Compression rings */}
        <mesh position={[0, 0.12, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.585, 0.018, 8, 28]} />
          <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0.04, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.585, 0.018, 8, 28]} />
          <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.7} />
        </mesh>
        {/* Wrist pin */}
        <mesh position={[0, -0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.09, 0.09, 0.88, 16]} />
          <meshStandardMaterial color="#475569" roughness={0.28} metalness={0.72} />
        </mesh>
      </group>

      {/* Connecting rod */}
      <group position={[rodMidX, rodMidY, 0]} rotation={[0, 0, -rodAngle]}>
        <mesh>
          <boxGeometry args={[0.13, ROD_LENGTH, 0.12]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.3} metalness={0.65} />
        </mesh>
      </group>

      {/* Crankshaft & counterweight disc */}
      <group position={[0, CRANK_Y, 0]}>
        <mesh rotation={[Math.PI / 2, 0, -crankAngle]}>
          <cylinderGeometry args={[0.48, 0.48, 0.16, 28]} />
          <meshStandardMaterial color="#334155" roughness={0.38} metalness={0.55} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.14, 0.14, 0.36, 18]} />
          <meshStandardMaterial color="#64748B" roughness={0.28} metalness={0.7} />
        </mesh>
        {/* Crank arm & pin */}
        <group rotation={[0, 0, -crankAngle]}>
          <mesh position={[0, CRANK_RADIUS * 0.5, 0.11]}>
            <boxGeometry args={[0.18, CRANK_RADIUS + 0.14, 0.08]} />
            <meshStandardMaterial color="#64748B" roughness={0.3} metalness={0.65} />
          </mesh>
          <mesh position={[0, CRANK_RADIUS, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.085, 0.085, 0.3, 16]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.28} metalness={0.55} />
          </mesh>
        </group>
      </group>

      {/* Combustion glow flash near TDC */}
      {combStrength > 0.04 ? (
        <group position={[0, Math.min(HEAD_Y - 0.14, pistonCenterY + 0.36), 0]}>
          <mesh>
            <sphereGeometry args={[combCoreRadius, 16, 16]} />
            <meshStandardMaterial
              color="#FEF08A"
              emissive="#FACC15"
              emissiveIntensity={boosted ? 1.5 : 1.0}
              transparent
              opacity={Math.min(1, combStrength * 1.1)}
              depthWrite={false}
            />
          </mesh>
          <mesh>
            <sphereGeometry args={[combHaloRadius, 16, 16]} />
            <meshStandardMaterial
              color="#F97316"
              emissive="#EA580C"
              emissiveIntensity={boosted ? 1.1 : 0.75}
              transparent
              opacity={combStrength * (boosted ? 0.65 : 0.45)}
              depthWrite={false}
            />
          </mesh>
        </group>
      ) : null}

      {/* Intake air particles (left side — denser & bright cyan when boosted) */}
      {Array.from({ length: intakeParticleCount }, (_, i) => {
        const speed = boosted ? 1.1 : 0.65;
        const t = (timeSec * speed + i / intakeParticleCount) % 1;
        const x = -1.62 + t * 1.18;
        const laneOffset = ((i % 3) - 1) * (boosted ? 0.09 : 0.05);
        const y = 1.12 - t * 0.12 + laneOffset + Math.sin(t * Math.PI * 2 + i) * 0.03;
        const z = Math.cos(t * Math.PI * 2 + i) * (boosted ? 0.12 : 0.05);
        const scale = (boosted ? 0.92 : 0.68) * (0.7 + 0.35 * Math.sin(t * Math.PI));

        return (
          <mesh key={`intake-p-${i}`} position={[x, y, z]} scale={scale}>
            <sphereGeometry args={[boosted ? 0.078 : 0.06, 12, 12]} />
            <meshStandardMaterial
              color={boosted ? (i % 2 === 0 ? "#38BDF8" : "#0EA5E9") : "#BAE6FD"}
              emissive={boosted ? "#0EA5E9" : "#7DD3FC"}
              emissiveIntensity={boosted ? 0.65 : 0.15}
              roughness={0.28}
              transparent={!boosted}
              opacity={boosted ? 0.98 : 0.55}
            />
          </mesh>
        );
      })}

      {/* Hot orange exhaust gas particles (right side) */}
      {Array.from({ length: EXHAUST_PARTICLE_COUNT }, (_, i) => {
        const speed = boosted ? 1.0 : 0.72;
        const t = (timeSec * speed + i / EXHAUST_PARTICLE_COUNT) % 1;
        const x = 0.64 + t * 1.02;
        const y = 1.02 + Math.sin(t * Math.PI * 2.1 + i) * 0.12 + t * 0.22;
        const z = Math.cos(t * Math.PI * 1.7 + i) * 0.1;
        const scale = (0.72 + t * 0.55) * Math.sin(t * Math.PI);

        return (
          <mesh key={`exhaust-p-${i}`} position={[x, y, z]} scale={Math.max(0.01, scale)}>
            <sphereGeometry args={[0.085, 12, 12]} />
            <meshStandardMaterial
              color={i % 2 === 0 ? "#FB923C" : "#EA580C"}
              emissive="#EA580C"
              emissiveIntensity={0.55}
              roughness={0.35}
              transparent
              opacity={Math.max(0, 1 - t * 0.65)}
            />
          </mesh>
        );
      })}
    </group>
  );
};
