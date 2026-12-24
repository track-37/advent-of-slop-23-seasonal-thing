// The Christmas Backrooms: an infinite, randomly rearranging maze of
// mono-yellow rooms, humming fluorescent lights, and decorations nobody took
// down. No monsters.
import * as THREE from 'three';
import { CHUNK, CELL, EYE, WALL_H, RADIUS, LEVEL_H, World, stairFootprint, stairHole, stairU, type ChunkData } from './world';
import { buildActiveWorld, updateFlicker, type BuiltWorld, type ColData } from './chunkbuild';
import { makeCarpet, makeCeiling, makeEnvironment, makeNeedle, makeOak, makePaperAtlas, makeRubber, makeSatinNormal, makeSprig, makeBark, makeWallpaper } from './textures';
import { Controls } from './controls';
import { Sound } from './audio';

const app = document.querySelector<HTMLElement>('#app');
if (app === null) throw new Error('Missing #app in index.html');

const coarse = window.matchMedia('(pointer: coarse)').matches;
const FOG = 0x8f8455;

// --- Renderer -------------------------------------------------------------
const canvas = document.createElement('canvas');
canvas.id = 'view';
app.appendChild(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(FOG);
scene.fog = new THREE.Fog(FOG, 6, 27);

const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 60);
camera.rotation.order = 'YXZ';

// IBL: tiny gradient environment so every surface shares one light story.
const pmrem = new THREE.PMREMGenerator(renderer);
const envTex = makeEnvironment();
scene.environment = pmrem.fromEquirectangular(envTex).texture;
scene.environmentIntensity = 0.35;
envTex.dispose();
pmrem.dispose();

// --- Materials (created once, shared by every rebuild) --------------------
const wallpaper = makeWallpaper();
const carpet = makeCarpet();
const ceilingTex = makeCeiling();
const maxAniso = renderer.capabilities.getMaxAnisotropy();
for (const t of [wallpaper, carpet, ceilingTex]) t.anisotropy = maxAniso;

const needleTex = makeNeedle();
const paperTex = makePaperAtlas();
const satinN = makeSatinNormal();
const rubberTex = makeRubber();
const barkTex = makeBark();
const oakTex = makeOak();
oakTex.map.repeat.set(1, 1);
oakTex.normalMap.repeat.set(1, 1);
oakTex.roughnessMap.repeat.set(1, 1);
needleTex.map.repeat.set(3, 3);
needleTex.normalMap.repeat.set(3, 3);
needleTex.roughnessMap.repeat.set(3, 3);
satinN.repeat.set(6, 6);
rubberTex.roughnessMap.repeat.set(16, 2);
rubberTex.normalMap.repeat.set(16, 2);
for (const t of [needleTex.map, needleTex.normalMap, needleTex.roughnessMap, paperTex.map, paperTex.roughnessMap, paperTex.normalMap, satinN, rubberTex.roughnessMap, rubberTex.normalMap, barkTex.map, barkTex.normalMap]) t.anisotropy = maxAniso;

const mats = {
  wall: new THREE.MeshStandardMaterial({ map: wallpaper, roughness: 0.72, metalness: 0, vertexColors: true }),
  floor: new THREE.MeshStandardMaterial({ map: carpet, roughness: 0.95, metalness: 0, vertexColors: true }),
  ceil: new THREE.MeshStandardMaterial({ map: ceilingTex, roughness: 0.9, metalness: 0, vertexColors: true }),
  frame: new THREE.MeshStandardMaterial({ color: 0x77776d, roughness: 0.45, metalness: 0.55 }),
  panel: new THREE.MeshBasicMaterial({ toneMapped: true }),
  // Bulb = tiny bright filament speck inside a clear colored glass case.
  bulbGlass: new THREE.MeshPhysicalMaterial({
    transparent: true, opacity: 0.32, roughness: 0.2, metalness: 0,
    clearcoat: 0.4, clearcoatRoughness: 0.15, depthWrite: false,
  }),
  bulbCore: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.9, 1.2), toneMapped: true }),
  needleCore: new THREE.MeshStandardMaterial({
    color: 0x14260f, roughness: 1, metalness: 0,
  }),
  sprig: new THREE.MeshStandardMaterial({
    map: makeSprig(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9, metalness: 0,
  }),
  paper: new THREE.MeshStandardMaterial({
    map: paperTex.map, roughnessMap: paperTex.roughnessMap, normalMap: paperTex.normalMap,
    vertexColors: true, roughness: 1, metalness: 0,
  }),
  ribbon: new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.32, metalness: 0,
    sheen: 1, sheenRoughness: 0.35, sheenColor: new THREE.Color(0xffffff),
    clearcoat: 0.35, clearcoatRoughness: 0.25,
    normalMap: satinN, normalScale: new THREE.Vector2(0.6, 0.6),
  }),
  cord: new THREE.MeshStandardMaterial({
    color: 0x23231f, roughness: 0.6, metalness: 0,
    normalMap: rubberTex.normalMap, roughnessMap: rubberTex.roughnessMap,
  }),
  socket: new THREE.MeshStandardMaterial({ color: 0x2e2e2a, roughness: 0.45, metalness: 0.2 }),
  hook: new THREE.MeshStandardMaterial({ color: 0xc9cdd2, metalness: 0.9, roughness: 0.38 }),
  stair: new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 0.9, metalness: 0 }),
  // Dark oak, satin-varnished: clearcoat is what sells the finish.
  oak: new THREE.MeshPhysicalMaterial({
    map: oakTex.map, normalMap: oakTex.normalMap, roughnessMap: oakTex.roughnessMap,
    roughness: 1, metalness: 0, clearcoat: 0.25, clearcoatRoughness: 0.3,
  }),
  plastic: new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.35, metalness: 0,
    clearcoat: 0.25, clearcoatRoughness: 0.3,
  }),
  // Glass baubles: clearcoat + alpha, NOT transmission — the transmission
  // pass re-renders the scene and this game has to run on low-end phones.
  glass: new THREE.MeshPhysicalMaterial({
    roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05,
    transparent: true, opacity: 0.5, envMapIntensity: 3.5, ior: 1.5,
  }),
  bark: new THREE.MeshStandardMaterial({ map: barkTex.map, normalMap: barkTex.normalMap, roughness: 0.9, metalness: 0 }),
  star: new THREE.MeshStandardMaterial({
    color: 0xffd27a, metalness: 1, roughness: 0.3, emissive: 0x9a6a20, emissiveIntensity: 1.1,
  }),
};

// --- Lights: flat overhead fill + a pool of 4 point lights that hop to the
// nearest fixtures, so mobile GPUs never see more than 5 point lights. -----
scene.add(new THREE.HemisphereLight(0xd8cfa8, 0x55503a, 0.42));
scene.add(new THREE.AmbientLight(0x6b6244, 0.22));

const pool: THREE.PointLight[] = [];
for (let i = 0; i < 4; i++) {
  const l = new THREE.PointLight(0xfff3d9, 0, 10, 2);
  scene.add(l);
  pool.push(l);
}

// --- World ----------------------------------------------------------------
const world = new World();
let built: BuiltWorld | null = null;
let builtChunkX = NaN;
let builtChunkZ = NaN;

function rebuildWorld(): void {
  const pcx = Math.floor(camera.position.x / CELL / CHUNK);
  const pcz = Math.floor(camera.position.z / CELL / CHUNK);
  const P = Math.round(pos.y / LEVEL_H);
  const cols: ColData[] = [];
  for (let dx = -RADIUS; dx <= RADIUS; dx++) {
    for (let dy = -RADIUS; dy <= RADIUS; dy++) {
      cols.push({
        cur: world.ensure(pcx + dx, pcz + dy, P),
        below: world.ensure(pcx + dx, pcz + dy, P - 1),
        above: world.ensure(pcx + dx, pcz + dy, P + 1),
        below2: world.ensure(pcx + dx, pcz + dy, P - 2),
      });
    }
  }
  world.evictFar(pcx, pcz, P);
  const next = buildActiveWorld(world, cols, mats);
  if (built !== null) {
    scene.remove(built.group);
    built.dispose();
  }
  scene.add(next.group);
  built = next;
  builtChunkX = pcx;
  builtChunkZ = pcz;
}

const pos = new THREE.Vector3((world.spawnX + 0.5) * CELL, 0, (world.spawnZ + 0.5) * CELL);
camera.position.set(pos.x, pos.y + EYE, pos.z);
const controls = new Controls(canvas, app);
controls.yaw = world.spawnYaw;
controls.initTouch();
const sound = new Sound();
const SPEED_WALK = 2.7;
const SPEED_SPRINT = 4.6;
let bobPhase = 0;
let prevBobSin = 0;
let movedSmooth = 0;

const fwd = new THREE.Vector3();
const right = new THREE.Vector3();

function stepPlayer(dt: number): void {
  const ax = controls.moveAxis();
  const moving = Math.abs(ax.x) > 0.01 || Math.abs(ax.y) > 0.01;
  movedSmooth += ((moving ? 1 : 0) - movedSmooth) * Math.min(1, dt * 10);
  const speed = controls.sprint ? SPEED_SPRINT : SPEED_WALK;

  const yaw = controls.yaw;
  fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  pos.x += (fwd.x * ax.y + right.x * ax.x) * speed * dt;
  pos.z += (fwd.z * ax.y + right.z * ax.x) * speed * dt;
  const level = Math.round(pos.y / LEVEL_H);
  world.collide(pos, level);
  // Feet follow the floor, or the flight ramp inside a shaft hole.
  pos.y = world.heightAt(pos.x, pos.z, pos.y);

  // Subtle head bob + synced footsteps; both scale with speed.
  bobPhase += dt * 7.6 * (speed / SPEED_WALK) * movedSmooth;
  const bobSin = Math.sin(bobPhase);
  const bobY = bobSin * 0.016 * movedSmooth;
  if (prevBobSin <= 0 && bobSin > 0 && movedSmooth > 0.4) sound.step();
  prevBobSin = bobSin;

  camera.position.set(pos.x, pos.y + EYE + bobY, pos.z);
  camera.rotation.y = yaw;
  camera.rotation.x = controls.pitch;

  // Crossed a chunk boundary or a level? Rebuild the active set (rare, cheap).
  const pcx = Math.floor(pos.x / CELL / CHUNK);
  const pcz = Math.floor(pos.z / CELL / CHUNK);
  if (pcx !== builtChunkX || pcz !== builtChunkZ || level !== (built?.level ?? NaN)) {
    rebuildWorld();
  }
}

// --- Light pool -----------------------------------------------------------
let poolTimer = 0;
const prevLevel = new Map<number, number>();
function updateLightPool(): void {
  if (built === null) return;
  const px = camera.position.x;
  const pz = camera.position.z;
  const sorted = built.fixtures
    .map((f, i) => ({ f, i, d2: (f.spec.x - px) ** 2 + (f.spec.z - pz) ** 2 }))
    .filter((s) => s.f.spec.lit)
    .sort((a, b) => a.d2 - b.d2)
    .slice(0, pool.length);
  pool.forEach((l, i) => {
    const s = sorted[i];
    if (s === undefined) {
      l.intensity = 0;
      return;
    }
    l.position.set(s.f.spec.x, WALL_H - 0.3 + s.f.floor * LEVEL_H, s.f.spec.z);
    l.intensity = 9 * s.f.level;
    const prev = prevLevel.get(s.i) ?? 1;
    if (prev > 0.5 && s.f.level < 0.5 && s.d2 < 64) sound.flickerBuzz(true);
    prevLevel.set(s.i, s.f.level);
  });
}

// --- Resize: size from the canvas box, never innerHeight (mobile 100vh). --
function resize(): void {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w === 0 || h === 0) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = h > w ? 78 : 72;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
window.addEventListener('resize', resize);

// --- Adaptive quality: frame-time EMA walks the pixel ratio down/up. ------
const prBase = Math.min(window.devicePixelRatio || 1, coarse ? 1.3 : 1.75);
const steps = [1, 0.85, 0.7, 0.58, 0.46];
let qIdx = 0;
let emaMs = 16;
let framesSinceChange = 0;
let frameCount = 0;
function applyQuality(): void {
  renderer.setPixelRatio(prBase * steps[qIdx]!);
  resize();
}
function accountFrame(dtMs: number): void {
  emaMs = emaMs * 0.92 + Math.min(100, Math.max(4, dtMs)) * 0.08;
  frameCount++;
  framesSinceChange++;
  if (frameCount % 45 !== 0) return;
  if (emaMs > 26 && qIdx < steps.length - 1 && framesSinceChange > 90) {
    qIdx++;
    framesSinceChange = 0;
    applyQuality();
  } else if (emaMs < 14 && qIdx > 0 && framesSinceChange > 300) {
    qIdx--;
    framesSinceChange = 0;
    applyQuality();
  }
}

// --- Intro overlay / mute --------------------------------------------------
const intro = document.querySelector<HTMLElement>('#intro');
const enterBtn = document.querySelector<HTMLButtonElement>('#enter');
if (coarse) {
  const how = document.querySelector<HTMLElement>('#how');
  if (how !== null) how.textContent = 'The joystick at the bottom right walks; drag anywhere else on the screen to look around.';
}
let entered = false;
function enter(): void {
  if (entered) return;
  entered = true;
  sound.start();
  if (intro !== null) intro.style.display = 'none';
  if (!coarse) controls.requestLock();
}
enterBtn?.addEventListener('click', enter);
canvas.addEventListener('click', () => {
  if (entered && !coarse) controls.requestLock();
});
muteBtnClick();
function muteBtnClick(): void {
  const muteBtn = document.querySelector<HTMLButtonElement>('#mute');
  muteBtn?.addEventListener('click', () => {
    const m = !sound.muted;
    sound.setMuted(m);
    muteBtn.textContent = m ? '🔇' : '🔊';
    muteBtn.setAttribute('aria-pressed', String(m));
  });
}

// --- Loop (wrapped: a throw must not kill the page silently). -------------
rebuildWorld();
let last = performance.now();
let lastErr = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  const dtMs = now - last;
  last = now;
  try {
    const dt = Math.min(0.05, dtMs / 1000);
    stepPlayer(dt);
    if (built !== null) updateFlicker(built, now / 1000);
    sound.update(now / 1000);
    poolTimer -= dt;
    if (poolTimer <= 0) {
      poolTimer = 0.35;
      updateLightPool();
    }
    renderer.render(scene, camera);
    accountFrame(dtMs);
  } catch (err) {
    if (now - lastErr > 2000) {
      lastErr = now;
      (window as unknown as { lastFrameError?: string }).lastFrameError =
        err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
    }
  }
}
resize();
applyQuality();
requestAnimationFrame(frame);

// --- Debug handle (dev only; not a user control). --------------------------
(window as unknown as { backrooms?: unknown }).backrooms = {
  fps: () => 1000 / emaMs,
  quality: () => ({ qIdx, pixelRatio: prBase * steps[qIdx]! }),
  info: () => ({ ...renderer.info.render }),
  pos: () => ({ x: pos.x, z: pos.z, y: pos.y, yaw: controls.yaw }),
  spawn: () => ({ x: (world.spawnX + 0.5) * CELL, z: (world.spawnZ + 0.5) * CELL, yaw: world.spawnYaw }),
  tp: (x: number, z: number, l?: number, y?: number): void => {
    pos.set(x, y ?? (l ?? Math.round(pos.y / LEVEL_H)) * LEVEL_H, z);
  },
  level: (): number => Math.round(pos.y / LEVEL_H),
  heightAt: (x: number, z: number, y: number): number => world.heightAt(x, z, y),
  holes: (): Array<{ x0: number; z0: number; x1: number; z1: number; level: number }> => {
    const out: Array<{ x0: number; z0: number; x1: number; z1: number; level: number }> = [];
    for (const c of world.chunks.values()) {
      if (c.stair === null) continue;
      const h = stairHole(c.stair);
      out.push({ x0: h.x0, z0: h.z0, x1: h.x1, z1: h.z1, level: c.level });
    }
    return out;
  },
  chunkKeys: (): string[] => [...world.chunks.keys()],
  wallAt: (gx: number, gy: number, level: number): { v: number; h: number } => ({
    v: world.wallV(gx, gy, level),
    h: world.wallH(gx, gy, level),
  }),
  heightDbg: (x: number, z: number, y: number): string => {
    const cur = Math.round(y / LEVEL_H);
    const colX = Math.floor(x / CELL / CHUNK);
    const colZ = Math.floor(z / CELL / CHUNK);
    const parts: string[] = [`cur=${cur} col=${colX},${colZ}`];
    for (const l of [cur - 1, cur, cur + 1]) {
      const k = `${colX},${colZ},${l}`;
      const c = world.chunks.get(k);
      parts.push(`${k}:${c === undefined ? 'none' : c.stair === null ? 'nostair' : 'stair'}`);
    }
    return parts.join(' ');
  },
  uAt: (x: number, z: number): Array<{ level: number; u: number | null }> => {
    const out: Array<{ level: number; u: number | null }> = [];
    for (const c of world.chunks.values()) {
      if (c.stair === null) continue;
      out.push({ level: c.level, u: stairU(c.stair, x, z) });
    }
    return out;
  },
  stairs: (): Array<{
    x0: number; z0: number; x1: number; z1: number;
    level: number; axis: number; dir: number; mask: number;
  }> => {
    const out: Array<{
      x0: number; z0: number; x1: number; z1: number;
      level: number; axis: number; dir: number; mask: number;
    }> = [];
    for (const c of world.chunks.values()) {
      if (c.stair === null) continue;
      const f = stairFootprint(c.stair);
      out.push({
        x0: f.x0, z0: f.z0, x1: f.x1, z1: f.z1,
        level: c.level,
        axis: c.stair.axis,
        dir: c.stair.dir,
        mask: c.stair.mask,
      });
    }
    return out;
  },
  look: (yaw: number, pitch: number): void => {
    controls.yaw = yaw;
    controls.pitch = pitch;
  },
  panels: () => {
    const c = built?.panelMesh.instanceColor ?? null;
    if (c === null) return null;
    const out: number[] = [];
    for (let i = 0; i < 6; i++) out.push(c.getX(i), c.getY(i), c.getZ(i));
    return out;
  },
  worldInfo: () => ({ chunks: world.chunks.size, built: built !== null }),
  shepard: () => sound.shepardDebug(),
  tree: (): { x: number; z: number } | null => {
    for (const c of world.chunks.values()) {
      if (c.tree !== null) return { x: c.tree.x, z: c.tree.z };
    }
    return null;
  },
  presents: (): Array<{ x: number; z: number }> => {
    const out: Array<{ x: number; z: number }> = [];
    for (const c of world.chunks.values()) {
      for (const p of c.presents) out.push({ x: p.x, z: p.z });
    }
    return out;
  },
  outlets: (): Array<{ x: number; z: number; nx: number; nz: number }> => built?.outlets ?? [],
  strings: (): Array<{ x: number; z: number }> => {
    const out: Array<{ x: number; z: number }> = [];
    for (const c of world.chunks.values()) {
      for (const s of c.strings) {
        const x0 = s.alongX ? s.x - CELL / 2 + 0.25 : s.x;
        const x1 = s.alongX ? s.x + CELL / 2 - 0.25 : s.x;
        const z0 = s.alongX ? s.z : s.z - CELL / 2 + 0.25;
        const z1 = s.alongX ? s.z : s.z + CELL / 2 - 0.25;
        out.push({ x: x0, z: z0 }, { x: x1, z: z1 });
      }
    }
    return out;
  },
};