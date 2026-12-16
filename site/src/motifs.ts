// Draws the Roman-household motifs (laurel, olive, lararium, flame, serpent, wreath)
// into a tall height-map canvas. White = raised, black = wall. The shader turns it into relief.

export const TEX_W = 1024;
export const SCENE_H = 720;
export const SCENES = 8;

type Pt = [number, number];
type Fn = (t: number) => Pt;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Layer {
  raised = new Path2D();
  lines = new Path2D(); // raised strokes
  grooves = new Path2D(); // carved strokes
  cuts = new Path2D(); // carved fills
  inner = new Path2D(); // raised fills on top of cuts
  fine = new Path2D(); // shallow carved strokes (scales)
}

function leaf(
  p: Path2D,
  g: Path2D | null,
  x: number,
  y: number,
  ang: number,
  len: number,
  wid: number,
) {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const pt = (u: number, v: number): Pt => [x + u * c - v * s, y + u * s + v * c];
  p.moveTo(...pt(0, 0));
  p.bezierCurveTo(...pt(len * 0.2, -wid), ...pt(len * 0.7, -wid * 0.9), ...pt(len, 0));
  p.bezierCurveTo(...pt(len * 0.7, wid * 0.9), ...pt(len * 0.2, wid), ...pt(0, 0));
  p.closePath();
  if (g) {
    g.moveTo(...pt(len * 0.06, 0));
    g.lineTo(...pt(len * 0.88, 0));
  }
}

function branch(
  L: Layer,
  pos: Fn,
  count: number,
  len: number,
  wid: number,
  seed: number,
  opts: { spread?: number; veins?: boolean; olives?: boolean; taper?: number } = {},
) {
  const r = rng(seed);
  const spread = opts.spread ?? 0.75;
  const taper = opts.taper ?? 0.55;
  // stem
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const [x, y] = pos(i / steps);
    if (i === 0) L.lines.moveTo(x, y);
    else L.lines.lineTo(x, y);
  }
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const [x, y] = pos(t);
    const [x2, y2] = pos(Math.min(1, t + 0.01));
    const [x1, y1] = pos(Math.max(0, t - 0.01));
    const tan = Math.atan2(y2 - y1, x2 - x1);
    const k = 1 - taper * t;
    const l = len * k * (0.9 + r() * 0.2);
    const w = wid * k * (0.9 + r() * 0.2);
    leaf(
      L.raised,
      opts.veins === false ? null : L.grooves,
      x,
      y,
      tan - spread + (r() - 0.5) * 0.2,
      l,
      w,
    );
    leaf(
      L.raised,
      opts.veins === false ? null : L.grooves,
      x,
      y,
      tan + spread + (r() - 0.5) * 0.2,
      l,
      w,
    );
    if (opts.olives && i % 3 === 1) {
      const a = tan + (i % 2 ? 1.3 : -1.3);
      const ox = x + Math.cos(a) * len * 0.5;
      const oy = y + Math.sin(a) * len * 0.5;
      L.raised.moveTo(ox + wid * 0.55, oy);
      L.raised.ellipse(ox, oy, wid * 0.55, wid * 0.75, a, 0, Math.PI * 2);
    }
  }
  const [tx, ty] = pos(1);
  const [px, py] = pos(0.985);
  leaf(L.raised, L.grooves, tx, ty, Math.atan2(ty - py, tx - px), len * 0.5, wid * 0.55);
}

const quad =
  (a: Pt, b: Pt, c: Pt): Fn =>
  (t) => {
    const u = 1 - t;
    return [
      u * u * a[0] + 2 * u * t * b[0] + t * t * c[0],
      u * u * a[1] + 2 * u * t * b[1] + t * t * c[1],
    ];
  };

const arc =
  (cx: number, cy: number, r: number, a0: number, a1: number): Fn =>
  (t) => {
    const a = a0 + (a1 - a0) * t;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  };

function flame(L: Layer, cx: number, cy: number, h: number, w: number, lean = 0.15) {
  const p = L.inner;
  p.moveTo(cx + lean * h, cy - h);
  p.bezierCurveTo(
    cx + w * 0.35,
    cy - h * 0.62,
    cx + w * 1.05,
    cy - h * 0.3,
    cx + w * 0.75,
    cy + h * 0.1,
  );
  p.bezierCurveTo(cx + w * 0.55, cy + h * 0.38, cx + w * 0.15, cy + h * 0.45, cx, cy + h * 0.45);
  p.bezierCurveTo(
    cx - w * 0.5,
    cy + h * 0.45,
    cx - w * 0.95,
    cy + h * 0.2,
    cx - w * 0.8,
    cy - h * 0.1,
  );
  p.bezierCurveTo(cx - w * 0.7, cy - h * 0.35, cx - w * 0.15, cy - h * 0.45, cx + lean * h, cy - h);
  p.closePath();
  // inner tongue, carved
  const g = L.grooves;
  g.moveTo(cx + lean * h * 0.4, cy - h * 0.3);
  g.bezierCurveTo(cx + w * 0.35, cy - h * 0.05, cx + w * 0.35, cy + h * 0.25, cx, cy + h * 0.3);
  g.bezierCurveTo(
    cx - w * 0.35,
    cy + h * 0.25,
    cx - w * 0.3,
    cy,
    cx + lean * h * 0.4,
    cy - h * 0.3,
  );
}

function bowl(L: Layer, cx: number, cy: number, w: number) {
  const p = L.raised;
  p.moveTo(cx - w, cy);
  p.bezierCurveTo(cx - w * 0.95, cy + w * 0.6, cx - w * 0.4, cy + w * 0.8, cx, cy + w * 0.8);
  p.bezierCurveTo(cx + w * 0.4, cy + w * 0.8, cx + w * 0.95, cy + w * 0.6, cx + w, cy);
  p.closePath();
  p.rect(cx - w * 0.14, cy + w * 0.75, w * 0.28, w * 0.5);
  p.rect(cx - w * 0.55, cy + w * 1.2, w * 1.1, w * 0.16);
  L.grooves.moveTo(cx - w * 0.9, cy + w * 0.18);
  L.grooves.lineTo(cx + w * 0.9, cy + w * 0.18);
}

function lararium(L: Layer, cx: number, bottom: number, w: number, h: number) {
  const left = cx - w / 2;
  const colW = w * 0.15;
  const pedH = h * 0.2;
  const entH = h * 0.07;
  const baseH = h * 0.06;
  const colTop = bottom - h + pedH + entH;
  const colBottom = bottom - baseH;
  // plinth, columns, entablature, pediment
  L.raised.rect(left - w * 0.04, bottom - baseH, w * 1.08, baseH);
  L.raised.rect(left, colTop, w, colBottom - colTop);
  L.raised.rect(left - w * 0.05, bottom - h + pedH, w * 1.1, entH);
  L.raised.moveTo(left - w * 0.07, bottom - h + pedH);
  L.raised.lineTo(cx, bottom - h);
  L.raised.lineTo(left + w + w * 0.07, bottom - h + pedH);
  L.raised.closePath();
  // niche
  const nx = left + colW;
  const nw = w - colW * 2;
  const ntop = colTop + h * 0.07;
  L.cuts.moveTo(nx, colBottom - h * 0.01);
  L.cuts.lineTo(nx, ntop + nw / 2);
  L.cuts.arc(cx, ntop + nw / 2, nw / 2, Math.PI, 0);
  L.cuts.lineTo(nx + nw, colBottom - h * 0.01);
  L.cuts.closePath();
  // flute grooves on columns
  for (const colX of [left, left + w - colW]) {
    for (let i = 1; i <= 3; i++) {
      const gx = colX + (colW * i) / 4;
      L.grooves.moveTo(gx, colTop + h * 0.04);
      L.grooves.lineTo(gx, colBottom - h * 0.03);
    }
  }
  // pediment inner line
  L.grooves.moveTo(left + w * 0.06, bottom - h + pedH - h * 0.015);
  L.grooves.lineTo(cx, bottom - h + h * 0.04);
  L.grooves.lineTo(left + w * 0.94, bottom - h + pedH - h * 0.015);
  // shelf + bowl + flame inside
  const shelfY = colBottom - h * 0.1;
  L.inner.rect(nx, shelfY, nw, h * 0.1);
  flame(L, cx, shelfY - nw * 0.38, nw * 0.34, nw * 0.2);
  L.inner.moveTo(cx - nw * 0.2, shelfY);
  L.inner.lineTo(cx - nw * 0.12, shelfY - nw * 0.1);
  L.inner.lineTo(cx + nw * 0.12, shelfY - nw * 0.1);
  L.inner.lineTo(cx + nw * 0.2, shelfY);
  L.inner.closePath();
}

// A lararium serpent: tapered body along a smooth spine, scales, crested head.
function serpent(L: Layer, spine: Pt[], r0: number) {
  // Catmull-Rom through the spine, then resample by arc length.
  const dense: Pt[] = [];
  for (let i = 0; i < spine.length - 1; i++) {
    const p0 = spine[Math.max(0, i - 1)];
    const p1 = spine[i];
    const p2 = spine[i + 1];
    const p3 = spine[Math.min(spine.length - 1, i + 2)];
    for (let k = 0; k < 24; k++) {
      const t = k / 24;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 *
        (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      dense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  dense.push(spine[spine.length - 1]);
  const acc = [0];
  for (let i = 1; i < dense.length; i++) {
    acc.push(acc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  }
  const total = acc[acc.length - 1];
  const at = (s: number) => {
    let i = 1;
    while (i < acc.length - 1 && acc[i] < s) i++;
    const k = (s - acc[i - 1]) / (acc[i] - acc[i - 1] || 1);
    const a = dense[i - 1];
    const b = dense[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return {
      p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] as Pt,
      n: [-(b[1] - a[1]) / len, (b[0] - a[0]) / len] as Pt,
      d: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as Pt,
    };
  };
  // Thickness: needle tail, full through the middle, a slight neck before the head.
  const width = (t: number) => {
    const tail = Math.min(1, t / 0.42) ** 0.75;
    const neck = 1 - 0.22 * Math.exp(-(((t - 0.95) / 0.04) ** 2));
    return r0 * (0.06 + 0.94 * tail) * neck;
  };
  const N = 220;
  const ribbon = (path: Path2D, scale: number, forward: boolean) => {
    const left: Pt[] = [];
    const right: Pt[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const { p, n } = at(t * total);
      const r = width(t) * scale;
      left.push([p[0] + n[0] * r, p[1] + n[1] * r]);
      right.push([p[0] - n[0] * r, p[1] - n[1] * r]);
    }
    const [a, b] = forward ? [left, right] : [right, left];
    path.moveTo(...a[0]);
    for (const q of a) path.lineTo(...q);
    for (const q of b.reverse()) path.lineTo(...q);
    path.closePath();
  };
  // Winding of the body must match the head's, or the overlap cancels into holes.
  const endNormal = at(total).n;
  const upIsLeft = endNormal[1] < 0;
  ribbon(L.raised, 1, upIsLeft);
  ribbon(L.inner, 0.42, true); // rounded back

  // Scales: staggered rows of small arcs opening toward the tail, shallow.
  const step = r0 * 0.5;
  let row = 0;
  for (let s = total * 0.06; s < total * 0.94; s += step, row++) {
    const { p, n, d } = at(s);
    const r = width(s / total);
    const across = row % 2 ? [-0.5, 0, 0.5] : [-0.25, 0.25];
    const sr = r * 0.26;
    for (const v of across) {
      const cx = p[0] + n[0] * v * r;
      const cy = p[1] + n[1] * v * r;
      const a = Math.atan2(d[1], d[0]);
      L.fine.moveTo(cx + Math.cos(a - 1.3) * sr, cy + Math.sin(a - 1.3) * sr);
      L.fine.arc(cx, cy, sr, a - 1.3, a + 1.3);
    }
  }

  // Head, in profile along the last direction; "up" is the side facing the top of the page.
  const end = at(total);
  const [dx, dy] = end.d;
  let [ux, uy] = end.n;
  if (uy > 0) {
    ux = -ux;
    uy = -uy;
  }
  const [hx, hy] = end.p;
  const hs = r0 * 1.12;
  const h = (u: number, v: number): Pt => [
    hx + dx * u * hs + ux * v * hs,
    hy + dy * u * hs + uy * v * hs,
  ];
  const nr = (width(1) / hs) * 1.1;
  const head = L.raised;
  head.moveTo(...h(-0.9, nr));
  head.bezierCurveTo(...h(0.3, 1.2), ...h(1.6, 1.0), ...h(2.35, 0.25));
  head.bezierCurveTo(...h(2.55, 0.05), ...h(2.5, -0.35), ...h(2.2, -0.45));
  head.bezierCurveTo(...h(1.5, -0.8), ...h(0.3, -1.0), ...h(-0.9, -nr));
  head.closePath();
  // low crest along the crown
  L.raised.moveTo(...h(0.5, 0.95));
  L.raised.bezierCurveTo(...h(0.7, 1.25), ...h(1.1, 1.25), ...h(1.3, 0.9));
  L.raised.closePath();
  // mouth and eye
  L.grooves.moveTo(...h(2.45, -0.1));
  L.grooves.bezierCurveTo(...h(1.9, -0.2), ...h(1.3, -0.25), ...h(1.0, -0.15));
  const [ex, ey] = h(1.55, 0.35);
  L.grooves.moveTo(ex + hs * 0.2, ey);
  L.grooves.arc(ex, ey, hs * 0.2, 0, Math.PI * 2);
  L.inner.moveTo(ex + hs * 0.09, ey);
  L.inner.arc(ex, ey, hs * 0.09, 0, Math.PI * 2);
}

function wreath(L: Layer, cx: number, cy: number, R: number, leafLen: number, seed: number) {
  branch(
    L,
    arc(cx, cy, R, Math.PI * 0.5 + 0.15, Math.PI * 1.5 - 0.1),
    15,
    leafLen,
    leafLen * 0.34,
    seed,
    { spread: 0.7, taper: 0.3 },
  );
  branch(
    L,
    arc(cx, cy, R, Math.PI * 0.5 - 0.15, -Math.PI * 0.5 + 0.1),
    15,
    leafLen,
    leafLen * 0.34,
    seed + 7,
    { spread: 0.7, taper: 0.3 },
  );
  // ribbon knot at the bottom
  const by = cy + R;
  L.raised.moveTo(cx, by);
  L.raised.bezierCurveTo(
    cx - leafLen * 0.9,
    by - leafLen * 0.3,
    cx - leafLen * 1.1,
    by + leafLen * 0.7,
    cx - leafLen * 0.3,
    by + leafLen * 0.4,
  );
  L.raised.lineTo(cx, by);
  L.raised.bezierCurveTo(
    cx + leafLen * 0.9,
    by - leafLen * 0.3,
    cx + leafLen * 1.1,
    by + leafLen * 0.7,
    cx + leafLen * 0.3,
    by + leafLen * 0.4,
  );
  L.raised.lineTo(cx, by);
  L.raised.arc(cx, by, leafLen * 0.14, 0, Math.PI * 2);
}

function sc(k: number) {
  return (k + 0.5) * SCENE_H;
}

function buildScenes(): Layer[] {
  const layers: Layer[] = [];
  const mk = () => {
    const L = new Layer();
    layers.push(L);
    return L;
  };

  // 0. Hero: laurel branch from top-left, lararium with a flame at the right, olive sprig below
  {
    const L = mk();
    const y = sc(0);
    branch(L, quad([-60, y - 330], [330, y - 380], [640, y - 190]), 13, 118, 38, 11, {
      olives: false,
    });
    branch(L, quad([1090, y + 270], [900, y + 330], [690, y + 250]), 10, 70, 15, 5, {
      spread: 0.55,
      olives: true,
      taper: 0.4,
    });
    lararium(L, 820, y + 130, 230, 380);
  }
  // 1. Manifesto: a long olive branch drops down the right, a small flame lower left
  {
    const L = mk();
    const y = sc(1);
    branch(L, quad([980, y - 380], [700, y - 120], [900, y + 340]), 18, 76, 17, 22, {
      spread: 0.6,
      olives: true,
      taper: 0.35,
    });
    L.inner.moveTo(0, 0);
    flame(L, 150, y + 230, 100, 54);
    bowl(L, 150, y + 255, 70);
  }
  // 2. The name: serpent at the left, small laurel at the lower right
  {
    const L = mk();
    const y = sc(2);
    serpent(
      L,
      [
        [335, y + 278],
        [258, y + 240],
        [168, y + 188],
        [124, y + 120],
        [156, y + 54],
        [252, y + 10],
        [334, y - 44],
        [338, y - 108],
        [276, y - 152],
        [202, y - 168],
        [160, y - 192],
        [168, y - 222],
        [206, y - 240],
        [250, y - 252],
      ],
      29,
    );
    branch(L, quad([1090, y + 310], [900, y + 250], [740, y + 90]), 9, 78, 24, 31, {});
  }
  // 3. Machine: laurel sweeps in from the left-top, olive along the bottom
  {
    const L = mk();
    const y = sc(3);
    branch(L, quad([-60, y - 300], [200, y - 380], [470, y - 300]), 11, 90, 30, 41, {});
    branch(L, quad([-40, y + 330], [260, y + 300], [520, y + 340]), 11, 62, 15, 47, {
      spread: 0.55,
      olives: true,
      taper: 0.3,
    });
  }
  // 4. Features I: wreath, big, partially off-canvas to the left
  {
    const L = mk();
    const y = sc(4);
    wreath(L, 70, y, 250, 96, 51);
    branch(L, quad([1080, y - 340], [880, y - 330], [770, y - 210]), 8, 66, 20, 53, {});
  }
  // 5. Features II: lararium at the right edge, olive at left
  {
    const L = mk();
    const y = sc(5);
    lararium(L, 930, y + 280, 180, 320);
    branch(L, quad([-50, y + 300], [140, y + 150], [90, y - 120]), 12, 62, 15, 61, {
      spread: 0.6,
      olives: true,
      taper: 0.35,
    });
  }
  // 6. Private: a big hearth flame + bowl on the right, laurel at the top left
  {
    const L = mk();
    const y = sc(6);
    flame(L, 900, y - 250, 100, 54);
    bowl(L, 900, y - 215, 74);
    branch(L, quad([-60, y - 330], [150, y - 360], [330, y - 270]), 8, 88, 28, 71, {});
  }
  // 7. Footer: a wreath and two laurel branches
  {
    const L = mk();
    const y = sc(7);
    wreath(L, 512, y - 160, 150, 62, 81);
    branch(L, quad([-50, y + 330], [220, y + 270], [360, y + 150]), 10, 74, 22, 83, {});
    branch(L, quad([1070, y + 330], [800, y + 270], [660, y + 150]), 10, 74, 22, 87, {});
  }
  return layers;
}

function pass(
  ctx: CanvasRenderingContext2D,
  path: Path2D,
  mode: "fill" | "stroke",
  color: string,
  blur: number,
  alpha: number,
  lw = 1,
) {
  const OFF = 6000;
  ctx.save();
  ctx.translate(-OFF, 0);
  ctx.shadowOffsetX = OFF;
  ctx.shadowOffsetY = 0;
  ctx.shadowBlur = blur;
  ctx.shadowColor = color.replace("A", String(alpha));
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  ctx.lineWidth = lw;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (mode === "fill") ctx.fill(path);
  else ctx.stroke(path);
  ctx.restore();
}

const WHITE = "rgba(255,255,255,A)";
const BLACK = "rgba(0,0,0,A)";

export function drawHeightMap(canvas: HTMLCanvasElement, scale = 1) {
  const W = Math.round(TEX_W * scale);
  const H = Math.round(SCENE_H * SCENES * scale);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  ctx.scale(scale, scale);

  for (const L of buildScenes()) {
    // raised body: soft dome profile from layered blurs
    for (const [b, a] of [
      [30, 0.38],
      [14, 0.42],
      [6, 0.5],
      [2, 0.55],
    ] as const) {
      pass(ctx, L.raised, "fill", WHITE, b, a);
      pass(ctx, L.lines, "stroke", WHITE, b, a, 5);
    }
    // carved niche
    for (const [b, a] of [
      [10, 0.5],
      [3, 0.9],
    ] as const) {
      pass(ctx, L.cuts, "fill", BLACK, b, a);
    }
    // things set inside the niche
    for (const [b, a] of [
      [14, 0.5],
      [5, 0.6],
      [1.5, 0.7],
    ] as const) {
      pass(ctx, L.inner, "fill", WHITE, b, a);
    }
    // veins and flutes carved into the raised forms
    pass(ctx, L.grooves, "stroke", BLACK, 2, 0.55, 2.2);
    pass(ctx, L.grooves, "stroke", BLACK, 0.6, 0.5, 1.2);
    pass(ctx, L.fine, "stroke", BLACK, 1, 0.3, 1.4);
  }
}
