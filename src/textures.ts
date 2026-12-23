// Procedural canvas textures for the Backrooms: mono-yellow wallpaper,
// damp carpet, drop-ceiling tiles, and a tiny gradient environment for IBL.
import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx === null) throw new Error('no 2d context');
  return [c, ctx];
}

function addNoise(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, d[i]! + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1]! + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2]! + n));
  }
  ctx.putImageData(img, 0, 0);
}

function blotch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

/** Blotch drawn nine times (±S in both axes) so the tile wraps seamlessly —
 *  a blotch cut by the tile edge shows up as a grid of squares in-world. */
function blotchWrapped(
  ctx: CanvasRenderingContext2D,
  S: number,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
): void {
  for (const ox of [-S, 0, S]) {
    for (const oy of [-S, 0, S]) {
      blotch(ctx, x + ox, y + oy, r, color, alpha);
    }
  }
}

function toTexture(c: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Mono-yellow wallpaper, 512px = 1.4 m wide x full wall height. */
export function makeWallpaper(): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#b4a153';
  ctx.fillRect(0, 0, S, S);

  // Faint vertical stripe pairs (the "pattern" of mono-yellow).
  for (let x = 0; x < S; x += 128) {
    ctx.fillStyle = 'rgba(150,133,66,0.35)';
    ctx.fillRect(x, 0, 3, S);
    ctx.fillStyle = 'rgba(206,187,105,0.25)';
    ctx.fillRect(x + 5, 0, 2, S);
  }
  // Wallpaper seams.
  ctx.fillStyle = 'rgba(125,110,52,0.5)';
  ctx.fillRect(0, 0, 2, S);
  ctx.fillRect(256, 0, 1, S);

  // Damp blotches and scuffs (wrapped so the tile is seamless).
  for (let i = 0; i < 9; i++) {
    blotchWrapped(ctx, S, Math.random() * S, Math.random() * S, 40 + Math.random() * 90, '#8f7d3e', 0.05);
  }
  for (let i = 0; i < 5; i++) {
    blotchWrapped(ctx, S, Math.random() * S, Math.random() * S, 30 + Math.random() * 70, '#c9b768', 0.045);
  }
  ctx.strokeStyle = 'rgba(110,96,44,0.18)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 14; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const a = Math.random() * Math.PI;
    const l = 8 + Math.random() * 30;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    ctx.stroke();
  }

  // Baked contact shading: darker where wall meets carpet, slightly darker at ceiling.
  let g = ctx.createLinearGradient(0, S * 0.88, 0, S);
  g.addColorStop(0, 'rgba(52,44,16,0)');
  g.addColorStop(1, 'rgba(52,44,16,0.4)');
  ctx.fillStyle = g;
  ctx.fillRect(0, S * 0.88, S, S * 0.12);
  g = ctx.createLinearGradient(0, 0, 0, S * 0.05);
  g.addColorStop(0, 'rgba(60,52,22,0.3)');
  g.addColorStop(1, 'rgba(60,52,22,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S * 0.05);

  addNoise(ctx, S, S, 12);
  return toTexture(c, true);
}

/** Damp olive carpet, 512px = 2 m x 2 m. */
export function makeCarpet(): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#77683a';
  ctx.fillRect(0, 0, S, S);

  // Pile direction: faint horizontal streaks.
  for (let y = 0; y < S; y += 2) {
    ctx.fillStyle = y % 4 === 0 ? 'rgba(60,52,26,0.05)' : 'rgba(160,144,84,0.04)';
    ctx.fillRect(0, y, S, 1);
  }
  // Moist patches and worn paths, wrapped across the tile edges.
  for (let i = 0; i < 8; i++) {
    blotchWrapped(ctx, S, Math.random() * S, Math.random() * S, 50 + Math.random() * 100, '#4c421f', 0.09);
  }
  for (let i = 0; i < 4; i++) {
    blotchWrapped(ctx, S, Math.random() * S, Math.random() * S, 40 + Math.random() * 80, '#8d7d48', 0.06);
  }
  addNoise(ctx, S, S, 14);
  addNoise(ctx, S, S, 7);
  return toTexture(c, true);
}

/** Drop-ceiling tiles, 512px = 1.2 m x 1.2 m (2x2 tiles of 0.6 m). */
export function makeCeiling(): THREE.CanvasTexture {
  const S = 512;
  const T = S / 2;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#d6d2c4';
  ctx.fillRect(0, 0, S, S);

  // Acoustic speckle per tile, a couple of stained tiles.
  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const ox = tx * T;
      const oy = ty * T;
      for (let i = 0; i < 500; i++) {
        ctx.fillStyle = Math.random() < 0.5 ? 'rgba(150,146,132,0.10)' : 'rgba(238,234,220,0.10)';
        ctx.fillRect(ox + Math.random() * T, oy + Math.random() * T, 1 + Math.random() * 2, 1);
      }
      if (Math.random() < 0.3) {
        blotch(ctx, ox + T / 2 + (Math.random() - 0.5) * 80, oy + T / 2 + (Math.random() - 0.5) * 80, 40 + Math.random() * 60, '#a89877', 0.18);
      }
    }
  }
  // Grid: dark line + light edge.
  ctx.fillStyle = '#8f8b7d';
  for (const p of [0, T, S - 2]) {
    ctx.fillRect(p, 0, 2, S);
    ctx.fillRect(0, p, S, 2);
  }
  ctx.fillStyle = 'rgba(240,236,222,0.6)';
  for (const p of [2, T + 2]) {
    ctx.fillRect(p, 0, 1, S);
    ctx.fillRect(0, p, S, 1);
  }
  addNoise(ctx, S, S, 7);
  return toTexture(c, true);
}

/** Tiny equirect gradient used as the IBL environment (IBL is non-negotiable). */
export function makeEnvironment(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 64);
  const g = ctx.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, '#fff3d8');
  g.addColorStop(0.45, '#c9bd92');
  g.addColorStop(0.55, '#a99d72');
  g.addColorStop(1, '#4f4a38');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 64);
  // Two bright bands standing in for rows of fluorescent lights.
  ctx.fillStyle = 'rgba(255,251,232,0.55)';
  ctx.fillRect(0, 14, 128, 4);
  ctx.fillRect(0, 24, 128, 3);
  const t = toTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
}