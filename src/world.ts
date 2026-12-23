// Infinite world: the maze is generated per 8x8-cell chunk from a deterministic
// hash of (chunk coords, visit epoch, world seed). Chunks near the player are
// built and cached; chunks far away are evicted; re-entering a chunk bumps its
// epoch, so rooms quietly rearrange themselves behind you and the way back is
// never the way you came. Nothing is ever saved.
import * as THREE from 'three';

export const CHUNK = 8; // cells per chunk side
export const CELL = 3.4; // metres per cell
export const WALL_H = 2.7;
export const WALL_T = 0.12;
export const EYE = 1.62;
export const PILLAR = 0.5;
export const RADIUS = 1; // active chunks in each direction (3x3 = 24x24 cells)

export interface FixtureSpec {
  x: number; z: number;
  lit: boolean; flicker: boolean; dying: boolean; phase: number; alongX: boolean;
}
export interface StringSpec { x: number; z: number; alongX: boolean; sag: number; }
export interface PresentSpec {
  x: number; z: number; w: number; d: number; h: number; rot: number;
  col: [number, number, number]; rib: [number, number, number];
}
export interface TreeBulb { x: number; y: number; z: number; c: [number, number, number]; }
export interface TreeSpec { x: number; z: number; bulbs: TreeBulb[]; }

export interface ChunkData {
  cx: number; cy: number; epoch: number;
  vIn: Uint8Array; // interior vertical lines, local lx 1..CHUNK-1: (lx-1)*CHUNK + ly
  hIn: Uint8Array; // interior horizontal lines, local ly 1..CHUNK-1: (ly-1)*CHUNK + lx
  pillars: Uint8Array; // CHUNK*CHUNK
  fixtures: FixtureSpec[];
  strings: StringSpec[];
  presents: PresentSpec[];
  tree: TreeSpec | null;
}

const SEED = (Math.random() * 0x7fffffff) | 0;

function hash2(x: number, y: number, salt: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export { hash2 };

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mod = (n: number, m: number): number => ((n % m) + m) % m;

const PRESENT_COLORS: Array<[number, number, number]> = [
  [0.62, 0.08, 0.08], [0.08, 0.35, 0.12], [0.75, 0.6, 0.2],
  [0.85, 0.82, 0.75], [0.12, 0.2, 0.5], [0.5, 0.12, 0.35],
];
const RIBBON_COLORS: Array<[number, number, number]> = [
  [0.85, 0.75, 0.4], [0.9, 0.9, 0.88], [0.7, 0.12, 0.1], [0.15, 0.45, 0.18],
];
const BULB_COLORS: Array<[number, number, number]> = [
  [1.0, 0.5, 0.12], [1.0, 0.5, 0.12], [1.0, 0.5, 0.12],
  [0.9, 0.06, 0.05], [0.08, 0.55, 0.15], [1.0, 0.7, 0.15], [0.1, 0.25, 0.9],
];

export class World {
  readonly chunks = new Map<string, ChunkData>();
  private readonly epochs = new Map<string, number>();
  spawnX = 0;
  spawnZ = 0;
  spawnYaw = 0;

  constructor() {
    this.ensure(0, 0);
    this.pickSpawn();
  }

  private key(cx: number, cy: number): string {
    return cx + ',' + cy;
  }

  private pickSpawn(): void {
    // A cell of chunk (0,0) with an open north side, so the first view is a room.
    let found = false;
    for (let y = 0; y < CHUNK && !found; y++) {
      for (let x = 0; x < CHUNK; x++) {
        if (this.wallH(x, y) === 0) {
          this.spawnX = x;
          this.spawnZ = y;
          found = true;
          break;
        }
      }
    }
    const sx = this.spawnX;
    const sy = this.spawnZ;
    const openN = this.wallH(sx, sy) === 0;
    const openE = sx < CHUNK - 1 && this.wallV(sx + 1, sy) === 0;
    const openS = sy < CHUNK - 1 && this.wallH(sx, sy + 1) === 0;
    if (openN) this.spawnYaw = 0;
    else if (openE) this.spawnYaw = -Math.PI / 2;
    else if (openS) this.spawnYaw = Math.PI;
    else this.spawnYaw = Math.PI / 2;
  }

  /** Load (or return cached) chunk; first visit of the session uses epoch 0,
   *  every re-entry after eviction uses a fresh epoch. */
  ensure(cx: number, cy: number): ChunkData {
    const k = this.key(cx, cy);
    const cached = this.chunks.get(k);
    if (cached !== undefined) return cached;
    const epoch = this.epochs.get(k) ?? 0;
    this.epochs.set(k, epoch + 1);
    const c = this.buildChunk(cx, cy, epoch);
    this.chunks.set(k, c);
    return c;
  }

  evictFar(px: number, py: number): void {
    for (const k of [...this.chunks.keys()]) {
      const [cx, cy] = k.split(',').map(Number) as [number, number];
      if (Math.abs(cx - px) > RADIUS + 1 || Math.abs(cy - py) > RADIUS + 1) {
        this.chunks.delete(k);
      }
    }
  }

  private buildChunk(cx: number, cy: number, epoch: number): ChunkData {
    const rng = mulberry32(
      (Math.imul(cx + 1, 374761393) ^ Math.imul(cy + 1, 668265263) ^ SEED ^ Math.imul(epoch + 1, 0x9e3779b9)) | 0,
    );
    const vIn = new Uint8Array((CHUNK - 1) * CHUNK).fill(1);
    const hIn = new Uint8Array(CHUNK * (CHUNK - 1)).fill(1);
    const pillars = new Uint8Array(CHUNK * CHUNK);

    // Recursive backtracker inside the chunk.
    const visited = new Uint8Array(CHUNK * CHUNK);
    const vid = (x: number, y: number): number => y * CHUNK + x;
    const stack: Array<[number, number]> = [[0, 0]];
    visited[vid(0, 0)] = 1;
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top === undefined) break;
      const [lx, ly] = top;
      const options: Array<[number, number, number, number]> = [];
      if (lx > 0 && !visited[vid(lx - 1, ly)]) options.push([lx - 1, ly, 0, lx - 1]);
      if (lx < CHUNK - 1 && !visited[vid(lx + 1, ly)]) options.push([lx + 1, ly, 0, lx]);
      if (ly > 0 && !visited[vid(lx, ly - 1)]) options.push([lx, ly - 1, 1, ly - 1]);
      if (ly < CHUNK - 1 && !visited[vid(lx, ly + 1)]) options.push([lx, ly + 1, 1, ly]);
      if (options.length === 0) {
        stack.pop();
        continue;
      }
      const pick = options[Math.floor(rng() * options.length)]!;
      const [nx, ny, axis, line] = pick;
      if (axis === 0) vIn[line * CHUNK + ly] = 0;
      else hIn[line * CHUNK + lx] = 0;
      visited[vid(nx, ny)] = 1;
      stack.push([nx, ny]);
    }

    // Knock out interior walls at random, then clear one or two open rooms.
    for (let lx = 1; lx < CHUNK; lx++) {
      for (let ly = 0; ly < CHUNK; ly++) {
        if (rng() < 0.16) vIn[(lx - 1) * CHUNK + ly] = 0;
      }
    }
    for (let ly = 1; ly < CHUNK; ly++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        if (rng() < 0.16) hIn[(ly - 1) * CHUNK + lx] = 0;
      }
    }
    const rooms = 1 + Math.floor(rng() * 2);
    for (let r = 0; r < rooms; r++) {
      const rx = 1 + Math.floor(rng() * (CHUNK - 2));
      const ry = 1 + Math.floor(rng() * (CHUNK - 2));
      for (let x = rx - 1; x < rx + 2; x++) {
        for (let y = ry - 1; y < ry + 2; y++) {
          if (x >= 0 && x < CHUNK - 1 && y >= 0 && y < CHUNK - 1) {
            vIn[x * CHUNK + y] = 0;
            hIn[y * CHUNK + x] = 0;
          }
        }
      }
    }

    // Pillars.
    const nPillars = Math.floor(rng() * 3);
    for (let i = 0; i < nPillars; i++) {
      pillars[vid(Math.floor(rng() * CHUNK), Math.floor(rng() * CHUNK))] = 1;
    }

    // Decor specs, all in world coordinates.
    const ox = cx * CHUNK;
    const oz = cy * CHUNK;
    const fixtures: FixtureSpec[] = [];
    const strings: StringSpec[] = [];
    const presents: PresentSpec[] = [];
    for (let lx = 0; lx < CHUNK; lx++) {
      for (let ly = 0; ly < CHUNK; ly++) {
        const wx = (ox + lx + 0.5) * CELL;
        const wz = (oz + ly + 0.5) * CELL;
        if (rng() < 0.8) {
          const lit = rng() < 0.82;
          const flicker = lit && rng() < 0.07;
          fixtures.push({
            x: wx, z: wz, lit, flicker,
            dying: flicker && rng() < 0.3,
            phase: rng() * 1000,
            alongX: (lx + ly) % 2 === 0,
          });
        }
        if (rng() < 0.22) {
          strings.push({ x: wx, z: wz, alongX: rng() < 0.5, sag: 0.3 + rng() * 0.15 });
        }
        if (rng() < 0.1) {
          const n = 1 + Math.floor(rng() * 3);
          for (let k = 0; k < n; k++) {
            presents.push({
              x: ox * CELL + 0.5 + rng() * (CELL - 1),
              z: oz * CELL + 0.5 + rng() * (CELL - 1),
              w: 0.22 + rng() * 0.33,
              d: 0.22 + rng() * 0.33,
              h: 0.16 + rng() * 0.3,
              rot: rng() * Math.PI,
              col: PRESENT_COLORS[Math.floor(rng() * PRESENT_COLORS.length)]!,
              rib: RIBBON_COLORS[Math.floor(rng() * RIBBON_COLORS.length)]!,
            });
          }
        }
      }
    }

    // An occasional tree: the far room with decorations nobody took down.
    let tree: TreeSpec | null = null;
    if (rng() < 0.06) {
      const tx = (ox + Math.floor(rng() * CHUNK) + 0.5) * CELL;
      const tz = (oz + Math.floor(rng() * CHUNK) + 0.5) * CELL;
      const bulbs: TreeBulb[] = [];
      for (let i = 0; i < 64; i++) {
        const y = 0.55 + rng() * 1.75;
        const r = Math.max(0.06, coneRadius(y)) * 1.02;
        const a = rng() * Math.PI * 2;
        bulbs.push({
          x: tx + Math.cos(a) * r, y, z: tz + Math.sin(a) * r,
          c: BULB_COLORS[Math.floor(rng() * BULB_COLORS.length)]!,
        });
      }
      tree = { x: tx, z: tz, bulbs };
    }

    return { cx, cy, epoch, vIn, hIn, pillars, fixtures, strings, presents, tree };
  }

  // --- Wall queries (deterministic, chunk-cache backed) -------------------

  /** Vertical wall line at global x=gx spanning cell row gy. */
  wallV(gx: number, gy: number): number {
    if (mod(gx, CHUNK) === 0) return hash2(gx, gy, SEED ^ 0x51ab3f) < 0.6 ? 0 : 1;
    const c = this.chunks.get(this.key(Math.floor(gx / CHUNK), Math.floor(gy / CHUNK)));
    if (c === undefined) return 1;
    return c.vIn[(mod(gx, CHUNK) - 1) * CHUNK + mod(gy, CHUNK)]!;
  }

  /** Horizontal wall line at global y=gy spanning cell column gx. */
  wallH(gx: number, gy: number): number {
    if (mod(gy, CHUNK) === 0) return hash2(gx, gy, SEED ^ 0x9c3f77) < 0.6 ? 0 : 1;
    const c = this.chunks.get(this.key(Math.floor(gx / CHUNK), Math.floor(gy / CHUNK)));
    if (c === undefined) return 1;
    return c.hIn[(mod(gy, CHUNK) - 1) * CHUNK + mod(gx, CHUNK)]!;
  }

  pillarAt(gx: number, gy: number): boolean {
    const c = this.chunks.get(this.key(Math.floor(gx / CHUNK), Math.floor(gy / CHUNK)));
    if (c === undefined) return false;
    return c.pillars[mod(gy, CHUNK) * CHUNK + mod(gx, CHUNK)] === 1;
  }

  // --- Collision -----------------------------------------------------------

  collide(pos: THREE.Vector3): void {
    const cx = Math.floor(pos.x / CELL);
    const cy = Math.floor(pos.z / CELL);
    const minD = 0.26 + WALL_T / 2;
    for (let pass = 0; pass < 2; pass++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const gx = cx + dx;
          const gy = cy + dy;
          // West and north edges of this cell.
          if (this.wallV(gx, gy) === 1) {
            this.pushSegment(pos, 0, gx * CELL, gy * CELL, (gy + 1) * CELL, minD);
          }
          if (this.wallH(gx, gy) === 1) {
            this.pushSegment(pos, 1, gy * CELL, gx * CELL, (gx + 1) * CELL, minD);
          }
          if (this.pillarAt(gx, gy)) {
            this.pushBox(pos, (gx + 0.5) * CELL, (gy + 0.5) * CELL, PILLAR / 2, 0.26);
          }
        }
      }
    }
  }

  private pushSegment(pos: THREE.Vector3, axis: 0 | 1, c: number, a: number, b: number, minD: number): void {
    const along = axis === 0 ? pos.z : pos.x;
    const across = axis === 0 ? pos.x : pos.z;
    const cl = Math.max(a, Math.min(b, along));
    let px = axis === 0 ? pos.x - c : pos.x - cl;
    let pz = axis === 0 ? pos.z - cl : pos.z - c;
    const d2 = px * px + pz * pz;
    if (d2 >= minD * minD) return;
    const d = Math.sqrt(d2);
    if (d < 1e-6) {
      if (axis === 0) pos.x += px >= 0 ? minD : -minD;
      else pos.z += pz >= 0 ? minD : -minD;
      return;
    }
    const push = (minD - d) / d;
    pos.x += px * push;
    pos.z += pz * push;
  }

  private pushBox(pos: THREE.Vector3, bx: number, bz: number, half: number, radius: number): void {
    const qx = Math.max(bx - half, Math.min(bx + half, pos.x));
    const qz = Math.max(bz - half, Math.min(bz + half, pos.z));
    const dx = pos.x - qx;
    const dz = pos.z - qz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) return;
    const d = Math.sqrt(d2);
    if (d < 1e-6) {
      pos.x += radius;
      return;
    }
    const push = (radius - d) / d;
    pos.x += dx * push;
    pos.z += dz * push;
  }
}

/** Cone radius at a height (piecewise over the three tiers of a tree). */
export function coneRadius(y: number): number {
  if (y < 1.325) return 0.78 * ((1.325 - y) / 0.95);
  if (y < 1.875) return 0.58 * ((1.875 - y) / 0.85);
  return 0.4 * ((2.375 - y) / 0.75);
}