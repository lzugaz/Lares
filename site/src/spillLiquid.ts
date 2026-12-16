/*
 * Replays the baked wine spill (see tools/bake-spill.mjs). No fluid simulation runs here: the
 * recording holds the glass pose and the particle positions per frame, and this file only
 * interpolates between frames and draws them as one glossy liquid with a little WebGL2 pass.
 *
 * Drawing: every particle is splatted as a soft sprite into a low-res field texture (a tight
 * kernel for the outline, a broad one for the thickness of the pool). A second pass thresholds
 * the tight field so neighbouring drops merge into one surface, then colours it with wine and
 * a wet highlight lit from the broad field.
 */

// Inlined into this lazily loaded chunk, so any static host serves it and no extra request is made.
import { SPILL_RECORDING } from "./assets/spillRecording";
import type { GlassSim } from "./spillGlass";

// Canvas region in glass SVG units (the same box the baker simulates in).
const RX = 196;
const RY = 100;
const RW = 240;
const RH = 200;
const TEXEL = 0.55; // units per field texel
const MAX_DPR = 2;

type Recording = {
  n: number;
  frames: number;
  fps: number;
  q: number;
  x0: number;
  y0: number;
  d: number;
  glass: [number, number][];
  pour: number;
  land: number;
  qx: Uint16Array;
  qy: Uint16Array;
};

async function inflate(buf: ArrayBuffer) {
  const head = new Uint8Array(buf, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

async function loadRecording(): Promise<Recording> {
  const bytes = Uint8Array.from(atob(SPILL_RECORDING), (c) => c.charCodeAt(0));
  const raw = await inflate(bytes.buffer);
  const headLen = new DataView(raw).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, headLen)));
  const total = meta.frames * meta.n * 2;
  const body = new Uint8Array(raw, 4 + headLen, total * 2);
  const n: number = meta.n;
  const qx = new Uint16Array(meta.frames * n);
  const qy = new Uint16Array(meta.frames * n);
  let o = 0;
  for (let f = 0; f < meta.frames; f++) {
    for (const plane of [qx, qy]) {
      for (let i = 0; i < n; i++, o++) {
        const r = body[o] | (body[total + o] << 8);
        const at = (g: number) => plane[g * n + i];
        let pred = 0;
        if (f === 1) pred = at(0);
        else if (f === 2) pred = 2 * at(1) - at(0);
        else if (f >= 3) pred = 3 * at(f - 1) - 3 * at(f - 2) + at(f - 3);
        plane[f * n + i] = (pred + r) & 0xffff;
      }
    }
  }
  return { ...meta, qx, qy };
}

const VERT_SPLAT = `#version 300 es
in vec2 p;
uniform vec4 region;
uniform float psize;
void main() {
  vec2 c = (p - region.xy) / region.zw;
  gl_Position = vec4(c.x * 2.0 - 1.0, 1.0 - c.y * 2.0, 0.0, 1.0);
  gl_PointSize = psize;
}`;

const FRAG_SPLAT = `#version 300 es
precision highp float;
uniform vec2 gain;
uniform float tight;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(q, q);
  if (d2 >= 1.0) discard;
  float b = 1.0 - d2;
  float t = d2 / (tight * tight);
  float a = t < 1.0 ? (1.0 - t) * (1.0 - t) : 0.0;
  o = vec4(a * gain.x, b * b * gain.y, 0.0, 0.0);
}`;

const VERT_QUAD = `#version 300 es
in vec2 p;
out vec2 uv;
void main() {
  uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAG_SHADE = `#version 300 es
precision highp float;
uniform sampler2D field;
uniform vec2 texel;
uniform float unitsPerTexel;
uniform vec4 region;
in vec2 uv;
out vec4 o;

const vec3 WINE = vec3(0.659, 0.137, 0.239);
const vec3 DARK = vec3(0.369, 0.063, 0.125);
const float T = 0.42;

void main() {
  vec2 s = texture(field, uv).rg;
  float f = s.r;
  float w = max(fwidth(f) * 0.8, 0.012);
  float a = smoothstep(T - w, T + w, f);

  // wet fringe where the liquid soaks into the plaster just outside the edge
  float fringe = smoothstep(0.06, T, f) * (1.0 - a) * 0.22;

  // thickness: broad field, normalised so a deep pool is about 1
  float thick = clamp(s.g, 0.0, 1.2);

  // surface normal of the broad dome, plus a sharper one from the outline
  float bl = texture(field, uv - vec2(texel.x, 0.0)).g;
  float br = texture(field, uv + vec2(texel.x, 0.0)).g;
  float bd = texture(field, uv - vec2(0.0, texel.y)).g;
  float bu = texture(field, uv + vec2(0.0, texel.y)).g;
  float tl = texture(field, uv - vec2(texel.x, 0.0)).r;
  float tr = texture(field, uv + vec2(texel.x, 0.0)).r;
  float td = texture(field, uv - vec2(0.0, texel.y)).r;
  float tu = texture(field, uv + vec2(0.0, texel.y)).r;
  vec2 gb = vec2(br - bl, bu - bd) * 0.5 / unitsPerTexel;
  vec2 gt = vec2(tr - tl, tu - td) * 0.5 / unitsPerTexel;
  vec3 nb = normalize(vec3(-gb * 9.0, 1.0));
  vec3 nt = normalize(vec3(-gt * 1.1, 1.0));
  vec3 n = normalize(nb + nt);

  vec3 L = normalize(vec3(-0.4, 0.75, 0.5));
  vec3 Hh = normalize(L + vec3(0.0, 0.0, 1.0));
  float diff = clamp(dot(n, L), 0.0, 1.0);
  float spec = pow(clamp(dot(n, Hh), 0.0, 1.0), 36.0);
  float spec2 = pow(clamp(dot(nb, Hh), 0.0, 1.0), 14.0);

  // colour: wine, deeper where the liquid is thick, darker at the rim and on the lit-away side
  float rim = 1.0 - smoothstep(T, T + 0.34, f);
  vec3 col = mix(WINE, DARK, 0.18 + 0.5 * smoothstep(0.5, 1.1, thick));
  col = mix(col, DARK, rim * 0.7);
  col *= 0.62 + 0.5 * diff;
  col += vec3(1.0, 0.82, 0.88) * (spec * 0.95 + spec2 * 0.22);

  // drops that reach the drip point dissolve into the stain below
  float yUnit = region.y + (1.0 - uv.y) * region.w;
  float fade = 1.0 - smoothstep(274.0, 292.0, yUnit);
  a *= fade;
  fringe *= fade;
  float alpha = a * 0.97;
  vec3 halo = DARK;
  o = vec4(col * alpha + halo * fringe, alpha + fringe);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("shader");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "");
  return sh;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const pr = gl.createProgram();
  gl.attachShader(pr, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(pr, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(pr, 0, "p");
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) ?? "");
  return pr;
}

type Renderer = {
  draw: (pos: Float32Array, count: number) => void;
  resize: () => void;
  clear: () => void;
};

function createRenderer(canvas: HTMLCanvasElement, d: number): Renderer {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
  });
  if (!gl) throw new Error("no webgl2");
  const float = !!gl.getExtension("EXT_color_buffer_float");
  const fw = Math.ceil(RW / TEXEL);
  const fh = Math.ceil(RH / TEXEL);

  const splat = program(gl, VERT_SPLAT, FRAG_SPLAT);
  const shade = program(gl, VERT_QUAD, FRAG_SHADE);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    float ? gl.RGBA16F : gl.RGBA8,
    fw,
    fh,
    0,
    gl.RGBA,
    float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
    null,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error("field framebuffer");
  }

  const pointBuf = gl.createBuffer();
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  // Kernel radii in units. The field is normalised so the inside of a pool reads about 1.
  const rTight = 2.1 * d;
  const rBroad = 4.8 * d;
  const area = d * d * 0.866;
  const gainT = (3 * area) / (Math.PI * rTight * rTight);
  const gainB = (3 * area) / (Math.PI * rBroad * rBroad);
  const sizePx = (2 * rBroad) / TEXEL;

  let dpr = 1;
  const resize = () => {
    dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const clear = () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  const draw = (pos: Float32Array, count: number) => {
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, fw, fh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(splat);
    gl.uniform4f(gl.getUniformLocation(splat, "region"), RX, RY, RW, RH);
    gl.uniform1f(gl.getUniformLocation(splat, "psize"), sizePx);
    gl.uniform2f(gl.getUniformLocation(splat, "gain"), gainT, gainB);
    gl.uniform1f(gl.getUniformLocation(splat, "tight"), rTight / rBroad);
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.POINTS, 0, count);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(shade);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(shade, "field"), 0);
    gl.uniform2f(gl.getUniformLocation(shade, "texel"), 1 / fw, 1 / fh);
    gl.uniform1f(gl.getUniformLocation(shade, "unitsPerTexel"), TEXEL);
    gl.uniform4f(gl.getUniformLocation(shade, "region"), RX, RY, RW, RH);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  resize();
  return { draw, resize, clear };
}

export async function loadLiquid(root: HTMLElement): Promise<GlassSim> {
  const body = root.querySelector<HTMLElement>(".hg-glass");
  if (!body || typeof DecompressionStream === "undefined") throw new Error("unsupported");
  const canvas = document.createElement("canvas");
  canvas.className = "hg-liquid";
  canvas.setAttribute("aria-hidden", "true");
  // Behind the glass, over the shelf: wine inside the bowl is simply covered by the plaster.
  root.insertBefore(canvas, body);
  let rec: Recording;
  let renderer: Renderer;
  try {
    rec = await loadRecording();
    renderer = createRenderer(canvas, rec.d);
  } catch (err) {
    canvas.remove();
    throw err;
  }
  root.classList.add("has-liquid");

  const { n, frames, fps, q, x0, y0 } = rec;
  const pos = new Float32Array(n * 2);
  const HIDE = -9999;

  const fill = (time: number) => {
    const fp = Math.min(frames - 1, Math.max(0, time * fps));
    const i0 = Math.floor(fp);
    const i1 = Math.min(frames - 1, i0 + 1);
    const a = fp - i0;
    let count = 0;
    for (let i = 0; i < n; i++) {
      const ax = rec.qx[i0 * n + i];
      const bx = rec.qx[i1 * n + i];
      const ha = ax === 0xffff;
      const hb = bx === 0xffff;
      let x = HIDE;
      let y = HIDE;
      if (!ha && !hb) {
        x = (ax + (bx - ax) * a) / q + x0;
        y = (rec.qy[i0 * n + i] + (rec.qy[i1 * n + i] - rec.qy[i0 * n + i]) * a) / q + y0;
      } else if (!hb) {
        x = bx / q + x0;
        y = rec.qy[i1 * n + i] / q + y0;
      } else if (!ha) {
        x = ax / q + x0;
        y = rec.qy[i0 * n + i] / q + y0;
      }
      pos[count * 2] = x;
      pos[count * 2 + 1] = y;
      if (x !== HIDE) count++;
    }
    return count;
  };

  let shownTime = -1;
  const paint = (time: number) => {
    shownTime = time;
    renderer.draw(pos, fill(time));
  };

  const duration = (frames - 1) / fps;
  const glassAt = (time: number) => {
    const fp = Math.min(frames - 1, Math.max(0, time * fps));
    const i0 = Math.floor(fp);
    const i1 = Math.min(frames - 1, i0 + 1);
    const a = fp - i0;
    const g0 = rec.glass[i0];
    const g1 = rec.glass[i1];
    return [g0[0] + (g1[0] - g0[0]) * a, g0[1] + (g1[1] - g0[1]) * a] as const;
  };

  let playing = false;
  new ResizeObserver(() => {
    renderer.resize();
    if (!playing && shownTime >= 0) paint(shownTime);
  }).observe(canvas);

  const showFinal = () => {
    root.classList.add("is-fallen");
    canvas.style.display = "block";
    paint(duration);
  };

  const play = (
    hooks: { onPour: () => void; onLand: () => void; onDone?: () => void },
    opts?: { rate?: number },
  ) => {
    const rate = opts?.rate ?? 1;
    playing = true;
    root.classList.add("is-playing");
    canvas.style.display = "block";
    const unit = body.offsetWidth / 100;
    let t = 0;
    let last = 0;
    let poured = false;
    let landed = false;
    const frame = (now: number) => {
      // Real time, but a hidden or throttled tab resumes instead of jumping ahead.
      if (last) t += Math.min(0.05, (now - last) / 1000) * rate;
      last = now;
      if (!poured && t >= rec.pour) {
        poured = true;
        hooks.onPour();
      }
      if (!landed && t >= rec.land) {
        landed = true;
        hooks.onLand();
      }
      const [th, slide] = glassAt(t);
      body.style.transform = `translate(${(slide * unit).toFixed(2)}px, 0) rotate(${th.toFixed(4)}rad)`;
      paint(Math.min(t, duration));
      if (t >= duration) {
        playing = false;
        body.style.transform = "";
        root.classList.remove("is-playing");
        root.classList.add("is-fallen");
        if (!poured) hooks.onPour();
        if (!landed) hooks.onLand();
        hooks.onDone?.();
        return;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };

  return { play, showFinal };
}
