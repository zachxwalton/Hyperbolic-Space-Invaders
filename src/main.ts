// PROTOTYPE — hyperbolic renderer validation (wayfinder ticket "Prototype: hyperbolic
// renderer validation", issue #5). Throwaway: validates the WebGL 2 fragment-shader
// {7,3} tessellation fold + Möbius-step movement before implementation tickets are cut.
// Grounded in research/rendering.md (fold, layering, precision), research/math-model.md
// (camera = Möbius map), research/movement.md (mobiusStep primitive, rigid march,
// hyperbolic ball footprints).
//
// Controls: WASD / arrows move the ship (hyperbolic speed), SPACE fires a geodesic
// bullet, the swarm marches inward. Watch the tessellation warp as you move, sprites
// shrink toward the boundary, bullets curve when fired off-center.
import { C, c, mobiusStep, rotate, dist, distFromOrigin, ballFootprint, clampRadius } from "./hyperbolic";

// ---------- tuned constants (research/movement.md §6 defaults) ----------
const PLAYER_SPEED = 1.2; // hyperbolic units / s
const ENEMY_MARCH = 0.2; // hyperbolic units / s; ×(1+0.05·kills)
const BULLET_SPEED = 4.0;
const R_PLAY = 0.92; // player arena wall
const R_SPAWN = 0.85; // swarm anchor spawn ring
const R_ARRIVE = 0.15; // anchor reaching this = wave over
const R_DESPAWN = 0.95;
const RHO_PLAYER = 0.1; // hyperbolic collision radii (visual footprints)
const RHO_ENEMY = 0.12;
const RHO_BULLET = 0.035;

function main(gl: WebGL2RenderingContext) {
const canvas = document.querySelector<HTMLCanvasElement>("#game")!;
const hud = document.querySelector<HTMLDivElement>("#hud")!;
gl.disable(gl.DEPTH_TEST);
gl.enable(gl.BLEND);
gl.blendFunc(gl.ONE, gl.ONE); // additive sprites (glow)

// ---------- shader plumbing ----------
function compile(type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(sh) ?? "shader compile failed");
  }
  return sh;
}
function program(vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) ?? "program link failed");
  }
  return p;
}

// ---------- pass 1: fullscreen triangle → tessellated disk ----------
// GLSL ES 3.00, highp everywhere (mediump float16 corrupts the fold — research/rendering.md §5.2).
const tessVS = `#version 300 es
void main() {
  // fullscreen triangle from vertex id: (-1,-1) (3,-1) (-1,3)
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const tessFS = `#version 300 es
precision highp float;
uniform vec2 uCanvas;      // drawing-buffer size (device px)
uniform float uDiskRadius; // pixels per unit disk radius
uniform vec2 uCamPos;      // camera (player) position in world disk coords
uniform float uCamTheta;   // camera world rotation (0 in this prototype)
out vec4 outColor;

// --- camera: world → camera space. Camera is the Möbius map z ↦ e^{-iθ}·((z−c)/(1−c̄·z))
vec2 camInv(vec2 w) {
  float den = 1.0 - (uCamPos.x * w.x + uCamPos.y * w.y); // 1 − c̄·w
  vec2 d = vec2(w.x - uCamPos.x, w.y - uCamPos.y) / den;
  float ct = cos(uCamTheta), st = sin(uCamTheta);
  return vec2(ct * d.x + st * d.y, -st * d.x + ct * d.y); // e^{-iθ}·d
}

// --- fold into the fundamental wedge of the {7,3} tiling (circle inversions = reflections)
const float TAU = 6.283185307179586;
const float WEDGE = TAU / 7.0;                 // one heptagon sector
const float RHO_V = 0.301;                     // heptagon vertex Euclidean radius (research/rendering.md §3.2)
vec2 edgeCircleCenter() {
  // circle through the two vertices of the wedge edge, orthogonal to the unit circle
  return vec2(1.0 / (2.0 * RHO_V * cos(WEDGE / 2.0)), 0.0);
}
float edgeCircleRadius() {
  float c0 = edgeCircleCenter().x;
  return sqrt(c0 * c0 - 1.0);
}

// wedge-side signed distance (Euclidean, in disk units)
float wedgeDist(vec2 p, float halfAng) {
  float ang = atan(p.y, p.x);
  float d = abs(mod(ang + halfAng + TAU, TAU) - TAU / 2.0) - halfAng; // 0 at the edge, -inside
  return d;
}

// hash for cell tint variation
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // pixel → disk coords (uniform scale keeps the disk circular — research/rendering.md §5.1)
  vec2 ndc = (gl_FragCoord.xy / uCanvas) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  vec2 z = ndc * (min(uCanvas.x, uCanvas.y) / 2.0) / uDiskRadius; // in the unit disk (margin visible)

  vec2 w = camInv(z);
  float r = length(w);
  // clamp — the camera transform can hand a fragment a point arbitrarily close to the
  // boundary; guard every 1/(1−r²)-style formula (research/rendering.md §5.2)
  if (r >= 1.0) { outColor = vec4(0.0); return; }

  // fold: rotate into the wedge by multiples of 2π/7, reflect across the edge circle
  float ang = atan(w.y, w.x);
  float k = floor((ang + WEDGE / 2.0) / WEDGE);
  w = vec2(cos(-k * WEDGE) * w.x - sin(-k * WEDGE) * w.y,
           sin(-k * WEDGE) * w.x + cos(-k * WEDGE) * w.y);
  float folds = abs(k); // rotation folds count for the checkerboard

  vec2 cc = edgeCircleCenter();
  float cr = edgeCircleRadius();
  for (int i = 0; i < 12; i++) {
    float d2 = dot(w - cc, w - cc);
    if (d2 <= cr * cr) break;            // inside the heptagon: done
    w = cc + (w - cc) * (cr * cr / d2);  // circle inversion = reflection across the edge
    folds += 1.0;
  }

  // --- shade the folded cell
  vec3 colA = vec3(0.10, 0.18, 0.30); // deep space blue
  vec3 colB = vec3(0.16, 0.26, 0.38);
  float parity = mod(folds, 2.0);
  vec3 col = mix(colA, colB, parity);
  col *= 0.72 + 0.28 * hash13(vec3(w, parity)); // per-cell tint variation
  col *= 1.0 / (1.0 + folds * 0.14);            // depth cue: darker with fold count

  // edge glow: distances to the wedge rays and the edge circle
  float dAng = abs(wedgeDist(w, WEDGE / 2.0));
  float g = smoothstep(0.035, 0.0, dAng);
  float e = length(w - cc) - cr;
  g += smoothstep(0.05, 0.0, e);
  col += vec3(0.35, 0.65, 1.0) * min(g, 1.0) * 0.55;

  // radial falloff: grid dissolves into dark space before float32 jitter (0.92 → 0.995)
  float fade = smoothstep(0.995, 0.92, r);
  col *= fade;

  // vignette: dark space over the plane, toward the disk edge and screen corners
  float vig = 1.0 - 0.55 * smoothstep(0.45, 1.05, length(z));
  col *= vig;

  outColor = vec4(col, 1.0);
}`;

const tess = program(tessVS, tessFS);
const uCanvas = gl.getUniformLocation(tess, "uCanvas");
const uDiskRadius = gl.getUniformLocation(tess, "uDiskRadius");
const uCamPos = gl.getUniformLocation(tess, "uCamPos");
const uCamTheta = gl.getUniformLocation(tess, "uCamTheta");
gl.useProgram(tess);

// ---------- pass 2: instanced sprite pass (player, enemies, bullets) ----------
const spriteVS = `#version 300 es
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec2 aPos;    // disk coords
layout(location = 2) in float aScale; // screen px (half-extent)
layout(location = 3) in vec3 aColor;
layout(location = 4) in float aRot;
uniform vec2 uCanvas;
uniform float uDiskRadius;
out vec3 vColor;
out vec2 vLocal;
out float vRot;
void main() {
  vColor = aColor;
  vRot = aRot;
  vLocal = aCorner;
  vec2 s = (aPos * uDiskRadius) + vec2(uCanvas.x / 2.0, uCanvas.y / 2.0) + aCorner * aScale;
  vec2 ndc = vec2(s.x * 2.0 / uCanvas.x - 1.0, 1.0 - s.y * 2.0 / uCanvas.y);
  gl_Position = vec4(ndc, 0.0, 1.0);
}`;

const spriteFS = `#version 300 es
precision highp float;
in vec3 vColor;
in vec2 vLocal;
in float vRot;
out vec4 outColor;
void main() {
  float d = length(vLocal);
  if (d > 1.0) discard;
  // ship shape: nose toward local +x, wedge tail (pointed at the player when aRot = heading)
  vec2 p = vec2(vLocal.x * cos(vRot) - vLocal.y * sin(vRot),
                vLocal.x * sin(vRot) + vLocal.y * cos(vRot));
  float body = 1.0 - smoothstep(0.45, 1.0, d);
  float nose = smoothstep(0.5, 0.1, length(p - vec2(0.45, 0.0)));
  float tail = smoothstep(0.5, 0.15, length(p + vec2(0.35, 0.0)));
  float glow = body * 0.35 + (nose * 0.9 + tail * 0.6);
  outColor = vec4(vColor * glow, glow);
}`;

const sprites = program(spriteVS, spriteFS);
const sAspect = gl.getAttribLocation(sprites, "aCorner");
const sPos = gl.getAttribLocation(sprites, "aPos");
const sScale = gl.getAttribLocation(sprites, "aScale");
const sColor = gl.getAttribLocation(sprites, "aColor");
const sRot = gl.getAttribLocation(sprites, "aRot");
const sCanvas = gl.getUniformLocation(sprites, "uCanvas");
const sDiskRadius = gl.getUniformLocation(sprites, "uDiskRadius");

// one unit quad (positions + per-vertex corner vector); the corner doubles as the
// per-vertex local coordinate so the fragment shader can shape the sprite
const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
const quadVao = gl.createVertexArray();
gl.bindVertexArray(quadVao);
const quadBuf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
gl.enableVertexAttribArray(sAspect);
gl.vertexAttribPointer(sAspect, 2, gl.FLOAT, false, 16, 0);
const instBuf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
gl.enableVertexAttribArray(sPos);
gl.vertexAttribPointer(sPos, 2, gl.FLOAT, false, 32, 0);
gl.vertexAttribDivisor(sPos, 1);
gl.enableVertexAttribArray(sScale);
gl.vertexAttribPointer(sScale, 1, gl.FLOAT, false, 32, 8);
gl.vertexAttribDivisor(sScale, 1);
gl.enableVertexAttribArray(sColor);
gl.vertexAttribPointer(sColor, 3, gl.FLOAT, false, 32, 12);
gl.vertexAttribDivisor(sColor, 1);
gl.enableVertexAttribArray(sRot);
gl.vertexAttribPointer(sRot, 1, gl.FLOAT, false, 32, 24);
gl.vertexAttribDivisor(sRot, 1);

interface Sprite {
  pos: C; // world disk coords (camera frame for the player)
  scale: number; // screen px half-extent, set per frame
  color: [number, number, number];
  rot: number; // heading, radians
}
const spritesArr: Sprite[] = [];
const instanceData = new Float32Array(8 * 64); // pos(2) scale(1) color(3) rot(1) = 7 → 8 floats stride, padded

// ---------- game state ----------
interface Enemy {
  pos: C;
}
const enemies: Enemy[] = [];
const bullets: { b0: C; t: number; w: C }[] = [];

let playerWorld = c(0, 0); // camera world position = player position (research/math-model.md §4)
let heading = 0; // last movement / aim direction (radians)
let anchor = c(R_SPAWN, 0);
let kills = 0;
let wave = 1;
let lastT = performance.now();
let fps = 0;
let fireCooldown = 0;

// rigid swarm: anchor + tangent offsets (research/movement.md §3)
const ROWS = 3;
const COLS = 7;
for (let r = 0; r < ROWS; r++) {
  for (let col = 0; col < COLS; col++) {
    const dx = (col - (COLS - 1) / 2) * 0.05;
    const dy = (r - (ROWS - 1) / 2) * 0.05;
    enemies.push({ pos: mobiusStep(anchor, Math.tanh(0.28), c(dx, dy)) });
  }
}

function spawnWave() {
  enemies.length = 0;
  anchor = c(R_SPAWN, 0);
  for (let r = 0; r < ROWS; r++) {
    for (let col = 0; col < COLS; col++) {
      const dx = (col - (COLS - 1) / 2) * 0.05;
      const dy = (r - (ROWS - 1) / 2) * 0.05;
      enemies.push({ pos: mobiusStep(anchor, Math.tanh(0.28), c(dx, dy)) });
    }
  }
  wave++;
}

// ---------- input ----------
const keys = new Set<string>();
addEventListener("keydown", (e) => {
  keys.add(e.key.toLowerCase());
  if (e.key === " ") e.preventDefault();
});
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

function inputDir(): C {
  let x = 0;
  let y = 0;
  if (keys.has("w") || keys.has("arrowup")) y -= 1;
  if (keys.has("s") || keys.has("arrowdown")) y += 1;
  if (keys.has("a") || keys.has("arrowleft")) x -= 1;
  if (keys.has("d") || keys.has("arrowright")) x += 1;
  const len = Math.hypot(x, y);
  if (len === 0) return c(0, 0);
  return c(x / len, y / len);
}

// ---------- frame ----------
function update(dt: number) {
  fireCooldown -= dt;

  // player: constant hyperbolic speed, WASD → screen directions (movement.md §2)
  const dir = inputDir();
  if (dir.re !== 0 || dir.im !== 0) {
    heading = Math.atan2(dir.im, dir.re);
    playerWorld = mobiusStep(playerWorld, Math.tanh((PLAYER_SPEED * dt) / 2), dir);
    playerWorld = clampRadius(playerWorld, R_PLAY);
  }

  // fire
  if ((keys.has(" ") || keys.has("space")) && fireCooldown <= 0) {
    const w = c(Math.cos(heading), Math.sin(heading));
    bullets.push({ b0: playerWorld, t: 0, w });
    fireCooldown = 0.22;
  }

  // bullets: parametrized exact geodesic b(t) = b0 ⊕ tanh(s_b·t/2)·w (movement.md §4)
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.t += dt;
    const pos = mobiusStep(b.b0, Math.tanh((BULLET_SPEED * b.t) / 2), b.w);
    if (distFromOrigin(pos) > distFromOrigin(c(R_DESPAWN, 0))) {
      bullets.splice(i, 1);
      continue;
    }
    // collision: hyperbolic-distance circles (movement.md §5)
    for (let j = enemies.length - 1; j >= 0; j--) {
      if (dist(pos, enemies[j].pos) <= RHO_BULLET + RHO_ENEMY) {
        enemies.splice(j, 1);
        bullets.splice(i, 1);
        kills++;
        break;
      }
    }
  }

  // rigid march: same Möbius translation for every enemy (movement.md §3)
  const aR = Math.hypot(anchor.re, anchor.im);
  if (aR > 1e-9) {
    const wIn = c(-anchor.re / aR, -anchor.im / aR);
    const aStep = Math.tanh((ENEMY_MARCH * (1 + 0.05 * kills) * dt) / 2);
    for (const e of enemies) e.pos = mobiusStep(e.pos, aStep, wIn);
    anchor = mobiusStep(anchor, aStep, wIn);
  }
  if (Math.hypot(anchor.re, anchor.im) <= R_ARRIVE) spawnWave(); // reached the player
}

function render() {
  // resize (device-pixel-ratio aware; drawing buffer = cssSize × DPR, capped at 2)
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const margin = 0.06; // fraction of min dimension left dark around the disk
  const diskRadius = (Math.min(w, h) / 2) * (1 - margin);

  gl.viewport(0, 0, w, h);
  gl.clearColor(0.008, 0.016, 0.04, 1); // dark space under the plane (rendering.md §4)
  gl.clear(gl.COLOR_BUFFER_BIT);

  // pass 1: tessellation
  gl.useProgram(tess);
  gl.uniform2f(uCanvas, w, h);
  gl.uniform1f(uDiskRadius, diskRadius);
  gl.uniform2f(uCamPos, playerWorld.re, playerWorld.im);
  gl.uniform1f(uCamTheta, 0);
  gl.bindVertexArray(null);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  // pass 2: sprites
  spritesArr.length = 0;
  // player at origin (camera frame), sprite = its hyperbolic footprint
  spritesArr.push({
    pos: c(0, 0),
    scale: ballFootprint(RHO_PLAYER, c(0, 0)) * diskRadius,
    color: [0.4, 1.0, 1.0],
    rot: heading,
  });
  for (const e of enemies) {
    spritesArr.push({
      pos: e.pos,
      scale: ballFootprint(RHO_ENEMY, e.pos) * diskRadius,
      color: [1.0, 0.35, 0.45],
      rot: 0,
    });
  }
  for (const b of bullets) {
    const pos = mobiusStep(b.b0, Math.tanh((BULLET_SPEED * b.t) / 2), b.w);
    spritesArr.push({
      pos,
      scale: ballFootprint(RHO_BULLET, pos) * diskRadius,
      color: [1.0, 0.9, 0.5],
      rot: 0,
    });
  }

  gl.useProgram(sprites);
  gl.uniform2f(sCanvas, w, h);
  gl.uniform1f(sDiskRadius, diskRadius);
  for (let i = 0; i < spritesArr.length; i++) {
    const s = spritesArr[i];
    const o = i * 8;
    instanceData[o] = s.pos.re;
    instanceData[o + 1] = s.pos.im;
    instanceData[o + 2] = s.scale;
    instanceData[o + 3] = s.color[0];
    instanceData[o + 4] = s.color[1];
    instanceData[o + 5] = s.color[2];
    instanceData[o + 6] = s.rot;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
  gl.bufferData(gl.ARRAY_BUFFER, instanceData.subarray(0, spritesArr.length * 8), gl.DYNAMIC_DRAW);
  gl.bindVertexArray(quadVao);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, spritesArr.length);

  hud.textContent =
    `HYPERSONIC INVADERS — prototype renderer (throwaway)\n` +
    `WASD/arrows move · SPACE fires · wave ${wave} · kills ${kills}\n` +
    `player |z|=${Math.hypot(playerWorld.re, playerWorld.im).toFixed(3)} d(0)=${distFromOrigin(playerWorld).toFixed(2)} · ` +
    `anchor |z|=${Math.hypot(anchor.re, anchor.im).toFixed(3)} · enemies ${enemies.length} · fps ${fps.toFixed(0)}`;
}

function loop() {
  const now = performance.now();
  const dt = Math.min((now - lastT) / 1000, 0.1); // clamp Δt ≤ 0.1 s (tunneling guard)
  lastT = now;
  fps = fps * 0.9 + (1 / Math.max(dt, 1e-4)) * 0.1;
  update(dt);
  render();
  // rAF when the tab is active; setTimeout fallback so the game still runs in
  // backgrounded/unfocused tabs (rAF is throttled there)
  setTimeout(loop, 1000 / 60);
}
setTimeout(loop, 0);
} // end main

// boot
const bootCanvas = document.querySelector<HTMLCanvasElement>("#game")!;
const bootHud = document.querySelector<HTMLDivElement>("#hud")!;
const gl = bootCanvas.getContext("webgl2", { antialias: true, alpha: false });
if (!gl) {
  bootHud.textContent = "WebGL 2 required — this prototype needs a WebGL2-capable browser.";
  throw new Error("WebGL2 unavailable");
}
main(gl);
