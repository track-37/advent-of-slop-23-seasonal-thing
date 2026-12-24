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

/** Damp olive carpet: fine grain only (pile streaks + noise). The moisture
 *  stains live in per-chunk vertex colours now — a repeated stain tile reads
 *  as a checkerboard from two metres away. */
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
  addNoise(ctx, S, S, 14);
  addNoise(ctx, S, S, 7);
  return toTexture(c, true);
}

/** Drop-ceiling tiles: grid + acoustic speckle only. Stains are vertex
 *  colours, for the same reason as the carpet. */
export function makeCeiling(): THREE.CanvasTexture {
  const S = 512;
  const T = S / 2;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#d6d2c4';
  ctx.fillRect(0, 0, S, S);

  // Acoustic speckle per tile.
  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const ox = tx * T;
      const oy = ty * T;
      for (let i = 0; i < 500; i++) {
        ctx.fillStyle = Math.random() < 0.5 ? 'rgba(150,146,132,0.10)' : 'rgba(238,234,220,0.10)';
        ctx.fillRect(ox + Math.random() * T, oy + Math.random() * T, 1 + Math.random() * 2, 1);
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

/** Sobel a grayscale height canvas into a tangent-space normal map. */
function normalMapFrom(src: HTMLCanvasElement, strength: number): THREE.CanvasTexture {
  const S = src.width;
  const sctx = src.getContext('2d');
  if (sctx === null) throw new Error('no 2d context');
  const img = sctx.getImageData(0, 0, S, S);
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = img.data[i * 4]! / 255;
  const [c, ctx] = makeCanvas(S, S);
  const out = ctx.createImageData(S, S);
  const at = (x: number, y: number): number => h[(mod(y, S)) * S + mod(x, S)]!;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * S + x) * 4;
      out.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      out.data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      out.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  const t = toTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

const mod = (n: number, m: number): number => ((n % m) + m) % m;

/** Pine needles: dense strokes over a dark base, plus its normal and rough. */
export function makeNeedle(): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#1d4023';
  ctx.fillRect(0, 0, S, S);
  const tones = ['#1e4426', '#2a5a30', '#122a18', '#356b38', '#0d2012'];
  for (let i = 0; i < 2600; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const a = (Math.random() - 0.5) * 1.1 + Math.PI / 2;
    const l = 5 + Math.random() * 9;
    ctx.strokeStyle = tones[Math.floor(Math.random() * tones.length)]!;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    ctx.stroke();
  }
  // Clump shading: dark pockets between branchlets.
  for (let i = 0; i < 26; i++) {
    blotchWrapped(ctx, S, Math.random() * S, Math.random() * S, 12 + Math.random() * 26, '#081408', 0.35);
  }
  addNoise(ctx, S, S, 10);
  const map = toTexture(c, true);
  // Height = luminance; needles ridged.
  const [hc, hctx] = makeCanvas(S, S);
  hctx.drawImage(c, 0, 0);
  const hd = hctx.getImageData(0, 0, S, S);
  for (let i = 0; i < hd.data.length; i += 4) {
    const l = (hd.data[i]! * 0.3 + hd.data[i + 1]! * 0.6 + hd.data[i + 2]! * 0.1);
    hd.data[i] = hd.data[i + 1] = hd.data[i + 2] = l;
  }
  hctx.putImageData(hd, 0, 0);
  const normalMap = normalMapFrom(hc, 2.2);
  const [rc, rctx] = makeCanvas(S, S);
  rctx.fillStyle = '#d8d8d8';
  rctx.fillRect(0, 0, S, S);
  addNoise(rctx, S, S, 60);
  const roughnessMap = toTexture(rc, true);
  return { map, normalMap, roughnessMap };
}

/** One alpha-tested needle sprig card (crossed quads use it twice). */
export function makeSprig(): THREE.CanvasTexture {
  const W = 128;
  const H = 256;
  const [c, ctx] = makeCanvas(W, H);
  ctx.clearRect(0, 0, W, H);
  // Central stem.
  ctx.strokeStyle = '#2a4a26';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(W / 2, H);
  ctx.lineTo(W / 2, 8);
  ctx.stroke();
  const tones = ['#1e4426', '#2a5a30', '#356b38', '#122a18'];
  for (let i = 0; i < 150; i++) {
    const y = 10 + Math.random() * (H - 20);
    const side = Math.random() < 0.5 ? -1 : 1;
    const x = W / 2 + side * (2 + Math.random() * 6);
    const a = side * (0.5 + Math.random() * 0.7) - Math.PI / 2;
    const l = 14 + Math.random() * 30 * (y / H);
    ctx.strokeStyle = tones[Math.floor(Math.random() * tones.length)]!;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * l * side, y + Math.sin(a) * l);
    ctx.stroke();
  }
  const t = toTexture(c);
  return t;
}

/** Wrapping paper atlas: 2x2 grayscale patterns, tinted per present by
 *  vertex colour. Ink sits slightly glossier than paper (roughness map). */
export function makePaperAtlas(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const S = 512;
  const Q = S / 2;
  const [c, ctx] = makeCanvas(S, S);
  const [rc, rctx] = makeCanvas(S, S);
  ctx.fillStyle = '#e8e8e8';
  ctx.fillRect(0, 0, S, S);
  rctx.fillStyle = '#b4b4b4';
  rctx.fillRect(0, 0, S, S);

  const quad = (qx: number, qy: number): [number, number] => [qx * Q, qy * Q];
  // quadrant 0: diagonal stripes
  {
    const [x0, y0] = quad(0, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, Q, Q);
    ctx.clip();
    ctx.strokeStyle = '#9a9a9a';
    ctx.lineWidth = 10;
    for (let i = -Q; i < Q * 2; i += 42) {
      ctx.beginPath();
      ctx.moveTo(x0 + i, y0);
      ctx.lineTo(x0 + i + Q, y0 + Q);
      ctx.stroke();
    }
    ctx.restore();
    rctx.save();
    rctx.beginPath();
    rctx.rect(x0, y0, Q, Q);
    rctx.clip();
    rctx.strokeStyle = '#8c8c8c';
    rctx.lineWidth = 10;
    for (let i = -Q; i < Q * 2; i += 42) {
      rctx.beginPath();
      rctx.moveTo(x0 + i, y0);
      rctx.lineTo(x0 + i + Q, y0 + Q);
      rctx.stroke();
    }
    rctx.restore();
  }
  // quadrant 1: snowflake dots
  {
    const [x0, y0] = quad(1, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, Q, Q);
    ctx.clip();
    ctx.fillStyle = '#8e8e8e';
    for (let i = 0; i < 26; i++) {
      const x = x0 + Math.random() * Q;
      const y = y0 + Math.random() * Q;
      const r = 4 + Math.random() * 7;
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#8e8e8e';
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  // quadrant 2: small stars
  {
    const [x0, y0] = quad(0, 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, Q, Q);
    ctx.clip();
    ctx.fillStyle = '#909090';
    for (let i = 0; i < 18; i++) {
      const x = x0 + Math.random() * Q;
      const y = y0 + Math.random() * Q;
      const r = 6 + Math.random() * 6;
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const rr = k % 2 === 0 ? r : r * 0.45;
        const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
        const px = x + Math.cos(a) * rr;
        const py = y + Math.sin(a) * rr;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  // quadrant 3: fine check
  {
    const [x0, y0] = quad(1, 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, Q, Q);
    ctx.clip();
    ctx.fillStyle = '#a8a8a8';
    for (let y = 0; y < Q; y += 32) {
      for (let x = 0; x < Q; x += 32) {
        if (((x + y) / 32) % 2 === 0) ctx.fillRect(x0 + x, y0 + y, 32, 32);
      }
    }
    ctx.restore();
  }
  addNoise(ctx, S, S, 8);
  const map = toTexture(c, true);

  // Roughness: paper base vs glossier ink, plus fibre.
  rctx.globalAlpha = 0.5;
  rctx.drawImage(c, 0, 0);
  rctx.globalAlpha = 1;
  addNoise(rctx, S, S, 40);
  const roughnessMap = toTexture(rc, true);

  // Fibre normal.
  const [fc, fctx] = makeCanvas(S, S);
  fctx.fillStyle = '#808080';
  fctx.fillRect(0, 0, S, S);
  addNoise(fctx, S, S, 90);
  const normalMap = normalMapFrom(fc, 0.7);
  return { map, roughnessMap, normalMap };
}

/** Satin weave normal for ribbon. */
export function makeSatinNormal(): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = '#9a9a9a';
  ctx.lineWidth = 1;
  for (let i = -S; i < S * 2; i += 4) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + S, S);
    ctx.stroke();
  }
  ctx.strokeStyle = '#6a6a6a';
  for (let i = -S; i < S * 2; i += 4) {
    ctx.beginPath();
    ctx.moveTo(i + S, 0);
    ctx.lineTo(i, S);
    ctx.stroke();
  }
  addNoise(ctx, S, S, 24);
  return normalMapFrom(c, 1.1);
}

/** Rubber cord: roughness + normal noise. */
export function makeRubber(): { roughnessMap: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const S = 128;
  const [rc, rctx] = makeCanvas(S, S);
  rctx.fillStyle = '#a0a0a0';
  rctx.fillRect(0, 0, S, S);
  addNoise(rctx, S, S, 50);
  const roughnessMap = toTexture(rc, true);
  const [nc, nctx] = makeCanvas(S, S);
  nctx.fillStyle = '#808080';
  nctx.fillRect(0, 0, S, S);
  addNoise(nctx, S, S, 70);
  const normalMap = normalMapFrom(nc, 0.9);
  return { roughnessMap, normalMap };
}

/** Bark: vertical fibre streaks, map + normal. */
export function makeBark(): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#4a3524';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 220; i++) {
    const x = Math.random() * S;
    const w = 1 + Math.random() * 3;
    ctx.strokeStyle = Math.random() < 0.5 ? '#3a2818' : '#5c4430';
    ctx.lineWidth = w;
    ctx.beginPath();
    let y = 0;
    let px = x;
    ctx.moveTo(px, y);
    while (y < S) {
      y += 8 + Math.random() * 14;
      px += (Math.random() - 0.5) * 6;
      ctx.lineTo(px, y);
    }
    ctx.stroke();
  }
  addNoise(ctx, S, S, 14);
  const map = toTexture(c, true);
  const [nc, nctx] = makeCanvas(S, S);
  nctx.drawImage(c, 0, 0);
  const nd = nctx.getImageData(0, 0, S, S);
  for (let i = 0; i < nd.data.length; i += 4) {
    const l = nd.data[i]! * 0.5 + nd.data[i + 1]! * 0.4 + nd.data[i + 2]! * 0.1;
    nd.data[i] = nd.data[i + 1] = nd.data[i + 2] = l;
  }
  nctx.putImageData(nd, 0, 0);
  const normalMap = normalMapFrom(nc, 1.6);
  return { map, normalMap };
}

/** Dark oak: grain streaks + cathode ray flecks, Sobel normal, roughness
 *  variation (open grain rougher than the polished latewood). */
export function makeOak(): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#5a4230';
  ctx.fillRect(0, 0, S, S);
  // Long grain streaks along Y.
  const tones = ['#4a3423', '#6b503a', '#3a2a1a', '#614832', '#4f3a26'];
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * S;
    const w = 1 + Math.random() * 4;
    ctx.strokeStyle = tones[Math.floor(Math.random() * tones.length)]!;
    ctx.lineWidth = w;
    ctx.beginPath();
    let y = 0;
    let px = x;
    ctx.moveTo(px, y);
    while (y < S) {
      y += 10 + Math.random() * 20;
      px += (Math.random() - 0.5) * 5;
      ctx.lineTo(px, y);
    }
    ctx.stroke();
  }
  // Cathedral figure: a few nested arcs.
  ctx.strokeStyle = '#33220f';
  for (let i = 0; i < 7; i++) {
    ctx.lineWidth = 1 + Math.random() * 2;
    ctx.beginPath();
    ctx.ellipse(S * 0.5 + (Math.random() - 0.5) * 60, Math.random() * S, 14 + i * 9, 60 + i * 22, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Ray flecks: short bright dashes across the grain.
  ctx.strokeStyle = '#6b543c';
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 3 + Math.random() * 5, y + (Math.random() - 0.5) * 2);
    ctx.stroke();
  }
  addNoise(ctx, S, S, 12);
  const map = toTexture(c, true);
  const [hc, hctx] = makeCanvas(S, S);
  hctx.drawImage(c, 0, 0);
  const hd = hctx.getImageData(0, 0, S, S);
  for (let i = 0; i < hd.data.length; i += 4) {
    const l = hd.data[i]! * 0.5 + hd.data[i + 1]! * 0.35 + hd.data[i + 2]! * 0.15;
    hd.data[i] = hd.data[i + 1] = hd.data[i + 2] = l;
  }
  hctx.putImageData(hd, 0, 0);
  const normalMap = normalMapFrom(hc, 1.3);
  const [rc, rctx] = makeCanvas(S, S);
  rctx.fillStyle = '#8c8c8c';
  rctx.fillRect(0, 0, S, S);
  rctx.globalAlpha = 0.6;
  rctx.drawImage(c, 0, 0);
  rctx.globalAlpha = 1;
  addNoise(rctx, S, S, 30);
  const roughnessMap = toTexture(rc, true);
  return { map, normalMap, roughnessMap };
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