import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";

export type TurboCutaway3DProps = {
  cutaway?: boolean;
};

const BLADE_COUNT = 9;
const PARTICLE_COUNT = 7;

export const TurboCutaway3D: React.FC<TurboCutaway3DProps> = ({ cutaway = false }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const timeSec = frame / fps;
  const spinAngle = timeSec * Math.PI * 6;
  const bladeAngles = Array.from({ length: BLADE_COUNT }, (_, i) => (i * Math.PI * 2) / BLADE_COUNT);

  const housingMaterialProps = cutaway
    ? { transparent: true as const, opacity: 0.28, depthWrite: false }
    : { transparent: false as const, opacity: 1, depthWrite: true };

  return (
    <group rotation={[0.08, -0.28, 0]}>
      {/* Central spinning shaft & bearing cartridge */}
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.11, 0.11, 1.95, 24]} />
        <meshStandardMaterial color="#64748B" metalness={0.65} roughness={0.28} />
      </mesh>
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.28, 0.28, 0.58, 24]} />
        <meshStandardMaterial color="#334155" metalness={0.45} roughness={0.42} />
      </mesh>
      <mesh position={[0, 0.34, 0]}>
        <cylinderGeometry args={[0.1, 0.1, 0.24, 16]} />
        <meshStandardMaterial color="#475569" metalness={0.5} roughness={0.4} />
      </mesh>

      {/* Hot / Turbine side (left, x = -0.82) */}
      <group position={[-0.82, 0, 0]}>
        <mesh rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[0.58, 0.24, 16, 36]} />
          <meshStandardMaterial
            color="#C2410C"
            roughness={0.45}
            metalness={0.35}
            {...housingMaterialProps}
          />
        </mesh>
        {/* Exhaust inlet snout */}
        <mesh position={[0, -0.58, 0.22]} rotation={[0.35, 0, 0]}>
          <cylinderGeometry args={[0.21, 0.24, 0.62, 20]} />
          <meshStandardMaterial
            color="#9A3412"
            roughness={0.48}
            metalness={0.35}
            {...housingMaterialProps}
          />
        </mesh>

        {/* Turbine impeller blades */}
        <group rotation={[spinAngle, 0, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.2, 0.14, 0.34, 18]} />
            <meshStandardMaterial color="#EA580C" roughness={0.32} metalness={0.55} />
          </mesh>
          {bladeAngles.map((angle, idx) => (
            <group key={`hot-blade-${idx}`} rotation={[angle, 0, 0]}>
              <mesh position={[0, 0.36, 0]} rotation={[0.28, 0.35, 0]}>
                <boxGeometry args={[0.28, 0.34, 0.05]} />
                <meshStandardMaterial color="#F97316" roughness={0.3} metalness={0.5} />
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
            color="#CBD5E1"
            roughness={0.3}
            metalness={0.55}
            {...housingMaterialProps}
          />
        </mesh>
        {/* Intake nozzle */}
        <mesh position={[0.38, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.26, 0.3, 0.42, 24]} />
          <meshStandardMaterial
            color="#94A3B8"
            roughness={0.32}
            metalness={0.58}
            {...housingMaterialProps}
          />
        </mesh>
        {/* Compressed charge outlet pipe */}
        <mesh position={[0, 0.62, 0.2]} rotation={[-0.35, 0, 0]}>
          <cylinderGeometry args={[0.2, 0.23, 0.64, 20]} />
          <meshStandardMaterial
            color="#94A3B8"
            roughness={0.32}
            metalness={0.58}
            {...housingMaterialProps}
          />
        </mesh>

        {/* Compressor impeller blades */}
        <group rotation={[spinAngle, 0, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.14, 0.21, 0.36, 18]} />
            <meshStandardMaterial color="#E2E8F0" roughness={0.25} metalness={0.65} />
          </mesh>
          {bladeAngles.map((angle, idx) => (
            <group key={`cold-blade-${idx}`} rotation={[angle, 0, 0]}>
              <mesh position={[0, 0.38, 0]} rotation={[0.28, -0.35, 0]}>
                <boxGeometry args={[0.28, 0.36, 0.05]} />
                <meshStandardMaterial color="#38BDF8" roughness={0.25} metalness={0.55} />
              </mesh>
            </group>
          ))}
        </group>
      </group>

      {/* Hot exhaust airflow particles (left side) */}
      {Array.from({ length: PARTICLE_COUNT }, (_, i) => {
        const t = (timeSec * 0.85 + i / PARTICLE_COUNT) % 1;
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
              emissiveIntensity={0.45}
              roughness={0.35}
            />
          </mesh>
        );
      })}

      {/* Cold compressed airflow particles (right side) */}
      {Array.from({ length: PARTICLE_COUNT }, (_, i) => {
        const t = (timeSec * 0.95 + i / PARTICLE_COUNT) % 1;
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
              emissiveIntensity={0.35}
              roughness={0.3}
            />
          </mesh>
        );
      })}
    </group>
  );
};
