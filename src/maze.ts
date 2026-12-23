// Random Backrooms maze: recursive-backtracker carve, then walls knocked out
// at random so rooms merge into the "randomly segmented" sprawl. Also builds
// the merged wall/floor/ceiling geometry and the collision segment lists.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const CELL = 3.4; // metres per grid cell
export const WALL_H = 2.7; // ceiling height
export const WALL_T = 0.12; // wall thickness (collision only; walls render as planes)
export const EYE = 1.62; // eye height
export const PILLAR = 0.5; // pillar width

export interface Segment {
  axis: 0 | 1; // 0: wall at constant x spanning z; 1: wall at constant z spanning x
  c: number; // fixed coordinate
  a: number; // start along the free axis
  b: number; // end along the free axis
}

export interface Maze {
  w: number;
  h: number;
  vWall: Uint8Array; // vWall[x*h + y], x in 0..w (west edge of cell x,y)
  hWall: Uint8Array; // hWall[y*w + x], y in 0..h (north edge of cell x,y)
  pillars: Uint8Array; // w*h, 1 = pillar in cell
  spawnX: number;
  spawnZ: number;
  segs: Segment[];
  segsByCell: number[][]; // segment indices near each cell
  pillarCells: Array<{ x: number; y: number }>;
}

const vi = (m: Maze, x: number, y: number): number => x * m.h + y;
const hi = (m: Maze, x: number, y: number): number => y * m.w + x;
// Cell-grid indexing (visited, pillars): ONE scheme everywhere — marking with
// vi but reading with hi (or vice versa) makes vertical moves never mark and
// the backtracker grows its stack forever.
const vid = (m: Maze, x: number, y: number): number => y * m.w + x;

export function generateMaze(w: number, h: number): Maze {
  const vWall = new Uint8Array((w + 1) * h).fill(1);
  const hWall = new Uint8Array(w * (h + 1)).fill(1);
  const pillars = new Uint8Array(w * h);
  const m: Maze = {
    w, h, vWall, hWall, pillars,
    spawnX: 0, spawnZ: 0,
    segs: [], segsByCell: [], pillarCells: [],
  };

  // Recursive backtracker over cells.
  const visited = new Uint8Array(w * h);
  const stack: Array<[number, number]> = [[0, 0]];
  visited[0] = 1;
  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    if (top === undefined) break;
    const [cx, cy] = top;
    const options: Array<[number, number, number, number]> = [];
    if (cx > 0 && !visited[vid(m, cx - 1, cy)]!) options.push([cx - 1, cy, 0, cx]);
    if (cx < w - 1 && !visited[vid(m, cx + 1, cy)]!) options.push([cx + 1, cy, 0, cx + 1]);
    if (cy > 0 && !visited[vid(m, cx, cy - 1)]!) options.push([cx, cy - 1, 1, cy]);
    if (cy < h - 1 && !visited[vid(m, cx, cy + 1)]!) options.push([cx, cy + 1, 1, cy + 1]);
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const pick = options[Math.floor(Math.random() * options.length)]!;
    const [nx, ny, axis, line] = pick;
    if (axis === 0) vWall[vi(m, line, cy)!] = 0;
    else hWall[hi(m, cx, line)!] = 0;
    visited[vid(m, nx, ny)!] = 1;
    stack.push([nx, ny]);
  }

  // Knock out internal walls at random -> loops and open sectors.
  for (let x = 1; x < w; x++) {
    for (let y = 0; y < h; y++) {
      if (Math.random() < 0.16) vWall[vi(m, x, y)!] = 0;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 1; y < h; y++) {
      if (Math.random() < 0.16) hWall[hi(m, x, y)!] = 0;
    }
  }
  // A few bigger open rooms (3x3 cleared of internal walls).
  const rooms = 3 + Math.floor(Math.random() * 3);
  for (let r = 0; r < rooms; r++) {
    const cx = 1 + Math.floor(Math.random() * (w - 2));
    const cy = 1 + Math.floor(Math.random() * (h - 2));
    for (let x = cx - 1; x < cx + 2; x++) {
      for (let y = cy - 1; y < cy + 2; y++) {
        if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
          // clear the four edges around this 3x3 block
          if (x + 1 <= w - 1) vWall[vi(m, x + 1, y)!] = 0;
          if (y + 1 <= h - 1) hWall[hi(m, x, y + 1)!] = 0;
        }
      }
    }
  }

  // Spawn somewhere central-ish.
  m.spawnX = Math.floor(w / 2) + Math.floor(Math.random() * 3) - 1;
  m.spawnZ = Math.floor(h / 2) + Math.floor(Math.random() * 3) - 1;

  // Pillars in a few random cells, never on spawn or its neighbours.
  let placed = 0;
  let guard = 0;
  while (placed < 5 + Math.floor(Math.random() * 5) && guard++ < 400) {
    const x = Math.floor(Math.random() * w);
    const y = Math.floor(Math.random() * h);
    if (Math.abs(x - m.spawnX) <= 1 && Math.abs(y - m.spawnZ) <= 1) continue;
    if (pillars[vid(m, x, y)] === 1) continue;
    pillars[vid(m, x, y)] = 1;
    m.pillarCells.push({ x, y });
    placed++;
  }

  // Collision segments + per-cell spatial index.
  for (let x = 0; x <= w; x++) {
    for (let y = 0; y < h; y++) {
      if (vWall[vi(m, x, y)] === 1) m.segs.push({ axis: 0, c: x * CELL, a: y * CELL, b: (y + 1) * CELL });
    }
  }
  for (let y = 0; y <= h; y++) {
    for (let x = 0; x < w; x++) {
      if (hWall[hi(m, x, y)] === 1) m.segs.push({ axis: 1, c: y * CELL, a: x * CELL, b: (x + 1) * CELL });
    }
  }
  m.segsByCell = new Array(w * h).fill(null).map(() => []);
  const touch = (cx: number, cy: number, si: number): void => {
    const idx = vid(m, cx, cy);
    const list = m.segsByCell[idx];
    if (list !== undefined && !list.includes(si)) list.push(si);
  };
  m.segs.forEach((s, si) => {
    if (s.axis === 0) {
      const x0 = Math.floor(s.c / CELL);
      const y0 = Math.floor(s.a / CELL);
      touch(x0, y0, si);
      touch(x0 - 1, y0, si);
    } else {
      const y0 = Math.floor(s.c / CELL);
      const x0 = Math.floor(s.a / CELL);
      touch(x0, y0, si);
      touch(x0, y0 - 1, si);
    }
  });

  return m;
}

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

/** One solid box per wall segment (real thickness, visible at corners and
 *  free ends), all merged into a single geometry. */
export function buildWallGeometry(m: Maze): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const uvScale = CELL / 1.4; // wallpaper texture covers 1.4 m
  for (const s of m.segs) {
    const len = s.b - s.a;
    // Length along X, thickness along Z; the two big faces are +Z/-Z
    // (BoxGeometry uv verts 16..23), scaled so the pattern tiles in metres.
    const g = new THREE.BoxGeometry(len, WALL_H, WALL_T);
    const uv = g.attributes.uv;
    if (uv !== undefined) {
      for (let i = 16; i < 24; i++) uv.setX(i, uv.getX(i) * uvScale);
    }
    const tint = 0.92 + Math.random() * 0.14;
    tinted(g, tint);
    if (s.axis === 0) {
      g.rotateY(Math.PI / 2);
      g.translate(s.c, WALL_H / 2, (s.a + s.b) / 2);
    } else {
      g.translate((s.a + s.b) / 2, WALL_H / 2, s.c);
    }
    parts.push(g);
  }
  for (const p of m.pillarCells) {
    const g = new THREE.BoxGeometry(PILLAR, WALL_H, PILLAR);
    tinted(g, 0.95 + Math.random() * 0.1);
    g.translate((p.x + 0.5) * CELL, WALL_H / 2, (p.y + 0.5) * CELL);
    parts.push(g);
  }
  const merged = mergeGeometries(parts);
  if (merged === null) throw new Error('wall merge failed');
  for (const p of parts) p.dispose();
  return merged;
}

export function buildFloor(m: Maze, tex: THREE.Texture): THREE.Mesh {
  const g = new THREE.PlaneGeometry(m.w * CELL, m.h * CELL);
  tex.repeat.set(m.w * CELL / 2, m.h * CELL / 2);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 });
  const mesh = new THREE.Mesh(g, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((m.w * CELL) / 2, 0, (m.h * CELL) / 2);
  return mesh;
}

export function buildCeiling(m: Maze, tex: THREE.Texture): THREE.Mesh {
  const g = new THREE.PlaneGeometry(m.w * CELL, m.h * CELL);
  tex.repeat.set(m.w * CELL / 1.2, m.h * CELL / 1.2);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0 });
  const mesh = new THREE.Mesh(g, mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set((m.w * CELL) / 2, WALL_H, (m.h * CELL) / 2);
  return mesh;
}

const RADIUS = 0.26;
const MIN_D = RADIUS + WALL_T / 2;

/** Circle-vs-wall pushout. Mutates pos. Two passes keep corners stable. */
export function collide(m: Maze, pos: THREE.Vector3): void {
  const cx = Math.max(0, Math.min(m.w - 1, Math.floor(pos.x / CELL)));
  const cy = Math.max(0, Math.min(m.h - 1, Math.floor(pos.z / CELL)));
  for (let pass = 0; pass < 2; pass++) {
    // Walls touching this cell and its neighbours.
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= m.w || ny >= m.h) continue;
        const list = m.segsByCell[vid(m, nx, ny)];
        if (list === undefined) continue;
        for (const si of list) {
          const s = m.segs[si];
          if (s === undefined) continue;
          let px: number;
          let pz: number;
          if (s.axis === 0) {
            const cz = Math.max(s.a, Math.min(s.b, pos.z));
            px = pos.x - s.c;
            pz = pos.z - cz;
          } else {
            const cxw = Math.max(s.a, Math.min(s.b, pos.x));
            px = pos.x - cxw;
            pz = pos.z - s.c;
          }
          const d2 = px * px + pz * pz;
          if (d2 < MIN_D * MIN_D) {
            const d = Math.sqrt(d2);
            if (d < 1e-6) {
              // Dead on the line: push along the wall's normal.
              if (s.axis === 0) pos.x += px >= 0 ? MIN_D : -MIN_D;
              else pos.z += pz >= 0 ? MIN_D : -MIN_D;
            } else {
              const push = (MIN_D - d) / d;
              pos.x += px * push;
              pos.z += pz * push;
            }
          }
        }
      }
    }
    // Pillars as AABBs.
    for (const p of m.pillarCells) {
      const hx = PILLAR / 2;
      const pxw = (p.x + 0.5) * CELL;
      const pzw = (p.y + 0.5) * CELL;
      const qx = Math.max(pxw - hx, Math.min(pxw + hx, pos.x));
      const qz = Math.max(pzw - hx, Math.min(pzw + hx, pos.z));
      const dx = pos.x - qx;
      const dz = pos.z - qz;
      const d2 = dx * dx + dz * dz;
      if (d2 < RADIUS * RADIUS) {
        const d = Math.sqrt(d2);
        if (d < 1e-6) {
          pos.x += RADIUS;
        } else {
          const push = (RADIUS - d) / d;
          pos.x += dx * push;
          pos.z += dz * push;
        }
      }
    }
  }
  // Keep inside the outer boundary.
  pos.x = Math.max(RADIUS, Math.min(m.w * CELL - RADIUS, pos.x));
  pos.z = Math.max(RADIUS, Math.min(m.h * CELL - RADIUS, pos.z));
}