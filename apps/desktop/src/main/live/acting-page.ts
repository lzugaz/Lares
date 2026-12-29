/**
 * The page over the display Mercury is on: a still wine-red border and a pointer like a drop of
 * liquid. `mercury(x, y, click)` moves the pointer, in the page's own pixels, and `rest()` hides it;
 * the page does the moving, so nothing waits for it.
 */
export function actingOverlayUrl(): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`;
}

const STYLE = `
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}
#frame{position:fixed;inset:0;pointer-events:none;box-shadow:inset 0 0 0 5px #8f1c37,inset 0 0 0 6px #e0647c99,inset 0 0 28px 5px #a8233d59}
#drop{position:fixed;left:0;top:0;width:320px;height:320px;overflow:visible;display:none}
`;

/** The pointer: its drop, tail and splash run together through a "goo" filter with a cream edge. */
const DROP = `
<svg id="drop" viewBox="-160 -160 320 320">
<defs>
<linearGradient id="wine" x1="0" y1="0" x2="0.6" y2="1">
<stop offset="0" stop-color="#d23a58"/><stop offset=".5" stop-color="#a8233d"/><stop offset="1" stop-color="#6d1226"/>
</linearGradient>
<filter id="goo" x="-160" y="-160" width="320" height="320" filterUnits="userSpaceOnUse">
<feGaussianBlur in="SourceGraphic" stdDeviation="2.6" result="blur"/>
<feColorMatrix in="blur" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 22 -9" result="goo"/>
<feMorphology in="goo" operator="dilate" radius="1.5" result="wider"/>
<feFlood flood-color="#fdf6ec"/>
<feComposite in2="wider" operator="in" result="edge"/>
<feMerge><feMergeNode in="edge"/><feMergeNode in="goo"/></feMerge>
</filter>
</defs>
<g filter="url(#goo)" fill="url(#wine)">
<g id="trail"></g><g id="splash"></g>
<path id="arrow" d="M0 0L30 14Q33 17 29 19L18 21L12 32Q9 35 7 31Z"/>
</g>
<ellipse id="shine" cx="9" cy="8" rx="5" ry="1.7" fill="#fff" opacity=".6"/>
</svg>
`;

const SCRIPT = `
const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
const byId = (id) => document.getElementById(id);
const svg = (parent, name) => {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  byId(parent).append(element);
  return element;
};
const set = (element, attributes) => {
  for (const name in attributes) element.setAttribute(name, attributes[name]);
};

/* Pointer: a drop on a spring, with a tail where it has just been and a splash on a click. */
const TAIL_REACH = 135;
const tail = still
  ? []
  : Array.from({ length: 12 }, () => {
      const line = svg("trail", "line");
      set(line, { stroke: "#98203a", "stroke-linecap": "round" });
      return line;
    });
const past = [];
const drops = [];
let head = null;
let goal = null;
let hit = -1e9;
let pending;
/** The animation frame under way, 0 while everything is still. */
let moving = 0;
let last = 0;

function wake() {
  if (still || moving) return;
  last = 0;
  moving = requestAnimationFrame(frame);
}

function splash() {
  hit = performance.now();
  for (let i = 0; i < 9; i++) {
    const angle = i * 0.7 + Math.random() * 0.5;
    const speed = 110 + Math.random() * 130;
    drops.push({
      element: svg("splash", "circle"),
      x: 0,
      y: 0,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 70,
      r: 2.6 + Math.random() * 2.6,
      age: 0,
    });
  }
  wake();
}

const place = () => {
  byId("drop").style.transform = "translate(" + (head.x - 160) + "px," + (head.y - 160) + "px)";
};

function mercury(x, y, click) {
  if (!head) {
    head = { x: innerWidth / 2, y: innerHeight / 2, vx: 0, vy: 0 };
    byId("drop").style.display = "block";
  }
  goal = { x, y };
  if (still) {
    Object.assign(head, goal);
    place();
  } else {
    if (click) pending = setTimeout(splash, 260);
    wake();
  }
}

/* No work is running: the pointer goes until the next step. */
function rest() {
  clearTimeout(pending);
  cancelAnimationFrame(moving);
  moving = 0;
  for (const drop of drops) drop.element.remove();
  drops.length = past.length = 0;
  head = goal = null;
  byId("drop").style.display = "none";
}

/* Where the pointer was a while ago, from where it is now, no further than the tail reaches. */
function trailing(now, ago) {
  let i = past.length - 1;
  while (i > 0 && past[i].at > now - ago) i--;
  const from = past[i];
  const to = past[Math.min(i + 1, past.length - 1)];
  const part = to.at > from.at ? Math.max(0, Math.min(1, (now - ago - from.at) / (to.at - from.at))) : 0;
  let dx = from.x + (to.x - from.x) * part - head.x;
  let dy = from.y + (to.y - from.y) * part - head.y;
  const distance = Math.hypot(dx, dy);
  if (distance > TAIL_REACH) {
    dx *= TAIL_REACH / distance;
    dy *= TAIL_REACH / distance;
  }
  return [dx + 11, dy + 13];
}

function movePointer(now, dt) {
  if (!head) return;
  head.vx += ((goal.x - head.x) * 230 - head.vx * 21) * dt;
  head.vy += ((goal.y - head.y) * 230 - head.vy * 21) * dt;
  head.x += head.vx * dt;
  head.y += head.vy * dt;
  place();

  past.push({ x: head.x, y: head.y, at: now });
  while (past.length > 2 && now - past[1].at > 130) past.shift();
  let from = trailing(now, 0);
  tail.forEach((line, i) => {
    const to = trailing(now, (i + 1) * 10);
    const distance = Math.hypot(to[0] - 11, to[1] - 13);
    const width = distance > 3 ? 2 + 13 * (1 - distance / TAIL_REACH) : 0;
    set(line, { x1: from[0], y1: from[1], x2: to[0], y2: to[1], "stroke-width": width });
    from = to;
  });

  /* Stretches the way it is going, and wobbles after a click. */
  const stretch = Math.min(0.38, Math.hypot(head.vx, head.vy) / 5200);
  const angle = (Math.atan2(head.vy, head.vx) * 180) / Math.PI;
  const since = (now - hit) / 1000;
  const wobble = since >= 0 && since < 0.7 ? Math.exp(-since * 6) * Math.sin(since * 30) * 0.3 : 0;
  const shape =
    "rotate(" + angle + ") scale(" + (1 + stretch) + " " + (1 - stretch * 0.7) + ") rotate(" + -angle + ")" +
    " scale(" + (1 + wobble) + " " + (1 - wobble) + ")";
  set(byId("arrow"), { transform: shape });
  set(byId("shine"), { transform: shape + " rotate(26 9 8)" });

  for (let i = drops.length; i--; ) {
    const drop = drops[i];
    drop.age += dt;
    drop.vy += 620 * dt;
    drop.x += drop.vx * dt;
    drop.y += drop.vy * dt;
    set(drop.element, { cx: drop.x, cy: drop.y, r: Math.max(0, drop.r * (1 - drop.age / 0.6)) });
    if (drop.age > 0.6) {
      drop.element.remove();
      drops.splice(i, 1);
    }
  }
}

/* Frames run only while something moves, so a still border costs nothing. */
function frame(now) {
  const dt = Math.min(0.03, (now - last) / 1000 || 0.016);
  last = now;
  movePointer(now, dt);
  const settled =
    !drops.length &&
    now - hit > 700 &&
    Math.hypot(head.vx, head.vy) < 4 &&
    Math.hypot(goal.x - head.x, goal.y - head.y) < 0.5 &&
    past.every((point) => Math.hypot(point.x - head.x, point.y - head.y) <= 3);
  moving = settled ? 0 : requestAnimationFrame(frame);
}
`;

const PAGE = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><style>${STYLE}</style><div id="frame"></div>${DROP}<script>${SCRIPT}</script>`;
