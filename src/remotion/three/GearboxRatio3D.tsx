import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";

const GEAR_THICKNESS = 0.32;

type SpurGearProps = {
  position: [number, number, number];
  rotationZ: number;
  teeth: number;
  pitchRadius: number;
  bodyColor: string;
  hubColor: string;
};

const SpurGear: React.FC<SpurGearProps> = ({
  position,
  rotationZ,
  teeth,
  pitchRadius,
  bodyColor,
  hubColor,
}) => {
  const rootRadius = pitchRadius - 0.08;
  const toothDepth = 0.17;
  const toothWidth = Math.max(0.08, (2 * Math.PI * pitchRadius) / (teeth * 2.15));
  const toothAngles = Array.from({ length: teeth }, (_, i) => (i * Math.PI * 2) / teeth);

  return (
    <group position={position} rotation={[0, 0, rotationZ]}>
      {/* Main gear body */}
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[rootRadius, rootRadius, GEAR_THICKNESS, Math.max(24, teeth * 2)]} />
        <meshStandardMaterial color={bodyColor} roughness={0.32} metalness={0.18} />
      </mesh>

      {/* Recessed center ring */}
      <mesh position={[0, 0, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[rootRadius * 0.62, rootRadius * 0.62, GEAR_THICKNESS + 0.04, 24]} />
        <meshStandardMaterial color={hubColor} roughness={0.34} metalness={0.22} />
      </mesh>

      {/* Axle pin */}
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.13, 0.13, GEAR_THICKNESS + 0.16, 18]} />
        <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.55} />
      </mesh>

      {/* Radial teeth */}
      {toothAngles.map((angle, idx) => (
        <group key={`tooth-${idx}`} rotation={[0, 0, angle]}>
          <mesh position={[pitchRadius + toothDepth * 0.12, 0, 0]}>
            <boxGeometry args={[toothDepth, toothWidth, GEAR_THICKNESS * 0.94]} />
            <meshStandardMaterial color={bodyColor} roughness={0.32} metalness={0.18} />
          </mesh>
        </group>
      ))}
    </group>
  );
};

export const GearboxRatio3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const baseAngle = (frame / fps) * Math.PI * 0.75;

  return (
    <group position={[-0.08, 0.12, 0]} scale={0.74} rotation={[0.16, -0.2, 0]}>
      {/* Small gear: 8 teeth, 3x speed */}
      <SpurGear
        position={[-1.0, 0, 0]}
        rotationZ={baseAngle * 3}
        teeth={8}
        pitchRadius={0.38}
        bodyColor="#F97316"
        hubColor="#FDBA74"
      />

      {/* Large gear: 24 teeth, 1x speed (counter-rotating, half-tooth phase offset) */}
      <SpurGear
        position={[0.64, 0, 0]}
        rotationZ={-baseAngle + Math.PI / 24}
        teeth={24}
        pitchRadius={1.14}
        bodyColor="#2563EB"
        hubColor="#60A5FA"
      />
    </group>
  );
};
