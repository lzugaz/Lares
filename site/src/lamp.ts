/** CSS fallback for the cursor lamp (no WebGL): eases --lx/--ly toward the pointer,
 *  or drifts slowly on touch devices. The vignette itself lives in base.css. */
export function initCssLamp(reduced: boolean) {
  if (reduced) return;
  const root = document.documentElement;
  const touch = matchMedia("(hover: none), (pointer: coarse)").matches;
  let x = 0.62;
  let y = 0.3;
  let tx = x;
  let ty = y;
  let last = 0;
  let raf = 0;
  const write = () => {
    root.style.setProperty("--lx", `${(x * 100).toFixed(2)}%`);
    root.style.setProperty("--ly", `${(y * 100).toFixed(2)}%`);
  };
  const frame = (now: number) => {
    raf = 0;
    if (document.hidden) return;
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (touch) {
      const t = now / 1000;
      x = 0.5 + 0.38 * Math.cos(t * 0.3);
      y = 0.55 + 0.3 * Math.sin(t * 0.23);
    } else {
      const k = 1 - Math.exp(-dt * 4);
      x += (tx - x) * k;
      y += (ty - y) * k;
    }
    write();
    if (touch || Math.abs(tx - x) > 0.0005 || Math.abs(ty - y) > 0.0005) {
      raf = requestAnimationFrame(frame);
    }
  };
  const kick = () => {
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  root.classList.add("css-lamp");
  write();
  if (touch) {
    document.addEventListener("visibilitychange", kick);
  } else {
    addEventListener(
      "pointermove",
      (e) => {
        tx = e.clientX / innerWidth;
        ty = e.clientY / innerHeight;
        kick();
      },
      { passive: true },
    );
  }
  kick();
}
