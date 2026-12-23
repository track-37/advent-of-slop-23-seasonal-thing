// Everything that is not walls/floor/ceiling: fluorescent fixtures (with
// flicker), christmas string lights, wrapped presents, and one tree.
// All merged/instanced to keep draw calls in single digits.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL, WALL_H, type Maze } from './maze';

export interface Fixture {
  x: number; // world position of the panel centre
  y: number;
  z: number;
  lit: boolean;
  flicker: boolean;
  dying: boolean; // constant stutter vs occasional blip
  phase: number;
  instance: number; // index into the panel InstancedMesh
  level: number; // current brightness 0..1 (updated per frame)
}

const BULB_COLORS: Array<[number, number, number]> = [
  [1.0, 0.5, 0.12], // warm white (most common)
  [1.0, 0.5, 0.12],
  [1.0, 0.5, 0.12],
  [0.9, 0.06, 0.05], // red
  [0.08, 0.55, 0.15], // green
  [1.0, 0.7, 0.15], // gold
  [0.1, 0.25, 0.9], // blue
];

export interface Decor {
  group: THREE.Group;
  fixtures: Fixture[];
  treePos: THREE.Vector3;
  panelMesh: THREE.InstancedMesh;
  update(t: number): void;
}

export function buildDecor(m: Maze): Decor {
  const group = new THREE.Group();
  const fixtures: Fixture[] = [];

  // --- Fluorescent fixtures: one per cell (80% present), long axis alternating.
  const cells: Array<{ x: number; y: number }> = [];
  for (let x = 0; x < m.w; x++) {
    for (let y = 0; y < m.h; y++) {
      if (Math.random() < 0.8) cells.push({ x, y });
    }
  }
  const frameGeo = new THREE.BoxGeometry(1.26, 0.07, 0.66);
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x77776d, roughness: 0.45, metalness: 0.55 });
  const frameMesh = new THREE.InstancedMesh(frameGeo, frameMat, cells.length);
  const panelGeo = new THREE.PlaneGeometry(1.2, 0.6);
  panelGeo.rotateX(Math.PI / 2); // face down
  const panelMat = new THREE.MeshBasicMaterial({ toneMapped: true });
  const panelMesh = new THREE.InstancedMesh(panelGeo, panelMat, cells.length);
  const mat4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  cells.forEach((c, i) => {
    const alongX = (c.x + c.y) % 2 === 0;
    q.setFromAxisAngle(up, alongX ? 0 : Math.PI / 2);
    const px = (c.x + 0.5) * CELL;
    const pz = (c.y + 0.5) * CELL;
    mat4.compose(new THREE.Vector3(px, WALL_H - 0.035, pz), q, new THREE.Vector3(1, 1, 1));
    frameMesh.setMatrixAt(i, mat4);
    mat4.compose(new THREE.Vector3(px, WALL_H - 0.075, pz), q, new THREE.Vector3(1, 1, 1));
    panelMesh.setMatrixAt(i, mat4);
    const lit = Math.random() < 0.82;
    const flicker = lit && Math.random() < 0.07;
    const dying = flicker && Math.random() < 0.3;
    fixtures.push({ x: px, y: WALL_H - 0.075, z: pz, lit, flicker, dying, phase: Math.random() * 1000, instance: i, level: 1 });
    panelMesh.setColorAt(i, new THREE.Color(0.06, 0.06, 0.055)); // dark until lit ones are set below
  });
  // Lit panels get their warm white; store base colour per fixture for flicker.
  const baseColor = new THREE.Color();
  fixtures.forEach((f) => {
    if (f.lit) {
      baseColor.setRGB(1.55, 1.5, 1.32); // >1 so ACES rolls it off like a real tube
      panelMesh.setColorAt(f.instance, baseColor);
    }
  });
  frameMesh.instanceMatrix.needsUpdate = true;
  panelMesh.instanceMatrix.needsUpdate = true;
  if (panelMesh.instanceColor !== null) panelMesh.instanceColor.needsUpdate = true;
  group.add(frameMesh, panelMesh);

  // --- String lights: catenaries across random cells.
  const bulbPositions: THREE.Vector3[] = [];
  const bulbColors: THREE.Color[] = [];
  const wirePoints: number[] = [];
  const lightCells = Math.floor(m.w * m.h * 0.22);
  for (let i = 0; i < lightCells; i++) {
    const cx = Math.floor(Math.random() * m.w);
    const cy = Math.floor(Math.random() * m.h);
    const alongX = Math.random() < 0.5;
    const x0 = cx * CELL + 0.25;
    const z0 = cy * CELL + 0.25;
    const x1 = alongX ? (cx + 1) * CELL - 0.25 : x0;
    const z1 = alongX ? z0 : (cy + 1) * CELL - 0.25;
    const yTop = WALL_H - 0.12;
    const sag = 0.3 + Math.random() * 0.15;
    const steps = 14;
    let prev: THREE.Vector3 | null = null;
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const p = new THREE.Vector3(
        x0 + (x1 - x0) * u,
        yTop - sag * 4 * u * (1 - u),
        z0 + (z1 - z0) * u,
      );
      if (prev !== null) {
        wirePoints.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
      }
      prev = p;
      if (s > 0 && s < steps && s % 1 === 0) {
        // Bulb hangs a touch below the wire.
        const b = p.clone();
        b.y -= 0.045;
        bulbPositions.push(b);
        const c = BULB_COLORS[Math.floor(Math.random() * BULB_COLORS.length)]!;
        bulbColors.push(new THREE.Color(c[0], c[1], c[2]));
      }
    }
  }
  if (wirePoints.length > 0) {
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wirePoints, 3));
    const wires = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x1c1a14 }));
    group.add(wires);
  }
  if (bulbPositions.length > 0) {
    const bulbGeo = new THREE.SphereGeometry(0.035, 6, 5);
    const bulbMat = new THREE.MeshBasicMaterial({ toneMapped: true });
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbPositions.length);
    bulbPositions.forEach((p, i) => {
      mat4.makeTranslation(p.x, p.y, p.z);
      bulbs.setMatrixAt(i, mat4);
      bulbs.setColorAt(i, bulbColors[i]!);
    });
    bulbs.instanceMatrix.needsUpdate = true;
    if (bulbs.instanceColor !== null) bulbs.instanceColor.needsUpdate = true;
    group.add(bulbs);
  }

  // --- Presents: merged boxes with vertex colours, one draw call.
  const presentParts: THREE.BufferGeometry[] = [];
  const palette: Array<[number, number, number]> = [
    [0.62, 0.08, 0.08], [0.08, 0.35, 0.12], [0.75, 0.6, 0.2],
    [0.85, 0.82, 0.75], [0.12, 0.2, 0.5], [0.5, 0.12, 0.35],
  ];
  const ribbonPalette: Array<[number, number, number]> = [
    [0.85, 0.75, 0.4], [0.9, 0.9, 0.88], [0.7, 0.12, 0.1], [0.15, 0.45, 0.18],
  ];
  const presentCells = 14 + Math.floor(Math.random() * 8);
  for (let i = 0; i < presentCells; i++) {
    const cx = Math.floor(Math.random() * m.w);
    const cy = Math.floor(Math.random() * m.h);
    const n = 1 + Math.floor(Math.random() * 3);
    for (let k = 0; k < n; k++) {
      const w = 0.22 + Math.random() * 0.33;
      const d = 0.22 + Math.random() * 0.33;
      const h = 0.16 + Math.random() * 0.3;
      const px = cx * CELL + 0.5 + Math.random() * (CELL - 1);
      const pz = cy * CELL + 0.5 + Math.random() * (CELL - 1);
      const rot = Math.random() * Math.PI;
      const col = palette[Math.floor(Math.random() * palette.length)]!;
      const rib = ribbonPalette[Math.floor(Math.random() * ribbonPalette.length)]!;
      const box = new THREE.BoxGeometry(w, h, d);
      setGeoColor(box, col[0], col[1], col[2]);
      box.rotateY(rot);
      box.translate(px, h / 2, pz);
      presentParts.push(box);
      // Ribbon cross: two thin slabs just above the box surface.
      const r1 = new THREE.BoxGeometry(0.05, h + 0.012, d + 0.012);
      setGeoColor(r1, rib[0], rib[1], rib[2]);
      r1.rotateY(rot);
      r1.translate(px, h / 2, pz);
      presentParts.push(r1);
      const r2 = new THREE.BoxGeometry(w + 0.012, h + 0.012, 0.05);
      setGeoColor(r2, rib[0], rib[1], rib[2]);
      r2.rotateY(rot);
      r2.translate(px, h / 2, pz);
      presentParts.push(r2);
    }
  }
  if (presentParts.length > 0) {
    const merged = mergeGeometries(presentParts);
    if (merged !== null) {
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05 });
      group.add(new THREE.Mesh(merged, mat));
    }
    for (const p of presentParts) p.dispose();
  }

  // --- The tree: farthest cell from spawn, cones + instanced bulbs + star.
  let best = { x: m.spawnX, y: m.spawnZ, d: -1 };
  for (let x = 0; x < m.w; x++) {
    for (let y = 0; y < m.h; y++) {
      const d = (x - m.spawnX) ** 2 + (y - m.spawnZ) ** 2;
      if (d > best.d) best = { x, y, d };
    }
  }
  const tx = (best.x + 0.5) * CELL;
  const tz = (best.y + 0.5) * CELL;
  const treePos = new THREE.Vector3(tx, 0, tz);
  const treeParts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.07, 0.09, 0.4, 8);
  setGeoColor(trunk, 0.28, 0.18, 0.1);
  trunk.translate(tx, 0.2, tz);
  treeParts.push(trunk);
  const cones: Array<[number, number, number]> = [
    [0.78, 0.95, 0.85], [0.58, 0.85, 1.45], [0.4, 0.75, 2.0],
  ];
  for (const [r, h, y] of cones) {
    const g = new THREE.ConeGeometry(r, h, 9);
    setGeoColor(g, 0.06, 0.2, 0.1);
    g.translate(tx, y, tz);
    treeParts.push(g);
  }
  const treeMerged = mergeGeometries(treeParts);
  if (treeMerged !== null) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
    group.add(new THREE.Mesh(treeMerged, mat));
  }
  for (const p of treeParts) p.dispose();
  // Bulbs on the cone surfaces.
  const treeBulbGeo = new THREE.SphereGeometry(0.03, 5, 4);
  const treeBulbMat = new THREE.MeshBasicMaterial({ toneMapped: true });
  const nBulbs = 64;
  const treeBulbs = new THREE.InstancedMesh(treeBulbGeo, treeBulbMat, nBulbs);
  // Cone radius at a given height (piecewise over the three tiers), pulled
  // slightly inside the surface so bulbs sit ON the branches.
  const coneRadius = (y: number): number => {
    if (y < 1.325) return 0.78 * ((1.325 - y) / 0.95) * 1.02;
    if (y < 1.875) return 0.58 * ((1.875 - y) / 0.85) * 1.02;
    return 0.4 * ((2.375 - y) / 0.75) * 1.02;
  };
  for (let i = 0; i < nBulbs; i++) {
    const y = 0.55 + Math.random() * 1.75;
    const r = Math.max(0.06, coneRadius(y));
    const a = Math.random() * Math.PI * 2;
    mat4.makeTranslation(tx + Math.cos(a) * r, y, tz + Math.sin(a) * r);
    treeBulbs.setMatrixAt(i, mat4);
    const c = BULB_COLORS[Math.floor(Math.random() * BULB_COLORS.length)]!;
    treeBulbs.setColorAt(i, new THREE.Color(c[0] * 1.3, c[1] * 1.3, c[2] * 1.3));
  }
  treeBulbs.instanceMatrix.needsUpdate = true;
  if (treeBulbs.instanceColor !== null) treeBulbs.instanceColor.needsUpdate = true;
  group.add(treeBulbs);
  // Star.
  const star = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.1),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.15, 0.35), toneMapped: true }),
  );
  star.position.set(tx, 2.45, tz);
  group.add(star);

  const tmpColor = new THREE.Color();
  function update(t: number): void {
    for (const f of fixtures) {
      if (!f.lit) continue;
      let level = 1;
      if (f.flicker) {
        if (f.dying) {
          // Constant stutter: square-ish noise.
          const n = Math.sin(t * 31 + f.phase) * Math.sin(t * 17.3 + f.phase * 2.1) * Math.sin(t * 7.7 + f.phase);
          level = n > -0.2 ? 1 : 0.12 + Math.random() * 0.1;
        } else {
          // Occasional blip.
          const cyc = (t * 0.35 + f.phase) % 1;
          level = cyc < 0.06 ? 0.15 + Math.random() * 0.15 : 1;
        }
      }
      f.level = level;
      tmpColor.setRGB(1.55 * level, 1.5 * level, 1.32 * level);
      panelMesh.setColorAt(f.instance, tmpColor);
    }
    if (panelMesh.instanceColor !== null) panelMesh.instanceColor.needsUpdate = true;
  }

  return { group, fixtures, treePos, panelMesh, update };
}

function setGeoColor(g: THREE.BufferGeometry, r: number, gC: number, b: number): void {
  const pos = g.attributes.position;
  if (pos === undefined) return;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = r;
    col[i * 3 + 1] = gC;
    col[i * 3 + 2] = b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}