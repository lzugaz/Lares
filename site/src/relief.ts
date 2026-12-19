import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderer,
} from "three";
import { drawHeightMap, SCENE_H, SCENES, TEX_W } from "./motifs";

const TEX_H = SCENE_H * SCENES;

const vert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const frag = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes;
uniform vec2 uView;
uniform vec2 uCenter;
uniform vec2 uMouse;
uniform float uLamp;
uniform float uTime, uVel, uIntro, uHeightPx, uDpr, uAspect;
varying vec2 vUv;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){ float a = 0.5, s = 0.0; for(int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float bump(vec2 q){ return fbm(q * 0.022) * 0.65 + fbm(q * 0.13) * 0.35; }

vec2 toTex(vec2 uv){ return vec2(uCenter.x + (uv.x - 0.5) * uView.x, uCenter.y - (uv.y - 0.5) * uView.y); }
float H(vec2 t){ return texture2D(uTex, t).r * uIntro; }

void main(){
  vec2 uv = vUv;
  uv.x += sin(uv.y * 9.0 + uTime * 0.6) * uVel * 0.0016;
  uv.y += sin(uv.x * 7.0 - uTime * 0.5) * uVel * 0.0012;
  vec2 t = toTex(uv);
  vec2 px = uView / uRes; // texture uv per device pixel
  float h = H(t);

  float e1 = 1.5 * uDpr, e2 = 5.0 * uDpr;
  vec2 gA = vec2(H(t + vec2(px.x * e1, 0.0)) - H(t - vec2(px.x * e1, 0.0)), H(t + vec2(0.0, px.y * e1)) - H(t - vec2(0.0, px.y * e1))) / (2.0 * e1);
  vec2 gB = vec2(H(t + vec2(px.x * e2, 0.0)) - H(t - vec2(px.x * e2, 0.0)), H(t + vec2(0.0, px.y * e2)) - H(t - vec2(0.0, px.y * e2))) / (2.0 * e2);
  vec2 g = (gA * 0.55 + gB * 1.0) * uHeightPx;
  vec3 n = normalize(vec3(-g.x, g.y, 1.0));

  // plaster micro-relief, anchored to the wall
  vec2 q = t * vec2(float(${TEX_W}), float(${TEX_H}));
  float b0 = bump(q);
  vec2 gp = vec2(bump(q + vec2(1.4, 0.0)) - b0, bump(q + vec2(0.0, 1.4)) - b0);
  n = normalize(n + vec3(-gp.x, gp.y, 0.0) * 0.75);

  // light: dim ambient raking light + a low lamp that follows the pointer.
  // uLamp = 0 gives the evenly lit wall (reduced motion); 1 = lamp on a dim wall.
  vec2 sp = vec2(uv.x * uAspect, uv.y);
  vec2 mp = vec2(uMouse.x * uAspect, uMouse.y);
  float d = length(mp - sp);
  float atten = 1.0 / (1.0 + d * d * 1.6);
  float lampR = 0.38 * min(uAspect, 1.0); // ~38% of the short side, in height units
  float mask = exp(-pow(d / lampR, 2.0) * 2.2);
  vec3 Lp = normalize(vec3(mp - sp, 0.17)); // lamp sits just above the wall: short raking shadows
  vec3 Ld = normalize(vec3(-0.62, 0.66, 0.42));
  vec3 L = normalize(mix(Ld, Lp, mix(0.25 + 0.5 * atten, 0.08 + 0.86 * mask, uLamp)));

  // cheap raking shadows through the height field
  float sh = 1.0;
  vec2 l2 = normalize(L.xy + vec2(1e-4));
  float slope = L.z / max(length(L.xy), 1e-3);
  for (int i = 1; i <= 7; i++){
    float dd = float(i) * 4.5 * uDpr;
    float hs = H(t + vec2(l2.x, -l2.y) * px * dd) * uHeightPx;
    float lh = h * uHeightPx + slope * dd;
    sh = min(sh, 1.0 - clamp((hs - lh) * 0.35, 0.0, 1.0) * 0.62);
  }

  float shade = dot(n, L) / L.z;
  // contact shadow / cavity
  float r = 11.0 * uDpr;
  float avg = (H(t + vec2(px.x * r, 0.0)) + H(t - vec2(px.x * r, 0.0)) + H(t + vec2(0.0, px.y * r)) + H(t - vec2(0.0, px.y * r))) * 0.25;
  float ao = 1.0 - clamp((avg - h) * 1.5, 0.0, 0.35);

  float cloud = fbm(q * 0.0035 + 3.0);
  vec3 plaster = mix(vec3(0.915, 0.895, 0.86), vec3(0.835, 0.815, 0.775), cloud * 1.15);
  float light = (0.84 + 0.26 * atten) * (0.55 + 0.45 * clamp(shade, 0.0, 1.8));
  vec3 col = plaster * light * ao * mix(1.0, sh, 0.9);
  // faint sage tint where the relief falls into shadow, warm where it catches light
  float sd = clamp(1.0 - shade * sh, 0.0, 1.0);
  col *= mix(vec3(1.0), vec3(0.9, 0.95, 0.9), sd * 0.9);
  col += vec3(0.04, 0.032, 0.012) * clamp(shade - 1.0, 0.0, 1.0) * h;
  // away from the lamp the carving washes out to flat white plaster
  vec3 flatWall = vec3(0.935, 0.92, 0.89) * (0.97 + 0.06 * cloud);
  col = mix(col, flatWall, (1.0 - mask) * 0.86 * uLamp);
  col += (hash(gl_FragCoord.xy) - 0.5) * 0.018;
  col *= 1.0 - 0.14 * pow(length(vUv - 0.5) * 1.35, 2.0);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export type SceneMap = { top: number; scene: number }[];

export class Relief {
  private renderer: WebGLRenderer;
  private material: ShaderMaterial;
  private scene = new Scene();
  private camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mouse = new Vector2(0.62, 0.7);
  private mouseTarget = new Vector2(0.62, 0.7);
  private coord = 0;
  private coordTarget = 0;
  private vel = 0;
  private introTarget = 1;
  private intro = 0;
  private time = 0;
  private dpr = 1;
  private frameAcc = 0;
  private frameN = 0;
  private maxDpr: number;
  private touch: boolean;
  private lastRender = 0;
  reduced: boolean;

  constructor(canvas: HTMLCanvasElement, reduced: boolean) {
    this.reduced = reduced;
    this.touch = matchMedia("(hover: none), (pointer: coarse)").matches;
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.maxDpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxTex = this.renderer.capabilities.maxTextureSize;
    if (maxTex < TEX_H) throw new Error("texture too large");

    const hm = document.createElement("canvas");
    drawHeightMap(hm);
    const tex = new CanvasTexture(hm);
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.minFilter = LinearFilter;
    tex.magFilter = LinearFilter;

    this.material = new ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTex: { value: tex },
        uRes: { value: new Vector2(1, 1) },
        uView: { value: new Vector2(1, 1) },
        uCenter: { value: new Vector2(0.5, 0.1) },
        uMouse: { value: new Vector2(0.62, 0.7) },
        uLamp: { value: reduced ? 0 : 1 },
        uTime: { value: 0 },
        uVel: { value: 0 },
        uIntro: { value: 0 },
        uHeightPx: { value: 26 },
        uDpr: { value: 1 },
        uAspect: { value: 1.6 },
      },
    });
    this.scene.add(new Mesh(new PlaneGeometry(2, 2), this.material));
    this.dpr = this.maxDpr;
    this.resize();
    addEventListener("resize", () => this.resize());
    if (!this.touch && !reduced) {
      addEventListener("pointermove", (e) => {
        if (e.pointerType === "touch") return;
        this.mouseTarget.set(e.clientX / innerWidth, 1 - e.clientY / innerHeight);
      });
    }
  }

  private lastW = 0;
  private lastH = 0;

  private resize() {
    const w = innerWidth;
    const h = innerHeight;
    // iOS fires resize every time the toolbar collapses; rebuilding the canvas each time causes
    // jumps and memory churn, and the fixed canvas simply stretches the few pixels meanwhile.
    if (this.touch && this.lastW === w && Math.abs(h - this.lastH) < this.lastH * 0.2) return;
    this.lastW = w;
    this.lastH = h;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    const u = this.material.uniforms;
    const bw = w * this.dpr;
    const bh = h * this.dpr;
    u.uRes.value.set(bw, bh);
    u.uDpr.value = this.dpr;
    u.uAspect.value = w / h;
    // portrait phones show a narrower slice of the wall so the carving stays legible
    const frac = w / h < 0.8 ? 0.62 : w / h < 1.2 ? 0.8 : 1;
    u.uView.value.set(frac, frac * (h / w) * (TEX_W / TEX_H));
    u.uHeightPx.value = 9 * this.dpr;
    this.renderNow();
  }

  setIntro(v: number) {
    this.introTarget = v;
    if (this.reduced) this.intro = v;
  }

  /** scene coordinate: 0 = scene 0 centred, 1 = scene 1 centred, ... */
  setCoord(c: number) {
    this.coordTarget = c;
    if (this.reduced) {
      this.coord = c;
      this.renderNow();
    }
  }

  private writeUniforms() {
    const u = this.material.uniforms;
    const portrait = innerWidth / innerHeight < 0.8;
    const cy = ((this.coord + 0.5) * SCENE_H) / TEX_H;
    const drift = this.reduced ? 0 : Math.sin(this.time * 0.07) * 0.012;
    u.uCenter.value.set(portrait ? 0.5 + drift * 4 : 0.5 + drift, cy);
    u.uMouse.value.copy(this.mouse);
    u.uTime.value = this.time;
    u.uVel.value = this.vel;
    u.uIntro.value = this.intro;
  }

  renderNow() {
    this.writeUniforms();
    this.renderer.render(this.scene, this.camera);
  }

  /** Called every animation frame (dt in seconds). */
  tick(dt: number) {
    if (document.hidden) return;
    if (this.reduced) {
      if (Math.abs(this.intro - this.introTarget) > 0.001) {
        this.intro = this.introTarget;
        this.renderNow();
      }
      return;
    }
    this.time += dt;
    if (this.touch) {
      this.mouse.set(
        0.5 + 0.38 * Math.cos(this.time * 0.3),
        0.55 + 0.3 * Math.sin(this.time * 0.23),
      );
    } else {
      const k = 1 - Math.exp(-dt * 4);
      this.mouse.lerp(this.mouseTarget, k);
    }
    const kc = 1 - Math.exp(-dt * 5);
    const prev = this.coord;
    this.coord += (this.coordTarget - this.coord) * kc;
    const v = ((this.coord - prev) / Math.max(dt, 1e-3)) * 0.6;
    this.vel += (Math.max(-3, Math.min(3, v)) - this.vel) * 0.15;
    this.intro += (this.introTarget - this.intro) * (1 - Math.exp(-dt * 1.6));

    // adaptive quality: step the pixel ratio down if frames are consistently slow
    this.frameAcc += dt;
    if (++this.frameN === 90) {
      const avg = this.frameAcc / this.frameN;
      if (avg > 0.026 && this.dpr > 1) {
        this.dpr = Math.max(1, this.dpr - 0.5);
        this.resize();
      }
      this.frameAcc = 0;
      this.frameN = 0;
    }
    this.lastRender = this.time;
    this.renderNow();
  }

  get lastFrame() {
    return this.lastRender;
  }
}
