/*
 * Offline baker for the hero wine spill. Run with `npm run bake:spill`.
 *
 * It runs a small deterministic 2D position-based fluid (PBF, Macklin and Mueller 2013) in the
 * hero glass SVG's own coordinate system (the 100 x 200 box of #heroGlass, which overflows to the
 * right to cover the shelf), with a rigid glass that tips about the foot edge. Every frame the
 * glass pose and the particle positions are recorded. The site only replays the recording; the
 * browser never runs the fluid.
 *
 * File layout (gzipped): u32 header length, JSON header, then body.
 * Body: 2 planes (low bytes, then high bytes) of int16 residuals. Frames come in order; each frame
 * holds all x residuals then all y residuals. Positions are quantised to 1/Q units from (X0, Y0).
 * Residual = value minus a cubic extrapolation of the previous three frames (so free fall is zero).
 * A value of 0xffff in x marks a particle that is not drawn: still inside the (opaque) bowl, or
 * already landed in the stain below.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, "../src/assets/spillRecording.ts");

// ---- Scene constants (shared with src/spillGlass.ts) ----
const PIV = { x: 86, y: 198 };
const COM = { x: -36, y: -138 };
const DRIP_Y = 278; // the stream reaches the drip bead here
const LAND_Y = 292; // and is retired a little lower, while the player fades it out
const TORQUE = 10;
const NUDGE = 1.35;
const RESTITUTION = 0.3;
const SLIDE_MAX = 7;

// ---- Recording ----
const FPS = 30;
const DURATION = Number(process.env.BAKE_SECONDS ?? 4.4);
const Q = 4;
const X0 = -12;
const Y0 = -20;

// ---- Fluid parameters ----
const D = Number(process.env.BAKE_D ?? 1.5); // particle spacing
const H = 2.5 * D; // kernel radius
const P = {
  fill: Number(process.env.BAKE_FILL ?? 24.5), // wine surface in the upright bowl (SVG y); the rim is at 23
  gravity: 2900,
  dt: 1 / 240,
  iterations: 3,
  epsilon: 0.6, // PBF relaxation
  scorrK: 0.012,
  viscosity: Number(process.env.BAKE_VISC ?? 0.03), // XSPH
  cohesion: Number(process.env.BAKE_COH ?? 6000), // accel per unit kernel, Akinci style
  adhesion: Number(process.env.BAKE_ADH ?? 3000), // pull towards solids
  wallFriction: Number(process.env.BAKE_FRIC ?? 40), // 1/s of tangential damping near solids
  maxSpeed: Number(process.env.BAKE_MAXV ?? 560),
  pinFrom: Number(process.env.BAKE_PIN ?? 1.5), // seconds after which the contact line starts to set
  pinGain: Number(process.env.BAKE_PING ?? 40),
  glassStick: Number(process.env.BAKE_GSTICK ?? 0.25),
  airDrag: Number(process.env.BAKE_DRAG ?? 2.5),
};

// ---------------------------------------------------------------------------------------------
// Deterministic rng
let seed = 1234567;
const rnd = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};

// ---------------------------------------------------------------------------------------------
// Glass collider: a signed distance field in the glass's local frame.
function bezier(p0, p1, p2, p3, n, out) {
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const m = 1 - t;
    out.push([
      m * m * m * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * p3[0],
      m * m * m * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
}
const lerpPts = (a, b, t) =>
  a.map((p, i) => [p[0] + (b[i][0] - p[0]) * t, p[1] + (b[i][1] - p[1]) * t]);

const inner = [[19, 24]];
bezier([19, 24], [19, 64], [33, 95], [50, 97], 16, inner);
bezier([50, 97], [67, 95], [81, 64], [81, 24], 16, inner);
const outer = [[14, 20]];
bezier([14, 20], [14, 68], [30, 100], [50, 102], 16, outer);
bezier([50, 102], [70, 100], [86, 68], [86, 20], 16, outer);
const WALL_R = 3.2;
const wallLine = lerpPts(inner, outer, 0.5);

const capsules = [];
for (let i = 0; i < wallLine.length - 1; i++) {
  capsules.push([...wallLine[i], ...wallLine[i + 1], WALL_R]);
}
capsules.push([50, 100, 50, 168, 5]); // stem
capsules.push([40, 176, 60, 176, 6]); // foot cone, approximated
capsules.push([22, 193, 78, 193, 4.6]);
capsules.push([32, 186, 68, 186, 4]);

const GX0 = -10;
const GY0 = 6;
const GS = 0.5;
const GW = Math.ceil(120 / GS);
const GH = Math.ceil(206 / GS);
const sdfGrid = new Float32Array(GW * GH);
for (let j = 0; j < GH; j++) {
  for (let i = 0; i < GW; i++) {
    const x = GX0 + i * GS;
    const y = GY0 + j * GS;
    let best = 1e9;
    for (const c of capsules) {
      const dx = c[2] - c[0];
      const dy = c[3] - c[1];
      const t = Math.max(0, Math.min(1, ((x - c[0]) * dx + (y - c[1]) * dy) / (dx * dx + dy * dy)));
      const d = Math.hypot(x - c[0] - dx * t, y - c[1] - dy * t) - c[4];
      if (d < best) best = d;
    }
    sdfGrid[j * GW + i] = best;
  }
}
const sdfAt = (i, j) =>
  sdfGrid[Math.max(0, Math.min(GH - 1, j)) * GW + Math.max(0, Math.min(GW - 1, i))];

/** Local-frame SDF with gradient written to out[0..2]. */
function glassSdf(lx, ly, out) {
  const fx = (lx - GX0) / GS;
  const fy = (ly - GY0) / GS;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const u = fx - i;
  const v = fy - j;
  const a = sdfAt(i, j);
  const b = sdfAt(i + 1, j);
  const c = sdfAt(i, j + 1);
  const d = sdfAt(i + 1, j + 1);
  out[0] = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
  let gx = ((b - a) * (1 - v) + (d - c) * v) / GS;
  let gy = ((c - a) * (1 - u) + (d - b) * u) / GS;
  const l = Math.hypot(gx, gy) || 1;
  gx /= l;
  gy /= l;
  out[1] = gx;
  out[2] = gy;
}

// Shelf (the path in index.html): rounded box, x -8..334 (EDGE_X), y 197.5 (LEDGE_Y)..209.
const SH = { cx: 163, cy: 203.25, hx: 171, hy: 5.75, r: 4 };
function shelfSdf(x, y, out) {
  const qx = Math.abs(x - SH.cx) - (SH.hx - SH.r);
  const qy = Math.abs(y - SH.cy) - (SH.hy - SH.r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  const l = Math.hypot(ox, oy);
  const d = l + Math.min(Math.max(qx, qy), 0) - SH.r;
  let gx;
  let gy;
  if (l > 1e-6) {
    gx = (ox / l) * Math.sign(x - SH.cx);
    gy = (oy / l) * Math.sign(y - SH.cy);
  } else if (qx > qy) {
    gx = Math.sign(x - SH.cx);
    gy = 0;
  } else {
    gx = 0;
    gy = Math.sign(y - SH.cy);
  }
  out[0] = d;
  out[1] = gx;
  out[2] = gy;
}

// ---------------------------------------------------------------------------------------------
// Rigid glass motion, same model as the live toy, integrated finely.
const motion = (() => {
  const dt = 1 / 2400;
  let th = 0.02;
  let w = NUDGE;
  let slide = 0;
  let slideV = 0;
  let rested = false;
  let impacted = false;
  const samples = [];
  let t = 0;
  const total = DURATION + 1;
  while (t <= total) {
    samples.push({ th, w, slide, slideV });
    if (!rested) {
      const alpha = (TORQUE * (COM.x * Math.cos(th) + -COM.y * Math.sin(th))) / -COM.y - 0.4 * w;
      w += alpha * dt;
      th += w * dt;
      if (th >= Math.PI / 2) {
        th = Math.PI / 2;
        if (w > 0.4) {
          if (!impacted) {
            impacted = true;
            slideV = Math.sqrt(2 * 457 * SLIDE_MAX);
          }
          w = -RESTITUTION * w;
        } else {
          w = 0;
          rested = true;
        }
      }
    }
    if (slideV > 0) {
      slide = Math.min(SLIDE_MAX, slide + slideV * dt);
      slideV = Math.max(0, slideV - 457 * dt);
    }
    t += dt;
  }
  return (time) => samples[Math.min(samples.length - 1, Math.round(time / dt))];
})();

// ---------------------------------------------------------------------------------------------
// Particles
const bowlPoly = [...inner, [81, 20], [19, 20]];
const inPoly = (x, y) => {
  let ins = false;
  for (let i = 0, j = bowlPoly.length - 1; i < bowlPoly.length; j = i++) {
    const [xi, yi] = bowlPoly[i];
    const [xj, yj] = bowlPoly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
};

const px0 = [];
const py0 = [];
{
  const tmp = [0, 0, 0];
  const rowH = (D * Math.sqrt(3)) / 2;
  let row = 0;
  for (let y = 97 - D * 0.6; y > P.fill; y -= rowH, row++) {
    for (let x = 14 + (row % 2) * (D / 2); x < 86; x += D) {
      glassSdf(x, y, tmp);
      if (inPoly(x, y) && tmp[0] > D * 0.55) {
        px0.push(x + (rnd() - 0.5) * 0.04);
        py0.push(y + (rnd() - 0.5) * 0.04);
      }
    }
  }
}
const N = px0.length;

const X = new Float64Array(N);
const Y = new Float64Array(N);
const PX = new Float64Array(N);
const PY = new Float64Array(N);
const VX = new Float64Array(N);
const VY = new Float64Array(N);
const NVX = new Float64Array(N);
const NVY = new Float64Array(N);
const LAM = new Float64Array(N);
const RHO = new Float64Array(N);
const DX = new Float64Array(N);
const DY = new Float64Array(N);
const alive = new Uint8Array(N).fill(1);
const near = new Float64Array(N); // 1 when touching a solid this step
for (let i = 0; i < N; i++) {
  X[i] = px0[i];
  Y[i] = py0[i];
}

// kernels (2D)
const H2 = H * H;
const POLY6 = 4 / (Math.PI * H ** 8);
const SPIKY = 30 / (Math.PI * H ** 5);
const poly6 = (r2) => (r2 >= H2 ? 0 : POLY6 * (H2 - r2) ** 3);
let RHO0 = 0;
{
  // number density of a hex lattice at spacing D
  const rh = (D * Math.sqrt(3)) / 2;
  for (let j = -6; j <= 6; j++) {
    for (let i = -6; i <= 6; i++) {
      const x = i * D + (j & 1 ? D / 2 : 0);
      const y = j * rh;
      RHO0 += poly6(x * x + y * y);
    }
  }
}
const WQ = poly6((0.25 * H) ** 2);
const coFac = (r) => {
  // Akinci cohesion shape, normalised so that its peak (at H/2) is 1 and it is -1 at 0
  const k = 64 / H ** 6;
  if (r >= H) return 0;
  if (r * 2 > H) return (H - r) ** 3 * r ** 3 * k;
  return (2 * (H - r) ** 3 * r ** 3 - H ** 6 / 64) * k;
};

// neighbour grid
const CELL = H * 1.25;
const GRIDW = Math.ceil(420 / CELL);
const GRIDH = Math.ceil(340 / CELL);
const cellCount = new Int32Array(GRIDW * GRIDH + 1);
const cellOf = new Int32Array(N);
const order = new Int32Array(N);
const MAXN = 56;
const nbr = new Int32Array(N * MAXN);
const nbrN = new Int32Array(N);
const GRX = -20;
const GRY = -20;

function buildNeighbours() {
  cellCount.fill(0);
  for (let i = 0; i < N; i++) {
    if (!alive[i]) {
      cellOf[i] = -1;
      continue;
    }
    const cx = Math.max(0, Math.min(GRIDW - 1, Math.floor((X[i] - GRX) / CELL)));
    const cy = Math.max(0, Math.min(GRIDH - 1, Math.floor((Y[i] - GRY) / CELL)));
    cellOf[i] = cy * GRIDW + cx;
    cellCount[cellOf[i] + 1]++;
  }
  for (let c = 0; c < GRIDW * GRIDH; c++) cellCount[c + 1] += cellCount[c];
  const fill = cellCount.slice(0, GRIDW * GRIDH);
  for (let i = 0; i < N; i++) if (cellOf[i] >= 0) order[fill[cellOf[i]]++] = i;
  const rs = H * 1.2;
  const rs2 = rs * rs;
  for (let i = 0; i < N; i++) {
    nbrN[i] = 0;
    if (!alive[i]) continue;
    const cx = cellOf[i] % GRIDW;
    const cy = (cellOf[i] / GRIDW) | 0;
    let n = 0;
    for (let oy = -1; oy <= 1; oy++) {
      const yy = cy + oy;
      if (yy < 0 || yy >= GRIDH) continue;
      for (let ox = -1; ox <= 1; ox++) {
        const xx = cx + ox;
        if (xx < 0 || xx >= GRIDW) continue;
        const c = yy * GRIDW + xx;
        for (let k = cellCount[c]; k < cellCount[c + 1]; k++) {
          const j = order[k];
          if (j === i) continue;
          const dx = X[j] - X[i];
          const dy = Y[j] - Y[i];
          if (dx * dx + dy * dy < rs2 && n < MAXN) nbr[i * MAXN + n++] = j;
        }
      }
    }
    nbrN[i] = n;
  }
}

// solid query at global point; fills s = [dist, nx, ny] of the nearest solid (min distance)
const gs = [0, 0, 0];
const ss = [0, 0, 0];
let pose = { th: 0, slide: 0, w: 0, slideV: 0 };
let lastGlass = 0;
function solid(x, y, s) {
  lastGlass = 0;
  shelfSdf(x, y, ss);
  s[0] = ss[0];
  s[1] = ss[1];
  s[2] = ss[2];
  const c = Math.cos(pose.th);
  const sn = Math.sin(pose.th);
  const dx = x - PIV.x - pose.slide;
  const dy = y - PIV.y;
  const lx = PIV.x + dx * c + dy * sn;
  const ly = PIV.y - dx * sn + dy * c;
  if (lx > GX0 + 1 && lx < GX0 + 119 && ly > GY0 + 1 && ly < GY0 + 205) {
    glassSdf(lx, ly, gs);
    if (gs[0] < s[0]) {
      lastGlass = 1;
      s[0] = gs[0];
      s[1] = gs[1] * c - gs[2] * sn;
      s[2] = gs[1] * sn + gs[2] * c;
    }
  }
}

const hasLeft = new Uint8Array(N); // left the cavity through the mouth
let frozen = null;
let pourTime = -1;
let landTime = -1;
let deadCount = 0;

function step(time) {
  const dt = P.dt;
  const pin = 1 + (P.pinGain - 1) * Math.min(1, Math.max(0, (time - P.pinFrom) / 0.8));
  pose = frozen ?? motion(time);
  buildNeighbours();

  // forces: gravity, cohesion, adhesion
  const s = [0, 0, 0];
  for (let i = 0; i < N; i++) {
    if (!alive[i]) continue;
    let ax = 0;
    let ay = P.gravity;
    const n = nbrN[i];
    for (let k = 0; k < n; k++) {
      const j = nbr[i * MAXN + k];
      const dx = X[j] - X[i];
      const dy = Y[j] - Y[i];
      const r = Math.hypot(dx, dy);
      if (r < 1e-6 || r >= H) continue;
      const f = (P.cohesion * coFac(r)) / r;
      ax += f * dx;
      ay += f * dy;
    }
    solid(X[i], Y[i], s);
    near[i] = 0;
    if (s[0] < H) {
      // adhesion: attract to the solid, strongest at mid range
      const q = Math.max(0, s[0]) / H;
      const fa =
        P.adhesion * (lastGlass ? P.glassStick : 1) * (q > 0.4 ? 1 - (q - 0.4) / 0.6 : q / 0.4);
      ax -= s[1] * fa;
      ay -= s[2] * fa;
      if (s[0] < D * 0.9) near[i] = 1;
    }
    const drag = 1 - P.airDrag * dt;
    VX[i] = (VX[i] + ax * dt) * drag;
    VY[i] = (VY[i] + ay * dt) * drag;
    const sp = Math.hypot(VX[i], VY[i]);
    if (sp > P.maxSpeed) {
      VX[i] *= P.maxSpeed / sp;
      VY[i] *= P.maxSpeed / sp;
    }
    PX[i] = X[i] + VX[i] * dt;
    PY[i] = Y[i] + VY[i] * dt;
  }

  const tnow = time + dt;
  for (let it = 0; it < P.iterations; it++) {
    pose = frozen ?? motion(tnow);
    // densities
    for (let i = 0; i < N; i++) {
      if (!alive[i]) continue;
      let rho = poly6(0);
      const n = nbrN[i];
      for (let k = 0; k < n; k++) {
        const j = nbr[i * MAXN + k];
        const dx = PX[i] - PX[j];
        const dy = PY[i] - PY[j];
        rho += poly6(dx * dx + dy * dy);
      }
      RHO[i] = rho;
      const c = rho / RHO0 - 1;
      if (c <= 0) {
        LAM[i] = 0;
        continue;
      }
      let sumG = 0;
      let gx = 0;
      let gy = 0;
      for (let k = 0; k < n; k++) {
        const j = nbr[i * MAXN + k];
        const dx = PX[i] - PX[j];
        const dy = PY[i] - PY[j];
        const r = Math.hypot(dx, dy);
        if (r >= H || r < 1e-9) continue;
        const g = (SPIKY * (H - r) ** 2) / r / RHO0;
        const wx = g * dx;
        const wy = g * dy;
        gx += wx;
        gy += wy;
        sumG += wx * wx + wy * wy;
      }
      sumG += gx * gx + gy * gy;
      LAM[i] = -c / (sumG + P.epsilon);
    }
    for (let i = 0; i < N; i++) {
      if (!alive[i]) continue;
      let dx = 0;
      let dy = 0;
      const n = nbrN[i];
      for (let k = 0; k < n; k++) {
        const j = nbr[i * MAXN + k];
        const ex = PX[i] - PX[j];
        const ey = PY[i] - PY[j];
        const r = Math.hypot(ex, ey);
        if (r >= H || r < 1e-9) continue;
        const sc = -P.scorrK * (poly6(r * r) / WQ) ** 4;
        const g = (-(LAM[i] + LAM[j] + sc) * SPIKY * (H - r) ** 2) / r / RHO0;
        dx += g * ex;
        dy += g * ey;
      }
      DX[i] = dx;
      DY[i] = dy;
    }
    for (let i = 0; i < N; i++) {
      if (!alive[i]) continue;
      PX[i] += DX[i];
      PY[i] += DY[i];
      // solid contact
      solid(PX[i], PY[i], s);
      const pen = D * 0.5 - s[0];
      if (pen > 0) {
        PX[i] += s[1] * pen;
        PY[i] += s[2] * pen;
        near[i] = 1;
      }
    }
  }

  // velocities, viscosity, friction
  for (let i = 0; i < N; i++) {
    if (!alive[i]) continue;
    VX[i] = (PX[i] - X[i]) / dt;
    VY[i] = (PY[i] - Y[i]) / dt;
  }
  for (let i = 0; i < N; i++) {
    if (!alive[i]) continue;
    let ax = 0;
    let ay = 0;
    const n = nbrN[i];
    for (let k = 0; k < n; k++) {
      const j = nbr[i * MAXN + k];
      const dx = PX[i] - PX[j];
      const dy = PY[i] - PY[j];
      const w = poly6(dx * dx + dy * dy) / RHO0;
      ax += (VX[j] - VX[i]) * w;
      ay += (VY[j] - VY[i]) * w;
    }
    NVX[i] = VX[i] + P.viscosity * 8 * ax;
    NVY[i] = VY[i] + P.viscosity * 8 * ay;
  }
  const c = Math.cos(pose.th);
  const sn = Math.sin(pose.th);
  for (let i = 0; i < N; i++) {
    if (!alive[i]) continue;
    let vx = NVX[i];
    let vy = NVY[i];
    solid(PX[i], PY[i], s);
    if (s[0] < D * 0.95) {
      // wall velocity (only the glass moves)
      shelfSdf(PX[i], PY[i], ss);
      let wx = 0;
      let wy = 0;
      if (ss[0] > s[0] + 1e-6 || ss[0] > D) {
        const rx = PX[i] - PIV.x - pose.slide;
        const ry = PY[i] - PIV.y;
        wx = -pose.w * ry + pose.slideV;
        wy = pose.w * rx;
      }
      const rvx = vx - wx;
      const rvy = vy - wy;
      const vn = rvx * s[1] + rvy * s[2];
      const tx = rvx - vn * s[1];
      const ty = rvy - vn * s[2];
      const k = Math.min(1, P.wallFriction * pin * (lastGlass ? P.glassStick : 1) * dt * 2.0);
      vx -= tx * k;
      vy -= ty * k;
      if (vn < 0) {
        vx -= vn * s[1] * 0.9;
        vy -= vn * s[2] * 0.9;
      }
    }
    VX[i] = vx;
    VY[i] = vy;
    X[i] = PX[i];
    Y[i] = PY[i];

    // bookkeeping
    if (!hasLeft[i]) {
      const dx = X[i] - PIV.x - pose.slide;
      const dy = Y[i] - PIV.y;
      const ly = PIV.y - dx * sn + dy * c;
      const lx = PIV.x + dx * c + dy * sn;
      if (ly < 21.5 && lx > 12 && lx < 88) {
        hasLeft[i] = 1;
        if (pourTime < 0) pourTime = tnow;
      }
    }
    if (Y[i] > DRIP_Y && landTime < 0) landTime = tnow;
    if (Y[i] > LAND_Y || X[i] > 430) {
      alive[i] = 0;
      deadCount++;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Run and record
// Wine inside the bowl is covered by the plaster glass, so it is not stored at all.
function insideBowl(x, y, m) {
  const c = Math.cos(m.th);
  const s = Math.sin(m.th);
  const dx = x - PIV.x - m.slide;
  const dy = y - PIV.y;
  return inPoly(PIV.x + dx * c + dy * s, PIV.y - dx * s + dy * c);
}
const frames = Math.floor(DURATION * FPS) + 1;
const qx = new Uint16Array(frames * N);
const qy = new Uint16Array(frames * N);
const glassRec = [];
const stepsPerFrame = Math.round(1 / FPS / P.dt);

// settle the wine in the standing glass first
frozen = { th: 0.02, slide: 0, w: 0, slideV: 0 };
for (let k = 0; k < 90; k++) step(0);
frozen = null;
for (let i = 0; i < N; i++) {
  VX[i] = 0;
  VY[i] = 0;
  // anything that jumped out of the bowl while settling is dropped for good
  if (!inPoly(X[i], Y[i]) || Y[i] < 21) alive[i] = 0;
}

const quant = (v, o) => Math.max(0, Math.min(0xfffe, Math.round((v - o) * Q)));
const t0 = performance.now();
for (let f = 0; f < frames; f++) {
  const time = f / FPS;
  const m = motion(time);
  glassRec.push([m.th, m.slide]);
  for (let i = 0; i < N; i++) {
    if (alive[i] && !insideBowl(X[i], Y[i], m)) {
      qx[f * N + i] = quant(X[i], X0);
      qy[f * N + i] = quant(Y[i], Y0);
    } else {
      qx[f * N + i] = 0xffff;
      qy[f * N + i] = 0;
    }
  }
  for (let k = 0; k < stepsPerFrame; k++) step(time + k * P.dt);
}
console.log(
  `simulated ${frames} frames, ${N} particles in ${((performance.now() - t0) / 1000).toFixed(1)}s; poured ${pourTime.toFixed(2)}s, landed ${landTime.toFixed(2)}s, ${deadCount} retired`,
);

// ---------------------------------------------------------------------------------------------
// Encode
const resid = new Int16Array(frames * N * 2);
{
  let o = 0;
  for (let f = 0; f < frames; f++) {
    for (const plane of [qx, qy]) {
      for (let i = 0; i < N; i++) {
        const at = (g) => plane[g * N + i];
        const v = at(f);
        let pred = 0;
        if (f === 1) pred = at(0);
        else if (f === 2) pred = 2 * at(1) - at(0);
        else if (f >= 3) pred = 3 * at(f - 1) - 3 * at(f - 2) + at(f - 3);
        resid[o++] = ((v - pred) << 16) >> 16;
      }
    }
  }
}
const body = Buffer.alloc(resid.length * 2);
for (let i = 0; i < resid.length; i++) {
  body[i] = resid[i] & 0xff;
  body[resid.length + i] = (resid[i] >> 8) & 0xff;
}
const header = Buffer.from(
  JSON.stringify({
    n: N,
    frames,
    fps: FPS,
    q: Q,
    x0: X0,
    y0: Y0,
    d: D,
    glass: glassRec.map(([th, sl]) => [Math.round(th * 1e4) / 1e4, Math.round(sl * 100) / 100]),
    pour: Math.round(pourTime * 1e3) / 1e3,
    land: Math.round(landTime * 1e3) / 1e3,
  }),
);
const lenBuf = Buffer.alloc(4);
lenBuf.writeUInt32LE(header.length);
const raw = Buffer.concat([lenBuf, header, body]);
const gz = gzipSync(raw, { level: 9 });
mkdirSync(dirname(OUT), { recursive: true });
// A TypeScript module, so the recording ships inside the lazily loaded player chunk on any static host.
writeFileSync(
  OUT,
  `// Generated by tools/bake-spill.mjs (npm run bake:spill). Do not edit.\nexport const SPILL_RECORDING =\n  "${gz.toString("base64")}";\n`,
);
console.log(
  `wrote ${OUT}: raw ${(raw.length / 1024).toFixed(0)} KB, gzip ${(gz.length / 1024).toFixed(1)} KB`,
);

if (process.env.BAKE_DUMP) {
  const f32 = new Float32Array(frames * N * 2);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) {
      const dead = qx[f * N + i] === 0xffff;
      f32[(f * N + i) * 2] = dead ? -999 : qx[f * N + i] / Q + X0;
      f32[(f * N + i) * 2 + 1] = dead ? -999 : qy[f * N + i] / Q + Y0;
    }
  }
  writeFileSync(process.env.BAKE_DUMP, Buffer.from(f32.buffer));
  writeFileSync(
    `${process.env.BAKE_DUMP}.json`,
    JSON.stringify({ n: N, frames, glass: glassRec, d: D }),
  );
}
