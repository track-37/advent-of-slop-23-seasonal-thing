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
export const SLAB = 0.28; // floor slab between levels
export const LEVEL_H = WALL_H + SLAB; // 2.98 m floor-to-floor
/** Stair flight: two-cell footprint, 1 m landings, 17 risers. */
export const STAIR_LANDING = 1.0;
export const STAIR_RUN = 4.8;
export const STAIR_WIDTH = 1.2;
export const STAIR_STEPS = 17;

export interface StairSpec {
  axis: 0 | 1; // 0: flight runs along X, 1: along Z
  gx: number;
  gy: number; // footprint origin cell (two cells along the axis)
  dir: 1 | -1; // climb direction along the axis from the origin cell
  mask: number; // handrail sides: bit 0 = side A, bit 1 = side B
}

/** Footprint rectangle of a shaft (world coords), two cells along the axis. */
export function stairFootprint(s: StairSpec): { x0: number; z0: number; x1: number; z1: number } {
  if (s.axis === 0) {
    return { x0: s.gx * CELL, z0: s.gy * CELL, x1: (s.gx + 2) * CELL, z1: (s.gy + 1) * CELL };
  }
  return { x0: s.gx * CELL, z0: s.gy * CELL, x1: (s.gx + 1) * CELL, z1: (s.gy + 2) * CELL };
}

/** Distance along the flight axis from the bottom end. */
function stairS(s: StairSpec, x: number, z: number): number {
  const f = stairFootprint(s);
  if (s.axis === 0) return s.dir === 1 ? x - f.x0 : f.x1 - x;
  return s.dir === 1 ? z - f.z0 : f.z1 - z;
}

/** Hole rectangle (the flight void) cut in the slab at the TOP of the level. */
export function stairHole(s: StairSpec): { x0: number; z0: number; x1: number; z1: number } {
  const f = stairFootprint(s);
  const a0 = STAIR_LANDING;
  const a1 = STAIR_LANDING + STAIR_RUN;
  const w0 = s.axis === 0 ? (s.dir === 1 ? f.x0 + a0 : f.x1 - a1) : (s.dir === 1 ? f.z0 + a0 : f.z1 - a1);
  const w1 = s.axis === 0 ? (s.dir === 1 ? f.x0 + a1 : f.x1 - a0) : (s.dir === 1 ? f.z0 + a1 : f.z1 - a0);
  const lo = Math.min(w0, w1);
  const hi = Math.max(w0, w1);
  const c = (s.axis === 0 ? f.z0 + f.z1 : f.x0 + f.x1) / 2;
  const side0 = c - STAIR_WIDTH / 2;
  const side1 = c + STAIR_WIDTH / 2;
  return s.axis === 0
    ? { x0: lo, z0: side0, x1: hi, z1: side1 }
    : { x0: side0, z0: lo, x1: side1, z1: hi };
}

/** Flight parameter 0..1 for a point inside the hole rect, else null. */
export function stairU(s: StairSpec, x: number, z: number): number | null {
  const h = stairHole(s);
  if (x < h.x0 || x > h.x1 || z < h.z0 || z > h.z1) return null;
  const u = (stairS(s, x, z) - STAIR_LANDING) / STAIR_RUN;
  return Math.max(0, Math.min(1, u));
}

/** Is this cell inside the shaft footprint? */
export function cellInShaft(s: StairSpec, x: number, y: number): boolean {
  return s.axis === 0
    ? y === s.gy && x >= s.gx && x <= s.gx + 1
    : x === s.gx && y >= s.gy && y <= s.gy + 1;
}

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
  cx: number; cy: number; level: number; epoch: number;
  vIn: Uint8Array; // interior vertical lines, local lx 1..CHUNK-1: (lx-1)*CHUNK + ly
  hIn: Uint8Array; // interior horizontal lines, local ly 1..CHUNK-1: (ly-1)*CHUNK + lx
  pillars: Uint8Array; // CHUNK*CHUNK
  fixtures: FixtureSpec[];
  strings: StringSpec[];
  presents: PresentSpec[];
  tree: TreeSpec | null;
  stair: StairSpec | null;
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
    this.ensure(0, 0, 0);
    this.ensure(0, 0, -1);
    this.pickSpawn();
  }

  private key(cx: number, cy: number, level: number): string {
    return cx + ',' + cy + ',' + level;
  }

  private pickSpawn(): void {
    // A cell of chunk (0,0) with an open north side, so the first view is a
    // room — and never inside a stair shaft footprint (the shaft on this
    // level or the one arriving from below would surround the spawn).
    const shaftAt = (x: number, y: number): boolean => {
      for (const l of [0, -1]) {
        const c = this.chunks.get(this.key(0, 0, l));
        if (c !== undefined && c.stair !== null && cellInShaft(c.stair, x, y)) return true;
      }
      return false;
    };
    let found = false;
    for (let y = 0; y < CHUNK && !found; y++) {
      for (let x = 0; x < CHUNK; x++) {
        if (this.wallH(x, y, 0) === 0 && !shaftAt(x, y)) {
          this.spawnX = x;
          this.spawnZ = y;
          found = true;
          break;
        }
      }
    }
    const sx = this.spawnX;
    const sy = this.spawnZ;
    const openN = this.wallH(sx, sy, 0) === 0;
    const openE = sx < CHUNK - 1 && this.wallV(sx + 1, sy, 0) === 0;
    const openS = sy < CHUNK - 1 && this.wallH(sx, sy + 1, 0) === 0;
    if (openN) this.spawnYaw = 0;
    else if (openE) this.spawnYaw = -Math.PI / 2;
    else if (openS) this.spawnYaw = Math.PI;
    else this.spawnYaw = Math.PI / 2;
  }

  /** Load (or return cached) chunk; first visit of the session uses epoch 0,
   *  every re-entry after eviction uses a fresh epoch. */
  ensure(cx: number, cy: number, level: number): ChunkData {
    const k = this.key(cx, cy, level);
    const cached = this.chunks.get(k);
    if (cached !== undefined) return cached;
    const epoch = this.epochs.get(k) ?? 0;
    this.epochs.set(k, epoch + 1);
    const c = this.buildChunk(cx, cy, level, epoch);
    this.chunks.set(k, c);
    return c;
  }

  evictFar(px: number, py: number, level: number): void {
    for (const k of [...this.chunks.keys()]) {
      const [cx, cy, l] = k.split(',').map(Number) as [number, number, number];
      if (
        Math.abs(cx - px) > RADIUS + 1 ||
        Math.abs(cy - py) > RADIUS + 1 ||
        l < level - 2 ||
        l > level + 1
      ) {
        this.chunks.delete(k);
      }
    }
  }

  private buildChunk(cx: number, cy: number, level: number, epoch: number): ChunkData {
    const rng = mulberry32(
      (Math.imul(cx + 1, 374761393) ^ Math.imul(cy + 1, 668265263) ^ SEED ^
        Math.imul(epoch + 1, 0x9e3779b9) ^ Math.imul(level + 1, 0x85ebca6b)) | 0,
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

    // Stair shaft: an enclosed two-cell tower connecting this level to the
    // one above. Its footprint overrides the maze (the shaft brings its own
    // walls), so decor and pillars stay out of it.
    let stair: StairSpec | null = null;
    if (rng() < 0.33) {
      const axis: 0 | 1 = rng() < 0.5 ? 0 : 1;
      // Global cells: the footprint helpers below work in world coords.
      const gx = axis === 0
        ? cx * CHUNK + Math.floor(rng() * (CHUNK - 1))
        : cx * CHUNK + Math.floor(rng() * CHUNK);
      const gy = axis === 0
        ? cy * CHUNK + Math.floor(rng() * CHUNK)
        : cy * CHUNK + Math.floor(rng() * (CHUNK - 1));
      const dir: 1 | -1 = rng() < 0.5 ? 1 : -1;
      const roll = Math.floor(rng() * 3);
      const mask = roll === 0 ? 0 : roll === 1 ? (rng() < 0.5 ? 1 : 2) : 3;
      stair = { axis, gx, gy, dir, mask };
    }
    const inShaft = (x: number, y: number): boolean => stair !== null && cellInShaft(stair, x, y);

    // Pillars.
    const nPillars = Math.floor(rng() * 3);
    for (let i = 0; i < nPillars; i++) {
      const px = Math.floor(rng() * CHUNK);
      const py = Math.floor(rng() * CHUNK);
      if (!inShaft(px, py)) pillars[vid(px, py)] = 1;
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
        if (!inShaft(lx, ly) && rng() < 0.8) {
          const lit = rng() < 0.82;
          const flicker = lit && rng() < 0.07;
          fixtures.push({
            x: wx, z: wz, lit, flicker,
            dying: flicker && rng() < 0.3,
            phase: rng() * 1000,
            alongX: (lx + ly) % 2 === 0,
          });
        }
        if (!inShaft(lx, ly) && rng() < 0.22) {
          strings.push({ x: wx, z: wz, alongX: rng() < 0.5, sag: 0.3 + rng() * 0.15 });
        }
        if (!inShaft(lx, ly) && rng() < 0.1) {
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
    if (rng() < 0.18) {
      const tlx = Math.floor(rng() * CHUNK);
      const tly = Math.floor(rng() * CHUNK);
      if (!inShaft(tlx, tly)) {
        const tx = (ox + tlx + 0.5) * CELL;
        const tz = (oz + tly + 0.5) * CELL;
        const bulbs: TreeBulb[] = [];
        for (let i = 0; i < 64; i++) {
          const y = 0.55 + rng() * 1.75;
          const r = Math.max(0.06, coneRadius(y)) * 0.85;
          const a = rng() * Math.PI * 2;
          bulbs.push({
            x: tx + Math.cos(a) * r, y, z: tz + Math.sin(a) * r,
            c: BULB_COLORS[Math.floor(rng() * BULB_COLORS.length)]!,
          });
        }
        tree = { x: tx, z: tz, bulbs };
      }
    }

    return { cx, cy, level, epoch, vIn, hIn, pillars, fixtures, strings, presents, tree, stair };
  }

  // --- Wall queries (deterministic, chunk-cache backed) -------------------

  /** Is this cell inside a shaft footprint at this level — either the shaft
   *  departing from it or the one arriving into it? Must match the renderer's
   *  voidMap exactly, or walls vanish visually but stay solid to the feet. */
  private shaftCell(x: number, y: number, level: number): boolean {
    const cx = Math.floor(x / CHUNK);
    const cy = Math.floor(y / CHUNK);
    for (const l of [level, level - 1]) {
      const c = this.chunks.get(this.key(cx, cy, l));
      if (c !== undefined && c.stair !== null && cellInShaft(c.stair, x, y)) return true;
    }
    return false;
  }

  /** Vertical wall line at global x=gx spanning cell row gy. */
  wallV(gx: number, gy: number, level: number): number {
    if (this.shaftCell(gx - 1, gy, level) || this.shaftCell(gx, gy, level)) return 0;
    if (mod(gx, CHUNK) === 0) {
      return hash2(gx, gy, SEED ^ 0x51ab3f ^ Math.imul(level + 1, 0x7919)) < 0.6 ? 0 : 1;
    }
    const c = this.chunks.get(this.key(Math.floor(gx / CHUNK), Math.floor(gy / CHUNK), level));
    if (c === undefined) return 1;
    return c.vIn[(mod(gx, CHUNK) - 1) * CHUNK + mod(gy, CHUNK)]!;
  }

  /** Horizontal wall line at global y=gy spanning cell column gx. */
  wallH(gx: number, gy: number, level: number): number {
    if (this.shaftCell(gx, gy - 1, level) || this.shaftCell(gx, gy, level)) return 0;
    if (mod(gy, CHUNK) === 0) {
      return hash2(gx, gy, SEED ^ 0x9c3f77 ^ Math.imul(level + 1, 0x7919)) < 0.6 ? 0 : 1;
    }
    const c = this.chunks.get(this.key(Math.floor(gx / CHUNK), Math.floor(gy / CHUNK), level));
    if (c === undefined) return 1;
    return c.hIn[(mod(gy, CHUNK) - 1) * CHUNK + mod(gx, CHUNK)]!;
  }

  pillarAt(gx: number, gy: number, level: number): boolean {
    if (this.shaftCell(gx, gy, level)) return false;
    const c = this.chunks.get(this.key(Math.floor(gx / CHUNK), Math.floor(gy / CHUNK), level));
    if (c === undefined) return false;
    return c.pillars[mod(gy, CHUNK) * CHUNK + mod(gx, CHUNK)] === 1;
  }

  // --- Vertical movement ----------------------------------------------------

  /** Foot height at (x, z): the floor under the player, or the flight ramp
   *  inside a shaft hole. The ramp whose height is closest to the current y
   *  wins, so stacked shafts in one column never fight. */
  heightAt(x: number, z: number, y: number): number {
    const cur = Math.round(y / LEVEL_H);
    const colX = Math.floor(x / CELL / CHUNK);
    const colZ = Math.floor(z / CELL / CHUNK);
    let best = cur * LEVEL_H;
    let bestD = Infinity;
    for (const l of [cur - 1, cur, cur + 1]) {
      const c = this.chunks.get(this.key(colX, colZ, l));
      const s = c === undefined ? null : c.stair;
      if (s === null) continue;
      const u = stairU(s, x, z);
      if (u === null) continue;
      const r = (l + u) * LEVEL_H;
      const d = Math.abs(r - y);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best;
  }

  // --- Collision -----------------------------------------------------------

  collide(pos: THREE.Vector3, level: number): void {
    const cx = Math.floor(pos.x / CELL);
    const cy = Math.floor(pos.z / CELL);
    const minD = 0.26 + WALL_T / 2;
    for (let pass = 0; pass < 2; pass++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const gx = cx + dx;
          const gy = cy + dy;
          // West and north edges of this cell.
          if (this.wallV(gx, gy, level) === 1) {
            this.pushSegment(pos, 0, gx * CELL, gy * CELL, (gy + 1) * CELL, minD);
          }
          if (this.wallH(gx, gy, level) === 1) {
            this.pushSegment(pos, 1, gy * CELL, gx * CELL, (gx + 1) * CELL, minD);
          }
          if (this.pillarAt(gx, gy, level)) {
            this.pushBox(pos, (gx + 0.5) * CELL, (gy + 0.5) * CELL, PILLAR / 2, 0.26);
          }
        }
      }
    }
    this.shaftCollide(pos, level);
  }

  /** Shaft perimeter + handrail push-out for shafts the player is inside. */
  private shaftCollide(pos: THREE.Vector3, level: number): void {
    const cx = Math.floor(pos.x / CELL);
    const cy = Math.floor(pos.z / CELL);
    const minD = 0.26 + WALL_T / 2;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const colX = Math.floor((cx + dx) / CHUNK);
        const colZ = Math.floor((cy + dy) / CHUNK);
        for (const l of [level - 1, level]) {
          const c = this.chunks.get(this.key(colX, colZ, l));
          const s = c === undefined ? null : c.stair;
          if (s === null) continue;
          const f = stairFootprint(s);
          if (
            pos.x < f.x0 - 0.6 || pos.x > f.x1 + 0.6 ||
            pos.z < f.z0 - 0.6 || pos.z > f.z1 + 0.6
          ) continue;
          const y0 = l * LEVEL_H;
          if (pos.y < y0 - 0.4 || pos.y > y0 + LEVEL_H + 0.4) continue;
          const door = 0.7; // half doorway width
          const onUpper = pos.y > y0 + LEVEL_H * 0.5;
          const off = STAIR_WIDTH / 2 + 0.06;
          const s0 = STAIR_LANDING;
          const s1 = STAIR_LANDING + STAIR_RUN;
          if (s.axis === 0) {
            const zc = (f.z0 + f.z1) / 2;
            const lowerX = s.dir === 1 ? f.x0 : f.x1;
            const upperX = s.dir === 1 ? f.x1 : f.x0;
            // Long sides (planes at z), solid at both levels.
            this.pushSegment(pos, 1, f.z0, f.x0, f.x1, minD);
            this.pushSegment(pos, 1, f.z1, f.x0, f.x1, minD);
            // End walls (planes at x): doorway on the lower level's end only.
            if (onUpper) this.pushSegment(pos, 0, lowerX, f.z0, f.z1, minD);
            else {
              this.pushSegment(pos, 0, lowerX, f.z0, zc - door, minD);
              this.pushSegment(pos, 0, lowerX, zc + door, f.z1, minD);
            }
            if (onUpper) {
              this.pushSegment(pos, 0, upperX, f.z0, zc - door, minD);
              this.pushSegment(pos, 0, upperX, zc + door, f.z1, minD);
            } else this.pushSegment(pos, 0, upperX, f.z0, f.z1, minD);
            // Handrails along the flight sides (planes at z).
            const x0 = s.dir === 1 ? f.x0 + s0 : f.x1 - s1;
            const x1 = s.dir === 1 ? f.x0 + s1 : f.x1 - s0;
            if ((s.mask & 1) !== 0) this.pushSegment(pos, 1, zc - off, x0, x1, minD);
            if ((s.mask & 2) !== 0) this.pushSegment(pos, 1, zc + off, x0, x1, minD);
          } else {
            const xc = (f.x0 + f.x1) / 2;
            const lowerZ = s.dir === 1 ? f.z0 : f.z1;
            const upperZ = s.dir === 1 ? f.z1 : f.z0;
            // Long sides (planes at x), solid at both levels.
            this.pushSegment(pos, 0, f.x0, f.z0, f.z1, minD);
            this.pushSegment(pos, 0, f.x1, f.z0, f.z1, minD);
            // End walls (planes at z): doorway on the lower level's end only.
            if (onUpper) this.pushSegment(pos, 1, lowerZ, f.x0, f.x1, minD);
            else {
              this.pushSegment(pos, 1, lowerZ, f.x0, xc - door, minD);
              this.pushSegment(pos, 1, lowerZ, xc + door, f.x1, minD);
            }
            if (onUpper) {
              this.pushSegment(pos, 1, upperZ, f.x0, xc - door, minD);
              this.pushSegment(pos, 1, upperZ, xc + door, f.x1, minD);
            } else this.pushSegment(pos, 1, upperZ, f.x0, f.x1, minD);
            // Handrails along the flight sides (planes at x).
            const z0 = s.dir === 1 ? f.z0 + s0 : f.z1 - s1;
            const z1 = s.dir === 1 ? f.z0 + s1 : f.z1 - s0;
            if ((s.mask & 1) !== 0) this.pushSegment(pos, 0, xc - off, z0, z1, minD);
            if ((s.mask & 2) !== 0) this.pushSegment(pos, 0, xc + off, z0, z1, minD);
          }
          // Curb across the far end of the upper hole: solid board, and solid
          // to the feet (otherwise you step over it and drop 3 m).
          const upY = y0 + LEVEL_H;
          if (pos.y > upY - 0.5 && pos.y < upY + 1.5) {
            const w = STAIR_WIDTH / 2 + WALL_T;
            if (s.axis === 0) {
              const cx = s.dir === 1 ? f.x0 + STAIR_LANDING : f.x1 - STAIR_LANDING;
              const zc = (f.z0 + f.z1) / 2;
              this.pushSegment(pos, 0, cx, zc - w, zc + w, minD);
            } else {
              const cz = s.dir === 1 ? f.z0 + STAIR_LANDING : f.z1 - STAIR_LANDING;
              const xc = (f.x0 + f.x1) / 2;
              this.pushSegment(pos, 1, cz, xc - w, xc + w, minD);
            }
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