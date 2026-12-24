import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import type { Scene3DFocusSide, Scene3DSpeedMode } from "../../schema/manifest";

export type TurboFocusSide = Scene3DFocusSide;
export type TurboSpeedMode = Scene3DSpeedMode;

export type TurboCutaway3DProps = {
  cutaway?: boolean;
  focusSide?: TurboFocusSide;
  speedMode?: TurboSpeedMode;
  segmentDurationInFrames?: number;
};

const BLADE_COUNT = 9;
const PARTICLE_COUNT = 7;

export const TurboCutaway3D: React.FC<TurboCutaway3DProps> = ({
  cutaway = false,
  focusSide = "both",
  speedMode = "steady",
  segmentDurationInFrames = 120,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const timeSec = frame / fps;
  const totalSec = Math.max(0.5, segmentDurationInFrames / fps);
  const progress = Math.min(1, Math.max(0, frame / Math.max(1, segmentDurationInFrames - 1)));
  const spoolPhase = Math.max(0, (progress - 0.38) / 0.62);
  const spoolRamp = Math.pow(spoolPhase, 3);

  // Deterministic rotation & airflow speed
  const spinAngle =
    speedMode === "spool_up"
      ? (0.9 * progress + 5.4 * spoolRamp) * totalSec * Math.PI * 1.4
      : timeSec * Math.PI * 6;

  const particleTime =
    speedMode === "spool_up" ? (0.35 * progress + 1.45 * spoolRamp) * totalSec : timeSec;

  const bladeAngles = Array.from({ length: BLADE_COUNT }, (_, i) => (i * Math.PI * 2) / BLADE_COUNT);

  const isHotFocused = focusSide === "hot";
  const isColdFocused = focusSide === "cold";
  const isShaftFocused = focusSide === "shaft";
  const hotDimmed = isColdFocused;
  const coldDimmed = isHotFocused;

  const hotHousingMat = isShaftFocused
    ? { transparent: true as const, opacity: cutaway ? 0.16 : 0.4, depthWrite: false }
    : hotDimmed
      ? { transparent: true as const, opacity: cutaway ? 0.15 : 0.45, depthWrite: false }
      : cutaway
        ? { transparent: true as const, opacity: isHotFocused ? 0.26 : 0.28, depthWrite: false }
        : { transparent: false as const, opacity: 1, depthWrite: true };

  const coldHousingMat = isShaftFocused
    ? { transparent: true as const, opacity: cutaway ? 0.16 : 0.4, depthWrite: false }
    : coldDimmed
      ? { transparent: true as const, opacity: cutaway ? 0.15 : 0.45, depthWrite: false }
      : cutaway
        ? { transparent: true as const, opacity: isColdFocused ? 0.26 : 0.28, depthWrite: false }
        : { transparent: false as const, opacity: 1, depthWrite: true };

  const spoolGlow = speedMode === "spool_up" ? spoolPhase * 0.42 : 0;

  const hotBladeColor = hotDimmed ? "#9A6B56" : "#F97316";
  const hotHubColor = hotDimmed ? "#7C5B4B" : "#EA580C";
  const hotBladeEmissive = isHotFocused ? "#EA580C" : speedMode === "spool_up" ? "#EA580C" : "#000000";
  const hotBladeEmissiveIntensity = isHotFocused ? 0.45 : spoolGlow;

  const coldBladeColor = coldDimmed ? "#94A3B8" : "#38BDF8";
  const coldHubColor = coldDimmed ? "#94A3B8" : "#E2E8F0";
  const coldBladeEmissive = isColdFocused ? "#0EA5E9" : speedMode === "spool_up" ? "#0EA5E9" : "#000000";
  const coldBladeEmissiveIntensity = isColdFocused ? 0.45 : spoolGlow;

  const shaftColor = isShaftFocused ? "#E2E8F0" : "#64748B";
  const shaftEmissive = isShaftFocused ? "#F59E0B" : "#000000";
  const shaftEmissiveIntensity = isShaftFocused ? 0.18 : 0;

  const cartridgeMat = isShaftFocused
    ? { transparent: true as const, opacity: 0.3, depthWrite: false }
    : { transparent: false as const, opacity: 1, depthWrite: true };

  const hotParticleAlpha = hotDimmed ? 0.22 : isShaftFocused ? 0.35 : 1;
  const coldParticleAlpha = coldDimmed ? 0.22 : isShaftFocused ? 0.35 : 1;

  return (
    <group rotation={[0.08, -0.28, 0]}>
      {/* Central spinning shaft & bearing cartridge */}
      <group rotation={[spinAngle, 0, 0]}>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.11, 0.11, 1.98, 24]} />
          <meshStandardMaterial
            color={shaftColor}
            emissive={shaftEmissive}
            emissiveIntensity={shaftEmissiveIntensity}
            metalness={0.65}
            roughness={0.24}
          />
        </mesh>

        {/* Shaft collar accent rings (highlight 1:1 locked rotation when shaft is focused) */}
        {isShaftFocused ? (
          <>
            {[-0.42, 0, 0.42].map((rx) => (
              <mesh key={`collar-${rx}`} position={[rx, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
                <torusGeometry args={[0.145, 0.032, 10, 24]} />
                <meshStandardMaterial
                  color="#F59E0B"
                  emissive="#F59E0B"
                  emissiveIntensity={0.45}
                  roughness={0.28}
                  metalness={0.5}
                />
              </mesh>
            ))}
            {/* Keyway stripe rotating with shaft to make rotation unmistakably visible */}
            <mesh position={[0, 0.12, 0]}>
              <boxGeometry args={[1.4, 0.04, 0.05]} />
              <meshStandardMaterial
                color="#FBBF24"
                emissive="#F59E0B"
                emissiveIntensity={0.45}
                roughness={0.3}
              />
            </mesh>
          </>
        ) : null}
      </group>

      <mesh rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.28, 0.28, 0.58, 24]} />
        <meshStandardMaterial color="#334155" metalness={0.45} roughness={0.42} {...cartridgeMat} />
      </mesh>
      <mesh position={[0, 0.34, 0]}>
        <cylinderGeometry args={[0.1, 0.1, 0.24, 16]} />
        <meshStandardMaterial color="#475569" metalness={0.5} roughness={0.4} {...cartridgeMat} />
      </mesh>

      {/* Hot / Turbine side (left, x = -0.82) */}
      <group position={[-0.82, 0, 0]}>
        <mesh rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[0.58, 0.24, 16, 36]} />
          <meshStandardMaterial
            color={hotDimmed ? "#9A6B56" : "#C2410C"}
            roughness={0.45}
            metalness={0.35}
            {...hotHousingMat}
          />
        </mesh>
        {/* Exhaust inlet snout */}
        <mesh position={[0, -0.58, 0.22]} rotation={[0.35, 0, 0]}>
          <cylinderGeometry args={[0.21, 0.24, 0.62, 20]} />
          <meshStandardMaterial
            color={hotDimmed ? "#7C5B4B" : "#9A3412"}
            roughness={0.48}
            metalness={0.35}
            {...hotHousingMat}
          />
        </mesh>

        {/* Turbine impeller blades */}
        <group rotation={[spinAngle, 0, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.2, 0.14, 0.34, 18]} />
            <meshStandardMaterial
              color={hotHubColor}
              emissive={hotBladeEmissive}
              emissiveIntensity={hotBladeEmissiveIntensity * 0.6}
              roughness={0.32}
              metalness={0.55}
            />
          </mesh>
          {bladeAngles.map((angle, idx) => (
            <group key={`hot-blade-${idx}`} rotation={[angle, 0, 0]}>
              <mesh position={[0, 0.36, 0]} rotation={[0.28, 0.35, 0]}>
                <boxGeometry args={[0.28, 0.34, 0.05]} />
                <meshStandardMaterial
                  color={hotBladeColor}
                  emissive={hotBladeEmissive}
                  emissiveIntensity={hotBladeEmissiveIntensity}
                  roughness={0.3}
                  metalness={0.5}
                />
              </mesh>
            </group>
          ))}
        </group>
      </group>

      {/* Cold / Compressor side (right, x = +0.82) */}
      <group position={[0.82, 0, 0]}>
        <mesh rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[0.62, 0.25, 16, 36]} />
          <meshStandardMaterial
            color={coldDimmed ? "#94A3B8" : "#CBD5E1"}
            roughness={0.3}
            metalness={0.55}
            {...coldHousingMat}
          />
        </mesh>
        {/* Intake nozzle */}
        <mesh position={[0.38, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.26, 0.3, 0.42, 24]} />
          <meshStandardMaterial
            color="#94A3B8"
            roughness={0.32}
            metalness={0.58}
            {...coldHousingMat}
          />
        </mesh>
        {/* Compressed charge outlet pipe */}
        <mesh position={[0, 0.62, 0.2]} rotation={[-0.35, 0, 0]}>
          <cylinderGeometry args={[0.2, 0.23, 0.64, 20]} />
          <meshStandardMaterial
            color="#94A3B8"
            roughness={0.32}
            metalness={0.58}
            {...coldHousingMat}
          />
        </mesh>

        {/* Compressor impeller blades */}
        <group rotation={[spinAngle, 0, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.14, 0.21, 0.36, 18]} />
            <meshStandardMaterial
              color={coldHubColor}
              emissive={coldBladeEmissive}
              emissiveIntensity={coldBladeEmissiveIntensity * 0.5}
              roughness={0.25}
              metalness={0.65}
            />
          </mesh>
          {bladeAngles.map((angle, idx) => (
            <group key={`cold-blade-${idx}`} rotation={[angle, 0, 0]}>
              <mesh position={[0, 0.38, 0]} rotation={[0.28, -0.35, 0]}>
                <boxGeometry args={[0.28, 0.36, 0.05]} />
                <meshStandardMaterial
                  color={coldBladeColor}
                  emissive={coldBladeEmissive}
                  emissiveIntensity={coldBladeEmissiveIntensity}
                  roughness={0.25}
                  metalness={0.55}
                />
              </mesh>
            </group>
          ))}
        </group>
      </group>

      {/* Hot exhaust airflow particles (left side) */}
      {Array.from({ length: PARTICLE_COUNT }, (_, i) => {
        const t = (particleTime * 0.85 + i / PARTICLE_COUNT) % 1;
        let x: number;
        let y: number;
        let z: number;

        if (t < 0.45) {
          const p = t / 0.45;
          x = -1.65 + p * 0.78;
          y = -1.15 + p * 0.65;
          z = 0.26 * (1 - p);
        } else {
          const p = (t - 0.45) / 0.55;
          const swirl = p * Math.PI * 2.2;
          x = -0.82 - p * 0.55;
          y = Math.sin(swirl) * 0.52;
          z = Math.cos(swirl) * 0.52;
        }

        const scale = 0.75 + 0.4 * Math.sin(t * Math.PI);
        return (
          <mesh key={`hot-p-${i}`} position={[x, y, z]} scale={scale}>
            <sphereGeometry args={[0.075, 12, 12]} />
            <meshStandardMaterial
              color={i % 2 === 0 ? "#FB923C" : "#EA580C"}
              emissive="#EA580C"
              emissiveIntensity={hotDimmed ? 0.1 : isHotFocused ? 0.6 : 0.45}
              roughness={0.35}
              transparent={hotParticleAlpha < 1}
              opacity={hotParticleAlpha}
            />
          </mesh>
        );
      })}

      {/* Cold compressed airflow particles (right side) */}
      {Array.from({ length: PARTICLE_COUNT }, (_, i) => {
        const t = (particleTime * 0.95 + i / PARTICLE_COUNT) % 1;
        let x: number;
        let y: number;
        let z: number;

        if (t < 0.48) {
          const p = t / 0.48;
          const swirl = -p * Math.PI * 2.0;
          x = 1.65 - p * 0.82;
          y = Math.sin(swirl) * 0.42 * p;
          z = Math.cos(swirl) * 0.42 * p;
        } else {
          const p = (t - 0.48) / 0.52;
          x = 0.82;
          y = 0.48 + p * 1.1;
          z = 0.14 + p * 0.34;
        }

        const scale = 0.75 + 0.4 * Math.sin(t * Math.PI);
        return (
          <mesh key={`cold-p-${i}`} position={[x, y, z]} scale={scale}>
            <sphereGeometry args={[0.075, 12, 12]} />
            <meshStandardMaterial
              color={i % 2 === 0 ? "#38BDF8" : "#0EA5E9"}
              emissive="#0EA5E9"
              emissiveIntensity={coldDimmed ? 0.1 : isColdFocused ? 0.6 : 0.35}
              roughness={0.3}
              transparent={coldParticleAlpha < 1}
              opacity={coldParticleAlpha}
            />
          </mesh>
        );
      })}
    </group>
  );
};
