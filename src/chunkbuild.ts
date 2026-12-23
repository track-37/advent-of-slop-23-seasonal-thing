// Turns the active chunk list into a handful of merged/instanced meshes.
// Rebuilt whenever the player crosses a chunk boundary (rare, cheap).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CELL, CHUNK, WALL_H, WALL_T, PILLAR, type ChunkData, type FixtureSpec, type World,
} from './world';

export interface Fixture {
  spec: FixtureSpec;
  instance: number;
  level: number;
}

export interface BuiltWorld {
  group: THREE.Group;
  fixtures: Fixture[];
  panelMesh: THREE.InstancedMesh;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  dispose(): void;
}

const mat4 = new THREE.Matrix4();
const qId = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const scale1 = new THREE.Vector3(1, 1, 1);
const tmpColor = new THREE.Color();

function tinted(geo: THREE.BufferGeometry, tint: number): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  if (pos === undefined) return geo;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = tint;
    col[i * 3 + 1] = tint * 0.99;
    col[i * 3 + 2] = tint * 0.95;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function setGeoColor(g: THREE.BufferGeometry, r: number, gc: number, b: number): void {
  const pos = g.attributes.position;
  if (pos === undefined) return;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = r;
    col[i * 3 + 1] = gc;
    col[i * 3 + 2] = b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** One solid box per wall segment; big faces' uvs scaled to tile in metres. */
function wallBox(len: number, axis: 0 | 1, c: number, a: number, b: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(len, WALL_H, WALL_T);
  const uv = g.attributes.uv;
  if (uv !== undefined) {
    for (let i = 16; i < 24; i++) uv.setX(i, uv.getX(i) * (len / 1.4));
  }
  tinted(g, 0.92 + Math.random() * 0.14);
  if (axis === 0) {
    g.rotateY(Math.PI / 2);
    g.translate(c, WALL_H / 2, (a + b) / 2);
  } else {
    g.translate((a + b) / 2, WALL_H / 2, c);
  }
  return g;
}

export function buildActiveWorld(
  world: World,
  chunks: ChunkData[],
  mats: {
    wall: THREE.Material; floor: THREE.Material; ceil: THREE.Material; prop: THREE.Material;
    frame: THREE.Material; panel: THREE.Material; wire: THREE.Material; bulb: THREE.Material;
  },
  carpetTex: THREE.Texture,
  ceilTex: THREE.Texture,
): BuiltWorld {
  const group = new THREE.Group();
  const disposables: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of chunks) {
    minX = Math.min(minX, c.cx * CHUNK * CELL);
    maxX = Math.max(maxX, (c.cx + 1) * CHUNK * CELL);
    minZ = Math.min(minZ, c.cy * CHUNK * CELL);
    maxZ = Math.max(maxZ, (c.cy + 1) * CHUNK * CELL);
  }

  // --- Walls: interior lines + each chunk's west/north boundary lines.
  const wallParts: THREE.BufferGeometry[] = [];
  for (const c of chunks) {
    const ox = c.cx * CHUNK;
    const oz = c.cy * CHUNK;
    for (let lx = 1; lx < CHUNK; lx++) {
      for (let ly = 0; ly < CHUNK; ly++) {
        if (c.vIn[(lx - 1) * CHUNK + ly] === 1) {
          wallParts.push(wallBox(CELL, 0, (ox + lx) * CELL, (oz + ly) * CELL, (oz + ly + 1) * CELL));
        }
      }
    }
    for (let ly = 1; ly < CHUNK; ly++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        if (c.hIn[(ly - 1) * CHUNK + lx] === 1) {
          wallParts.push(wallBox(CELL, 1, (oz + ly) * CELL, (ox + lx) * CELL, (ox + lx + 1) * CELL));
        }
      }
    }
    // Boundary lines owned by this chunk (west and north), so neighbours
    // never double-build the same line.
    for (let ly = 0; ly < CHUNK; ly++) {
      if (world.wallV(ox, oz + ly) === 1) {
        wallParts.push(wallBox(CELL, 0, ox * CELL, (oz + ly) * CELL, (oz + ly + 1) * CELL));
      }
    }
    for (let lx = 0; lx < CHUNK; lx++) {
      if (world.wallH(ox + lx, oz) === 1) {
        wallParts.push(wallBox(CELL, 1, oz * CELL, (ox + lx) * CELL, (ox + lx + 1) * CELL));
      }
    }
    for (let py = 0; py < CHUNK; py++) {
      for (let px = 0; px < CHUNK; px++) {
        if (c.pillars[py * CHUNK + px] === 1) {
          const g = new THREE.BoxGeometry(PILLAR, WALL_H, PILLAR);
          tinted(g, 0.95 + Math.random() * 0.1);
          g.translate((ox + px + 0.5) * CELL, WALL_H / 2, (oz + py + 0.5) * CELL);
          wallParts.push(g);
        }
      }
    }
  }
  const wallGeo = mergeGeometries(wallParts);
  if (wallGeo !== null) {
    track(wallGeo);
    group.add(new THREE.Mesh(wallGeo, mats.wall));
  }
  for (const p of wallParts) p.dispose();

  // --- Floor + ceiling: one plane each over the active bounds.
  const fw = maxX - minX;
  const fh = maxZ - minZ;
  const cxm = (minX + maxX) / 2;
  const czm = (minZ + maxZ) / 2;
  carpetTex.repeat.set(fw / 2, fh / 2);
  ceilTex.repeat.set(fw / 1.2, fh / 1.2);
  const floorGeo = track(new THREE.PlaneGeometry(fw, fh));
  const floor = new THREE.Mesh(floorGeo, mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cxm, 0, czm);
  const ceilGeo = track(new THREE.PlaneGeometry(fw, fh));
  const ceil = new THREE.Mesh(ceilGeo, mats.ceil);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(cxm, WALL_H, czm);
  group.add(floor, ceil);

  // --- Fluorescent fixtures: instanced frames + panels.
  const specs: FixtureSpec[] = [];
  for (const c of chunks) specs.push(...c.fixtures);
  const frameGeo = track(new THREE.BoxGeometry(1.26, 0.07, 0.66));
  const panelGeo = track(new THREE.PlaneGeometry(1.2, 0.6));
  panelGeo.rotateX(Math.PI / 2);
  const frames = new THREE.InstancedMesh(frameGeo, mats.frame, specs.length);
  const panels = new THREE.InstancedMesh(panelGeo, mats.panel, specs.length);
  const fixtures: Fixture[] = [];
  const rq = new THREE.Quaternion();
  specs.forEach((s, i) => {
    rq.setFromAxisAngle(up, s.alongX ? 0 : Math.PI / 2);
    mat4.compose(v1.set(s.x, WALL_H - 0.035, s.z), rq, scale1);
    frames.setMatrixAt(i, mat4);
    mat4.compose(v1.set(s.x, WALL_H - 0.075, s.z), rq, scale1);
    panels.setMatrixAt(i, mat4);
    fixtures.push({ spec: s, instance: i, level: 1 });
    panels.setColorAt(i, s.lit ? tmpColor.setRGB(1.55, 1.5, 1.32) : tmpColor.setRGB(0.06, 0.06, 0.055));
  });
  frames.instanceMatrix.needsUpdate = true;
  panels.instanceMatrix.needsUpdate = true;
  if (panels.instanceColor !== null) panels.instanceColor.needsUpdate = true;
  group.add(frames, panels);

  // --- String lights: wires + bulbs (shared instanced mesh with tree bulbs).
  const wirePts: number[] = [];
  const bulbPos: THREE.Vector3[] = [];
  const bulbCol: THREE.Color[] = [];
  const BULB = [
    [1.0, 0.5, 0.12], [1.0, 0.5, 0.12], [1.0, 0.5, 0.12],
    [0.9, 0.06, 0.05], [0.08, 0.55, 0.15], [1.0, 0.7, 0.15], [0.1, 0.25, 0.9],
  ] as const;
  for (const c of chunks) {
    for (const s of c.strings) {
      const yTop = WALL_H - 0.12;
      const x0 = s.alongX ? s.x - CELL / 2 + 0.25 : s.x;
      const x1 = s.alongX ? s.x + CELL / 2 - 0.25 : s.x;
      const z0 = s.alongX ? s.z : s.z - CELL / 2 + 0.25;
      const z1 = s.alongX ? s.z : s.z + CELL / 2 - 0.25;
      const steps = 14;
      let prev: THREE.Vector3 | null = null;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const p = v2.set(x0 + (x1 - x0) * u, yTop - s.sag * 4 * u * (1 - u), z0 + (z1 - z0) * u).clone();
        if (prev !== null) wirePts.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
        prev = p;
        if (i > 0 && i < steps) {
          const b = p.clone();
          b.y -= 0.045;
          bulbPos.push(b);
          const col = BULB[Math.floor(Math.random() * BULB.length)]!;
          bulbCol.push(new THREE.Color(col[0], col[1], col[2]));
        }
      }
    }
    if (c.tree !== null) {
      for (const b of c.tree.bulbs) {
        bulbPos.push(new THREE.Vector3(b.x, b.y, b.z));
        bulbCol.push(new THREE.Color(b.c[0] * 1.3, b.c[1] * 1.3, b.c[2] * 1.3));
      }
    }
  }
  if (wirePts.length > 0) {
    const wg = track(new THREE.BufferGeometry());
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3));
    group.add(new THREE.LineSegments(wg, mats.wire));
  }
  const bulbGeo = track(new THREE.SphereGeometry(0.035, 6, 5));
  const bulbs = new THREE.InstancedMesh(bulbGeo, mats.bulb, bulbPos.length);
  bulbPos.forEach((p, i) => {
    mat4.makeTranslation(p.x, p.y, p.z);
    bulbs.setMatrixAt(i, mat4);
    bulbs.setColorAt(i, bulbCol[i]!);
  });
  bulbs.instanceMatrix.needsUpdate = true;
  if (bulbs.instanceColor !== null) bulbs.instanceColor.needsUpdate = true;
  group.add(bulbs);

  // --- Props: presents and tree cones, one vertex-coloured mesh.
  const propParts: THREE.BufferGeometry[] = [];
  for (const c of chunks) {
    for (const p of c.presents) {
      const box = new THREE.BoxGeometry(p.w, p.h, p.d);
      setGeoColor(box, p.col[0], p.col[1], p.col[2]);
      box.rotateY(p.rot);
      box.translate(p.x, p.h / 2, p.z);
      propParts.push(box);
      const r1 = new THREE.BoxGeometry(0.05, p.h + 0.012, p.d + 0.012);
      setGeoColor(r1, p.rib[0], p.rib[1], p.rib[2]);
      r1.rotateY(p.rot);
      r1.translate(p.x, p.h / 2, p.z);
      propParts.push(r1);
      const r2 = new THREE.BoxGeometry(p.w + 0.012, p.h + 0.012, 0.05);
      setGeoColor(r2, p.rib[0], p.rib[1], p.rib[2]);
      r2.rotateY(p.rot);
      r2.translate(p.x, p.h / 2, p.z);
      propParts.push(r2);
    }
    if (c.tree !== null) {
      const t = c.tree;
      const trunk = new THREE.CylinderGeometry(0.07, 0.09, 0.4, 8);
      setGeoColor(trunk, 0.28, 0.18, 0.1);
      trunk.translate(t.x, 0.2, t.z);
      propParts.push(trunk);
      const tiers: Array<[number, number, number]> = [
        [0.78, 0.95, 0.85], [0.58, 0.85, 1.45], [0.4, 0.75, 2.0],
      ];
      for (const [r, h, y] of tiers) {
        const g = new THREE.ConeGeometry(r, h, 9);
        setGeoColor(g, 0.06, 0.2, 0.1);
        g.translate(t.x, y, t.z);
        propParts.push(g);
      }
      const star = new THREE.OctahedronGeometry(0.1);
      setGeoColor(star, 1.6, 1.15, 0.35);
      star.translate(t.x, 2.45, t.z);
      propParts.push(star);
    }
  }
  if (propParts.length > 0) {
    // OctahedronGeometry (the star) is non-indexed while boxes/cylinders/
    // cones are indexed; mergeGeometries needs one consistent kind.
    const flat = propParts.map((g) => {
      if (g.index === null) return g;
      const out = g.toNonIndexed();
      g.dispose();
      return out;
    });
    const merged = mergeGeometries(flat);
    for (const g of flat) g.dispose();
    if (merged !== null) {
      track(merged);
      group.add(new THREE.Mesh(merged, mats.prop));
    }
  }
  for (const p of propParts) p.dispose();

  function dispose(): void {
    for (const g of disposables) g.dispose();
  }

  return {
    group,
    fixtures,
    panelMesh: panels,
    bounds: { minX, maxX, minZ, maxZ },
    dispose,
  };
}

/** Flicker: rewrite lit panels' instance colours; returns nothing. */
export function updateFlicker(built: BuiltWorld, t: number): void {
  for (const f of built.fixtures) {
    const s = f.spec;
    if (!s.lit) continue;
    let level = 1;
    if (s.flicker) {
      if (s.dying) {
        const n = Math.sin(t * 31 + s.phase) * Math.sin(t * 17.3 + s.phase * 2.1) * Math.sin(t * 7.7 + s.phase);
        level = n > -0.2 ? 1 : 0.12 + Math.random() * 0.1;
      } else {
        const cyc = (t * 0.35 + s.phase) % 1;
        level = cyc < 0.06 ? 0.15 + Math.random() * 0.15 : 1;
      }
    }
    f.level = level;
    built.panelMesh.setColorAt(f.instance, tmpColor.setRGB(1.55 * level, 1.5 * level, 1.32 * level));
  }
  if (built.panelMesh.instanceColor !== null) built.panelMesh.instanceColor.needsUpdate = true;
}