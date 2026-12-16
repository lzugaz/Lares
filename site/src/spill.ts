/* The wine glass in the hero tips on the first scroll and leaves stains down the page. */

import type { ScrollHold } from "./scrollHold";
import type { GlassSim } from "./spillGlass";
import { createGlassSim } from "./spillGlass";

const SVG = "http://www.w3.org/2000/svg";
const WINE = "#a8233d";
const WINE_DARK = "#5e1020";

function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;
const between = (r: Rng, a: number, b: number) => a + (b - a) * r();

/** Closed smooth path through points (Catmull-Rom converted to cubic beziers). */
function smooth(pts: [number, number][]) {
  const n = pts.length;
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return `${d}Z`;
}

/** A ragged blob: a few low harmonics plus jitter, with the odd splash arm. */
function blob(r: Rng, radius: number, n = 26, arms = 2) {
  const h = [2, 3, 5].map((k) => ({ k, a: between(r, 0.04, 0.17) / (k / 2), p: r() * 6.28 }));
  const spikes = Array.from({ length: arms }, () => ({
    at: Math.floor(r() * n),
    len: between(r, 1.25, 1.7),
  }));
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const th = (i / n) * Math.PI * 2;
    let m = 1;
    for (const x of h) m += x.a * Math.sin(x.k * th + x.p);
    m += (r() - 0.5) * 0.1;
    for (const s of spikes) if (i === s.at) m *= s.len;
    pts.push([Math.cos(th) * radius * m, Math.sin(th) * radius * m]);
  }
  return smooth(pts);
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

let stainId = 0;

function makeStain(r: Rng, radius: number) {
  const R = radius * 2.5;
  const id = `st${stainId++}`;
  const svg = el("svg", { viewBox: `${-R} ${-R} ${R * 2} ${R * 2}`, focusable: "false" });
  const sw = Math.max(0.8, radius * 0.018);

  // Rough edge so it reads as liquid soaked into plaster, not a vector shape.
  const defs = el("defs", {});
  const rough = el("filter", { id: `${id}r`, x: "-20%", y: "-20%", width: "140%", height: "140%" });
  rough.appendChild(
    el("feTurbulence", {
      type: "fractalNoise",
      baseFrequency: 0.9 / radius,
      numOctaves: 2,
      seed: Math.floor(r() * 99),
    }),
  );
  rough.appendChild(el("feDisplacementMap", { in: "SourceGraphic", scale: radius * 0.22 }));
  const soft = el("filter", { id: `${id}s`, x: "-30%", y: "-30%", width: "160%", height: "160%" });
  soft.appendChild(el("feGaussianBlur", { stdDeviation: radius * 0.07 }));
  defs.append(rough, soft);
  svg.appendChild(defs);

  const bodyPath = blob(r, radius);
  const g = el("g", { filter: `url(#${id}r)` });
  g.appendChild(
    el("path", {
      d: bodyPath,
      fill: "url(#stainFill)",
    }),
  );
  // a denser pool off-centre
  g.appendChild(
    el("path", {
      d: blob(r, radius * between(r, 0.4, 0.6), 18, 0),
      fill: WINE,
      "fill-opacity": 0.28,
      filter: `url(#${id}s)`,
      transform: `translate(${between(r, -0.15, 0.15) * radius} ${between(r, -0.15, 0.15) * radius})`,
    }),
  );
  svg.appendChild(g);

  // The coffee ring dries in after the body has spread.
  const ring = el("g", { class: "st-ring", filter: `url(#${id}r)` });
  ring.appendChild(
    el("path", {
      d: bodyPath,
      fill: "none",
      stroke: WINE_DARK,
      "stroke-opacity": 0.55,
      "stroke-width": sw * 1.2,
      "stroke-linejoin": "round",
    }),
  );
  ring.appendChild(
    el("path", {
      d: bodyPath,
      fill: "none",
      stroke: WINE_DARK,
      "stroke-opacity": 0.35,
      "stroke-width": radius * 0.09,
      filter: `url(#${id}s)`,
      transform: "scale(0.93)",
    }),
  );
  svg.appendChild(ring);

  const drops = el("svg", { viewBox: `${-R} ${-R} ${R * 2} ${R * 2}`, focusable: "false" });
  const dir = r() * Math.PI * 2;
  const count = 3 + Math.floor(r() * 5);
  for (let i = 0; i < count; i++) {
    const a = dir + between(r, -0.9, 0.9);
    const dist = radius * between(r, 1.3, 2.15);
    const dr = radius * between(r, 0.025, 0.1) * (1.15 - dist / (radius * 2.4));
    const drop = el("path", {
      d: blob(r, dr, 9, 0),
      fill: WINE,
      "fill-opacity": 0.75,
      stroke: WINE_DARK,
      "stroke-opacity": 0.5,
      "stroke-width": Math.max(0.5, sw * 0.6),
    });
    const wrap = el("g", { transform: `translate(${Math.cos(a) * dist} ${Math.sin(a) * dist})` });
    const pop = el("g", { class: "drop" });
    pop.style.setProperty("--k", String(i));
    pop.appendChild(drop);
    wrap.appendChild(pop);
    drops.appendChild(wrap);
  }
  return { svg, drops, extent: R };
}

export type Spill = { arm: () => void; load: () => Promise<void> };

/** Real seconds the pour may keep the page held, whatever the renderer does. */
const HOLD_CAP_MS = 2000;
/** How much faster than the recording the tipping and pouring play. */
const RATE = 1.25;
/** Hold a beat past the landing so the wine is seen arriving. */
const TAIL_MS = 250;

export function initSpill(opts: { hold: ScrollHold | null; fast: boolean }): Spill {
  const glass = document.getElementById("heroGlass");
  const dripEnd = document.getElementById("dripEnd");
  if (!glass || !dripEnd) return { arm: () => {}, load: async () => {} };

  // The recorded real-fluid spill replaces the SVG toy when WebGL2 and the recording are there.
  const svgSim = createGlassSim(glass);
  let sim: GlassSim = svgSim;
  let loaded = false;
  const load = async () => {
    if (loaded) return;
    loaded = true;
    try {
      sim = await (await import("./spillLiquid")).loadLiquid(glass);
    } catch (err) {
      console.info("Recorded spill unavailable, using the SVG spill.", err);
    }
  };
  const layer = document.createElement("div");
  layer.className = "stains";
  layer.setAttribute("aria-hidden", "true");
  const defs = el("svg", { width: 0, height: 0, focusable: "false" });
  defs.style.position = "absolute";
  const grad = el("radialGradient", { id: "stainFill" });
  for (const [o, a] of [
    [0, 0.34],
    [0.6, 0.48],
    [0.9, 0.68],
    [1, 0.8],
  ]) {
    grad.appendChild(el("stop", { offset: o, "stop-color": WINE, "stop-opacity": a }));
  }
  defs.appendChild(el("defs", {})).appendChild(grad);
  layer.appendChild(defs);

  const r = rngFrom(20241210);
  const narrow = () => innerWidth < 700;

  /* On narrow screens the glass shares the hero with the headline, so it shrinks to fit the free
     space above the eyebrow line (shelf, spill and landing stain all stay clear of the text). */
  const fitGlass = () => {
    if (innerWidth > 860) {
      glass.style.removeProperty("--gw");
      glass.style.removeProperty("top");
      return 100;
    }
    const eyebrow = document.querySelector(".hero-eyebrow");
    const eyTop = eyebrow ? eyebrow.getBoundingClientRect().top + scrollY : innerHeight * 0.4;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const top0 = 7.4 * rem;
    // glass box top to the bottom of the landing stain is about 3.66 box widths + 14px
    let gw = 70;
    let top = top0;
    for (; gw >= 40; gw -= 2) {
      top = Math.max(5.5 * rem - 0.2 * gw, Math.min(top0, eyTop - 28 - 14 - 3.66 * gw));
      if (top + 3.66 * gw + 14 <= eyTop - 28) break;
    }
    gw = Math.max(40, gw);
    glass.style.setProperty("--gw", `${gw}px`);
    glass.style.top = `${top}px`;
    return gw;
  };
  const scale = narrow() ? 0.62 : 1;
  type Item = {
    div: HTMLElement;
    landing: boolean;
    x: number; // wanted centre, % of the page width
    y: number; // wanted centre, % of the page height
    radius: number;
    drops: HTMLElement;
  };
  const items: Item[] = [];

  const add = (xPct: number, yPct: number, radius: number, o: number, landing = false) => {
    const { svg, drops, extent } = makeStain(r, radius);
    const div = document.createElement("div");
    div.className = "stain";
    div.style.width = div.style.height = `${extent * 2}px`;
    div.style.marginLeft = div.style.marginTop = `${-extent}px`;
    div.style.left = `${xPct}%`;
    div.style.top = `${yPct}%`;
    // The landing stain stays upright so it can be cut off cleanly at the shelf.
    div.style.setProperty("--rot", landing ? "0deg" : `${Math.round(r() * 360)}deg`);
    div.style.setProperty("--o", String(o));
    const bodyBox = document.createElement("div");
    bodyBox.className = "st-body";
    bodyBox.appendChild(svg);
    const dropBox = document.createElement("div");
    dropBox.className = "st-drops";
    dropBox.appendChild(drops);
    div.append(bodyBox, dropBox);
    layer.appendChild(div);
    items.push({ div, landing, x: xPct, y: yPct, radius, drops: dropBox });
  };

  add(0, 0, narrow() ? 0.69 * fitGlass() : 78 * scale, 0.95, true);

  // Edges first, where there is no text; a few small ones in the middle stay faint.
  const N = 27;
  for (let i = 0; i < N; i++) {
    const y = 12 + (i / (N - 1)) * 86 + between(r, -2, 2);
    const zone = i % 4;
    let x: number;
    let o = between(r, 0.8, 1);
    let size = between(r, 46, 118);
    if (zone === 1) {
      x = between(r, 0, 7);
      size = Math.min(size, 80);
    } else if (zone === 3 || zone === 0) {
      x = between(r, 93, 101);
      size = Math.min(size, 75);
    } else {
      x = between(r, 22, 74);
      o = between(r, 0.38, 0.55);
      size = between(r, 30, 62);
    }
    add(x, y, size * scale, o);
    if (r() < 0.45) add(x + between(r, -6, 6), y + between(r, 0.4, 1.4), size * 0.34 * scale, o);
  }

  document.body.prepend(layer);

  const placeLanding = () => {
    const land = items[0].div;
    const b = dripEnd.getBoundingClientRect();
    land.style.left = `${b.left + b.width / 2 - (narrow() ? 0 : 50)}px`;
    land.style.top = `${b.top + scrollY + b.height + 14}px`;
    // Nothing of the stain may show above the shelf it dripped from.
    const shelf = document.querySelector(".hg-ledge")?.getBoundingClientRect();
    const box = land.getBoundingClientRect();
    const cut = shelf ? Math.max(0, shelf.bottom - box.top) : 0;
    land.style.clipPath = cut ? `inset(${cut.toFixed(1)}px 0 0 0)` : "";
  };
  placeLanding();

  /* ---- keep stains off the copy ----
     Every line of text, card and button is an obstacle. A stain that would touch one slides along
     the page to the nearest clear spot, shrinking if it has to, and is dropped if there is none. */
  type Box = { l: number; t: number; r: number; b: number };
  const collect = () => {
    const boxes: Box[] = [];
    const push = (rc: DOMRect, pad: number) => {
      if (rc.width < 2 || rc.height < 2) return;
      boxes.push({
        l: rc.left + scrollX - pad,
        t: rc.top + scrollY - pad,
        r: rc.right + scrollX + pad,
        b: rc.bottom + scrollY + pad,
      });
    };
    const roots = document.querySelectorAll("main, .footer");
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const done = new Set<Element>();
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const el = node.parentElement;
        if (!el || !node.textContent?.trim()) continue;
        if (el.closest(".manifesto-text")) continue;
        // split headings are hundreds of one-letter spans: use the heading's own lines
        const host = el.closest(".split") ?? el;
        if (done.has(host)) continue;
        if (host !== el) done.add(host);
        const range = document.createRange();
        range.selectNodeContents(host === el ? node : host);
        for (const rc of range.getClientRects()) push(rc, 22);
      }
    }
    for (const el of document.querySelectorAll("main :is(.frame, .term, .btn, .rigs button)")) {
      push(el.getBoundingClientRect(), 44);
    }
    // the manifesto text is pinned, so it crosses the whole section while it lights up
    const mt = document.getElementById("manifestoText");
    const sec = document.getElementById("manifesto");
    if (mt && sec) {
      const m = mt.getBoundingClientRect();
      const s = sec.getBoundingClientRect();
      boxes.push({
        l: m.left + scrollX - 40,
        r: m.right + scrollX + 40,
        t: s.top + scrollY,
        b: s.bottom + scrollY,
      });
    }
    return boxes;
  };

  const hits = (boxes: Box[], cx: number, cy: number, rad: number) => {
    for (const b of boxes) {
      if (b.b < cy - rad || b.t > cy + rad) continue;
      const dx = Math.max(b.l - cx, 0, cx - b.r);
      const dy = Math.max(b.t - cy, 0, cy - b.b);
      if (dx * dx + dy * dy < rad * rad) return true;
    }
    return false;
  };

  const layout = () => {
    const W = layer.offsetWidth;
    const Hh = layer.offsetHeight;
    const hero = document.querySelector(".hero");
    const heroBottom = hero ? hero.getBoundingClientRect().bottom + scrollY : innerHeight;
    const boxes = collect();
    const BODY = 1.5; // how far a blob and its longest arm reach, in radii
    const DROPS = 2.3;
    const scales = [1, 0.8, 0.64, 0.5, 0.4];
    for (const it of items) {
      if (it.landing) continue;
      const wx = (it.x / 100) * W;
      const wy = (it.y / 100) * Hh;
      const win = 360 + it.radius * DROPS;
      const near = boxes.filter((b) => b.b > wy - win - 40 && b.t < wy + win + 40);
      let best: { x: number; y: number; s: number } | null = null;
      let bestCost = Infinity;
      for (let si = 0; si < scales.length; si++) {
        const s = scales[si];
        const reach = it.radius * s * BODY;
        for (let dy = -360; dy <= 360; dy += 30) {
          const cy = wy + dy;
          if (cy - reach < heroBottom || cy + reach > Hh) continue;
          for (let dx = -W; dx <= W; dx += 20) {
            const cost = Math.abs(dx) * 0.6 + Math.abs(dy) + si * 220;
            if (cost >= bestCost) continue;
            const cx = wx + dx;
            if (cx < -reach * 0.3 || cx > W + reach * 0.3) continue;
            if (hits(near, cx, cy, reach)) continue;
            best = { x: cx, y: cy, s };
            bestCost = cost;
          }
        }
      }
      const div = it.div;
      if (!best) {
        div.style.display = "none";
        continue;
      }
      div.style.display = "";
      div.style.left = `${best.x.toFixed(1)}px`;
      div.style.top = `${best.y.toFixed(1)}px`;
      div.style.scale = String(best.s);
      it.drops.style.display = hits(near, best.x, best.y, it.radius * best.s * DROPS) ? "none" : "";
    }
  };
  layout();
  let relayout = 0;
  const schedule = () => {
    clearTimeout(relayout);
    relayout = window.setTimeout(() => {
      fitGlass();
      placeLanding();
      layout();
    }, 250);
  };
  addEventListener("resize", () => {
    fitGlass();
    placeLanding();
    schedule();
  });
  addEventListener("load", schedule);
  void document.fonts.ready.then(schedule);

  // Stains in view wait for the pour; later ones soak in as they scroll into view.
  let poured = false;
  const seen = new Set<HTMLElement>();
  const bloom = (div: HTMLElement, delay: number, seconds: number) => {
    if (div.classList.contains("on")) return;
    div.style.setProperty("--d", delay.toFixed(2));
    div.style.setProperty("--dn", seconds.toFixed(2));
    div.classList.add("on");
  };

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const div = e.target as HTMLElement;
        seen.add(div);
        if (poured) bloom(div, 0, between(r, 0.9, 1.4));
        io.unobserve(div);
      }
    },
    { rootMargin: "0px 0px -6% 0px" },
  );

  const onPour = () => {
    poured = true;
    let i = 0;
    for (const it of items) {
      if (!it.landing && seen.has(it.div)) bloom(it.div, 0.25 + i++ * 0.12, between(r, 0.9, 1.4));
    }
  };
  const onLand = () => bloom(items[0].div, 0, 1.6);
  for (const it of items) if (!it.landing) io.observe(it.div);

  // Already scrolled (reload mid-page): everything is simply there.
  // Reduced motion still plays: the spill is short and only starts when the visitor scrolls.
  const showStatic = () => {
    for (const it of items) {
      it.div.classList.add("still", "on");
    }
    io.disconnect();
  };

  if (scrollY > 4) {
    showStatic();
    return {
      arm: () => {},
      load: async () => {
        await load();
        sim.showFinal();
      },
    };
  }

  const arm = () => {
    if (scrollY > 4) {
      showStatic();
      sim.showFinal();
      return;
    }
    const events = ["wheel", "touchmove", "scroll"] as const;
    const fire = (e: Event) => {
      // Cancel the gesture that starts the spill, so touch scrolling never gets under way.
      if (opts.hold && e.cancelable && e.type !== "scroll") e.preventDefault();
      for (const ev of events) removeEventListener(ev, fire);
      removeEventListener("keydown", onKey);
      // Plays once, on the first scroll. The page is held at the top until the wine has landed.
      const hold = opts.hold;
      hold?.hold(HOLD_CAP_MS);
      sim.play(
        {
          onPour,
          onLand: () => {
            onLand();
            if (hold) setTimeout(hold.release, TAIL_MS);
          },
          onDone: hold?.release,
        },
        { rate: opts.fast ? RATE : 1 },
      );
    };
    const onKey = (e: KeyboardEvent) => {
      if (["ArrowDown", "PageDown", " ", "End", "ArrowUp", "PageUp"].includes(e.key)) fire(e);
    };
    for (const ev of events) addEventListener(ev, fire, { passive: !opts.hold });
    addEventListener("keydown", onKey);
  };
  return { arm, load };
}
