import * as THREE from "three";

/**
 * Minimum Z-axis separation between coplanar stacked layers to prevent z-fighting.
 */
export const Z_LAYER_STEP = 0.025;

export type SpurGearShapeOptions = {
  teeth: number;
  outerRadius: number;
  rootRadius: number;
  boreRadius?: number;
};

export type RingGearShapeOptions = {
  teeth: number;
  outerRadius: number;
  innerRootRadius: number;
  innerTipRadius: number;
};

export type VentilatedDiscShapeOptions = {
  outerRadius: number;
  innerRadius: number;
  holeCount: number;
  holeRadius: number;
  holeRingRadius: number;
};

/**
 * Creates a crisp trapezoidal external spur gear shape with optional center bore hole.
 */
export function createSpurGearShape(opts: SpurGearShapeOptions): THREE.Shape {
  const teeth = Math.max(4, Math.round(opts.teeth));
  const outerRadius = Math.max(0.05, opts.outerRadius);
  const rootRadius = Math.max(0.02, Math.min(opts.rootRadius, outerRadius * 0.96));
  const step = (Math.PI * 2) / teeth;

  const shape = new THREE.Shape();
  for (let i = 0; i < teeth; i += 1) {
    const base = i * step;
    const a0 = base;
    const a1 = base + step * 0.18;
    const a2 = base + step * 0.32;
    const a3 = base + step * 0.68;
    const a4 = base + step * 0.82;

    const x0 = Math.cos(a0) * rootRadius;
    const y0 = Math.sin(a0) * rootRadius;
    if (i === 0) {
      shape.moveTo(x0, y0);
    } else {
      shape.lineTo(x0, y0);
    }
    shape.lineTo(Math.cos(a1) * rootRadius, Math.sin(a1) * rootRadius);
    shape.lineTo(Math.cos(a2) * outerRadius, Math.sin(a2) * outerRadius);
    shape.lineTo(Math.cos(a3) * outerRadius, Math.sin(a3) * outerRadius);
    shape.lineTo(Math.cos(a4) * rootRadius, Math.sin(a4) * rootRadius);
  }
  shape.closePath();

  const bore = opts.boreRadius;
  if (bore !== undefined && bore > 0 && bore < rootRadius * 0.92) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, bore, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }

  return shape;
}

/**
 * Creates a hollow internal ring gear with teeth pointing inward via Shape.holes.
 */
export function createRingGearShape(opts: RingGearShapeOptions): THREE.Shape {
  const teeth = Math.max(6, Math.round(opts.teeth));
  const outerRadius = Math.max(0.1, opts.outerRadius);
  const innerRootRadius = Math.max(0.05, Math.min(opts.innerRootRadius, outerRadius * 0.94));
  const innerTipRadius = Math.max(0.02, Math.min(opts.innerTipRadius, innerRootRadius * 0.95));
  const step = (Math.PI * 2) / teeth;

  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerRadius, 0, Math.PI * 2, false);

  // Inner hole wound clockwise so ExtrudeGeometry punches out the center cleanly.
  const inner = new THREE.Path();
  for (let i = 0; i < teeth; i += 1) {
    const base = -i * step;
    const a0 = base;
    const a1 = base - step * 0.18;
    const a2 = base - step * 0.32;
    const a3 = base - step * 0.68;
    const a4 = base - step * 0.82;

    const x0 = Math.cos(a0) * innerRootRadius;
    const y0 = Math.sin(a0) * innerRootRadius;
    if (i === 0) {
      inner.moveTo(x0, y0);
    } else {
      inner.lineTo(x0, y0);
    }
    inner.lineTo(Math.cos(a1) * innerRootRadius, Math.sin(a1) * innerRootRadius);
    inner.lineTo(Math.cos(a2) * innerTipRadius, Math.sin(a2) * innerTipRadius);
    inner.lineTo(Math.cos(a3) * innerTipRadius, Math.sin(a3) * innerTipRadius);
    inner.lineTo(Math.cos(a4) * innerRootRadius, Math.sin(a4) * innerRootRadius);
  }
  inner.closePath();
  shape.holes.push(inner);

  return shape;
}

/**
 * Creates a smooth hollow circular ring / flange / rotor shape.
 */
export function createRingShape(outerRadius: number, innerRadius: number): THREE.Shape {
  const safeOuter = Math.max(0.05, outerRadius);
  const shape = new THREE.Shape();
  shape.absarc(0, 0, safeOuter, 0, Math.PI * 2, false);

  if (innerRadius > 0 && innerRadius < safeOuter) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, innerRadius, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }

  return shape;
}

/**
 * Creates a circular ring disc with evenly spaced cooling/ventilation holes (disc brake, flywheel).
 */
export function createVentilatedDiscShape(opts: VentilatedDiscShapeOptions): THREE.Shape {
  const safeOuter = Math.max(0.1, opts.outerRadius);
  const safeInner = Math.max(0, Math.min(opts.innerRadius, safeOuter * 0.85));
  const shape = createRingShape(safeOuter, safeInner);

  const count = Math.max(0, Math.round(opts.holeCount));
  if (count === 0) {
    return shape;
  }

  const ringRadius = Math.max(
    safeInner + 0.02,
    Math.min(opts.holeRingRadius, safeOuter - 0.02),
  );
  const maxByOuter = safeOuter - ringRadius - 0.015;
  const maxByInner = ringRadius - safeInner - 0.015;
  const maxBySpacing = (Math.PI * ringRadius) / count - 0.01;
  const safeHoleRadius = Math.max(
    0.005,
    Math.min(opts.holeRadius, maxByOuter, maxByInner, maxBySpacing),
  );

  for (let i = 0; i < count; i += 1) {
    const angle = (i * Math.PI * 2) / count;
    const cx = Math.cos(angle) * ringRadius;
    const cy = Math.sin(angle) * ringRadius;
    const vent = new THREE.Path();
    vent.absarc(cx, cy, safeHoleRadius, 0, Math.PI * 2, true);
    shape.holes.push(vent);
  }

  return shape;
}

/**
 * Extrudes a 2D shape with safe beveling and centers the geometry symmetrically on the Z axis.
 */
export function extrudeClean(
  shape: THREE.Shape,
  depth: number,
  bevel: number = 0.02,
): THREE.ExtrudeGeometry {
  const safeDepth = Math.max(0.01, depth);
  const safeBevel = Math.max(0, Math.min(bevel, safeDepth * 0.35));

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: safeDepth,
    bevelEnabled: safeBevel > 0,
    bevelThickness: safeBevel,
    bevelSize: safeBevel * 0.85,
    bevelSegments: 2,
    curveSegments: 24,
  });

  geometry.translate(0, 0, -safeDepth / 2);
  geometry.computeVertexNormals();
  return geometry;
}
