/*
 * The hero glass as a small physics toy. Units are the glass SVG's own (100 x 200 box).
 *
 * The glass is a rigid body pivoting on the front edge of its foot. Wine is only a volume
 * counter: nothing red is drawn until it leaves the lip as droplets. Droplets, the puddle
 * and the edge drip are drawn inside one SVG group with a gooey filter, so they merge into
 * a single liquid. When everything has settled the simulation stops and the puddle is
 * frozen into a static path.
 */

const SVGNS = "http://www.w3.org/2000/svg";

const PIV = { x: 86, y: 198 };
const LIP = { x: 82, y: 23 };
const COM = { x: -36, y: -138 };
const LEDGE_Y = 197.8;
const EDGE_X = 334;
const FALL_END_Y = 286;
const THREAD_TOP = 204;
const THREAD_BOTTOM = 274;
const SLIDE_MAX = 7;

const GRAVITY = 2600;
const TORQUE = 10;
const NUDGE = 1.35;
const RESTITUTION = 0.3;
const MAX_DROPS = 400;
const DROP_AREA = 45;
const BLOB_SCALE = 1.45;
const FLOW_MAX = 7000;

const GRID_X0 = 236;
const GRID_DX = 2;
const GRID_N = 50;
const HOLD = 3.4;
const SPREAD = 700;
const EDGE_RELAX = 30;
const LAND_FRACTION = 0.8;
const BEAD_MAX = 60;

type Pt = [number, number];

function sampleBezier(p0: Pt, p1: Pt, p2: Pt, p3: Pt, n: number, out: Pt[]) {
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const m = 1 - t;
    out.push([
      m * m * m * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * p3[0],
      m * m * m * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
}

// Inner outline of the bowl, used to turn a fill level into a volume.
const BOWL: Pt[] = [[19, 24]];
sampleBezier([19, 24], [19, 64], [33, 95], [50, 97], 12, BOWL);
sampleBezier([50, 97], [67, 95], [81, 64], [81, 24], 12, BOWL);

const scratch = new Float64Array(128);

/** Area of the bowl on the low side of the plane ux*x + uy*y = h. */
function areaBelow(ux: number, uy: number, h: number) {
  let n = 0;
  const len = BOWL.length;
  for (let i = 0; i < len; i++) {
    const a = BOWL[i];
    const b = BOWL[(i + 1) % len];
    const da = ux * a[0] + uy * a[1] - h;
    const db = ux * b[0] + uy * b[1] - h;
    if (da <= 0) {
      scratch[n++] = a[0];
      scratch[n++] = a[1];
    }
    if (da <= 0 !== db <= 0) {
      const k = da / (da - db);
      scratch[n++] = a[0] + (b[0] - a[0]) * k;
      scratch[n++] = a[1] + (b[1] - a[1]) * k;
    }
  }
  let area = 0;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    area += scratch[i] * scratch[j + 1] - scratch[j] * scratch[i + 1];
  }
  return Math.abs(area) / 2;
}

// Fill line of the wine hidden in the bowl: y = 23 when upright.
const START_VOLUME = areaBelow(0, -1, -23);

type Drop = {
  el: SVGEllipseElement;
  live: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  area: number;
  edge: boolean;
};

function puddlePath(h: Float64Array, minH: number) {
  const pts: Pt[] = [];
  for (let i = 0; i < GRID_N; i++) {
    if (h[i] > minH) pts.push([GRID_X0 + i * GRID_DX, LEDGE_Y - Math.min(h[i], HOLD * 1.6)]);
  }
  if (pts.length < 2) return "";
  // Smooth the top into a soft curve with rounded, tapering ends instead of a boxy outline.
  const base = LEDGE_Y + 0.4;
  const first = pts[0];
  const last = pts[pts.length - 1];
  let d = `M${(first[0] - 1.5).toFixed(1)} ${base.toFixed(1)}`;
  d += ` Q${(first[0] - 1).toFixed(1)} ${(first[1] + 0.3).toFixed(1)} ${first[0].toFixed(1)} ${first[1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  d += ` L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
  d += ` Q${(last[0] + 1).toFixed(1)} ${(last[1] + 0.3).toFixed(1)} ${(last[0] + 1.5).toFixed(1)} ${base.toFixed(1)}Z`;
  return d;
}

export type GlassSim = {
  play: (
    hooks: { onPour: () => void; onLand: () => void; onDone?: () => void },
    opts?: { rate?: number },
  ) => void;
  showFinal: () => void;
};

export function createGlassSim(root: HTMLElement): GlassSim {
  const body = root.querySelector<HTMLElement>(".hg-glass");
  const goo = root.querySelector<SVGGElement>(".hg-goo");
  const pool = root.querySelector<SVGPathElement>(".hg-pool");
  const threadParts = Array.from(
    root.querySelectorAll<SVGPathElement>(".hg-drip-edge, .hg-drip-core"),
  );
  const bead = root.querySelector<SVGCircleElement>(".hg-bead");
  if (!body || !goo || !pool || !threadParts.length || !bead) {
    return { play: () => {}, showFinal: () => root.classList.add("is-fallen") };
  }

  const showFinal = () => {
    root.classList.add("is-fallen");
  };

  const play = (
    hooks: { onPour: () => void; onLand: () => void; onDone?: () => void },
    opts?: { rate?: number },
  ) => {
    const rate = opts?.rate ?? 1;
    const unit = body.offsetWidth / 100;
    root.classList.add("is-playing");

    const puddleEl = document.createElementNS(SVGNS, "path");
    const beadEl = document.createElementNS(SVGNS, "ellipse");
    goo.append(puddleEl, beadEl);
    const drops: Drop[] = [];
    for (let i = 0; i < MAX_DROPS; i++) {
      const el = document.createElementNS(SVGNS, "ellipse");
      el.setAttribute("rx", "0");
      el.setAttribute("ry", "0");
      goo.appendChild(el);
      drops.push({ el, live: false, x: 0, y: 0, vx: 0, vy: 0, area: 0, edge: false });
    }

    // Where a drop falling off the ledge runs, so it follows the drawn runlet.
    const probe = threadParts[0];
    const total = probe.getTotalLength();
    const threadX: number[] = [];
    for (let i = 0; i <= 28; i++) threadX.push(probe.getPointAtLength((i / 28) * total).x);
    const xAt = (y: number) => {
      const k = Math.min(1, Math.max(0, (y - THREAD_TOP) / (THREAD_BOTTOM - THREAD_TOP))) * 28;
      const i = Math.min(27, Math.floor(k));
      return threadX[i] + (threadX[i + 1] - threadX[i]) * (k - i);
    };

    let started = 0;
    let th = 0.02;
    let w = NUDGE;
    let slide = 0;
    let slideV = 0;
    let rested = false;
    let impacted = false;
    let volume = START_VOLUME;
    let emitAcc = 0;
    let poured = false;
    let landed = false;
    let reach = 0;
    let calm = 0;
    let beadMass = 0;
    const h = new Float64Array(GRID_N);
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };

    const spawn = (x: number, y: number, vx: number, vy: number, area: number, edge: boolean) => {
      const d = drops.find((q) => !q.live);
      if (!d) return;
      d.live = true;
      d.x = x;
      d.y = y;
      d.vx = vx;
      d.vy = vy;
      d.area = area;
      d.edge = edge;
    };

    const deposit = (x: number, area: number) => {
      const c = (x - GRID_X0) / GRID_DX;
      let sum = 0;
      const wts: number[] = [];
      for (let i = 0; i < GRID_N; i++) {
        const g = Math.exp(-((i - c) * (i - c)) / 5);
        wts.push(g);
        sum += g;
      }
      for (let i = 0; i < GRID_N; i++) h[i] += (area * wts[i]) / sum / GRID_DX;
    };

    const stepPuddle = (dt: number) => {
      let maxD = 0;
      for (let i = 0; i < GRID_N - 1; i++) {
        const m = Math.max(h[i], h[i + 1]) - HOLD;
        if (m > maxD) maxD = m;
      }
      const sub = Math.max(1, Math.ceil((dt * SPREAD * maxD * 2) / (GRID_DX * GRID_DX) / 0.8));
      const ds = dt / sub;
      for (let s = 0; s < sub; s++) {
        for (let i = 0; i < GRID_N - 1; i++) {
          const m = Math.max(h[i], h[i + 1]) - HOLD;
          if (m <= 0) continue;
          const f = (-SPREAD * m * (h[i + 1] - h[i])) / GRID_DX;
          const dh = (f * ds) / GRID_DX;
          h[i] -= dh;
          h[i + 1] += dh;
        }
        const last = h[GRID_N - 1];
        if (last > HOLD * 0.9) {
          const out = (last - HOLD * 0.9) * EDGE_RELAX * ds;
          h[GRID_N - 1] -= out;
          beadMass += out * GRID_DX;
        }
      }
    };

    const finish = () => {
      for (const p of threadParts) p.style.strokeDashoffset = "0";
      root.classList.remove("is-playing");
      body.style.transform = "";
      root.classList.add("is-fallen");
      goo.replaceChildren();
      if (!landed) hooks.onLand();
      if (!poured) hooks.onPour();
      hooks.onDone?.();
    };

    const render = () => {
      body.style.transform = `translate(${(slide * unit).toFixed(2)}px, 0) rotate(${th.toFixed(4)}rad)`;
      puddleEl.setAttribute("d", puddlePath(h, 0.5));
      if (beadMass > 1) {
        const r = Math.sqrt(beadMass / Math.PI) * 0.9;
        const stretch =
          1 + 0.6 * Math.min(1, Math.max(0, (beadMass - BEAD_MAX * 0.6) / (BEAD_MAX * 0.4)));
        beadEl.setAttribute("rx", (r / Math.sqrt(stretch)).toFixed(2));
        beadEl.setAttribute("ry", (r * Math.sqrt(stretch)).toFixed(2));
        beadEl.setAttribute("cx", String(xAt(THREAD_TOP)));
        beadEl.setAttribute(
          "cy",
          (204 + Math.min(6, beadMass * 0.06) + r * (stretch - 1)).toFixed(2),
        );
      } else {
        beadEl.setAttribute("rx", "0");
        beadEl.setAttribute("ry", "0");
      }
      for (const d of drops) {
        if (!d.live) continue;
        const r = Math.sqrt(d.area / Math.PI) * (d.edge ? 1 : BLOB_SCALE);
        const stretch = Math.min(1.7, 1 + Math.max(0, d.vy) / 900);
        d.el.setAttribute("cx", d.x.toFixed(2));
        d.el.setAttribute("cy", d.y.toFixed(2));
        d.el.setAttribute("rx", (r / stretch).toFixed(2));
        d.el.setAttribute("ry", (r * stretch).toFixed(2));
      }
    };

    const step = (dt: number) => {
      // Rigid body about the foot edge.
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

      // Rim lip in page space, and its velocity.
      const c = Math.cos(th);
      const s = Math.sin(th);
      const rx = (LIP.x - PIV.x) * c - (LIP.y - PIV.y) * s;
      const ry = (LIP.x - PIV.x) * s + (LIP.y - PIV.y) * c;
      const lipX = PIV.x + rx + slide;
      const lipY = PIV.y + ry;
      const lipVx = -w * ry + slideV;
      const lipVy = w * rx;

      // Hidden wine leaves once the surface through the lip is above the bowl's contents.
      if (volume > 0.5) {
        const ux = -s;
        const uy = -c;
        const capacity = areaBelow(ux, uy, ux * LIP.x + uy * LIP.y);
        const excess = volume - capacity;
        if (excess > 0) {
          const out = Math.min(volume, excess * (1 - Math.exp(-dt / 0.06)), FLOW_MAX * dt);
          volume -= out;
          emitAcc += out;
        }
      }
      while (emitAcc >= DROP_AREA) {
        emitAcc -= DROP_AREA;
        const k = rnd() * dt;
        const a = DROP_AREA * (0.85 + rnd() * 0.3);
        spawn(
          lipX + (rnd() - 0.5) * 2.5 - (lipVx + 60) * k,
          lipY + (rnd() - 0.5) * 2.5 - lipVy * k,
          lipVx + 45 + rnd() * 70,
          lipVy + rnd() * 30,
          a,
          false,
        );
      }

      for (const d of drops) {
        if (!d.live) continue;
        d.vy += GRAVITY * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        const r = Math.sqrt(d.area / Math.PI);
        if (d.edge) {
          d.x = xAt(d.y);
          if (d.y > reach) reach = d.y;
        } else if (
          d.y + r >= LEDGE_Y &&
          d.y < LEDGE_Y + 3 &&
          d.x > GRID_X0 - 30 &&
          d.x < EDGE_X - 1
        ) {
          if (!poured) {
            poured = true;
            hooks.onPour();
          }
          deposit(Math.min(EDGE_X - 4, Math.max(GRID_X0 + 2, d.x)), d.area * LAND_FRACTION);
          d.live = false;
          d.el.setAttribute("rx", "0");
          d.el.setAttribute("ry", "0");
          continue;
        }
        if (d.y > FALL_END_Y) {
          if (d.edge && !landed) {
            landed = true;
            hooks.onLand();
          }
          d.live = false;
          d.el.setAttribute("rx", "0");
          d.el.setAttribute("ry", "0");
        }
      }

      stepPuddle(dt);
      if (beadMass >= BEAD_MAX) {
        const a = beadMass * 0.8;
        beadMass -= a;
        spawn(xAt(THREAD_TOP), 210, 0, 30, a, true);
      }
      const threadPos = Math.min(
        1,
        Math.max(0, (reach - THREAD_TOP) / (THREAD_BOTTOM - THREAD_TOP)),
      );
      for (const p of threadParts) p.style.strokeDashoffset = String(1 - threadPos);
      if (reach > 0) root.classList.add("has-thread");

      const busy =
        !rested ||
        volume > 1 ||
        emitAcc > DROP_AREA ||
        drops.some((q) => q.live) ||
        !landed ||
        beadMass > BEAD_MAX * 0.5 ||
        h[GRID_N - 1] > HOLD * 1.15;
      calm = busy ? 0 : calm + dt;
    };

    let last = 0;
    let acc = 0;
    const FIXED = 1 / 120;
    const frame = (now: number) => {
      if (!last) {
        last = now;
        started = now;
      }
      // Clamp so a throttled or hidden tab resumes where it left off instead of jumping.
      acc += Math.min(0.05, (now - last) / 1000) * rate;
      last = now;
      while (acc >= FIXED) {
        step(FIXED);
        acc -= FIXED;
      }
      render();
      if (calm > 0.35 || (now - started) / 1000 > 9 / rate) {
        finish();
        return;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };

  return { play, showFinal };
}
