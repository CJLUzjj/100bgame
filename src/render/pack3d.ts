import { byId, cacheGet, cachePut, mobileRender, motion, rgba, TAU } from './art';
import { MOUTH_COLORS, packLabelPair, packLabels, packSpin, packThumb, paintEarth, paintLabelSquare } from './packArt';

export const PACK_VS = `
attribute vec3 aP;
uniform mat3 uM;uniform float uTear,uPass,uFly,uAspect,uKappa,uScale;
varying vec2 vUV;varying float vSide,vTheta;
const float HH=1.4423;const float V0=.118;
float pillow(vec2 uv){float x=abs(uv.x*2.-1.);float fu=pow(max(1.-x*x*x,0.),.7);float gv=smoothstep(.085,.22,uv.y)*smoothstep(.915,.78,uv.y);return .17*fu*gv+.004;}
void main(){
  vec2 uv=aP.xy;
  vec3 p=vec3(uv.x*2.-1.,(1.-2.*uv.y)*HH,aP.z*pillow(uv));
  float th=0.;
  if(uPass>.5){
    float px=uTear*2.-1.,yl=(1.-2.*V0)*HH,d=max(0.,px-p.x),k=max(uKappa,.001),h=p.y-yl;
    th=k*d;
    if(d>0.){p.xy=vec2(px,yl)+vec2(-sin(th)/k,(1.-cos(th))/k)+h*vec2(sin(th),cos(th));p.z+=d*.24;}
    p.xy+=uFly*vec2(1.5,2.4);p.z+=uFly*.9;
  }
  vTheta=th;vUV=uv;vSide=aP.z;
  vec3 q=uM*(p*uScale);
  float w=9.-q.z;
  gl_Position=vec4(q.x*4.333/uAspect,q.y*4.333,-q.z*.3,w);
}`;

export const PACK_FS = /* @__PURE__ */ (() => {
  const prec = mobileRender ? 'mediump' : 'highp';
  return `
precision ${prec} float;
uniform sampler2D uTex,uTexB,uTexE,uTexN;uniform highp mat3 uM;uniform highp float uTear,uPass;uniform float uTime,uAlpha,uSpin;uniform vec3 uGlow;
varying vec2 vUV;varying float vSide,vTheta;
const float HH=1.4423;const float V0=.118;
float tri(float x){return abs(fract(x)-.5)*2.;}
vec2 globe(vec2 uv){return (vec2(uv.x*2.-1.,(1.-2.*uv.y)*HH)-vec2(0.,.2))/.46;}
void main(){
  vec2 uv=vUV;
  float zz=.011*tri(uv.x*26.);
  if(uv.y<zz||uv.y>1.-zz)discard;
  float jag=V0+.008*(tri(uv.x*23.7)-.5)+.005*(tri(uv.x*61.3+.3)-.5);
  bool strip=uv.y<jag;
  if(uPass<.5){if(strip&&uv.x<uTear)discard;}else{if(!strip||uv.x>uTear)discard;}
  vec4 nm=texture2D(uTexN,uv);
  vec2 nxy=(vSide>0.&&uSpin>-1500.?nm.ba:nm.rg)*2.-1.;
  vec3 N=vec3(nxy,sqrt(max(.001,1.-dot(nxy,nxy))));
  if(uPass>.5){float c=cos(vTheta),s=sin(vTheta);N.xy=vec2(N.x*c+N.y*s,-N.x*s+N.y*c);}
  if(vSide<0.)N=-N;
  vec3 Nw=normalize(uM*N);
  bool inner=Nw.z<0.;
  if(inner)Nw=-Nw;
  vec3 alb=vSide>0.?texture2D(uTex,uv).rgb:texture2D(uTexB,vec2(1.-uv.x,uv.y)).rgb;
  vec3 L1=normalize(vec3(-.5,.75,.8)),L2=normalize(vec3(.75,.15,.5)),V=vec3(0.,0.,1.);
  float diff=.5+.5*max(dot(Nw,L1),0.)+.12*max(dot(Nw,L2),0.);
  float sp=pow(max(dot(Nw,normalize(L1+V)),0.),70.)*1.1+pow(max(dot(Nw,normalize(L2+V)),0.),22.)*.22;
  vec3 R=reflect(-V,Nw);
  float env=pow(.5+.5*sin(R.y*7.+R.x*3.5+1.2),7.)*.27+pow(.5+.5*sin(R.x*5.-R.y*2.+3.),10.)*.12;
  float fres=pow(1.-Nw.z,3.);
  vec3 col=alb*diff+(sp+env)*vec3(1.,.97,.92)+fres*vec3(.62,.68,1.)*.38;
  if(vSide>0.){
    vec2 e=globe(uv);float r=length(e);
    if(r<1.&&uSpin>-500.){
      vec3 n=vec3(e,sqrt(max(0.,1.-r*r)));
      vec3 t=vec3(n.x*.917-n.y*.399,n.x*.399+n.y*.917,n.z);
      float a=uSpin<-9.?uTime*.2+1.9:uSpin+.32*sin(uTime*.35);
      vec3 q=vec3(t.x*cos(a)+t.z*sin(a),t.y,-t.x*sin(a)+t.z*cos(a));
      vec3 tex=texture2D(uTexE,vec2(atan(q.x,q.z)/6.2832+.5,.5-asin(clamp(q.y,-1.,1.))/3.1416)).rgb;
      vec3 Ns=normalize(uM*n);if(Ns.z<0.)Ns=-Ns;
      float day=smoothstep(-.3,.55,dot(Ns,L1));
      float sea=step(tex.r*1.45,tex.b)*step(tex.g,tex.b);
      vec3 ec=tex*(.26+.9*day)+sea*pow(max(dot(Ns,normalize(L1+V)),0.),34.)*.7+pow(max(dot(Ns,normalize(L1+V)),0.),120.)*.5;
      ec=mix(ec,vec3(.5,.76,1.),pow(1.-Ns.z,2.3)*.8);
      col=mix(col,ec,smoothstep(1.,.965,r));
    }
  }
  if(inner)col=vec3(.74,.76,.9)*(.3+.45*diff)+uGlow*.75+sp*.3;
  float edge=smoothstep(.0055,.0,abs(uv.y-jag))*step(uv.x,uTear+.004);
  col=mix(col,vec3(.96,.95,1.),edge*.85);
  gl_FragColor=vec4(col*uAlpha,uAlpha);
}`;
})();

const NORMAL_MAP_SIZE = 256;
let cachedPackNormalMap: Uint8Array | null = null;

function getPackNormalMap(): Uint8Array {
  if (cachedPackNormalMap) return cachedPackNormalMap;
  const N = NORMAL_MAP_SIZE;
  const HH = 1.4423;
  const e = 0.0022;
  const smoothstep = (e0: number, e1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const prepU = (u: number) => {
    const x = Math.abs(u * 2 - 1);
    const gx = (u * 2 - 1) / 0.46;
    return {
      fu: Math.pow(Math.max(1 - x * x * x, 0), 0.7),
      sin276: 0.0055 * Math.sin(u * 276.46),
      u58: u * 58,
      u7: u * 7,
      gx2: gx * gx,
    };
  };
  const prepV = (v: number) => {
    const seal = 1 - smoothstep(0.083, 0.092, v) * smoothstep(0.917, 0.908, v);
    const dS = Math.min(Math.abs(v - 0.09), Math.abs(v - 0.91));
    const gy = ((1 - 2 * v) * HH - 0.2) / 0.46;
    return {
      gv: smoothstep(0.085, 0.22, v) * smoothstep(0.915, 0.78, v),
      seal,
      wrinkleAmp: (1 - seal) * 0.0024 * Math.exp(-dS * 11),
      sinV9: Math.sin(v * 9) * 1.6,
      v5Sin11: v * 5 + Math.sin(v * 11) * 2,
      gy2: gy * gy,
    };
  };
  type US = ReturnType<typeof prepU>;
  type VS = ReturnType<typeof prepV>;
  const uC: US[] = new Array(N);
  const uP: US[] = new Array(N);
  const uM: US[] = new Array(N);
  const vC: VS[] = new Array(N);
  const vP: VS[] = new Array(N);
  const vM: VS[] = new Array(N);
  for (let i = 0; i < N; i++) {
    const c = (i + 0.5) / N;
    uC[i] = prepU(c);
    uP[i] = prepU(c + e);
    uM[i] = prepU(c - e);
    vC[i] = prepV(c);
    vP[i] = prepV(c + e);
    vM[i] = prepV(c - e);
  }
  const hAt = (U: US, V: VS): [number, number] => {
    const base =
      0.17 * U.fu * V.gv +
      0.004 +
      V.seal * U.sin276 +
      V.wrinkleAmp * Math.sin(U.u58 + V.sinV9) +
      0.0035 * Math.sin(U.u7 + V.v5Sin11);
    const r2 = U.gx2 + V.gy2;
    return [base, r2 < 1 ? base + 0.21 * Math.sqrt(1 - r2) : base];
  };
  const inv4e = 1 / (4 * e);
  const inv4eHH = 1 / (4 * e * HH);
  const packByte = (v: number): number => Math.round((v * 0.5 + 0.5) * 255);
  const data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) {
    const vc = vC[j]!;
    const vp = vP[j]!;
    const vm = vM[j]!;
    for (let i = 0; i < N; i++) {
      const uc = uC[i]!;
      const [bxp, gxp] = hAt(uP[i]!, vc);
      const [bxm, gxm] = hAt(uM[i]!, vc);
      const [byp, gyp] = hAt(uc, vp);
      const [bym, gym] = hAt(uc, vm);
      const bhx = (bxp - bxm) * inv4e;
      const bhy = -(byp - bym) * inv4eHH;
      const blen = Math.hypot(-bhx, -bhy, 1);
      const ghx = (gxp - gxm) * inv4e;
      const ghy = -(gyp - gym) * inv4eHH;
      const glen = Math.hypot(-ghx, -ghy, 1);
      const idx = (j * N + i) * 4;
      data[idx] = packByte(-bhx / blen);
      data[idx + 1] = packByte(-bhy / blen);
      data[idx + 2] = packByte(-ghx / glen);
      data[idx + 3] = packByte(-ghy / glen);
    }
  }
  cachedPackNormalMap = data;
  return data;
}

function uploadPackNormalMap(gl: WebGLRenderingContext): WebGLTexture | null {
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    NORMAL_MAP_SIZE,
    NORMAL_MAP_SIZE,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    getPackNormalMap(),
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

const UNIFORM_NAMES = [
  'uM',
  'uTear',
  'uPass',
  'uFly',
  'uAspect',
  'uKappa',
  'uScale',
  'uTime',
  'uAlpha',
  'uGlow',
  'uTex',
  'uTexB',
  'uTexE',
  'uTexN',
  'uSpin',
] as const;

export type PackUniforms = Record<(typeof UNIFORM_NAMES)[number], WebGLUniformLocation | null>;

export interface PackRuntimeHooks {
  getScreen: () => string;
  isOpening: () => boolean;
  isGripped: () => boolean;
  isSwapping: () => boolean;
  isChestBusy: () => boolean;
  isDialogOpen: () => boolean;
  getProgress: () => number;
  getGlowTier: () => number;
  getStage: () => HTMLElement;
  getPouch: () => HTMLElement;
  onChestContextLost: (canvas: HTMLCanvasElement) => void;
}

export const packRuntime: PackRuntimeHooks = {
  getScreen: () => 'home',
  isOpening: () => false,
  isGripped: () => false,
  isSwapping: () => false,
  isChestBusy: () => false,
  isDialogOpen: () => false,
  getProgress: () => 0,
  getGlowTier: () => 0,
  getStage: () => byId('stage'),
  getPouch: () => byId('pouch'),
  onChestContextLost: () => {},
};

type RecoverableCanvas = HTMLCanvasElement & { _recoverBound?: boolean };

export interface Pack3dState {
  packKey: string;
  ok: boolean;
  gl: WebGLRenderingContext | null;
  canvas: RecoverableCanvas | null;
  fallback: HTMLImageElement | null;
  u: PackUniforms;
  tex: [WebGLTexture | null, WebGLTexture | null, WebGLTexture | null];
  face: number;
  spin: number;
  fly: number;
  flyStart: number;
  glow: [number, number, number];
  last: number;
  raf: number;
  count: number;
  active?: number;
  drawn?: number;
  mouthDirty?: boolean;
}

export const pack3d: Pack3dState = {
  packKey: 'base:1',
  ok: false,
  gl: null,
  canvas: null,
  fallback: null,
  u: {} as PackUniforms,
  tex: [null, null, null],
  face: 0,
  spin: 1,
  fly: 0,
  flyStart: 0,
  glow: [0.5, 0.55, 0.8],
  last: 0,
  raf: 0,
  count: 0,
};

function compileProgram(gl: WebGLRenderingContext): WebGLProgram {
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || 'Shader compile error');
    }
    return sh;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, PACK_VS));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, PACK_FS));
  gl.bindAttribLocation(prog, 0, 'aP');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || 'Program link error');
  }
  gl.useProgram(prog);
  return prog;
}

function buildMesh(gl: WebGLRenderingContext, NU: number, NV: number): number {
  const verts: number[] = [];
  for (const side of [1, -1]) {
    for (let j = 0; j < NV; j++) {
      for (let i = 0; i < NU; i++) {
        const u0 = i / NU;
        const u1 = (i + 1) / NU;
        const v0 = j / NV;
        const v1 = (j + 1) / NV;
        if (side > 0) {
          verts.push(u0, v0, side, u1, v0, side, u1, v1, side, u0, v0, side, u1, v1, side, u0, v1, side);
        } else {
          verts.push(u0, v0, side, u1, v1, side, u1, v0, side, u0, v0, side, u0, v1, side, u1, v1, side);
        }
      }
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  return verts.length / 3;
}

function collectUniforms(gl: WebGLRenderingContext, prog: WebGLProgram): PackUniforms {
  const u = {} as PackUniforms;
  for (const name of UNIFORM_NAMES) u[name] = gl.getUniformLocation(prog, name);
  return u;
}

export function initPack3d(): boolean {
  const canvas = byId<RecoverableCanvas>('pack3d');
  try {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!gl) return false;
    const prog = compileProgram(gl);
    pack3d.count = mobileRender ? buildMesh(gl, 28, 48) : buildMesh(gl, 44, 72);
    pack3d.u = collectUniforms(gl, prog);
    pack3d.tex = [gl.createTexture(), gl.createTexture(), gl.createTexture()];
    gl.uniform1i(pack3d.u.uTex, 0);
    gl.uniform1i(pack3d.u.uTexB, 1);
    gl.uniform1i(pack3d.u.uTexE, 2);
    gl.uniform1i(pack3d.u.uTexN, 3);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, pack3d.tex[2]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paintEarth());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    uploadPackNormalMap(gl);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.frontFace(gl.CW);
    gl.cullFace(gl.BACK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    pack3d.gl = gl;
    pack3d.canvas = canvas;
    pack3d.ok = true;
    paintPackTextures();
    if (!canvas._recoverBound) {
      canvas._recoverBound = true;
      canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        pack3d.ok = false;
        showPackFallback();
      });
      canvas.addEventListener('webglcontextrestored', () => {
        if (initPack3d()) {
          hidePackFallback();
          wakePack();
        }
      });
    }
    return true;
  } catch {
    pack3d.ok = false;
    return false;
  }
}

let labelWarmTimer: ReturnType<typeof setTimeout> | 0 = 0;

export function clearWarmPackLabels(): void {
  if (labelWarmTimer) {
    clearTimeout(labelWarmTimer);
    labelWarmTimer = 0;
  }
}

export function warmPackLabels(keys: string[]): void {
  clearWarmPackLabels();
  if (document.hidden) return;
  const warm = [pack3d.packKey, ...keys.filter((k) => k !== pack3d.packKey)].slice(0, 4);
  const next = () => {
    if (document.hidden || packRuntime.getScreen() !== 'home') return;
    if (
      packRuntime.isOpening() ||
      packRuntime.isGripped() ||
      packRuntime.isSwapping() ||
      packRuntime.isChestBusy() ||
      packRuntime.isDialogOpen() ||
      performance.now() < miniInputUntil
    ) {
      labelWarmTimer = setTimeout(next, 300);
      return;
    }
    const key = warm.find((k) => !packLabels.has(k));
    if (key) {
      packLabelPair(key);
      labelWarmTimer = setTimeout(next, 220);
    }
  };
  labelWarmTimer = setTimeout(next, 1000);
}

export function uploadPackTexture(
  gl: WebGLRenderingContext,
  tex: WebGLTexture | null,
  source: TexImageSource,
): void {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

export function paintPackTextures(): void {
  if (!pack3d.ok || !pack3d.gl) {
    if (pack3d.fallback) showPackFallback();
    return;
  }
  const gl = pack3d.gl;
  const pair = packLabelPair(pack3d.packKey);
  pair.forEach((c, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    uploadPackTexture(gl, pack3d.tex[i]!, c);
  });
}

export function showPackFallback(): void {
  const c = byId<RecoverableCanvas>('pack3d');
  if (!pack3d.fallback) {
    const img = document.createElement('img');
    img.className = 'pack-fallback';
    img.alt = '';
    c.insertAdjacentElement('afterend', img);
    pack3d.fallback = img;
  }
  pack3d.canvas = c;
  pack3d.fallback.src = packThumb(pack3d.packKey);
  pack3d.fallback.hidden = false;
  c.style.visibility = 'hidden';
}

export function hidePackFallback(): void {
  if (pack3d.fallback) {
    pack3d.fallback.remove();
    pack3d.fallback = null;
  }
  byId('pack3d').style.visibility = '';
}

export function sizePack3d(): void {
  if (!pack3d.ok || !pack3d.canvas) return;
  const c = pack3d.canvas;
  const dpr = Math.min(window.devicePixelRatio || 1, mobileRender ? 1.5 : 2);
  const w = Math.round(c.clientWidth * dpr);
  const h = Math.round(c.clientHeight * dpr);
  if (w && h && (c.width !== w || c.height !== h)) {
    c.width = w;
    c.height = h;
  }
}

export function drawPack3d(now: number): void {
  const gl = pack3d.gl;
  const u = pack3d.u;
  const c = pack3d.canvas;
  if (!gl || !c) return;
  sizePack3d();
  if (!c.width || !c.height) return;
  const t = now / 1000;
  const dt = Math.min(0.05, Math.max(0, (now - pack3d.last) / 1000));
  pack3d.last = now;
  const still = motion.matches;
  const progress = packRuntime.getProgress();
  const target = packRuntime.isGripped() || progress > 0 || packRuntime.isOpening() ? 1 : 0;
  pack3d.face += (target - pack3d.face) * (still ? 1 : 1 - Math.exp(-dt * 11));
  pack3d.spin *= still ? 0 : Math.exp(-dt * 3.4);
  if (pack3d.spin < 0.001) pack3d.spin = 0;
  const loose = 1 - pack3d.face;
  const yaw = (still ? 0 : 0.44 * Math.sin(t * 0.85)) * loose - 6.2 * pack3d.spin * pack3d.spin;
  const pitch = (still ? 0 : 0.09 * Math.sin(t * 0.6 + 1) - 0.05) * loose;
  const roll = -0.07 * loose;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  const cz = Math.cos(roll);
  const sz = Math.sin(roll);
  const m = [
    cy * cz + sy * sx * sz,
    cx * sz,
    -sy * cz + cy * sx * sz,
    -cy * sz + sy * sx * cz,
    cx * cz,
    sy * sz + cy * sx * cz,
    sy * cx,
    -sx,
    cy * cx,
  ];
  pack3d.fly = pack3d.flyStart ? Math.min(1, Math.pow((now - pack3d.flyStart) / 430, 1.4)) : 0;
  if (progress > 0) gl.disable(gl.CULL_FACE);
  else gl.enable(gl.CULL_FACE);
  gl.viewport(0, 0, c.width, c.height);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.uniformMatrix3fv(u.uM, false, m);
  gl.uniform1f(u.uAspect, c.width / c.height);
  gl.uniform1f(u.uTear, progress);
  gl.uniform1f(u.uKappa, 0.55 + 1.25 * progress);
  gl.uniform1f(u.uScale, 1 - 0.45 * pack3d.spin);
  gl.uniform1f(u.uTime, t % 628.3185);
  gl.uniform1f(u.uSpin, packSpin(pack3d.packKey));
  const shine = Math.min(1, progress * 3);
  gl.uniform3f(u.uGlow, pack3d.glow[0] * shine, pack3d.glow[1] * shine, pack3d.glow[2] * shine);
  gl.uniform1f(u.uPass, 0);
  gl.uniform1f(u.uFly, 0);
  gl.uniform1f(u.uAlpha, 1);
  gl.drawArrays(gl.TRIANGLES, 0, pack3d.count);
  if (progress > 0 && pack3d.fly < 1) {
    gl.uniform1f(u.uPass, 1);
    gl.uniform1f(u.uFly, pack3d.fly);
    gl.uniform1f(u.uAlpha, 1 - pack3d.fly);
    gl.drawArrays(gl.TRIANGLES, 0, pack3d.count);
  }
}

interface MouthMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
  star: boolean;
}

let motes: MouthMote[] = [];
let moteLast = 0;
let moteBurst = 0;

export function clearMouthFx(): void {
  motes.length = 0;
  pack3d.mouthDirty = false;
  const c = byId<HTMLCanvasElement>('ribbons');
  const ctx = c.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, c.width, c.height);
  c.width = c.height = 1;
}

export function drawMouthLight(now: number): void {
  const c = byId<HTMLCanvasElement>('ribbons');
  const ctx = c.getContext('2d')!;
  const dpr = Math.min(window.devicePixelRatio || 1, mobileRender ? 1.5 : 2);
  const w = Math.round(c.clientWidth * dpr);
  const h = Math.round(c.clientHeight * dpr);
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, c.clientWidth, c.clientHeight);
  const dt = Math.min(0.05, Math.max(0, (now - moteLast) / 1000));
  moteLast = now;
  const progress = packRuntime.getProgress();
  if (motion.matches || (progress <= 0 && !motes.length)) return;
  const box = c.getBoundingClientRect();
  const pr = packRuntime.getPouch().getBoundingClientRect();
  const colors = MOUTH_COLORS[packRuntime.getGlowTier()]!;
  const burst = pack3d.flyStart ? Math.min(1, (now - pack3d.flyStart) / 420) : 0;
  const eb = 1 - Math.pow(1 - burst, 3);
  const x0 = pr.x - box.x + pr.width * 0.04;
  const x1 = pr.x - box.x + pr.width * Math.max(0.1, progress * 0.97);
  const y = pr.y - box.y + pr.height * 0.135;

  if (progress > 0) {
    const shine = Math.min(1, progress * 3) * (1 - burst * 0.5);
    const rays = 11;
    const span = x1 - x0;
    for (let i = 0; i < rays; i++) {
      const f = (i + 0.5) / rays;
      const bx = x0 + span * f;
      const color = colors[i % colors.length]!;
      const angle =
        -Math.PI / 2 + (f - 0.5) * (0.55 + eb * 1.5) + Math.sin(now * 0.0014 + i * 2.1) * 0.07;
      const length =
        pr.height * (0.3 + 0.55 * progress) * (1 + 0.25 * Math.sin(now * 0.003 + i * 1.7)) +
        eb * innerHeight * 0.9;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const near = (span / rays) * 0.6;
      const far = near + length * (0.07 + eb * 0.05);
      const g = ctx.createLinearGradient(bx, y, bx + dx * length, y + dy * length);
      g.addColorStop(0, rgba(color, 0.62 * shine));
      g.addColorStop(0.35, rgba(color, 0.3 * shine));
      g.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(bx + dy * near, y - dx * near);
      ctx.lineTo(bx + dx * length + dy * far, y + dy * length - dx * far);
      ctx.lineTo(bx + dx * length - dy * far, y + dy * length + dx * far);
      ctx.lineTo(bx - dy * near, y + dx * near);
      ctx.closePath();
      ctx.fill();
    }
    const cxm = (x0 + x1) / 2;
    const glow = ctx.createRadialGradient(cxm, y, 0, cxm, y, span * 0.7 + 20);
    glow.addColorStop(0, `rgba(255,255,255,${0.9 * shine})`);
    glow.addColorStop(0.3, rgba(colors[0]!, 0.5 * shine));
    glow.addColorStop(1, rgba(colors[0]!, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(x0 - 60, y - 70, span + 120, 110);

    let spawn =
      dt * (30 + 90 * progress) * (packRuntime.isGripped() || packRuntime.isOpening() ? 1 : 0.4);
    if (pack3d.flyStart && moteBurst !== pack3d.flyStart) {
      moteBurst = pack3d.flyStart;
      spawn += 110;
    }
    for (let n = Math.floor(spawn) + (Math.random() < spawn % 1 ? 1 : 0); n > 0; n--) {
      const fast = !!pack3d.flyStart;
      const a = -Math.PI / 2 + (Math.random() - 0.5) * (fast ? 2.2 : 1);
      const v = (fast ? 260 : 70) + Math.random() * (fast ? 620 : 170);
      motes.push({
        x: x0 + Math.random() * span,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        age: 0,
        life: 0.5 + Math.random() * 0.9,
        size: 1.2 + Math.random() * 3.4,
        color: colors[Math.floor(Math.random() * colors.length)]!,
        star: Math.random() < 0.22,
      });
    }
  }

  motes = motes.filter((m) => (m.age += dt) < m.life);
  const cap = mobileRender ? 110 : 230;
  if (motes.length > cap) motes.splice(0, motes.length - cap);
  for (const m of motes) {
    m.vx *= Math.exp(-1.6 * dt);
    m.vy = m.vy * Math.exp(-1.6 * dt) + 60 * dt;
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    const t = m.age / m.life;
    const alpha = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
    const r = m.size * (1.2 - 0.5 * t);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = m.color;
    ctx.beginPath();
    if (m.star) {
      const k = r * 2.4;
      ctx.moveTo(m.x, m.y - k);
      ctx.quadraticCurveTo(m.x, m.y, m.x + k, m.y);
      ctx.quadraticCurveTo(m.x, m.y, m.x, m.y + k);
      ctx.quadraticCurveTo(m.x, m.y, m.x - k, m.y);
      ctx.quadraticCurveTo(m.x, m.y, m.x, m.y - k);
    } else {
      ctx.arc(m.x, m.y, r, 0, TAU);
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export function packFrame(now: number): void {
  pack3d.raf = 0;
  if (packRuntime.getScreen() !== 'home' || document.hidden) return;
  const stage = packRuntime.getStage();
  const progress = packRuntime.getProgress();
  const idle =
    progress <= 0 &&
    !packRuntime.isGripped() &&
    !motes.length &&
    !stage.classList.contains('opening') &&
    !stage.classList.contains('swapping');
  if (!idle || !pack3d.active || pack3d.spin > 0.002) pack3d.active = now;
  const minStep = !idle || pack3d.spin > 0.002 ? 0 : 30;
  if (minStep && now - (pack3d.drawn ?? 0) < minStep) {
    pack3d.raf = requestAnimationFrame(packFrame);
    return;
  }
  pack3d.drawn = now;
  if (pack3d.ok && !stage.classList.contains('swapping')) drawPack3d(now);
  if (progress > 0 || motes.length || pack3d.mouthDirty) {
    drawMouthLight(now);
    pack3d.mouthDirty = progress > 0 || motes.length > 0;
  }
  if (
    !motion.matches ||
    progress > 0 ||
    motes.length ||
    (pack3d.face > 0.01 && pack3d.face < 0.99)
  ) {
    pack3d.raf = requestAnimationFrame(packFrame);
  }
}

export function wakePack(): void {
  pack3d.active = performance.now();
  packRuntime.getStage()?.classList.remove('resting');
  if (!pack3d.raf) pack3d.raf = requestAnimationFrame(packFrame);
}

export interface MiniPackItem {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  key: string;
  phase: number;
  roll: number;
  drawnAt?: number | null;
  fallback?: boolean;
}

export interface MiniPackState {
  ok: boolean;
  tried?: boolean;
  gl?: WebGLRenderingContext;
  canvas?: RecoverableCanvas;
  u?: PackUniforms;
  count?: number;
  items: Set<MiniPackItem>;
  tex: Map<string, [WebGLTexture | null, WebGLTexture | null]>;
  raf: number;
  retry?: ReturnType<typeof setTimeout>;
  W: number;
  H: number;
}

export const miniPack: MiniPackState = {
  ok: false,
  items: new Set(),
  tex: new Map(),
  raf: 0,
  W: 300,
  H: 400,
};

export function initMiniPack(): boolean {
  if (miniPack.tried) return miniPack.ok;
  miniPack.tried = true;
  try {
    const canvas = (miniPack.canvas || document.createElement('canvas')) as RecoverableCanvas;
    canvas.width = miniPack.W;
    canvas.height = miniPack.H;
    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) return false;
    const prog = compileProgram(gl);
    miniPack.count = mobileRender ? buildMesh(gl, 20, 32) : buildMesh(gl, 30, 48);
    miniPack.u = collectUniforms(gl, prog);
    gl.uniform1i(miniPack.u.uTex, 0);
    gl.uniform1i(miniPack.u.uTexB, 1);
    gl.uniform1i(miniPack.u.uTexE, 2);
    gl.uniform1i(miniPack.u.uTexN, 3);
    const earth = gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, earth);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paintEarth());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    uploadPackNormalMap(gl);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.frontFace(gl.CW);
    gl.cullFace(gl.BACK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    Object.assign(miniPack, { ok: true, gl, canvas });
    if (!canvas._recoverBound) {
      canvas._recoverBound = true;
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        miniPack.ok = false;
        miniPack.tex.clear();
      });
      canvas.addEventListener('webglcontextrestored', () => {
        miniPack.tried = false;
        miniPack.ok = false;
        miniPack.tex.clear();
        if (initMiniPack()) {
          for (const item of miniPack.items) {
            if (item.fallback || !item.drawnAt) item.drawnAt = 0;
          }
          kickMini();
        }
      });
    }
    return true;
  } catch {
    miniPack.ok = false;
    return false;
  }
}

export function miniTextures(key: string): [WebGLTexture | null, WebGLTexture | null] {
  if (miniPack.tex.has(key)) return cacheGet(miniPack.tex, key)!;
  const gl = miniPack.gl!;
  const pair = ([false, true] as const).map((back) => {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    paintLabelSquare(c, back, key);
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    uploadPackTexture(gl, t, c);
    return t;
  }) as [WebGLTexture | null, WebGLTexture | null];
  cachePut(miniPack.tex, key, pair, mobileRender ? 8 : 16, (old) =>
    old.forEach((t) => gl.deleteTexture(t)),
  );
  return pair;
}

export const miniCache = new Map<string, HTMLCanvasElement>();

export function drawMini(item: MiniPackItem, now: number): void {
  const gl = miniPack.gl!;
  const u = miniPack.u!;
  const t = now / 1000;
  const ph = item.phase;
  const still = motion.matches;
  const [front, back] = miniTextures(item.key);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, front);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, back);
  const lift = item.canvas.matches?.(':hover') ? 1 : 0;
  const yaw = still ? 0 : 0.38 * Math.sin(t * 0.8 + ph);
  const pitch = still ? 0 : 0.08 * Math.sin(t * 0.55 + ph * 1.7) - 0.05;
  const roll = item.roll;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  const cz = Math.cos(roll);
  const sz = Math.sin(roll);
  gl.viewport(0, 0, miniPack.W, miniPack.H);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.uniformMatrix3fv(u.uM, false, [
    cy * cz + sy * sx * sz,
    cx * sz,
    -sy * cz + cy * sx * sz,
    -cy * sz + sy * sx * cz,
    cx * cz,
    sy * sz + cy * sx * cz,
    sy * cx,
    -sx,
    cy * cx,
  ]);
  gl.uniform1f(u.uAspect, miniPack.W / miniPack.H);
  gl.uniform1f(u.uTear, 0);
  gl.uniform1f(u.uKappa, 0.55);
  gl.uniform1f(u.uScale, 1.32 + lift * 0.05);
  gl.uniform1f(u.uTime, (t + ph * 3) % 628.3185);
  gl.uniform3f(u.uGlow, 0, 0, 0);
  gl.uniform1f(u.uPass, 0);
  gl.uniform1f(u.uFly, 0);
  gl.uniform1f(u.uAlpha, 1);
  gl.uniform1f(u.uSpin, packSpin(item.key));
  gl.drawArrays(gl.TRIANGLES, 0, miniPack.count!);

  const c = item.canvas;
  const ctx = item.ctx;
  if (c.width !== Math.round(c.clientWidth * 2)) {
    c.width = Math.round(c.clientWidth * 2);
    c.height = Math.round(c.clientHeight * 2);
  }
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(miniPack.canvas!, 0, 0, c.width, c.height);

  const keep = document.createElement('canvas');
  keep.width = c.width;
  keep.height = c.height;
  keep.getContext('2d')!.drawImage(c, 0, 0);
  cachePut(miniCache, item.key + '|' + item.phase + '|' + c.width, keep, mobileRender ? 24 : 48);
}

const miniSeen = new WeakMap<Element, boolean>();
const miniWatch =
  typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
        for (const e of entries) miniSeen.set(e.target, e.isIntersecting);
        kickMini();
      })
    : null;

export let miniInputUntil = 0;
let miniInputTimer: ReturnType<typeof setTimeout> | 0 = 0;

export function kickMini(): void {
  if (!miniPack.raf && miniPack.items.size && !document.hidden) {
    miniPack.raf = requestAnimationFrame(miniLoop);
  }
}

export function miniLoop(): void {
  miniPack.raf = 0;
  let left = false;
  let rendered = 0;
  let more = false;
  for (const item of [...miniPack.items]) {
    if (!item.canvas.isConnected) {
      miniPack.items.delete(item);
      miniWatch?.unobserve(item.canvas);
      continue;
    }
    const c = item.canvas;
    if (c.closest('[hidden]')) continue;
    if (miniSeen.get(c) === false) {
      left = true;
      continue;
    }
    const w = Math.round(c.clientWidth * 2);
    if (item.drawnAt === w && w) continue;
    if (c.offsetParent === null || !w) {
      left = true;
      continue;
    }
    if (performance.now() < miniInputUntil) {
      if (miniInputTimer) clearTimeout(miniInputTimer);
      miniInputTimer = setTimeout(kickMini, Math.ceil(miniInputUntil - performance.now()) + 1);
      continue;
    }
    const kept = cacheGet(miniCache, item.key + '|' + item.phase + '|' + w);
    if (kept) {
      if (c.width !== w) {
        c.width = w;
        c.height = Math.round(c.clientHeight * 2);
      }
      item.ctx.clearRect(0, 0, c.width, c.height);
      item.ctx.drawImage(kept, 0, 0);
      item.fallback = false;
    } else if (rendered >= (mobileRender ? 1 : 2)) {
      more = true;
      continue;
    } else {
      rendered++;
      if (!miniPack.tried) initMiniPack();
      if (miniPack.ok && miniPack.gl && !miniPack.gl.isContextLost()) {
        drawMini(item, (item.phase * 1.3 + 0.6) * 1000);
        item.fallback = false;
      } else {
        const img = new Image();
        const key = item.key;
        const h = Math.round(c.clientHeight * 2);
        item.fallback = true;
        img.onload = () => {
          if (c.isConnected && item.key === key && key === c.dataset.mini && item.fallback) {
            if (c.width !== w) {
              c.width = w;
              c.height = h;
            }
            item.ctx.clearRect(0, 0, c.width, c.height);
            item.ctx.drawImage(img, c.width * 0.1, c.height * 0.05, c.width * 0.8, c.height * 0.9);
          }
        };
        img.src = packThumb(key);
      }
    }
    item.drawnAt = w;
  }
  if (more) kickMini();
  if (left && !miniWatch && !document.hidden) {
    if (miniPack.retry) clearTimeout(miniPack.retry);
    miniPack.retry = setTimeout(kickMini, 400);
  }
}

export function unmountMiniPack(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  for (const item of miniPack.items) {
    if (item.canvas === canvas) {
      miniPack.items.delete(item);
      miniWatch?.unobserve(canvas);
      break;
    }
  }
}

export function mountMiniPack(
  canvas: HTMLCanvasElement,
  key: string,
  phase = 0,
  roll = 0,
): void {
  miniPack.items.add({ canvas, ctx: canvas.getContext('2d')!, key, phase, roll });
  miniWatch?.observe(canvas);
  canvas.classList.add('mini-sway');
  canvas.style.setProperty('--ph', ((-phase * 1.7) % 5).toFixed(2) + 's');
  if (!miniPack.raf) miniPack.raf = requestAnimationFrame(miniLoop);
}

let miniEventsBound = false;
export function bindMiniPackGlobalEvents(): void {
  if (miniEventsBound) return;
  miniEventsBound = true;
  for (const event of ['touchstart', 'touchend', 'pointerdown', 'pointerup'] as const) {
    document.addEventListener(
      event,
      () => {
        miniInputUntil = performance.now() + 160;
      },
      { capture: true, passive: true },
    );
  }
  document.addEventListener('visibilitychange', () => {
    kickMini();
    if (!document.hidden && miniPack.items.size && !miniPack.raf) {
      miniPack.raf = requestAnimationFrame(miniLoop);
    }
  });
  window.addEventListener('resize', kickMini);
}

export interface Swap3dLayer {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  u: PackUniforms;
  tex: [WebGLTexture | null, WebGLTexture | null];
  key: string | null;
  count: number;
}

export interface Swap3dState {
  layers: [Swap3dLayer, Swap3dLayer] | false | null;
  busy: boolean;
  finish?: (() => void) | null;
  total?: number;
  forceT?: number;
}

export const swap3d: Swap3dState = {
  layers: null,
  busy: false,
};

export function swapLayer(forChest = false): Swap3dLayer | null {
  const canvas = document.createElement('canvas');
  canvas.className = 'swap-layer';
  canvas.hidden = true;
  document.body.appendChild(canvas);
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) {
    canvas.remove();
    return null;
  }
  try {
    const prog = compileProgram(gl);
    const count = mobileRender ? buildMesh(gl, 28, 48) : buildMesh(gl, 44, 72);
    const u = collectUniforms(gl, prog);
    gl.uniform1i(u.uTex, 0);
    gl.uniform1i(u.uTexB, 1);
    gl.uniform1i(u.uTexE, 2);
    gl.uniform1i(u.uTexN, 3);
    const tex: [WebGLTexture | null, WebGLTexture | null] = [
      gl.createTexture(),
      gl.createTexture(),
    ];
    const earth = gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, earth);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paintEarth());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    uploadPackNormalMap(gl);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.frontFace(gl.CW);
    gl.cullFace(gl.BACK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (forChest) {
        packRuntime.onChestContextLost(canvas);
      } else {
        const old = swap3d.layers;
        if (!Array.isArray(old) || !old.some((L) => L.canvas === canvas)) return;
        swap3d.finish?.();
        swap3d.layers = null;
        for (const L of old) L.canvas.remove();
      }
    });
    return { canvas, gl, u, tex, key: null, count };
  } catch (error) {
    canvas.remove();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    throw error;
  }
}

export function initSwap3d(): [Swap3dLayer, Swap3dLayer] | null {
  if (swap3d.layers === null) {
    let a: Swap3dLayer | null = null;
    let b: Swap3dLayer | null = null;
    try {
      a = swapLayer();
      b = a && swapLayer();
      swap3d.layers = a && b ? [a, b] : false;
    } catch {
      swap3d.layers = false;
    }
    if (!swap3d.layers) {
      a?.canvas.remove();
      b?.canvas.remove();
    }
  }
  return swap3d.layers || null;
}

export function swapLayerKey(layer: Swap3dLayer, key: string): void {
  if (layer.key === key) return;
  const gl = layer.gl;
  const pair = packLabelPair(key);
  pair.forEach((c, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    uploadPackTexture(gl, layer.tex[i]!, c);
  });
  layer.key = key;
}

export interface PackPose {
  yaw: number;
  pitch: number;
  roll: number;
  scale: number;
  time: number;
}

export const bigPose = (t: number): PackPose => ({
  yaw: 0.44 * Math.sin(t * 0.85),
  pitch: 0.09 * Math.sin(t * 0.6 + 1) - 0.05,
  roll: -0.07,
  scale: 1,
  time: t,
});

export const miniPose = (
  t: number,
  mini: { phase: number; roll: number },
  lift: number,
): PackPose => ({
  yaw: 0.38 * Math.sin(t * 0.8 + mini.phase),
  pitch: 0.08 * Math.sin(t * 0.55 + mini.phase * 1.7) - 0.05,
  roll: mini.roll,
  scale: 1.32 + lift * 0.05,
  time: t + mini.phase * 3,
});

export interface SwapBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function drawSwapLayer(
  layer: Swap3dLayer,
  rect: SwapBox,
  aspect: number,
  pose: PackPose,
  key: string,
): void {
  const { gl, u, canvas } = layer;
  const lr = canvas.getBoundingClientRect();
  const cssW = lr.width || document.documentElement.clientWidth || innerWidth;
  const cssH = lr.height || document.documentElement.clientHeight || innerHeight;
  const scaleX = canvas.width / Math.max(1, cssW);
  const scaleY = canvas.height / Math.max(1, cssH);
  const { yaw, pitch, roll } = pose;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  const cz = Math.cos(roll);
  const sz = Math.sin(roll);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.viewport(
    Math.round((rect.x - lr.left) * scaleX),
    Math.round(canvas.height - (rect.y - lr.top + rect.h) * scaleY),
    Math.max(1, Math.round(rect.w * scaleX)),
    Math.max(1, Math.round(rect.h * scaleY)),
  );
  gl.uniformMatrix3fv(u.uM, false, [
    cy * cz + sy * sx * sz,
    cx * sz,
    -sy * cz + cy * sx * sz,
    -cy * sz + sy * sx * cz,
    cx * cz,
    sy * sz + cy * sx * cz,
    sy * cx,
    -sx,
    cy * cx,
  ]);
  gl.uniform1f(u.uAspect, aspect);
  gl.uniform1f(u.uTear, 0);
  gl.uniform1f(u.uKappa, 0.55);
  gl.uniform1f(u.uScale, pose.scale);
  gl.uniform1f(u.uTime, pose.time % 628.3185);
  gl.uniform3f(u.uGlow, 0, 0, 0);
  gl.uniform1f(u.uPass, 0);
  gl.uniform1f(u.uFly, 0);
  gl.uniform1f(u.uAlpha, 1);
  gl.uniform1f(u.uSpin, packSpin(key));
  gl.drawArrays(gl.TRIANGLES, 0, layer.count);
}

const SWAP_SHADOW_BIG: [number, number, number, number, string] = [0, 16, 14, 0.24, '58,42,26'];
const SWAP_SHADOW_TRAY: [number, number, number, number, string] = [0, 6, 5, 0.33, '42,26,58'];

export function swapShadow(k: number): string {
  const a = SWAP_SHADOW_BIG;
  const b = SWAP_SHADOW_TRAY;
  const l = (i: 0 | 1 | 2 | 3) => a[i] + (b[i] - a[i]) * k;
  const bRgb = b[4].split(',');
  const rgb = a[4].split(',').map((v, i) => Math.round(+v + (+bRgb[i]! - +v) * k));
  return `drop-shadow(0 ${l(1).toFixed(1)}px ${l(2).toFixed(1)}px rgba(${rgb},${l(3).toFixed(3)}))`;
}

export interface RunPackSwapParams {
  outKey: string;
  inKey: string;
  bigCanvas: HTMLCanvasElement;
  trayCanvas: HTMLCanvasElement;
  trayRect: DOMRect;
  fromMini: { phase: number; roll: number };
  toMini: { phase: number; roll: number };
  onStart: () => void;
  onEnd: () => void;
}

export function runPackSwap({
  outKey,
  inKey,
  bigCanvas,
  trayCanvas,
  trayRect,
  fromMini,
  toMini,
  onStart,
  onEnd,
}: RunPackSwapParams): boolean {
  const layers = initSwap3d();
  if (!layers) return false;
  const [outL, inL] = layers;
  swap3d.busy = true;
  const finish = () => {
    if (!swap3d.busy) return;
    swap3d.busy = false;
    swap3d.finish = null;
    for (const L of layers) {
      L.canvas.hidden = true;
      L.canvas.style.filter = '';
      L.canvas.width = L.canvas.height = 1;
    }
    onEnd();
  };
  swap3d.finish = finish;
  try {
    swapLayerKey(outL, outKey);
    swapLayerKey(inL, inKey);
  } catch {
    finish();
    return false;
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  for (const L of layers) {
    const cssW = L.canvas.clientWidth || document.documentElement.clientWidth || innerWidth;
    const cssH = L.canvas.clientHeight || document.documentElement.clientHeight || innerHeight;
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (L.canvas.width !== w || L.canvas.height !== h) {
      L.canvas.width = w;
      L.canvas.height = h;
    }
  }
  const start = performance.now();
  const total = swap3d.total || 760;
  const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const box = (r: DOMRect): SwapBox => ({ x: r.x, y: r.y, w: r.width, h: r.height });
  const lerpRect = (a: SwapBox, b: SwapBox, e: number, side: number): SwapBox => {
    const x = a.x + (b.x - a.x) * e;
    const y = a.y + (b.y - a.y) * e;
    const w = a.w + (b.w - a.w) * e;
    const h = a.h + (b.h - a.h) * e;
    const arc = Math.sin(Math.PI * e) * side;
    return { x: x + arc, y, w, h };
  };
  const lerpPose = (a: PackPose, b: PackPose, e: number, turn: number): PackPose => ({
    yaw: a.yaw + (b.yaw - a.yaw) * e + turn * Math.PI * 2 * e,
    pitch: a.pitch + (b.pitch - a.pitch) * e,
    roll: a.roll + (b.roll - a.roll) * e,
    scale: a.scale + (b.scale - a.scale) * e,
    time: a.time + (b.time - a.time) * e,
  });
  let started = false;
  const frame = (now: number) => {
    if (swap3d.finish !== finish) return;
    if (
      packRuntime.getScreen() !== 'home' ||
      document.hidden ||
      layers.some((L) => L.gl.isContextLost())
    ) {
      finish();
      return;
    }
    try {
      const T = swap3d.forceT ?? Math.min(1, (performance.now() - start) / total);
      const e = ease(T);
      const t = now / 1000;
      const big = box(bigCanvas.getBoundingClientRect());
      const bigAspect = big.w / big.h;
      const tray = box(trayCanvas.getBoundingClientRect());
      const lift = trayCanvas.matches(':hover') ? 1 : 0;
      const side = Math.min(90, innerWidth * 0.18);
      drawSwapLayer(
        outL,
        lerpRect(big, tray, e, -side),
        bigAspect + (0.75 - bigAspect) * e,
        lerpPose(bigPose(t), miniPose(t, toMini, lift), e, -1),
        outKey,
      );
      outL.canvas.style.filter = swapShadow(e);
      drawSwapLayer(
        inL,
        lerpRect(box(trayRect), big, e, side),
        0.75 + (bigAspect - 0.75) * e,
        lerpPose(miniPose(t, fromMini, 0), bigPose(t), e, 1),
        inKey,
      );
      inL.canvas.style.filter = swapShadow(1 - e);
      if (!started) {
        started = true;
        for (const L of layers) L.canvas.hidden = false;
        onStart();
      }
      if (T < 1) {
        requestAnimationFrame(frame);
        return;
      }
      finish();
    } catch (e) {
      console.warn('Pack swap interrupted', e);
      finish();
    }
  };
  requestAnimationFrame(frame);
  return true;
}
