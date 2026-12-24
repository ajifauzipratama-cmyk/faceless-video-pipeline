import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";

const GEAR_THICKNESS = 0.28;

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
  const toothDepth = 0.16;
  const toothWidth = Math.max(0.08, (2 * Math.PI * pitchRadius) / (teeth * 2.15));
  const toothAngles = Array.from({ length: teeth }, (_, i) => (i * Math.PI * 2) / teeth);

  return (
    <group position={position} rotation={[0, 0, rotationZ]}>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[rootRadius, rootRadius, GEAR_THICKNESS, Math.max(24, teeth * 2)]} />
        <meshStandardMaterial color={bodyColor} roughness={0.32} metalness={0.22} />
      </mesh>
      <mesh position={[0, 0, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[rootRadius * 0.6, rootRadius * 0.6, GEAR_THICKNESS + 0.04, 24]} />
        <meshStandardMaterial color={hubColor} roughness={0.34} metalness={0.25} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.12, 0.12, GEAR_THICKNESS + 0.14, 16]} />
        <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.6} />
      </mesh>
      {toothAngles.map((angle, idx) => (
        <group key={`tooth-${idx}`} rotation={[0, 0, angle]}>
          <mesh position={[pitchRadius + toothDepth * 0.12, 0, 0]}>
            <boxGeometry args={[toothDepth, toothWidth, GEAR_THICKNESS * 0.94]} />
            <meshStandardMaterial color={bodyColor} roughness={0.32} metalness={0.22} />
          </mesh>
        </group>
      ))}
    </group>
  );
};

type RingGearProps = {
  teeth: number;
  innerRadius: number;
  rotationZ: number;
  color: string;
};

const RingGear: React.FC<RingGearProps> = ({
  teeth,
  innerRadius,
  rotationZ,
  color,
}) => {
  const toothDepth = 0.16;
  const toothWidth = Math.max(0.08, (2 * Math.PI * innerRadius) / (teeth * 2.15));
  const toothAngles = Array.from({ length: teeth }, (_, i) => (i * Math.PI * 2) / teeth);

  return (
    <group rotation={[0, 0, rotationZ]}>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[innerRadius + 0.35, innerRadius + 0.35, GEAR_THICKNESS, 36]} />
        <meshStandardMaterial color={color} roughness={0.3} metalness={0.25} />
      </mesh>
      {toothAngles.map((angle, idx) => (
        <group key={`ring-tooth-${idx}`} rotation={[0, 0, angle]}>
          <mesh position={[innerRadius + toothDepth * 0.4, 0, 0]}>
            <boxGeometry args={[toothDepth * 0.8, toothWidth * 0.9, GEAR_THICKNESS * 0.94]} />
            <meshStandardMaterial color={color} roughness={0.3} metalness={0.25} />
          </mesh>
        </group>
      ))}
    </group>
  );
};

export const PlanetaryGear3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeSec = frame / fps;

  const sunSpeed = 1.8;
  const sunAngle = timeSec * sunSpeed;
  const carrierAngle = sunAngle * 0.35;

  const sunTeeth = 10;
  const planetTeeth = 12;
  const ringTeeth = 34;

  const sunRadius = 0.42;
  const planetRadius = 0.52;
  const centerDistance = sunRadius + planetRadius;

  const planetCount = 3;
  const planetAngles = Array.from({ length: planetCount }, (_, i) => (i * Math.PI * 2) / planetCount + carrierAngle);

  return (
    <group position={[0, 0.05, 0]} scale={0.78} rotation={[0.18, -0.22, 0]}>
      {/* Carrier plate background disc */}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -GEAR_THICKNESS * 0.7]}>
        <cylinderGeometry args={[centerDistance + 0.35, centerDistance + 0.35, 0.08, 32]} />
        <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.5} />
      </mesh>

      {/* Outer Ring Gear (fixed reference, dark charcoal/slate) */}
      <RingGear
        teeth={ringTeeth}
        innerRadius={centerDistance + planetRadius}
        rotationZ={timeSec * 0.05}
        color="#1E293B"
      />

      {/* Sun Gear (center, vibrant orange) */}
      <SpurGear
        position={[0, 0, 0]}
        rotationZ={sunAngle}
        teeth={sunTeeth}
        pitchRadius={sunRadius}
        bodyColor="#F97316"
        hubColor="#FDBA74"
      />

      {/* Planet Gears (3 orbiting gears, bright blue) */}
      {planetAngles.map((pAngle, idx) => {
        const px = Math.cos(pAngle) * centerDistance;
        const py = Math.sin(pAngle) * centerDistance;
        const planetRotation = -sunAngle * (sunTeeth / planetTeeth) + carrierAngle * 1.5;

        return (
          <React.Fragment key={`planet-${idx}`}>
            <SpurGear
              position={[px, py, 0]}
              rotationZ={planetRotation}
              teeth={planetTeeth}
              pitchRadius={planetRadius}
              bodyColor="#2563EB"
              hubColor="#93C5FD"
            />
            {/* Carrier axle pin connecting to planet center */}
            <mesh position={[px, py, GEAR_THICKNESS * 0.6]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.09, 0.09, GEAR_THICKNESS * 0.8, 16]} />
              <meshStandardMaterial color="#CBD5E1" roughness={0.25} metalness={0.65} />
            </mesh>
          </React.Fragment>
        );
      })}

      {/* Center output shaft hub */}
      <mesh position={[0, 0, GEAR_THICKNESS]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.22, 0.22, 0.2, 20]} />
        <meshStandardMaterial color="#0EA5E9" roughness={0.25} metalness={0.55} />
      </mesh>
    </group>
  );
};
