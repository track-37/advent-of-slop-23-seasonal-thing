// Turns the active chunk list into a handful of merged/instanced meshes.
// Rebuilt whenever the player crosses a chunk boundary (rare, cheap).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CELL, CHUNK, WALL_H, WALL_T, PILLAR, LEVEL_H, SLAB, STAIR_LANDING, STAIR_RUN, STAIR_WIDTH,
  STAIR_STEPS, hash2, stairFootprint, stairHole,
  type ChunkData, type FixtureSpec, type StairSpec, type World,
} from './world';

export interface Fixture {
  spec: FixtureSpec;
  instance: number;
  level: number;
  floor: number;
  mesh: THREE.InstancedMesh;
}

export interface BuiltWorld {
  group: THREE.Group;
  level: number;
  fixtures: Fixture[];
  panelMesh: THREE.InstancedMesh;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  outlets: Array<{ x: number; z: number; nx: number; nz: number }>;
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

/** Smooth value noise over the world plane, hashed per lattice point. */
function vnoise(x: number, z: number, salt: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi, salt);
  const b = hash2(xi + 1, zi, salt);
  const c = hash2(xi, zi + 1, salt);
  const d = hash2(xi + 1, zi + 1, salt);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

/** World-space uvs (so the fine grain never shifts between rebuilds) plus a
 *  damp-stain shade field baked into vertex colours: random per chunk and per
 *  visit epoch, smooth at ~scale metres, so no stain tile ever repeats. */
function stainColors(
  geo: THREE.BufferGeometry,
  salt: number,
  period: number,
  depth: number,
  scale: number,
): void {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (pos === undefined || uv === undefined) return;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const s1 = 1 / scale;
  const s2 = 1 / (scale * 2.7);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uv.setXY(i, x / period, z / period);
    const n1 = vnoise(x * s1, z * s1, salt);
    const n2 = vnoise(x * s2 + 31.7, z * s2 - 11.3, salt ^ 0x2f);
    const m = n1 * 0.68 + n2 * 0.32;
    const t = Math.max(0, Math.min(1, (m - 0.52) / 0.4));
    const shade = 1 - depth * t * t * (3 - 2 * t);
    col[i * 3] = shade;
    col[i * 3 + 1] = shade;
    col[i * 3 + 2] = shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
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

export interface ColData {
  cur: ChunkData;
  below: ChunkData | null;
  above: ChunkData | null;
  below2: ChunkData | null;
}

/** One subdivided horizontal plane over a world rect at height y. */
function rectPlane(
  x0: number, z0: number, x1: number, z1: number, y: number, flip: boolean,
): THREE.BufferGeometry {
  const w = x1 - x0;
  const d = z1 - z0;
  const g = new THREE.PlaneGeometry(
    w, d,
    Math.max(2, Math.round(w / 1.4)),
    Math.max(2, Math.round(d / 1.4)),
  );
  g.rotateX(flip ? Math.PI / 2 : -Math.PI / 2);
  g.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  return g;
}

/** Split a chunk rect into up to four planes around an optional hole. */
function slabRects(
  x0: number, z0: number, size: number, y: number, flip: boolean,
  hole: { x0: number; z0: number; x1: number; z1: number } | null,
): THREE.BufferGeometry[] {
  const x1 = x0 + size;
  const z1 = z0 + size;
  if (hole === null || hole.x1 <= x0 || hole.x0 >= x1 || hole.z1 <= z0 || hole.z0 >= z1) {
    return [rectPlane(x0, z0, x1, z1, y, flip)];
  }
  const hx0 = Math.max(x0, hole.x0);
  const hx1 = Math.min(x1, hole.x1);
  const hz0 = Math.max(z0, hole.z0);
  const hz1 = Math.min(z1, hole.z1);
  const out: THREE.BufferGeometry[] = [];
  if (hx0 > x0) out.push(rectPlane(x0, z0, hx0, z1, y, flip));
  if (hx1 < x1) out.push(rectPlane(hx1, z0, x1, z1, y, flip));
  if (hz0 > z0) out.push(rectPlane(hx0, z0, hx1, hz0, y, flip));
  if (hz1 < z1) out.push(rectPlane(hx0, hz1, hx1, z1, y, flip));
  return out;
}

/** Geometry for one shaft at level l: oak treads with nosings, risers and
 *  stringers; perimeter walls at both levels (doorway at each level's open
 *  end, with a header above it); ivory curb, rim trim and door casings.
 *  Absolute world coords. */
function shaftGeos(
  s: StairSpec,
  l: number,
  steps: THREE.BufferGeometry[],
  walls: THREE.BufferGeometry[],
  curbs: THREE.BufferGeometry[],
  trim: THREE.BufferGeometry[],
  garland: THREE.Matrix4[],
): void {
  const f = stairFootprint(s);
  const y0 = l * LEVEL_H;
  const riser = LEVEL_H / STAIR_STEPS;
  const tread = STAIR_RUN / STAIR_STEPS;
  const zc = (f.z0 + f.z1) / 2;
  const xc = (f.x0 + f.x1) / 2;
  const up = s.dir === 1;
  const DOOR = 2.1; // doorway head height
  const door = 0.7; // half doorway width
  // Point at distance `a` along the flight axis from the bottom end.
  const at = (a: number, y: number): [number, number, number] => {
    if (s.axis === 0) return [up ? f.x0 + a : f.x1 - a, y, zc];
    return [xc, y, up ? f.z0 + a : f.z1 - a];
  };
  const box = (
    ax: number, ay: number, az: number, x: number, y: number, z: number,
  ): THREE.BufferGeometry => {
    const g = new THREE.BoxGeometry(ax, ay, az);
    g.translate(x, y, z);
    return g;
  };

  // Treads (nosing overhangs down-flight) and risers.
  for (let i = 0; i < STAIR_STEPS; i++) {
    const top = y0 + (i + 1) * riser;
    const aC = STAIR_LANDING + i * tread + tread / 2 - (up ? 0.02 : -0.02);
    const [tx, , tz] = at(aC, top - 0.0225);
    steps.push(box(
      s.axis === 0 ? tread + 0.04 : STAIR_WIDTH, 0.045, s.axis === 0 ? STAIR_WIDTH : tread + 0.04,
      tx, top - 0.0225, tz,
    ));
    const aR = STAIR_LANDING + i * tread + 0.01;
    const [rx, , rz] = at(aR, y0 + i * riser + (riser - 0.025) / 2);
    steps.push(box(
      s.axis === 0 ? 0.02 : STAIR_WIDTH, riser - 0.025, s.axis === 0 ? STAIR_WIDTH : 0.02,
      rx, y0 + i * riser + (riser - 0.025) / 2, rz,
    ));
  }
  // Stringers: two sloped boards under the flight sides.
  const slopeLen = Math.hypot(STAIR_RUN, LEVEL_H) + 0.3;
  const angle = Math.atan2(LEVEL_H, STAIR_RUN);
  for (const side of [-1, 1]) {
    const g = s.axis === 0
      ? new THREE.BoxGeometry(slopeLen, 0.3, 0.04)
      : new THREE.BoxGeometry(0.04, 0.3, slopeLen);
    if (s.axis === 0) g.rotateZ(s.dir === 1 ? angle : -angle);
    else g.rotateX(s.dir === 1 ? -angle : angle);
    const [sx, sy, sz] = at(STAIR_LANDING + STAIR_RUN / 2, y0 + LEVEL_H / 2 - 0.12);
    if (s.axis === 0) g.translate(sx, sy, sz + side * (STAIR_WIDTH / 2 + 0.02));
    else g.translate(sx + side * (STAIR_WIDTH / 2 + 0.02), sy, sz);
    steps.push(g);
  }

  // Handrails on the rolled sides: posts, newels, sloped top rail in oak,
  // with evergreen garland clusters draped over each rail.
  const railYaw = s.axis === 0 ? (up ? Math.PI / 2 : -Math.PI / 2) : (up ? 0 : Math.PI);
  const railAngle = s.dir === 1 ? angle : -angle;
  for (const bit of [1, 2]) {
    if ((s.mask & bit) === 0) continue;
    const sideSign = bit === 1 ? -1 : 1;
    const off = STAIR_WIDTH / 2 + 0.06;
    const post = (a: number, h: number, w: number): void => {
      const u = (a - STAIR_LANDING) / STAIR_RUN;
      const baseY = y0 + u * LEVEL_H;
      const [px, , pz] = at(a, 0);
      const g = new THREE.BoxGeometry(w, h, w);
      g.translate(
        s.axis === 0 ? px : xc + sideSign * off,
        baseY + h / 2,
        s.axis === 0 ? zc + sideSign * off : pz,
      );
      steps.push(g);
    };
    for (let i = 0; i < 6; i++) post(1.2 + i * 0.88, 0.92, 0.05);
    post(STAIR_LANDING, 1.0, 0.07);
    post(STAIR_LANDING + STAIR_RUN, 1.0, 0.07);
    const rail = s.axis === 0
      ? new THREE.BoxGeometry(slopeLen + 0.2, 0.05, 0.07)
      : new THREE.BoxGeometry(0.07, 0.05, slopeLen + 0.2);
    if (s.axis === 0) rail.rotateZ(railAngle);
    else rail.rotateX(-railAngle);
    const [rx, , rz] = at(STAIR_LANDING + STAIR_RUN / 2, y0 + LEVEL_H / 2 + 0.92);
    if (s.axis === 0) rail.translate(rx, y0 + LEVEL_H / 2 + 0.92, zc + sideSign * off);
    else rail.translate(xc + sideSign * off, y0 + LEVEL_H / 2 + 0.92, rz);
    steps.push(rail);
    // Garland: sprig clusters hung over the rail, stems along it, tips down.
    for (let i = 0; i < 9; i++) {
      const a = 1.3 + i * 0.52;
      const u = (a - STAIR_LANDING) / STAIR_RUN;
      const r1 = hash2(i * 7 + bit, s.gx + s.gy * 3 + l, 0x51aa3f);
      const r2 = hash2(i * 13 + bit * 5, s.gy + s.gx * 7 + l, 0x7919ab);
      const r3 = hash2(i * 3 + bit * 11, s.gx * 5 + s.gy + l, 0x2f1b77);
      const [gx2, , gz2] = at(a, 0);
      const m = new THREE.Matrix4();
      const e = new THREE.Euler(
        Math.PI / 2 + 0.55 + r1 * 0.5,
        railYaw + (r2 - 0.5) * 0.7,
        (r3 - 0.5) * 0.9,
        'YXZ',
      );
      m.compose(
        new THREE.Vector3(
          s.axis === 0 ? gx2 : xc + sideSign * (off + 0.04),
          y0 + u * LEVEL_H + 0.9,
          s.axis === 0 ? zc + sideSign * (off + 0.04) : gz2,
        ),
        new THREE.Quaternion().setFromEuler(e),
        new THREE.Vector3(0.4 + r1 * 0.18, 0.4 + r2 * 0.18, 0.4 + r1 * 0.18),
      );
      garland.push(m);
    }
  }

  const wall = (axis: 0 | 1, c: number, a: number, b: number, y: number): void => {
    const g = new THREE.BoxGeometry(
      axis === 0 ? b - a : WALL_T,
      WALL_H,
      axis === 0 ? WALL_T : b - a,
    );
    tinted(g, 0.92 + Math.random() * 0.14);
    if (axis === 0) g.translate((a + b) / 2, y, c);
    else g.translate(c, y, (a + b) / 2);
    walls.push(g);
  };
  for (const [ly, upperEnd] of [[y0, false], [y0 + LEVEL_H, true]] as Array<[number, boolean]>) {
    const y = ly + WALL_H / 2;
    if (s.axis === 0) {
      wall(0, f.z0, f.x0, f.x1, y);
      wall(0, f.z1, f.x0, f.x1, y);
      const lowerEnd = up ? f.x0 : f.x1;
      const upperEndX = up ? f.x1 : f.x0;
      // Doorway end at this level: jambs + header above the opening.
      const endX = upperEnd ? upperEndX : lowerEnd;
      // End walls extend half a thickness past the footprint so the outer
      // corner quadrant between long-side and end boxes is never see-through.
      wall(1, endX, f.z0 - WALL_T / 2, zc - door, y);
      wall(1, endX, zc + door, f.z1 + WALL_T / 2, y);
      const headerG = box(WALL_T, WALL_H - DOOR, door * 2, endX, ly + DOOR + (WALL_H - DOOR) / 2, zc);
      tinted(headerG, 0.95);
      walls.push(headerG);
      // The other end is solid.
      const otherX = upperEnd ? lowerEnd : upperEndX;
      wall(1, otherX, f.z0 - WALL_T / 2, f.z1 + WALL_T / 2, y);
      // Casing at the doorway: jambs + head.
      const casing = (cz: number): void => {
        const g = new THREE.BoxGeometry(0.16, DOOR, 0.22);
        setGeoColor(g, 0.8, 0.78, 0.74);
        g.translate(endX, ly + DOOR / 2, cz);
        trim.push(g);
      };
      casing(zc - door - 0.05);
      casing(zc + door + 0.05);
      const head = new THREE.BoxGeometry(0.16, 0.16, door * 2 + 0.32);
      setGeoColor(head, 0.8, 0.78, 0.74);
      head.translate(endX, ly + DOOR + 0.05, zc);
      trim.push(head);
    } else {
      wall(1, f.x0, f.z0, f.z1, y);
      wall(1, f.x1, f.z0, f.z1, y);
      const lowerEnd = up ? f.z0 : f.z1;
      const upperEndZ = up ? f.z1 : f.z0;
      const endZ = upperEnd ? upperEndZ : lowerEnd;
      wall(0, endZ, f.x0 - WALL_T / 2, xc - door, y);
      wall(0, endZ, xc + door, f.x1 + WALL_T / 2, y);
      const headerZ = box(door * 2, WALL_H - DOOR, WALL_T, xc, ly + DOOR + (WALL_H - DOOR) / 2, endZ);
      tinted(headerZ, 0.95);
      walls.push(headerZ);
      const otherZ = upperEnd ? lowerEnd : upperEndZ;
      wall(0, otherZ, f.x0 - WALL_T / 2, f.x1 + WALL_T / 2, y);
      const casing = (cx: number): void => {
        const g = new THREE.BoxGeometry(0.22, DOOR, 0.16);
        setGeoColor(g, 0.8, 0.78, 0.74);
        g.translate(cx, ly + DOOR / 2, endZ);
        trim.push(g);
      };
      casing(xc - door - 0.05);
      casing(xc + door + 0.05);
      const head = new THREE.BoxGeometry(door * 2 + 0.32, 0.16, 0.16);
      setGeoColor(head, 0.8, 0.78, 0.74);
      head.translate(xc, ly + DOOR + 0.05, endZ);
      trim.push(head);
    }
  }
  // Curb across the far end of the upper hole + rim trim on the other three
  // sides of that hole.
  const upY = y0 + LEVEL_H;
  const h = stairHole(s);
  const curbG = s.axis === 0
    ? box(0.12, 0.45, STAIR_WIDTH + 2 * WALL_T, up ? h.x0 + 0.06 : h.x1 - 0.06, upY + 0.225, zc)
    : box(STAIR_WIDTH + 2 * WALL_T, 0.45, 0.12, xc, upY + 0.225, up ? h.z0 + 0.06 : h.z1 - 0.06);
  setGeoColor(curbG, 0.8, 0.78, 0.74);
  curbs.push(curbG);
  const rimLong = s.axis === 0
    ? [
      box(h.x1 - h.x0 + 0.24, 0.05, 0.12, (h.x0 + h.x1) / 2, upY + 0.025, h.z0 - 0.06),
      box(h.x1 - h.x0 + 0.24, 0.05, 0.12, (h.x0 + h.x1) / 2, upY + 0.025, h.z1 + 0.06),
      box(0.12, 0.05, h.z1 - h.z0 + 0.24, up ? h.x1 + 0.06 : h.x0 - 0.06, upY + 0.025, (h.z0 + h.z1) / 2),
    ]
    : [
      box(0.12, 0.05, h.z1 - h.z0 + 0.24, h.x0 - 0.06, upY + 0.025, (h.z0 + h.z1) / 2),
      box(0.12, 0.05, h.z1 - h.z0 + 0.24, h.x1 + 0.06, upY + 0.025, (h.z0 + h.z1) / 2),
      box(h.x1 - h.x0 + 0.24, 0.05, 0.12, (h.x0 + h.x1) / 2, upY + 0.025, up ? h.z1 + 0.06 : h.z0 - 0.06),
    ];
  for (const g of rimLong) {
    setGeoColor(g, 0.8, 0.78, 0.74);
    trim.push(g);
  }
}

export function buildActiveWorld(
  world: World,
  cols: ColData[],
  mats: {
    wall: THREE.Material; floor: THREE.Material; ceil: THREE.Material;
    frame: THREE.Material; panel: THREE.Material; bulbGlass: THREE.Material; bulbCore: THREE.Material;
    needleCore: THREE.Material; sprig: THREE.Material; paper: THREE.Material; ribbon: THREE.Material;
    cord: THREE.Material; socket: THREE.Material; plastic: THREE.Material; glass: THREE.Material;
    bark: THREE.Material; star: THREE.Material; hook: THREE.Material; stair: THREE.Material;
    oak: THREE.Material;
  },
): BuiltWorld {
  const chunks = cols.map((c) => c.cur);
  const P = cols.length === 0 ? 0 : cols[0]!.cur.level;
  const group = new THREE.Group();
  const disposables: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  // Everything at the player's level lives in `lvl` (offset by P*LEVEL_H);
  // shaft geometry is baked in absolute world coords and goes straight to
  // `group`.
  const lvl = new THREE.Group();
  lvl.position.y = P * LEVEL_H;
  group.add(lvl);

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
  // Built for the player's level AND the levels above/below: a doorway must
  // never open onto missing walls, and both floors of a stair shaft have to
  // read as enclosed rooms at the same time.
  const lvlBelow = new THREE.Group();
  lvlBelow.position.y = -LEVEL_H;
  lvl.add(lvlBelow);
  const lvlAbove = new THREE.Group();
  lvlAbove.position.y = LEVEL_H;
  lvl.add(lvlAbove);

  // Shafts are NODES: each one clears its footprint of maze walls at every
  // level its void passes through, and clears its hole rects of decor at
  // every level. The maps are keyed per chunk-column and level.
  type Rect = { x0: number; z0: number; x1: number; z1: number };
  const voidMap = new Map<string, Rect[]>();
  const holeMap = new Map<string, Rect[]>();
  const pushRect = (map: Map<string, Rect[]>, cx: number, cy: number, l: number, r: Rect): void => {
    const k = `${cx},${cy},${l}`;
    const arr = map.get(k);
    if (arr === undefined) map.set(k, [r]);
    else arr.push(r);
  };
  for (const col of cols) {
    const pairs: Array<[StairSpec | null | undefined, number]> = [
      [col.below2 === null ? null : col.below2.stair, P - 2],
      [col.below === null ? null : col.below.stair, P - 1],
      [col.cur.stair, P],
      [col.above === null ? null : col.above.stair, P + 1],
    ];
    for (const [s, lB] of pairs) {
      if (s === null || s === undefined) continue;
      const cx = col.cur.cx;
      const cy = col.cur.cy;
      pushRect(voidMap, cx, cy, lB, stairFootprint(s));
      pushRect(voidMap, cx, cy, lB + 1, stairFootprint(s));
      pushRect(holeMap, cx, cy, lB, stairHole(s));
      pushRect(holeMap, cx, cy, lB + 1, stairHole(s));
    }
  }
  const cellInVoid = (gx: number, gy: number, level: number): boolean => {
    const rects = voidMap.get(`${Math.floor(gx / CHUNK)},${Math.floor(gy / CHUNK)},${level}`);
    if (rects === undefined) return false;
    for (const r of rects) {
      if (gx * CELL < r.x1 && (gx + 1) * CELL > r.x0 && gy * CELL < r.z1 && (gy + 1) * CELL > r.z0) {
        return true;
      }
    }
    return false;
  };
  const inHoles = (c: ChunkData, level: number, x: number, z: number, m: number): boolean => {
    const rects = holeMap.get(`${c.cx},${c.cy},${level}`);
    if (rects === undefined) return false;
    for (const h of rects) {
      if (x > h.x0 - m && x < h.x1 + m && z > h.z0 - m && z < h.z1 + m) return true;
    }
    return false;
  };

  function wallsFor(level: number, list: ChunkData[]): THREE.BufferGeometry[] {
    const parts: THREE.BufferGeometry[] = [];
    for (const c of list) {
      const ox = c.cx * CHUNK;
      const oz = c.cy * CHUNK;
      for (let lx = 1; lx < CHUNK; lx++) {
        for (let ly = 0; ly < CHUNK; ly++) {
          if (c.vIn[(lx - 1) * CHUNK + ly] === 1
            && !cellInVoid(ox + lx - 1, oz + ly, level) && !cellInVoid(ox + lx, oz + ly, level)) {
            parts.push(wallBox(CELL, 0, (ox + lx) * CELL, (oz + ly) * CELL, (oz + ly + 1) * CELL));
          }
        }
      }
      for (let ly = 1; ly < CHUNK; ly++) {
        for (let lx = 0; lx < CHUNK; lx++) {
          if (c.hIn[(ly - 1) * CHUNK + lx] === 1
            && !cellInVoid(ox + lx, oz + ly - 1, level) && !cellInVoid(ox + lx, oz + ly, level)) {
            parts.push(wallBox(CELL, 1, (oz + ly) * CELL, (ox + lx) * CELL, (ox + lx + 1) * CELL));
          }
        }
      }
      // Boundary lines owned by this chunk (west and north), so neighbours
      // never double-build the same line.
      for (let ly = 0; ly < CHUNK; ly++) {
        if (world.wallV(ox, oz + ly, level) === 1
          && !cellInVoid(ox - 1, oz + ly, level) && !cellInVoid(ox, oz + ly, level)) {
          parts.push(wallBox(CELL, 0, ox * CELL, (oz + ly) * CELL, (oz + ly + 1) * CELL));
        }
      }
      for (let lx = 0; lx < CHUNK; lx++) {
        if (world.wallH(ox + lx, oz, level) === 1
          && !cellInVoid(ox + lx, oz - 1, level) && !cellInVoid(ox + lx, oz, level)) {
          parts.push(wallBox(CELL, 1, oz * CELL, (ox + lx) * CELL, (ox + lx + 1) * CELL));
        }
      }
      for (let py = 0; py < CHUNK; py++) {
        for (let px = 0; px < CHUNK; px++) {
          if (c.pillars[py * CHUNK + px] === 1 && !cellInVoid(ox + px, oz + py, level)) {
            const g = new THREE.BoxGeometry(PILLAR, WALL_H, PILLAR);
            tinted(g, 0.95 + Math.random() * 0.1);
            g.translate((ox + px + 0.5) * CELL, WALL_H / 2, (oz + py + 0.5) * CELL);
            parts.push(g);
          }
        }
      }
    }
    return parts;
  }
  function addWalls(level: number, list: ChunkData[], into: THREE.Group): void {
    const parts = wallsFor(level, list);
    const geo = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    if (geo !== null) {
      track(geo);
      into.add(new THREE.Mesh(geo, mats.wall));
    }
  }
  addWalls(P, chunks, lvl);
  const belowChunks = cols.map((c) => c.below).filter((c): c is ChunkData => c !== null);
  const aboveChunks = cols.map((c) => c.above).filter((c): c is ChunkData => c !== null);
  addWalls(P - 1, belowChunks, lvlBelow);
  addWalls(P + 1, aboveChunks, lvlAbove);

  // --- Floor + ceiling: per-chunk subdivided planes with WORLD-space uvs
  // (the pattern can never shift when the active window moves) and stain
  // fields baked into vertex colours (random per chunk and per visit epoch,
  // so nothing repeats like a stain tile would).
  const floorParts: THREE.BufferGeometry[] = [];
  const ceilParts: THREE.BufferGeometry[] = [];
  // Global salts: the stain field is one continuous world-space noise, so it
  // never repeats and never seams at a chunk border (the layout still changes
  // per epoch; the damp patches are part of the building itself).
  const SALT_FLOOR = 0x1234ab;
  const SALT_CEIL = 0x6789cd;
  for (const col of cols) {
    const c = col.cur;
    const size = CHUNK * CELL;
    const x0 = c.cx * CHUNK * CELL;
    const z0 = c.cy * CHUNK * CELL;

    // Four slab planes per column so looking through any hole never shows
    // void: this floor (hole where the shaft below arrives), the floor of the
    // level below, this ceiling (hole where this level's shaft departs) and
    // the ceiling of the level above (hole where its shaft departs).
    const layers: Array<[number, { x0: number; z0: number; x1: number; z1: number } | null, boolean]> = [
      [0, col.below !== null && col.below.stair !== null ? stairHole(col.below.stair) : null, false],
      [-LEVEL_H, col.below2 !== null && col.below2.stair !== null ? stairHole(col.below2.stair) : null, false],
      // Ceiling of the level below (seen looking down the arriving hole) and
      // floor of the level above: the floor-above plane's opening is where the
      // DEPARTING flight steps off onto it, so its hole is this level's stair.
      [-SLAB, col.below !== null && col.below.stair !== null ? stairHole(col.below.stair) : null, true],
      [LEVEL_H, c.stair !== null ? stairHole(c.stair) : null, false],
      [WALL_H, c.stair !== null ? stairHole(c.stair) : null, true],
      [WALL_H + LEVEL_H, col.above !== null && col.above.stair !== null ? stairHole(col.above.stair) : null, true],
    ];
    for (const [dy, hole, flip] of layers) {
      const salt = flip ? SALT_CEIL : SALT_FLOOR;
      const period = flip ? 1.2 : 2.0;
      const depth = flip ? 0.28 : 0.35;
      const scale = flip ? 2.6 : 3.5;
      for (const g of slabRects(x0, z0, size, dy, flip, hole)) {
        stainColors(g, salt, period, depth, scale);
        (flip ? ceilParts : floorParts).push(g);
      }
    }
  }
  const floorGeo = mergeGeometries(floorParts);
  if (floorGeo !== null) {
    track(floorGeo);
    lvl.add(new THREE.Mesh(floorGeo, mats.floor));
  }
  for (const p of floorParts) p.dispose();
  const ceilGeo = mergeGeometries(ceilParts);
  if (ceilGeo !== null) {
    track(ceilGeo);
    lvl.add(new THREE.Mesh(ceilGeo, mats.ceil));
  }
  for (const p of ceilParts) p.dispose();

  // --- Fluorescent fixtures: instanced frames + panels, per level. One
  // fixture over each shaft landing (bottom of a departing shaft, top of an
  // arriving one) so every flight is lit from its own end.
  const fixtures: Fixture[] = [];
  const frameGeo = track(new THREE.BoxGeometry(1.26, 0.07, 0.66));
  const panelGeo = track(new THREE.PlaneGeometry(1.2, 0.6));
  panelGeo.rotateX(Math.PI / 2);
  const rq = new THREE.Quaternion();
  function makeFixtures(
    list: ChunkData[], extra: FixtureSpec[], into: THREE.Group, floor: number, level: number,
  ): THREE.InstancedMesh {
    const specs = [...extra];
    for (const c of list) {
      for (const f of c.fixtures) {
        if (!inHoles(c, level, f.x, f.z, 0.3)) specs.push(f);
      }
    }
    const frames = new THREE.InstancedMesh(frameGeo, mats.frame, specs.length);
    const panels = new THREE.InstancedMesh(panelGeo, mats.panel, specs.length);
    specs.forEach((s, i) => {
      rq.setFromAxisAngle(up, s.alongX ? 0 : Math.PI / 2);
      mat4.compose(v1.set(s.x, WALL_H - 0.035, s.z), rq, scale1);
      frames.setMatrixAt(i, mat4);
      mat4.compose(v1.set(s.x, WALL_H - 0.075, s.z), rq, scale1);
      panels.setMatrixAt(i, mat4);
      fixtures.push({ spec: s, instance: i, level: 1, floor, mesh: panels });
      panels.setColorAt(i, s.lit ? tmpColor.setRGB(1.55, 1.5, 1.32) : tmpColor.setRGB(0.06, 0.06, 0.055));
    });
    frames.instanceMatrix.needsUpdate = true;
    panels.instanceMatrix.needsUpdate = true;
    if (panels.instanceColor !== null) panels.instanceColor.needsUpdate = true;
    into.add(frames, panels);
    return panels;
  }
  const landingSpec = (s: StairSpec, top: boolean): FixtureSpec => {
    const f = stairFootprint(s);
    const zc = (f.z0 + f.z1) / 2;
    const xc = (f.x0 + f.x1) / 2;
    const up = s.dir === 1;
    return {
      x: s.axis === 0 ? (up ? (top ? f.x1 - 0.5 : f.x0 + 0.5) : (top ? f.x0 + 0.5 : f.x1 - 0.5)) : xc,
      z: s.axis === 0 ? zc : (up ? (top ? f.z1 - 0.5 : f.z0 + 0.5) : (top ? f.z0 + 0.5 : f.z1 - 0.5)),
      lit: true, flicker: false, dying: false, phase: 0, alongX: s.axis === 0,
    };
  };
  const extraFor = (l: number): FixtureSpec[] => {
    const out: FixtureSpec[] = [];
    for (const col of cols) {
      const s = col.cur.stair;
      if (s !== null && l === P) out.push(landingSpec(s, false));
      if (col.below !== null && col.below.stair !== null) {
        if (l === P) out.push(landingSpec(col.below.stair, true));
        if (l === P - 1) out.push(landingSpec(col.below.stair, false));
      }
      if (col.below2 !== null && col.below2.stair !== null && l === P - 1) {
        out.push(landingSpec(col.below2.stair, true));
      }
      if (col.above !== null && col.above.stair !== null && l === P + 1) {
        out.push(landingSpec(col.above.stair, false));
      }
    }
    return out;
  };
  makeFixtures(belowChunks, extraFor(P - 1), lvlBelow, P - 1, P - 1);
  makeFixtures(aboveChunks, extraFor(P + 1), lvlAbove, P + 1, P + 1);
  const panels = makeFixtures(chunks, extraFor(P), lvl, P, P);

  // --- String lights: rubber cord tubes, sockets at every bulb, bulbs.
  const bulbPos: THREE.Vector3[] = [];
  const bulbCol: THREE.Color[] = [];
  const socketMats: THREE.Matrix4[] = [];
  const cordParts: THREE.BufferGeometry[] = [];
  const hookPts: Array<{ x: number; z: number; yaw: number }> = [];
  const BULB = [
    [1.0, 0.5, 0.12], [1.0, 0.5, 0.12], [1.0, 0.5, 0.12],
    [0.9, 0.06, 0.05], [0.08, 0.55, 0.15], [1.0, 0.7, 0.15], [0.1, 0.25, 0.9],
  ] as const;
  const rngOf = (seed: number): (() => number) => {
    let a = seed | 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  for (const c of chunks) {
    for (const s of c.strings) {
      if (inHoles(c, P, s.x, s.z, 0.8)) continue;
      // Cord ends tie off in a screw-in ceiling hook, so yTop sits at the
      // hook's loop, not floating below the ceiling.
      const yTop = WALL_H - 0.058;
      const x0 = s.alongX ? s.x - CELL / 2 + 0.25 : s.x;
      const x1 = s.alongX ? s.x + CELL / 2 - 0.25 : s.x;
      const z0 = s.alongX ? s.z : s.z - CELL / 2 + 0.25;
      const z1 = s.alongX ? s.z : s.z + CELL / 2 - 0.25;
      const yaw = Math.atan2(-(z1 - z0), x1 - x0);
      hookPts.push({ x: x0, z: z0, yaw });
      hookPts.push({ x: x1, z: z1, yaw });
      const steps = 14;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        pts.push(new THREE.Vector3(
          x0 + (x1 - x0) * u,
          yTop - s.sag * 4 * u * (1 - u),
          z0 + (z1 - z0) * u,
        ));
      }
      cordParts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.008, 6));
      for (let i = 1; i < steps; i++) {
        const p = pts[i]!;
        const b = p.clone();
        b.y -= 0.045;
        bulbPos.push(b);
        socketMats.push(new THREE.Matrix4().makeTranslation(p.x, p.y - 0.018, p.z));
        const col = BULB[Math.floor(Math.random() * BULB.length)]!;
        bulbCol.push(new THREE.Color(col[0], col[1], col[2]));
      }
    }
    if (c.tree !== null) {
      for (const b of c.tree.bulbs) {
        bulbPos.push(new THREE.Vector3(b.x, b.y, b.z));
        bulbCol.push(new THREE.Color(b.c[0] * 1.3, b.c[1] * 1.3, b.c[2] * 1.3));
      }
    }
  }
  if (cordParts.length > 0) {
    const merged = mergeGeometries(cordParts);
    for (const g of cordParts) g.dispose();
    if (merged !== null) {
      track(merged);
      lvl.add(new THREE.Mesh(merged, mats.cord));
    }
  }
  if (socketMats.length > 0) {
    const sg = track(new THREE.CylinderGeometry(0.011, 0.014, 0.036, 6));
    const sockets = new THREE.InstancedMesh(sg, mats.socket, socketMats.length);
    socketMats.forEach((m, i) => sockets.setMatrixAt(i, m));
    sockets.instanceMatrix.needsUpdate = true;
    lvl.add(sockets);
  }
  if (hookPts.length > 0) {
    // Zinc-plated screw-in ceiling hook: flange, shank, up-opening U loop;
    // the cord ends in a tie-off knot sitting in the loop.
    const flange = new THREE.CylinderGeometry(0.02, 0.024, 0.007, 8);
    flange.translate(0, -0.0035, 0);
    const shank = new THREE.CylinderGeometry(0.004, 0.004, 0.03, 6);
    shank.translate(0, -0.02, 0);
    const loop = new THREE.TorusGeometry(0.016, 0.0035, 5, 8, Math.PI);
    loop.rotateZ(Math.PI);
    loop.translate(0, -0.042, 0);
    const hookMerged = mergeGeometries([flange, shank, loop]);
    flange.dispose();
    shank.dispose();
    loop.dispose();
    if (hookMerged !== null) {
      track(hookMerged);
      const knotGeo = track(new THREE.SphereGeometry(0.008, 6, 5));
      const hooks = new THREE.InstancedMesh(hookMerged, mats.hook, hookPts.length);
      const knots = new THREE.InstancedMesh(knotGeo, mats.cord, hookPts.length);
      const hq = new THREE.Quaternion();
      const he = new THREE.Euler();
      hookPts.forEach((h, i) => {
        he.set(0, h.yaw, 0);
        hq.setFromEuler(he);
        mat4.compose(v1.set(h.x, WALL_H, h.z), hq, scale1);
        hooks.setMatrixAt(i, mat4);
        mat4.makeTranslation(h.x, WALL_H - 0.058, h.z);
        knots.setMatrixAt(i, mat4);
      });
      hooks.instanceMatrix.needsUpdate = true;
      knots.instanceMatrix.needsUpdate = true;
      lvl.add(hooks, knots);
    }
  }
  const bulbGeo = track(new THREE.SphereGeometry(0.035, 7, 5));
  const bulbs = new THREE.InstancedMesh(bulbGeo, mats.bulbGlass, bulbPos.length);
  const coreGeo = track(new THREE.SphereGeometry(0.016, 5, 3));
  const cores = new THREE.InstancedMesh(coreGeo, mats.bulbCore, bulbPos.length);
  bulbPos.forEach((p, i) => {
    mat4.makeTranslation(p.x, p.y, p.z);
    bulbs.setMatrixAt(i, mat4);
    bulbs.setColorAt(i, bulbCol[i]!);
    cores.setMatrixAt(i, mat4);
  });
  bulbs.instanceMatrix.needsUpdate = true;
  if (bulbs.instanceColor !== null) bulbs.instanceColor.needsUpdate = true;
  cores.instanceMatrix.needsUpdate = true;
  // Opaque filament first, then the transparent case over it (no depth write
  // so the speck shows through the glass).
  cores.renderOrder = 0;
  bulbs.renderOrder = 2;
  lvl.add(cores, bulbs);

  // --- Presents: printed paper (atlas UVs, tinted per box) + satin ribbon.
  const paperParts: THREE.BufferGeometry[] = [];
  const ribbonParts: THREE.BufferGeometry[] = [];
  const paperRng = rngOf(0x9e3779b9);
  for (const c of chunks) {
    for (const p of c.presents) {
      if (inHoles(c, P, p.x, p.z, 0.5)) continue;
      const box = new THREE.BoxGeometry(p.w, p.h, p.d);
      setGeoColor(box, p.col[0], p.col[1], p.col[2]);
      // One atlas quadrant per present; big faces tile the pattern, small
      // faces take a flat swatch.
      const q = Math.floor(paperRng() * 4);
      const qu = (q % 2) * 0.5;
      const qv = Math.floor(q / 2) * 0.5;
      const uv = box.attributes.uv;
      if (uv !== undefined) {
        const su = Math.min(1, p.w / 0.9);
        const sv = Math.min(1, p.h / 0.9);
        for (let i = 0; i < uv.count; i++) {
          const big = i >= 16 && i < 24;
          const fu = big ? su : 0.25;
          const fv = big ? sv : 0.25;
          uv.setXY(i, qu + uv.getX(i) * fu * 0.5, qv + uv.getY(i) * fv * 0.5);
        }
      }
      box.rotateY(p.rot);
      box.translate(p.x, p.h / 2, p.z);
      paperParts.push(box);
      const r1 = new THREE.BoxGeometry(0.05, p.h + 0.012, p.d + 0.012);
      setGeoColor(r1, p.rib[0], p.rib[1], p.rib[2]);
      r1.rotateY(p.rot);
      r1.translate(p.x, p.h / 2, p.z);
      ribbonParts.push(r1);
      const r2 = new THREE.BoxGeometry(p.w + 0.012, p.h + 0.012, 0.05);
      setGeoColor(r2, p.rib[0], p.rib[1], p.rib[2]);
      r2.rotateY(p.rot);
      r2.translate(p.x, p.h / 2, p.z);
      ribbonParts.push(r2);
    }
  }
  if (paperParts.length > 0) {
    const merged = mergeGeometries(paperParts);
    for (const g of paperParts) g.dispose();
    if (merged !== null) {
      track(merged);
      lvl.add(new THREE.Mesh(merged, mats.paper));
    }
  }
  if (ribbonParts.length > 0) {
    const merged = mergeGeometries(ribbonParts);
    for (const g of ribbonParts) g.dispose();
    if (merged !== null) {
      track(merged);
      lvl.add(new THREE.Mesh(merged, mats.ribbon));
    }
  }

  // --- Trees: displaced needle cones, sprig cards, glass ornaments, caps,
  // bark trunk, metal star.
  const coreParts: THREE.BufferGeometry[] = [];
  const trunkParts: THREE.BufferGeometry[] = [];
  const starParts: THREE.BufferGeometry[] = [];
  const sprigMats: THREE.Matrix4[] = [];
  const ornMats: THREE.Matrix4[] = [];
  const ornCols: THREE.Color[] = [];
  const capMats: THREE.Matrix4[] = [];
  const ORN = [
    [0.72, 0.07, 0.07], [0.85, 0.62, 0.18], [0.13, 0.28, 0.68],
    [0.09, 0.45, 0.22], [0.72, 0.72, 0.75],
  ] as const;
  const sprigQ = new THREE.Quaternion();
  const sprigE = new THREE.Euler();
  for (const c of chunks) {
    if (c.tree === null) continue;
    if (inHoles(c, P, c.tree.x, c.tree.z, 1.4)) continue;
    const t = c.tree;
    const rng = rngOf(Math.imul(Math.floor(t.x * 7) + 3, 2654435761) ^ Math.imul(Math.floor(t.z * 7) + 5, 40503));
    const trunk = new THREE.CylinderGeometry(0.07, 0.1, 0.5, 10);
    trunk.translate(t.x, 0.25, t.z);
    trunkParts.push(trunk);

    // Thin dark inner cone: depth shadow between the branch whorls, thin
    // enough that no smooth face pokes through the foliage.
    const coreTiers: Array<[number, number, number]> = [
      [0.22, 1.5, 1.1], [0.13, 1.2, 1.8],
    ];
    for (const [r, h, y] of coreTiers) {
      const g = new THREE.ConeGeometry(r, h, 12, 3);
      g.translate(t.x, y, t.z);
      coreParts.push(g);
    }

    // Branches: tapered limbs radiating from the trunk, sprig cards laid
    // along each limb - foliage follows the branch structure, not a shell.
    const upV = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const base = new THREE.Vector3();
    const tiers: Array<[number, number]> = [
      [0.6, 0.6], [0.85, 0.57], [1.05, 0.53], [1.3, 0.44],
      [1.5, 0.35], [1.7, 0.3], [1.9, 0.24],
    ];
    for (const [y, r] of tiers) {
      const n = Math.max(6, Math.round(8 + r * 14));
      for (let b = 0; b < n; b++) {
        const a = (b / n) * Math.PI * 2 + rng() * 0.6;
        const droop = 0.18 + rng() * 0.4;
        const L = r * (0.9 + rng() * 0.55);
        dir.set(Math.cos(a) * Math.cos(droop), -Math.sin(droop), Math.sin(a) * Math.cos(droop));
        base.set(
          t.x + Math.cos(a) * 0.05,
          y + (rng() - 0.5) * 0.1,
          t.z + Math.sin(a) * 0.05,
        );
        const limb = new THREE.ConeGeometry(0.024 + rng() * 0.012, L, 5);
        limb.applyQuaternion(qId.setFromUnitVectors(upV, dir));
        limb.translate(
          base.x + dir.x * L * 0.5,
          base.y + dir.y * L * 0.5,
          base.z + dir.z * L * 0.5,
        );
        trunkParts.push(limb);
        // Sprigs along the limb, stems aligned with the branch direction.
        const ns = 10 + Math.floor(rng() * 6);
        const yaw = Math.atan2(dir.x, dir.z);
        for (let s = 0; s < ns; s++) {
          const u = 0.2 + (0.8 * s) / ns + rng() * 0.06;
          sprigE.set(
            Math.PI / 2 + droop + (rng() - 0.5) * 0.6,
            yaw + (rng() - 0.5) * 1.1,
            (rng() - 0.5) * 0.9,
            'YXZ',
          );
          sprigQ.setFromEuler(sprigE);
          const m = new THREE.Matrix4();
          const sc = 0.6 + rng() * 0.5;
          m.compose(
            v1.set(base.x + dir.x * L * u, base.y + dir.y * L * u, base.z + dir.z * L * u),
            sprigQ,
            v2.set(sc, sc, sc),
          );
          sprigMats.push(m);
        }
        // Drooping tip cluster.
        for (let s = 0; s < 2; s++) {
          sprigE.set(
            Math.PI / 2 + droop + 0.5 + rng() * 0.4,
            yaw + (rng() - 0.5) * 1.4,
            (rng() - 0.5) * 1.0,
            'YXZ',
          );
          sprigQ.setFromEuler(sprigE);
          const m = new THREE.Matrix4();
          const sc = 0.5 + rng() * 0.4;
          m.compose(
            v1.set(base.x + dir.x * L, base.y + dir.y * L - 0.03, base.z + dir.z * L),
            sprigQ,
            v2.set(sc, sc, sc),
          );
          sprigMats.push(m);
        }
      }
    }
    // Upward tip foliage so the apex is not bare.
    for (let s = 0; s < 16; s++) {
      const a = rng() * Math.PI * 2;
      const y = 1.9 + rng() * 0.5;
      const r = 0.04 + Math.max(0, 2.4 - y) * 0.3;
      sprigE.set(0.3 + rng() * 0.35, a, (rng() - 0.5) * 0.4, 'YXZ');
      sprigQ.setFromEuler(sprigE);
      const m = new THREE.Matrix4();
      const sc = 0.55 + rng() * 0.4;
      m.compose(
        v1.set(t.x + Math.cos(a) * r, y, t.z + Math.sin(a) * r),
        sprigQ,
        v2.set(sc, sc, sc),
      );
      sprigMats.push(m);
    }
    // Glass ornaments hang from every third tree bulb.
    t.bulbs.forEach((b, i) => {
      if (i % 3 !== 0) return;
      const r = 0.045 + rng() * 0.03;
      const m = new THREE.Matrix4();
      m.compose(
        v1.set(b.x, b.y - 0.03, b.z),
        qId,
        v2.set(r / 0.05, r / 0.05, r / 0.05),
      );
      ornMats.push(m);
      const oc = ORN[Math.floor(rng() * ORN.length)]!;
      ornCols.push(new THREE.Color(oc[0], oc[1], oc[2]));
      capMats.push(new THREE.Matrix4().makeTranslation(b.x, b.y - 0.03 + r * 0.95, b.z));
    });
    const star = new THREE.OctahedronGeometry(0.1);
    star.translate(t.x, 2.45, t.z);
    starParts.push(star);
  }
  if (coreParts.length > 0) {
    const merged = mergeGeometries(coreParts);
    for (const g of coreParts) g.dispose();
    if (merged !== null) {
      track(merged);
      lvl.add(new THREE.Mesh(merged, mats.needleCore));
    }
  }
  if (trunkParts.length > 0) {
    const merged = mergeGeometries(trunkParts);
    for (const g of trunkParts) g.dispose();
    if (merged !== null) {
      track(merged);
      lvl.add(new THREE.Mesh(merged, mats.bark));
    }
  }
  if (starParts.length > 0) {
    const merged = mergeGeometries(starParts);
    for (const g of starParts) g.dispose();
    if (merged !== null) {
      track(merged);
      lvl.add(new THREE.Mesh(merged, mats.star));
    }
  }
  if (sprigMats.length > 0) {
    const q1 = new THREE.PlaneGeometry(0.3, 0.55);
    const q2 = new THREE.PlaneGeometry(0.3, 0.55);
    q2.rotateY(Math.PI / 2);
    const cross = mergeGeometries([q1, q2]);
    q1.dispose();
    q2.dispose();
    if (cross !== null) {
      const sg = track(cross);
      const sprigs = new THREE.InstancedMesh(sg, mats.sprig, sprigMats.length);
      sprigMats.forEach((m, i) => sprigs.setMatrixAt(i, m));
      sprigs.instanceMatrix.needsUpdate = true;
      lvl.add(sprigs);
    }
  }
  if (ornMats.length > 0) {
    const og = track(new THREE.SphereGeometry(0.05, 12, 10));
    const orn = new THREE.InstancedMesh(og, mats.glass, ornMats.length);
    ornMats.forEach((m, i) => {
      orn.setMatrixAt(i, m);
      orn.setColorAt(i, ornCols[i]!);
    });
    orn.instanceMatrix.needsUpdate = true;
    if (orn.instanceColor !== null) orn.instanceColor.needsUpdate = true;
    lvl.add(orn);
    const cg = track(new THREE.CylinderGeometry(0.013, 0.017, 0.026, 6));
    const caps = new THREE.InstancedMesh(cg, mats.socket, capMats.length);
    capMats.forEach((m, i) => caps.setMatrixAt(i, m));
    caps.instanceMatrix.needsUpdate = true;
    lvl.add(caps);
  }

  // --- Wall outlets: ivory plate, dark slots, screws, on real wall faces.
  const outletParts: THREE.BufferGeometry[] = [];
  const outletPos: Array<{ x: number; z: number; nx: number; nz: number }> = [];
  for (const c of chunks) {
    const rng = rngOf(Math.imul(c.cx + 7, 1013904223) ^ Math.imul(c.cy + 11, 69069));
    const nOut = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < nOut; i++) {
      for (let tries = 0; tries < 14; tries++) {
        const lx = Math.floor(rng() * CHUNK);
        const ly = Math.floor(rng() * CHUNK);
        const gx = c.cx * CHUNK + lx;
        const gy = c.cy * CHUNK + ly;
        const vertical = rng() < 0.5;
        let wx = 0;
        let wz = 0;
        let nx = 0;
        let nz = 0;
        if (vertical) {
          // west edge of this cell
          if (world.wallV(gx, gy, P) !== 1) continue;
          wx = gx * CELL;
          wz = (gy + 0.5) * CELL;
          nx = 1;
        } else {
          // north edge of this cell
          if (world.wallH(gx, gy, P) !== 1) continue;
          wz = gy * CELL;
          wx = (gx + 0.5) * CELL;
          nz = 1;
        }
        const plate = vertical
          ? new THREE.BoxGeometry(0.014, 0.115, 0.075)
          : new THREE.BoxGeometry(0.075, 0.115, 0.014);
        setGeoColor(plate, 0.8, 0.78, 0.74);
        plate.translate(wx + nx * 0.067, 0.3, wz + nz * 0.067);
        outletParts.push(plate);
        outletPos.push({ x: wx, z: wz, nx, nz });
        for (const side of [-1, 1]) {
          const slot = vertical
            ? new THREE.BoxGeometry(0.006, 0.024, 0.008)
            : new THREE.BoxGeometry(0.008, 0.024, 0.006);
          setGeoColor(slot, 0.06, 0.06, 0.06);
          const ox = vertical ? wx + nx * 0.075 : wx + side * 0.014;
          const oz = vertical ? wz + side * 0.014 : wz + nz * 0.075;
          slot.translate(ox, 0.3, oz);
          outletParts.push(slot);
        }
        for (const sy of [-1, 1]) {
          const screw = new THREE.CylinderGeometry(0.005, 0.005, 0.006, 6);
          setGeoColor(screw, 0.55, 0.55, 0.55);
          if (vertical) screw.rotateZ(Math.PI / 2);
          else screw.rotateX(Math.PI / 2);
          screw.translate(
            wx + nx * 0.075,
            0.3 + sy * 0.045,
            wz + nz * 0.075,
          );
          outletParts.push(screw);
        }
        break;
      }
    }
  }
  if (outletParts.length > 0) {
    const merged = mergeGeometries(outletParts);
    for (const g of outletParts) g.dispose();
    if (merged !== null) {
      track(merged);
      lvl.add(new THREE.Mesh(merged, mats.plastic));
    }
  }

  // --- Stair shafts (absolute coords): oak flight, walls, trim, curbs.
  const stepParts: THREE.BufferGeometry[] = [];
  const shaftWallParts: THREE.BufferGeometry[] = [];
  const curbParts: THREE.BufferGeometry[] = [];
  const trimParts: THREE.BufferGeometry[] = [];
  const garlandMats: THREE.Matrix4[] = [];
  for (const col of cols) {
    if (col.cur.stair !== null) shaftGeos(col.cur.stair, P, stepParts, shaftWallParts, curbParts, trimParts, garlandMats);
    if (col.below !== null && col.below.stair !== null) {
      shaftGeos(col.below.stair, P - 1, stepParts, shaftWallParts, curbParts, trimParts, garlandMats);
    }
    if (col.above !== null && col.above.stair !== null) {
      shaftGeos(col.above.stair, P + 1, stepParts, shaftWallParts, curbParts, trimParts, garlandMats);
    }
    // Slab-edge fascia around every rendered hole: without it the 0.28 m gap
    // between a ceiling plane and the floor plane above is an open slot, and
    // at mid-flight (eye above the 2.7 m shaft walls) you look straight
    // through it into the neighbouring room's lights.
    const fascia = (
      h: { x0: number; z0: number; x1: number; z1: number },
      l: number,
    ): void => {
      const y0 = l * LEVEL_H + WALL_H;
      const cy = y0 + SLAB / 2;
      const t = 0.06;
      const parts: Array<[number, number, number, number, number, number]> = [
        [h.x1 - h.x0 + 2 * t, SLAB, t, (h.x0 + h.x1) / 2, cy, h.z0 - t / 2],
        [h.x1 - h.x0 + 2 * t, SLAB, t, (h.x0 + h.x1) / 2, cy, h.z1 + t / 2],
        [t, SLAB, h.z1 - h.z0, h.x0 - t / 2, cy, (h.z0 + h.z1) / 2],
        [t, SLAB, h.z1 - h.z0, h.x1 + t / 2, cy, (h.z0 + h.z1) / 2],
      ];
      for (const [ax, ay, az, px, py, pz] of parts) {
        const g = new THREE.BoxGeometry(ax, ay, az);
        tinted(g, 0.95);
        g.translate(px, py, pz);
        shaftWallParts.push(g);
      }
    };
    if (col.below2 !== null && col.below2.stair !== null) fascia(stairHole(col.below2.stair), P - 2);
    if (col.below !== null && col.below.stair !== null) fascia(stairHole(col.below.stair), P - 1);
    if (col.cur.stair !== null) fascia(stairHole(col.cur.stair), P);
    if (col.above !== null && col.above.stair !== null) fascia(stairHole(col.above.stair), P + 1);
  }
  if (stepParts.length > 0) {
    const merged = mergeGeometries(stepParts);
    for (const g of stepParts) g.dispose();
    if (merged !== null) {
      track(merged);
      group.add(new THREE.Mesh(merged, mats.oak));
    }
  }
  if (shaftWallParts.length > 0) {
    const merged = mergeGeometries(shaftWallParts);
    for (const g of shaftWallParts) g.dispose();
    if (merged !== null) {
      track(merged);
      group.add(new THREE.Mesh(merged, mats.wall));
    }
  }
  if (curbParts.length > 0) {
    const merged = mergeGeometries(curbParts);
    for (const g of curbParts) g.dispose();
    if (merged !== null) {
      track(merged);
      group.add(new THREE.Mesh(merged, mats.plastic));
    }
  }
  if (trimParts.length > 0) {
    const merged = mergeGeometries(trimParts);
    for (const g of trimParts) g.dispose();
    if (merged !== null) {
      track(merged);
      group.add(new THREE.Mesh(merged, mats.plastic));
    }
  }
  if (garlandMats.length > 0) {
    const q1 = new THREE.PlaneGeometry(0.3, 0.55);
    const q2 = new THREE.PlaneGeometry(0.3, 0.55);
    q2.rotateY(Math.PI / 2);
    const cross = mergeGeometries([q1, q2]);
    q1.dispose();
    q2.dispose();
    if (cross !== null) {
      track(cross);
      const gm = new THREE.InstancedMesh(cross, mats.sprig, garlandMats.length);
      garlandMats.forEach((m, i) => gm.setMatrixAt(i, m));
      gm.instanceMatrix.needsUpdate = true;
      group.add(gm);
    }
  }

  function dispose(): void {
    for (const g of disposables) g.dispose();
  }

  return {
    group,
    level: P,
    fixtures,
    panelMesh: panels,
    bounds: { minX, maxX, minZ, maxZ },
    outlets: outletPos,
    dispose,
  };
}

/** Flicker: rewrite lit panels' instance colours; returns nothing. */
export function updateFlicker(built: BuiltWorld, t: number): void {
  const touched = new Set<THREE.InstancedMesh>();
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
    f.mesh.setColorAt(f.instance, tmpColor.setRGB(1.55 * level, 1.5 * level, 1.32 * level));
    touched.add(f.mesh);
  }
  for (const m of touched) {
    if (m.instanceColor !== null) m.instanceColor.needsUpdate = true;
  }
}