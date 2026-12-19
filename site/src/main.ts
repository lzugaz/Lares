import "./style.css";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { linkDownloads } from "./download";
import { initCssLamp } from "./lamp";
import type { Relief } from "./relief";
import { createScrollHold } from "./scrollHold";
import { initSpill } from "./spill";

gsap.registerPlugin(ScrollTrigger);

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

// Always open at the top so the first scroll knocks the glass over.
history.scrollRestoration = "manual";
scrollTo(0, 0);
const $ = <T extends HTMLElement>(s: string, root: ParentNode = document) =>
  root.querySelector<T>(s)!;
const $$ = <T extends HTMLElement>(s: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<T>(s));
const html = document.documentElement;

/* ---------- text splitting ---------- */
function splitInto(node: Node, chars: HTMLElement[]) {
  Array.from(node.childNodes).forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      const frag = document.createDocumentFragment();
      const parts = (child.textContent ?? "").split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
          frag.appendChild(document.createTextNode(" "));
          continue;
        }
        const w = document.createElement("span");
        w.className = "word";
        for (const ch of Array.from(part)) {
          const c = document.createElement("span");
          c.className = "char";
          c.textContent = ch;
          w.appendChild(c);
          chars.push(c);
        }
        frag.appendChild(w);
      }
      child.replaceWith(frag);
    } else if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName !== "BR") {
      splitInto(child, chars);
    }
  });
}

function splitChars(el: HTMLElement) {
  const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  const wrap = document.createElement("span");
  wrap.setAttribute("aria-hidden", "true");
  while (el.firstChild) wrap.appendChild(el.firstChild);
  const sr = document.createElement("span");
  sr.className = "sr";
  sr.textContent = text;
  el.append(sr, wrap);
  const chars: HTMLElement[] = [];
  splitInto(wrap, chars);
  el.classList.add("is-ready");
  return chars;
}

const sr = document.createElement("style");
sr.textContent =
  ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}";
document.head.appendChild(sr);

const splitters = new Map<HTMLElement, HTMLElement[]>();
for (const el of $$(".split")) splitters.set(el, splitChars(el));

/* Phones: no per-letter blur filter (hundreds of filtered layers stall iOS Safari and can freeze
   half-blurred), and every reveal has a timer that forces the final state. */
const phone = matchMedia("(max-width: 860px), (hover: none) and (pointer: coarse)").matches;

function revealChars(chars: HTMLElement[], delay = 0) {
  if (reduced) return;
  const each = Math.min(0.03, 0.9 / chars.length + 0.006);
  const done = () => void gsap.set(chars, { clearProps: "filter,opacity,transform,willChange" });
  gsap.fromTo(
    chars,
    phone ? { opacity: 0, y: "0.12em" } : { opacity: 0, filter: "blur(14px)", y: "0.12em" },
    {
      opacity: 1,
      ...(phone ? {} : { filter: "blur(0px)" }),
      y: 0,
      duration: phone ? 0.8 : 1.2,
      ease: "power2.out",
      delay,
      stagger: { each, from: "start" },
      onComplete: done,
    },
  );
  // a throttled or backgrounded tab can leave letters half-revealed: finish them regardless
  setTimeout(done, (delay + 1.2 + each * chars.length) * 1000 + 2500);
}

/* ---------- scene mapping for the relief wall ---------- */
let sceneMap: { top: number; scene: number }[] = [];
function measure() {
  sceneMap = $$("[data-scene]").map((el) => ({
    top: el.getBoundingClientRect().top + scrollY,
    scene: parseFloat(el.dataset.scene ?? "0"),
  }));
}
function coordFor(y: number) {
  if (!sceneMap.length) return 0;
  for (let i = 0; i < sceneMap.length - 1; i++) {
    const a = sceneMap[i];
    const b = sceneMap[i + 1];
    if (y < b.top) {
      const t = Math.max(0, (y - a.top) / (b.top - a.top));
      return a.scene + t * (b.scene - a.scene);
    }
  }
  return sceneMap[sceneMap.length - 1].scene;
}

/* ---------- smooth scroll ---------- */
let lenis: Lenis | null = null;
let relief: Relief | null = null;
let scrollY0 = 0;

function onScroll(y: number) {
  scrollY0 = y;
  const max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
  const p = Math.min(1, Math.max(0, y / max));
  progressBar.style.strokeDashoffset = String(119.4 * (1 - p));
  relief?.setCoord(coordFor(y));
}

const progressBar = document.getElementById("progressBar") as unknown as SVGElement;

if (!reduced) {
  lenis = new Lenis({ lerp: 0.085, wheelMultiplier: 0.95 });
  lenis.on("scroll", (e: { scroll: number }) => {
    ScrollTrigger.update();
    onScroll(e.scroll);
  });
  gsap.ticker.lagSmoothing(0);
  gsap.ticker.add((time, deltaMS) => {
    lenis!.raf(time * 1000);
    relief?.tick(Math.min(deltaMS, 100) / 1000);
  });
} else {
  addEventListener("scroll", () => onScroll(scrollY), { passive: true });
}

/* The first scroll holds the page at the top while the hero wine spills. */
const scrollHold = createScrollHold({
  stop: () => lenis?.stop(),
  start: () => {
    if (!menuOpen) lenis?.start();
  },
  toTop: () => {
    lenis?.scrollTo(0, { immediate: true, force: true });
    scrollTo(0, 0);
  },
});

function goTo(hash: string) {
  const target = hash === "#top" ? 0 : document.querySelector<HTMLElement>(hash);
  if (target === null) return;
  if (lenis)
    lenis.scrollTo(target as HTMLElement | number, {
      duration: 1.6,
      easing: (t) => 1 - (1 - t) ** 4,
    });
  else if (typeof target === "number") scrollTo({ top: 0 });
  else target.scrollIntoView();
}

/* ---------- menu ---------- */
const menu = $("#menu");
const menuBtn = $("#menuBtn");
const menuLabel = $(".menu-label", menuBtn);
const inertTargets = $$("main, .footer, .chrome-cta, .progress, .brand");
let menuOpen = false;
let lastFocus: HTMLElement | null = null;

function setMenu(open: boolean) {
  if (open === menuOpen) return;
  menuOpen = open;
  html.classList.toggle("menu-open", open);
  menuBtn.setAttribute("aria-expanded", String(open));
  menuLabel.textContent = open ? menuLabel.dataset.close! : menuLabel.dataset.open!;
  for (const el of inertTargets) el.inert = open;
  const links = $$(".menu-list a", menu);
  if (open) {
    lastFocus = document.activeElement as HTMLElement;
    menu.hidden = false;
    menu.classList.add("is-open");
    lenis?.stop();
    if (reduced) {
      menu.style.clipPath = "none";
    } else {
      gsap.to(menu, { clipPath: "inset(0 0 0% 0)", duration: 0.9, ease: "expo.out" });
      gsap.fromTo(
        links,
        { yPercent: 60, opacity: 0 },
        { yPercent: 0, opacity: 1, duration: 1, ease: "expo.out", stagger: 0.06, delay: 0.15 },
      );
    }
    links[0]?.focus({ preventScroll: true });
  } else {
    lenis?.start();
    const done = () => {
      menu.classList.remove("is-open");
      menu.hidden = true;
    };
    if (reduced) {
      menu.style.clipPath = "";
      done();
    } else {
      gsap.to(menu, {
        clipPath: "inset(0 0 100% 0)",
        duration: 0.7,
        ease: "expo.inOut",
        onComplete: done,
      });
    }
    (lastFocus ?? menuBtn).focus({ preventScroll: true });
  }
}
menuBtn.addEventListener("click", () => setMenu(!menuOpen));
addEventListener("keydown", (e) => {
  if (!menuOpen) return;
  if (e.key === "Escape") setMenu(false);
  if (e.key === "Tab") {
    const f = [menuBtn, ...$$("a", menu)];
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

document.addEventListener("click", (e) => {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
  if (!a || a.classList.contains("skip")) return;
  const hash = a.getAttribute("href")!;
  e.preventDefault();
  const wasOpen = menuOpen;
  if (wasOpen) setMenu(false);
  setTimeout(() => goTo(hash), wasOpen ? 250 : 0);
});
$("#progress").addEventListener("click", () => goTo("#top"));

/* The corner download link steps aside while a download button (or the footer) is on screen. */
{
  const covers = new Set<Element>();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) covers.add(e.target);
      else covers.delete(e.target);
    }
    html.classList.toggle("cta-covered", covers.size > 0);
  });
  for (const el of $$(".hero-download, .start-dl, .footer")) io.observe(el);
}

/* ---------- copy buttons ---------- */
$$<HTMLButtonElement>(".copy").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const text = btn.dataset.copy ?? "";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    btn.textContent = "Copied";
    btn.classList.add("done");
    setTimeout(() => {
      btn.textContent = "Copy";
      btn.classList.remove("done");
    }, 1600);
  });
});

/* ---------- hardware readout ---------- */
type Rig = {
  platform: string;
  memory: string;
  gpu: string;
  model: string;
  size: number;
  budget: number;
};
const rigs: Rig[] = [
  {
    platform: "Linux · x86_64",
    memory: "16 GB",
    gpu: "none (CPU only)",
    model: "qwen3:4b",
    size: 7.8,
    budget: 10,
  },
  {
    platform: "macOS · Apple Silicon",
    memory: "36 GB unified",
    gpu: "Apple GPU · ~24 GB usable",
    model: "qwen3:30b",
    size: 21.7,
    budget: 24,
  },
  {
    platform: "Linux · x86_64",
    memory: "64 GB",
    gpu: "24 GB VRAM",
    model: "gpt-oss:20b",
    size: 15.5,
    budget: 22,
  },
];
const MAX_GB = 32;
const termBody = $("#termBody");
const meterBudget = $("#meterBudget");
const meterModel = $("#meterModel");
const budgetBar = $("#meterBudgetBar");
const modelBar = $("#meterModelBar");
let termTween: gsap.core.Tween | null = null;
let termStarted = false;

function termLines(r: Rig, dl: number) {
  const ok = '<span class="t-ok">✓</span>';
  const k = (s: string) => `<span class="t-key">${s.padEnd(11)}</span>`;
  const pct = Math.round(dl * 100);
  return [
    `<span class="t-prompt">$</span> pnpm lares:setup`,
    `${ok} Detecting hardware`,
    `    ${k("platform")}${r.platform}`,
    `    ${k("memory")}${r.memory}`,
    `    ${k("gpu")}${r.gpu}`,
    `${ok} Choosing the best model for this machine`,
    `    ${k("selected")}${r.model}  <span class="t-dim">(${r.size.toFixed(1)} GB with 32k context)</span>`,
    `${dl >= 1 ? ok : "↓"} Downloading ${r.model}<span class="t-bar"><i style="width:${pct}%"></i></span>${String(pct).padStart(3)}%`,
    `${ok} Configuring Lares`,
    `<span class="t-ok">Ready.</span> Your first Lar is waiting.`,
  ];
}
// progress p: lines appear at thresholds; the download line takes a long beat
const thresholds = [0, 0.6, 1.1, 1.4, 1.7, 2.3, 2.8, 3.6, 7.0, 7.6];
function renderTerm(r: Rig, p: number) {
  const dl = Math.min(1, Math.max(0, (p - 3.6) / 3.2));
  const lines = termLines(r, dl);
  termBody.innerHTML = lines.filter((_, i) => p >= thresholds[i]).join("\n");
}
function setMeters(r: Rig, animate: boolean) {
  meterBudget.textContent = `~${r.budget} GB`;
  meterModel.textContent = `${r.size.toFixed(1)} GB`;
  const w1 = `${(r.budget / MAX_GB) * 100}%`;
  const w2 = `${(r.size / MAX_GB) * 100}%`;
  if (animate && !reduced) {
    gsap.to(budgetBar, { width: w1, duration: 1.2, ease: "power3.out" });
    gsap.to(modelBar, { width: w2, duration: 1.6, ease: "power3.out", delay: 0.3 });
  } else {
    gsap.set(budgetBar, { width: w1 });
    gsap.set(modelBar, { width: w2 });
  }
}
function runTerm(i: number) {
  const r = rigs[i];
  termTween?.kill();
  setMeters(r, true);
  if (reduced) {
    renderTerm(r, 99);
    return;
  }
  const o = { p: 0 };
  termTween = gsap.to(o, {
    p: 8.4,
    duration: 6.4,
    ease: "none",
    onUpdate: () => renderTerm(r, o.p),
  });
}
$$<HTMLButtonElement>(".rigs button").forEach((b) => {
  b.addEventListener("click", () => {
    for (const x of $$(".rigs button")) x.setAttribute("aria-selected", String(x === b));
    runTerm(Number(b.dataset.rig));
  });
});
renderTerm(rigs[0], 99);
setMeters(rigs[0], false);
gsap.set([budgetBar, modelBar], { width: 0 });

/* ---------- scroll-driven content ---------- */
function setupScroll() {
  // headings: letter-by-letter blur reveal as they enter
  splitters.forEach((chars, el) => {
    if (el.id === "hero-title") return;
    if (reduced) return;
    gsap.set(chars, { opacity: 0 });
    ScrollTrigger.create({
      trigger: el,
      start: "top 88%",
      once: true,
      onEnter: () => revealChars(chars),
    });
  });

  if (!reduced) {
    $$(".fade").forEach((el) => {
      if (el.closest(".hero")) return;
      gsap.set(el, { opacity: 0, y: 26 });
      ScrollTrigger.create({
        trigger: el,
        start: "top 92%",
        once: true,
        onEnter: () => gsap.to(el, { opacity: 1, y: 0, duration: 1.2, ease: "power3.out" }),
      });
    });
  }

  // manifesto: words light up as you scroll through the pinned (sticky) text
  const mt = $("#manifestoText");
  const words = mt.textContent!.replace(/\s+/g, " ").trim().split(" ");
  mt.setAttribute("aria-label", words.join(" "));
  mt.innerHTML = words.map((w) => `<span class="w" aria-hidden="true">${w}</span>`).join(" ");
  const ws = $$(".w", mt);
  if (!reduced) {
    // Phones: no blur, a lighter unlit word, and the last word is lit well before the text unpins.
    gsap.set(ws, phone ? { opacity: 0.2 } : { opacity: 0.14, filter: "blur(4px)" });
    gsap.to(ws, {
      opacity: 1,
      ...(phone ? {} : { filter: "blur(0px)" }),
      ease: "none",
      stagger: 0.5,
      scrollTrigger: phone
        ? {
            trigger: ".manifesto",
            start: "top 30%",
            end: "bottom 130%",
            scrub: 0.3,
            onLeave: () => void gsap.set(ws, { opacity: 1, clearProps: "filter" }),
          }
        : { trigger: ".manifesto", start: "top 20%", end: "bottom 85%", scrub: 0.6 },
    });
  }

  // feature panels: frames rise and unveil, mockups settle
  if (!reduced) {
    $$(".panel").forEach((panel) => {
      const frame = $(".frame", panel);
      const mock = $(".mock", panel);
      gsap.fromTo(
        frame,
        { opacity: 0.0, scale: 0.94 },
        {
          opacity: 1,
          scale: 1,
          ease: "none",
          scrollTrigger: { trigger: panel, start: "top 92%", end: "top 55%", scrub: 0.5 },
        },
      );
      gsap.fromTo(
        mock,
        { clipPath: "inset(100% 0% 0% 0%)", scale: 1.12, filter: "blur(8px)" },
        {
          clipPath: "inset(0% 0% 0% 0%)",
          scale: 1,
          filter: "blur(0px)",
          ease: "none",
          scrollTrigger: { trigger: panel, start: "top 85%", end: "top 40%", scrub: 0.6 },
        },
      );
      gsap.fromTo(
        frame,
        { yPercent: 5 },
        {
          yPercent: -5,
          ease: "none",
          scrollTrigger: { trigger: panel, start: "top bottom", end: "bottom top", scrub: true },
        },
      );
    });
  }

  // hardware card starts typing when it comes into view
  ScrollTrigger.create({
    trigger: "#term",
    start: "top 75%",
    once: true,
    onEnter: () => {
      termStarted = true;
      runTerm(0);
    },
  });
}

/* ---------- boot ---------- */
async function boot() {
  const bar = $("#loaderBar") as unknown as SVGElement;
  const prog = { v: 0 };
  const setBar = () => (bar.style.strokeDashoffset = String(226.2 * (1 - prog.v)));
  if (!reduced) gsap.to(prog, { v: 0.8, duration: 1.4, ease: "power2.out", onUpdate: setBar });

  const reliefReady = (async () => {
    try {
      const mod = await import("./relief");
      const c = $<HTMLCanvasElement>("#relief");
      const probe = document.createElement("canvas");
      if (!(probe.getContext("webgl2") || probe.getContext("webgl"))) throw new Error("no webgl");
      relief = new mod.Relief(c, reduced);
      html.classList.add("has-webgl");
    } catch (err) {
      console.info("Relief wall disabled, using CSS plaster.", err);
      relief = null;
      initCssLamp(reduced);
    }
  })();

  await Promise.all([
    document.fonts.ready,
    reliefReady,
    new Promise((r) => setTimeout(r, reduced ? 0 : 1500)),
  ]);
  measure();
  const spill = initSpill({ hold: reduced ? null : scrollHold, fast: !reduced });
  setupScroll();
  onScroll(scrollY0 || scrollY);
  ScrollTrigger.refresh();
  measure();

  gsap.to(prog, { v: 1, duration: 0.35, ease: "none", onUpdate: setBar });
  await new Promise((r) => setTimeout(r, reduced ? 0 : 420));
  $("#loader").classList.add("is-done");
  html.classList.remove("is-loading");

  relief?.setIntro(1);
  void spill.load().then(spill.arm);
  const heroChars = splitters.get($("#hero-title"))!;
  if (reduced) {
    return;
  }
  gsap.set(heroChars, { opacity: 0 });
  revealChars(heroChars, 0.5);
  gsap.fromTo(
    ".hero .fade",
    { opacity: 0, y: 20 },
    { opacity: 1, y: 0, duration: 1.4, ease: "power3.out", delay: 1.1, stagger: 0.15 },
  );
}

addEventListener("resize", () => {
  measure();
  ScrollTrigger.refresh();
});
addEventListener("load", () => {
  measure();
  ScrollTrigger.refresh();
});
void termStarted;
boot();

void linkDownloads();
