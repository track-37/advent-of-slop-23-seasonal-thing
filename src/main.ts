// The Christmas Backrooms: a randomly generated maze of mono-yellow rooms,
// humming fluorescent lights, and decorations nobody took down. No monsters.
import * as THREE from 'three';
import { CELL, EYE, WALL_H, buildCeiling, buildFloor, buildWallGeometry, collide, generateMaze } from './maze';
import { buildDecor, type Decor } from './decor';
import { makeCarpet, makeCeiling, makeEnvironment, makeWallpaper } from './textures';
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

// --- World ----------------------------------------------------------------
const maze = generateMaze(23, 23);
const wallpaper = makeWallpaper();
const carpet = makeCarpet();
const ceilingTex = makeCeiling();
const maxAniso = renderer.capabilities.getMaxAnisotropy();
for (const t of [wallpaper, carpet, ceilingTex]) t.anisotropy = maxAniso;

const wallMat = new THREE.MeshStandardMaterial({
  map: wallpaper, roughness: 0.72, metalness: 0, vertexColors: true,
});
scene.add(new THREE.Mesh(buildWallGeometry(maze), wallMat));
scene.add(buildFloor(maze, carpet));
scene.add(buildCeiling(maze, ceilingTex));

const decor: Decor = buildDecor(maze);
scene.add(decor.group);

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
const treeLight = new THREE.PointLight(0xffb46b, 6, 8, 2);
treeLight.position.copy(decor.treePos).setY(1.3);
scene.add(treeLight);

let poolTimer = 0;
const prevLevel = new Float32Array(decor.fixtures.length).fill(1);
function updateLightPool(): void {
  const px = camera.position.x;
  const pz = camera.position.z;
  const sorted = decor.fixtures
    .map((f, i) => ({ f, i, d2: (f.x - px) ** 2 + (f.z - pz) ** 2 }))
    .filter((s) => s.f.lit)
    .sort((a, b) => a.d2 - b.d2)
    .slice(0, pool.length);
  pool.forEach((l, i) => {
    const s = sorted[i];
    if (s === undefined) {
      l.intensity = 0;
      return;
    }
    l.position.set(s.f.x, WALL_H - 0.3, s.f.z);
    l.intensity = 9 * s.f.level;
    // A pooled fixture dropping out = audible flicker buzz when it is close.
    if (prevLevel[s.i]! > 0.5 && s.f.level < 0.5 && s.d2 < 64) sound.flickerBuzz(true);
    prevLevel[s.i] = s.f.level;
  });
}

// --- Player ---------------------------------------------------------------
const pos = new THREE.Vector3((maze.spawnX + 0.5) * CELL, EYE, (maze.spawnZ + 0.5) * CELL);
const controls = new Controls(canvas, app);
// Face an open side of the spawn cell, never a wall.
let spawnYaw = 0;
{
  const sx = maze.spawnX;
  const sy = maze.spawnZ;
  const openN = maze.hWall[sy * maze.w + sx] === 0;
  const openE = sx < maze.w - 1 && maze.vWall[(sx + 1) * maze.h + sy] === 0;
  const openS = sy < maze.h - 1 && maze.hWall[(sy + 1) * maze.w + sx] === 0;
  if (openN) controls.yaw = 0;
  else if (openE) controls.yaw = -Math.PI / 2;
  else if (openS) controls.yaw = Math.PI;
  else controls.yaw = Math.PI / 2;
  spawnYaw = controls.yaw;
}
controls.initTouch();
const sound = new Sound();
const SPEED_WALK = 2.7;
const SPEED_SPRINT = 4.6;
let bobPhase = 0;
let prevBobSin = 0;
let movedSmooth = 0; // 0..1, how much of the last frame was actually moving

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
  collide(maze, pos);

  // Subtle head bob + synced footsteps; both scale with speed.
  bobPhase += dt * 7.6 * (speed / SPEED_WALK) * movedSmooth;
  const bobSin = Math.sin(bobPhase);
  const bobY = bobSin * 0.016 * movedSmooth;
  if (prevBobSin <= 0 && bobSin > 0 && movedSmooth > 0.4) sound.step();
  prevBobSin = bobSin;

  camera.position.set(pos.x, EYE + bobY, pos.z);
  camera.rotation.y = yaw;
  camera.rotation.x = controls.pitch;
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
const muteBtn = document.querySelector<HTMLButtonElement>('#mute');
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
muteBtn?.addEventListener('click', () => {
  const m = !sound.muted;
  sound.setMuted(m);
  muteBtn.textContent = m ? '🔇' : '🔊';
  muteBtn.setAttribute('aria-pressed', String(m));
});

// --- Loop (wrapped: a throw must not kill the page silently). -------------
let last = performance.now();
let lastErr = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  const dtMs = now - last;
  last = now;
  try {
    const dt = Math.min(0.05, dtMs / 1000);
    stepPlayer(dt);
    decor.update(now / 1000);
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
  pos: () => ({ x: pos.x, z: pos.z, yaw: controls.yaw }),
  spawn: () => ({ x: (maze.spawnX + 0.5) * CELL, z: (maze.spawnZ + 0.5) * CELL, yaw: spawnYaw }),
  maze: () => ({ w: maze.w, h: maze.h, walls: maze.segs.length }),
  tree: () => ({ x: decor.treePos.x, z: decor.treePos.z }),
  tp: (x: number, z: number): void => {
    pos.set(x, EYE, z);
  },
  look: (yaw: number, pitch: number): void => {
    controls.yaw = yaw;
    controls.pitch = pitch;
  },
  panels: () => {
    const c = decor.panelMesh.instanceColor;
    if (c === null) return null;
    const out: number[] = [];
    for (let i = 0; i < 6; i++) out.push(c.getX(i), c.getY(i), c.getZ(i));
    return out;
  },
};