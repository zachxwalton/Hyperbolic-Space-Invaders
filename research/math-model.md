# Math model: Poincaré disk & transformations

**Ticket:** #2 (wayfinder:research) — part of #1
**Branch:** `research/math-model`
**Status:** Recommendation, researched against primary sources (HyperRogue source code & paper, HyperRogue developer notes, Jeremy Kun's hyperbolic-experiments code, standard hyperbolic-geometry references). All citations at the bottom; every formula below is either quoted from or directly verifiable in a cited source.

---

## Question

Which hyperbolic model and transformation toolkit should the game's math layer use? Establish the Poincaré disk model (or recommend an alternative that fits a top-down 2D shooter better): position representation, hyperbolic translation (moving a point/ship along a geodesic), rotation around the origin, distance between points, and geodesics (bullet / line-of-sight paths). Cover frame-to-frame movement via Möbius transformations, the relationship between visual disk coordinates and hyperbolic coordinates, and pitfalls (numerical stability near the boundary, tessellation periodicity, coordinate drift). Recommend a concrete, minimal API with key formulas spelled out.

## Recommendation (TL;DR)

1. **Model: Poincaré disk (curvature −1) as the public/visual/input model, Minkowski hyperboloid (Weierstrass) model as the internal simulation model.** This is exactly the architecture of HyperRogue, the reference hyperbolic game: "The game displays its world in the Poincaré model by default… the Minkowski hyperboloid… is the model of hyperbolic geometry used internally by HyperRogue" [2], and the developer writes "for computational purposes, Minkowski hyperboloid model is usually better and more natural" [3]. The disk model is what the player sees; the hyperboloid is what the simulation computes with.
2. **Positions:** 3-vectors $(x, y, t)$ on the unit hyperboloid $t^2 - x^2 - y^2 = 1$, $t > 0$, in the core; complex numbers $z$, $|z| < 1$, at the rendering/input boundary. Two conversion formulas bridge them (stereographic projection, §Conversions).
3. **Transforms:** translation = Lorentz boost (cosh/sinh matrices, linear, exact); rotation around the origin = Euclidean rotation of $(x,y)$. In the disk, the same isometries are the Möbius maps $z \mapsto e^{i\theta}\frac{z+a}{1+\bar{a}z}$.
4. **Camera:** pin the player at the origin; the view is the inverse of the player's accumulated frame transform. Recentering every frame keeps all coordinates small, which is the main defense against exponential precision loss [3].
5. **API:** ~12 functions, sketched in §Minimal API. Gyrovectors are a formalization of the same disk translation (Möbius addition); we use their formulas but do not build the API on gyrovector algebra (unnecessary abstraction for a shooter).

**Conventions used throughout (matching the sibling movement research doc):** unit disk, complex coordinates, curvature $-1$, $d(z,w)=2\operatorname{artanh}\left|\frac{z-w}{1-\bar w z}\right|$, Möbius translation $T_v(z)=\frac{z+v}{1+\bar v z}$. Hyperboloid convention: $(x,y,t)$ with $t^2-x^2-y^2=1$, Lorentz inner product $\langle p,q\rangle = p_t q_t - p_x q_x - p_y q_y$.

---

## Model choice and why

| Model | Geodesics | Conformal? | Numerics | Verdict |
|---|---|---|---|---|
| **Poincaré disk** | circle arcs orthogonal to boundary | **yes** (angles preserved) | $(1-\|z\|^2)^{-1}$ blows up at boundary | **public/visual model** |
| **Klein disk** | straight chords (simplest) | **no** (angles distorted) | similar blow-up | rejected: aiming/trajectory visuals would be wrong |
| Poincaré half-plane | vertical lines / semicircles | yes | unbounded visual domain | rejected: awkward for a bounded arena view |
| **Minkowski hyperboloid** | plane sections of hyperboloid | n/a (3D surface) | **no singularities; linear boosts** | **internal simulation model** |
| Euclidean (degenerate) | straight lines | yes | trivial | rejected: no hyperbolic gameplay |

Reasoning:
- The disk model is conformal, so angles are true to hyperbolic reality — essential for a top-down shooter where the player aims and reads bullet trajectories off the screen. Wikipedia states the conformal property explicitly and notes the Klein model's disadvantage ("not conformal (circles and angles are distorted)") [4].
- The hyperboloid model removes the boundary singularity: coordinates stay finite for all finite hyperbolic distances, translation is a *linear* map (a Lorentz boost), and distance is one `arcosh` of an inner product. The HyperRogue developer's guidance: "based on the Minkowski hyperboloid model, I have been able to find out all the formulas necessary to create a hyperbolic game… sin and cos change to sinh and cosh if the argument represents distance" [3].
- All display models are projections of the hyperboloid: "Poincaré, Beltrami-Klein and Gans models can all be obtained from the Minkowski hyperboloid model by viewing the Minkowski hyperboloid from $(0,0,-p)$, where $p=0$ for Klein-Beltrami, $p=1$ for Poincaré, and $p\to\infty$ for Gans" [2]. The disk is the $p=1$ (stereographic) projection; equivalently, "the Poincaré disk model is a projection of $S^+$ through a point on the other sheet $S^-$ onto [a] perpendicular plane, analogous to the stereographic projection of the sphere" [5].

---

## Position representation

### Core: hyperboloid (Weierstrass) coordinates

A point is a 3-vector $p=(x,y,t)$ satisfying

$$t = \sqrt{1 + x^2 + y^2} \qquad (t > 0).$$

The **Lorentz (Minkowski) inner product**

$$\langle p, q\rangle = p_t q_t - p_x q_x - p_y q_y$$

is the invariant of all hyperbolic isometries; points on the model satisfy $\langle p,p\rangle = 1$ and the origin is $O=(0,0,1)$. Hyperbolic distance equals the hyperbolic angle between position vectors: $d(p,q)=\operatorname{arcosh}\langle p,q\rangle$ [5][9].

HyperRogue's source uses the same model: its `hyperpoint` is "(x,y,z) such that x*x+y*y-z*z == -1 and z > 0" with metric signature `sig = (+1,+1,-1)` (z is the time coordinate; equivalent to our convention up to sign) [1]. A "unit circle in Minkowski geometry" parametrized as $(x,t) = (\sinh\alpha, \cosh\alpha)$ [3].

### Boundary: Poincaré disk coordinates

A point is a complex number $z = x + iy$ with $|z| < 1$. The disk metric is

$$ds^2 = \frac{4\,|dz|^2}{(1-|z|^2)^2}$$

so a Euclidean unit length at $z$ corresponds to hyperbolic length $\frac{2}{1-|z|^2}$ [4]. **Visual consequence:** a sprite drawn at $z$ must be scaled by $\propto (1-|z|^2)$ to keep constant hyperbolic size (agreed with the rendering research doc).

### Conversions (stereographic projection, $p=1$)

Disk → hyperboloid:

$$z \mapsto \left(\frac{2\,\mathrm{Re}\,z}{1-|z|^2},\; \frac{2\,\mathrm{Im}\,z}{1-|z|^2},\; \frac{1+|z|^2}{1-|z|^2}\right)$$

Hyperboloid → disk:

$$(x,y,t) \mapsto \frac{x + iy}{1+t}$$

These are the inverse pair of the stereographic projection from $(0,0,-1)$ onto the plane $t=0$ [3][4][5]. Round-trip is exact up to floating point; both directions are $O(1)$ flops. (Note: HyperRogue's `hpxy(x,y) = (x, y, sqrt(1+x^2+y^2))` is a *different* parametrization — those $(x,y)$ are raw hyperboloid coordinates, not disk coordinates; don't confuse the two [1].)

---

## Formulas for the game loop

### Rotation around the origin

Disk: $R_\theta(z) = e^{i\theta} z$. Hyperboloid: Euclidean rotation of the $(x,y)$ components,

$$R_\theta = \begin{pmatrix} \cos\theta & -\sin\theta & 0 \\ \sin\theta & \cos\theta & 0 \\ 0 & 0 & 1 \end{pmatrix}$$

which preserves the Lorentz inner product. Turning in place is just this [1] (HyperRogue `spin`/`spintoc`).

### Translation along a geodesic (movement)

**Hyperboloid (recommended).** Let $p$ be the current point and $v$ a unit tangent vector at $p$: $\langle v,v\rangle = -1$, $\langle p,v\rangle = 0$. Moving hyperbolic distance $s$ along the geodesic through $p$ in direction $v$:

$$p' = \cosh(s)\, p + \sinh(s)\, v$$

This is the exact, stable form of "push forward $s$ units." As a matrix (boost along the $x$-axis), with $v$ aligned to the $x$-tangent:

$$X(s) = \begin{pmatrix} \cosh s & 0 & \sinh s \\ 0 & 1 & 0 \\ \sinh s & 0 & \cosh s \end{pmatrix},$$

i.e. $(x,y,t) \mapsto (\cosh s\cdot x + \sinh s\cdot t,\; y,\; \cosh s\cdot t + \sinh s\cdot x)$ — quoted verbatim from the HyperRogue developer notes [3], and matching HyperRogue's `cpush(cid, alpha)` / `xpush(alpha)` ("push alpha units to the right") [1]. A ship at the origin with heading angle $\phi$ moves forward by applying the boost with tangent $v = (\cos\phi, \sin\phi, 0)$.

**Disk (Möbius).** The same translation is the Möbius map

$$T_a(z) = \frac{z + a}{1 + \bar a\, z}, \qquad T_a(0) = a,$$

where $a$ encodes distance *and* direction. Moving hyperbolic distance $s$ in Euclidean unit direction $u$ ($|u|=1$):

$$a = \tanh\!\left(\tfrac{s}{2}\right) u, \qquad z' = \frac{z + \tanh(\tfrac{s}{2})\,u}{1 + \tanh(\tfrac{s}{2})\,\bar u\, z}.$$

Consistency check: $d(0, T_a(0)) = d(0,a) = 2\operatorname{artanh}|a| = s$ [4]. This $T_a$ is precisely **Möbius addition** $a \oplus z = \frac{a+z}{1+\bar a z}$ of Ungar's gyrovector formalism [6][11]. **Warning:** $T_a \circ T_b \ne T_b \circ T_a$ (translations are gyrocommutative, not commutative) — compose Möbius maps as functions, never add their parameters, and fix the composition order in the movement code (§Pitfalls 4).

### Distance between points

Hyperboloid: $d(p,q) = \operatorname{arcosh}\langle p,q\rangle$ [5][9]; equivalently HyperRogue's `hdist(h1,h2) = 2*asinh(sqrt(intval)/2)` where `intval` is the Lorentz-metric squared difference (identical result) [1], and distance from origin `hdist0 = acosh(t)` [1].

Disk: $d(z,w) = 2\operatorname{artanh}\left|\frac{z-w}{1-\bar w z}\right| = \ln\frac{1+r}{1-r}$ with $r = \left|\frac{z-w}{1-\bar w z}\right|$ [4]; special case $d(0,z) = \ln\frac{1+|z|}{1-|z|} = 2\operatorname{artanh}|z|$ [4]. Use this for hit detection ($d < \text{radius}$) and AI (nearest threat). Related quantities worth having (HyperRogue `circlelength`/`area_auto` [1]): circumference of a hyperbolic circle $2\pi\sinh r$, area $2\pi(\cosh r - 1)$ — the exponential growth of area is *the* gameplay-defining fact (enemy density, spawn rings, difficulty).

### Geodesics (bullet / line-of-sight paths)

A geodesic is the path of constant-speed motion. Given start point $p$ and unit tangent $v$:

$$\gamma(s) = \cosh(s)\,p + \sinh(s)\,v, \qquad s = \text{hyperbolic arclength}.$$

This is the bullet update: `bullet.pos = move(bullet.pos, bullet.tangent, speed*dt)`. It is exact and stable, unlike stepping in disk coordinates.

In disk terms:
- **Through the origin** (player-centered camera, shot fired at the origin): $\gamma(s) = u\cdot\tanh(\tfrac{s}{2})$ — the Euclidean diameter in direction $u$. The player's own shots start as straight radii; they only appear to curve after the camera Möbius-transforms subsequent frames.
- **General line of sight** between $z_1, z_2$: the Euclidean circle through them **orthogonal to the unit circle** (or the diameter through the origin when $z_1,z_2,0$ are collinear) [4]. With $c$ the circle center, the circle is $x^2+y^2 - 2\,c\cdot(x,y) + 1 = 0$, where $c$ solves $2\,c\cdot z_1 = |z_1|^2+1$ and $2\,c\cdot z_2 = |z_2|^2+1$. This is how the Poincaré disk "straight lines" are drawn; Jeremy Kun's `hyperbolic-experiments` implements exactly this (`line_through` returns a circle orthogonal to the boundary, or a `Line` when collinear with the center) [7].

Render arcs by sampling $\gamma$ at constant hyperbolic rate: the Euclidean radius grows like $\tanh(s/2)$, so consecutive samples compress toward the boundary.

---

## Frame-to-frame movement and the camera

Two equivalent architectures; the first is recommended.

**A. Camera-frame storage (recommended).** Store every entity in *player-relative* (camera) coordinates; the player is always at the origin, facing $+x$. Per frame, from input (forward speed $s$, turn $\theta$):

```
M = X(s) · R(θ)          // player's local motion this frame (move, then turn — fix this order and keep it)
for each entity e:       // world moves opposite to the player
    e = M⁻¹ · e          // = R(−θ) · X(−s) · e
render e as hyperToDisk(e)
```

Every coordinate in the system is then bounded by the view radius (the player can never drift toward the boundary, and entities leave the scene by crossing a cull radius, not by coordinate blow-up). This is the continuous-coordinate half of HyperRogue's design: the player's `Position` matrix, with the view as its inverse; "a translation matrix which takes H to 0" / "which takes 0 to H" (`gpushxto0` / `rgpushxto0`) are the primitives [1].

**B. World-frame + view Möbius.** Store entities in absolute hyperboloid coords; maintain the player frame $P$ and render $P^{-1}w$. On input, $P \leftarrow P \cdot (X(s)R(\theta))$. In the disk model this is: camera = Möbius map $M$ (camera→world), render $z \mapsto M(z)$, movement $M \leftarrow M \circ T_a$ [7][8]. Simpler to reason about, but world coordinates grow without bound (see Pitfall 2) — use only for small scenes or with periodic renormalization.

**Disk-model game loop (variant of A):** with the camera Möbius transform $C$ fixed at identity (entities stored in camera frame), forward motion $a = \tanh(s/2)e^{i\phi}$: `z ← T_−a(z) = (z − a)/(1 − ā·z)`; turning: `z ← e^{−iθ}·z`.

---

## Relationship between visual disk coordinates and hyperbolic coordinates

- The disk shows the *entire* hyperbolic plane: the boundary $|z|=1$ is **infinitely far** (it is a visual horizon, not an arena edge). "Euclidean intuition can be misleading because the scale of the model increases to infinity at the boundary circle" [4].
- Local scale: hyperbolic length $=$ Euclidean length $\times\, \frac{2}{1-|z|^2}$ (so ×2 at the origin, ×~10.5 at $|z|=0.9$) [4]. Consequences: sprite scale $\propto (1-|z|^2)$ (agreed with rendering doc); a bullet "slows down" visually as it approaches the boundary while moving at constant hyperbolic speed.
- The disk is **conformal**: angles between curves are true [4]. This is why aiming reads correctly in the Poincaré model and would be wrong in the Klein model.
- Model conversions exist and must be explicit: Klein ↔ Poincaré formulas are given in [4]; don't mix models silently.

---

## Minimal API

TypeScript (project is Vite + TS). Everything in `double`; the renormalization routines below are mandatory companions, not optional.

```ts
// ---- Core model: hyperboloid (x, y, t), t² − x² − y² = 1, t > 0 ----
type HPoint = [number, number, number];          // position on the unit hyperboloid
type HVec   = [number, number, number];          // unit tangent: <v,v> = −1, <p,v> = 0 at its base p
type Mat3   = number[][];                        // 3×3 Lorentz/isometry matrix

const origin = (): HPoint => [0, 0, 1];

const inner = (a: HPoint, b: HPoint) => a[2]*b[2] - a[0]*b[0] - a[1]*b[1];

// Stereographic projection (Poincaré disk ↔ hyperboloid), p = 1 [3][4][5]
const diskToHyper = (z: Complex): HPoint => {
  const d = 1 - z.re*z.re - z.im*z.im;
  return [2*z.re/d, 2*z.im/d, (1 + z.re*z.re + z.im*z.im)/d];
};
const hyperToDisk = (h: HPoint): Complex => ({ re: h[0]/(1+h[2]), im: h[1]/(1+h[2]) });

// Move distance s along geodesic with unit tangent v at p: p' = cosh(s)·p + sinh(s)·v [3]
const move = (p: HPoint, v: HVec, s: number): HPoint =>
  [Math.cosh(s)*p[0] + Math.sinh(s)*v[0],
   Math.cosh(s)*p[1] + Math.sinh(s)*v[1],
   Math.cosh(s)*p[2] + Math.sinh(s)*v[2]];

// Boost along the x-axis, X(s): used to build the player's frame [1][3]
const xBoost = (s: number): Mat3 => [
  [Math.cosh(s), 0, Math.sinh(s)],
  [0, 1, 0],
  [Math.sinh(s), 0, Math.cosh(s)],
];

// Rotation around the origin (turn in place) [1]
const rotate = (p: HPoint, θ: number): HPoint => [
  Math.cos(θ)*p[0] - Math.sin(θ)*p[1],
  Math.sin(θ)*p[0] + Math.cos(θ)*p[1],
  p[2],
];

// Hyperbolic distance: d = arcosh(<p,q>) [5][9]; disk form d = 2·artanh(|z−w|/|1−w̄z|) [4]
const dist = (p: HPoint, q: HPoint): number => Math.acosh(inner(p, q));

// Isometry taking p to the origin (HyperRogue gpushxto0) — for camera math [1]
const toOrigin = (p: HPoint): Mat3 => /* Lorentz frame built from p and its x-tangent */;

// ---- Renormalization (drift defense; cf. HyperRogue fixmatrix/orthonormalize [1]) ----
// Snap a drifted point back onto the hyperboloid: p ← p / sqrt(<p,p>)   (<p,p> ≈ 1 + ε)
const normalize = (p: HPoint): HPoint => { const n = Math.sqrt(inner(p, p)); return [p[0]/n, p[1]/n, p[2]/n]; };
const fixView = (M: Mat3): Mat3 =>
  /* Gram–Schmidt w.r.t. the Lorentz inner product (HyperRogue orthonormalize) [1] */;

// ---- Disk-model equivalents (rendering, input, line-of-sight arcs) ----
// a = tanh(s/2)·e^{iφ}; T_a(z) = (z+a)/(1+ā·z)  [4][6]
const diskMove = (z: Complex, φ: number, s: number): Complex => { /* as above */ };
const diskRotate = (z: Complex, θ: number): Complex =>
  ({ re: Math.cos(θ)*z.re - Math.sin(θ)*z.im, im: Math.sin(θ)*z.re + Math.cos(θ)*z.im }); // e^{iθ}·z
const diskDist  = (a: Complex, b: Complex): number =>
  2 * Math.atanh(Math.abs(sub(b, a)) / Math.abs(sub(1, mul(conj(a), b)))); // d = 2·artanh(|b−a|/|1−ā·b|)
const geodesicArc = (z1: Complex, z2: Complex): Circle /* center c, radius, or null if diameter:
  circle x²+y²−2c·(x,y)+1=0, c solves 2c·z1=|z1|²+1, 2c·z2=|z2|²+1 [4][7] */;

// ---- Per-frame loop (architecture A) ----
// input: forward speed s, turn θ
// M = xBoost(s) · rotate(θ);  for each entity e: e = rotate(−θ, xBoost(−s) · e)
```

Deliberately **not** in the API: gyrovector algebra types (Ungar's formalism [6][11]). Möbius addition *is* the disk translation above; exposing gyrogroup operators adds abstraction with no gameplay benefit for a shooter. If inertia/momentum is ever added (ship keeps drifting), revisit: velocities are tangent vectors that must be parallel-transported along the ship's path, and the correct velocity composition is the gyrovector (Möbius) sum, not vector addition — the gyrovector framing becomes genuinely useful there.

---

## Pitfalls

1. **Numerical instability near the boundary.** All disk formulas carry the factor $(1-|z|^2)^{-1}$ (metric [4], `diskToHyper`, $d(0,z)=2\operatorname{artanh}|z|$): as $|z|\to 1$, distances → ∞ and the Möbius denominator $1+\bar a z\to 0$, so relative error explodes. *Mitigation:* do simulation in hyperboloid coordinates (no singularities); clamp or cull entities beyond a radius (e.g. $|z|>0.999$ ≈ sub-pixel); keep the player at the origin so the player's own math never sees large $|z|$.
2. **Coordinate drift & exponential precision loss.** Hyperbolic space grows exponentially, so "any representation based on a bunch of floating point values will lose precision completely and amazingly quickly. Whether you are making a grid-based game or a world with diameter of more than 40 absolute units or so, tessellations are essential" [3]. HyperRogue's `fixmatrix` docstring: "The nature of hyperbolic geometry makes the computations numerically unstable. The numerical errors tend to accumulate, eventually destroying the projection." [1]. *Mitigations (in order of cost):* (a) periodically snap points back onto the hyperboloid with $p \leftarrow p/\sqrt{\langle p,p\rangle}$ (cheap, exact; $\langle p,p\rangle = 1 + \varepsilon$ after drift); (b) re-orthonormalize the view/frame matrix w.r.t. the Lorentz inner product periodically (`fixmatrix`/`orthonormalize` — Gram–Schmidt, a few flops per column) [1]; (c) keep the camera at the origin (architecture A) so stored coordinates stay $\le$ view radius; (d) if the world genuinely needs diameter > ~40 units, add a discrete tessellation/cell-graph layer (HyperRogue's approach: cells as graph nodes with neighbor pointers, generated lazily, *orthogonal* to the continuous model — encoding cells as `long double` triples already fails: "less than $2^{240}$ coordinates possible, and there are more cells than that in radius 400") [3][1]. Note HyperRogue's scalar type `ld` is `double` in the current build (`#if ISMOBILE || ISWEB || ISPANDORA || 1` in hyper.h) [1], so recentering + orthonormalization genuinely suffice at their scale without exotic precision types.
3. **Tessellation periodicity.** If a regular tessellation (e.g. $\{7,3\}$) backs the background, every tile repeats infinitely often, exponentially densely toward the boundary; the same visual cell appears many times. Don't key tile identity by Euclidean/disk position — use the graph structure or canonical Möbius coordinates (Kun's `PolygonSet._canonicalize` dedupes by canonicalized coordinates [7]; HyperRogue dedupes via the cell graph and lazy generation [3]). Cap recursion depth when reflecting the fundamental tile (Kun's `max_polygon_count`) [7]; the infinite regress is the *point* of the view but must be bounded for rendering.
4. **Non-commutativity of translations / composition order.** $T_a\circ T_b \ne T_b\circ T_a$; boosts don't commute either. Movement code must fix the order (e.g. "move then turn": $M = X(s)\cdot R(\theta)$) and the camera-frame update must apply the *inverse* transform in the mirrored order ($M^{-1} = R(-\theta)\cdot X(-s)$). Getting this backwards produces ships that slide sideways when turning. (The example in the §Frame-to-frame loop uses exactly this move-then-turn convention; "turn then move" would be $M = R(\theta)\cdot X(s)$.)
5. **Conformal illusion.** Angles are correct but sizes are not: near the boundary everything looks tiny and slow. The boundary is infinitely far, so don't spawn/place entities "near the edge" by Euclidean intuition; use hyperbolic radius. Also don't mix the Klein and Poincaré models without converting (formulas in [4]) — e.g., straight chords for AI pathing must be converted to disk arcs before display.
6. **Input → heading mapping.** With the camera pinned on the player, the player sits at the origin where the conformal factor is a constant 2: a screen direction *is* the hyperbolic heading (this is the one place the disk model is exactly Euclidean). For any off-origin aiming (turrets at $z\ne 0$), a screen-space direction at the cursor is *not* the geodesic heading — compute the tangent at the entity and use `move`/`geodesicArc`, or transform the cursor into the entity's frame first.

---

## Open questions / risks

- **Precision budget.** Plain `double` + recentering + renormalization is proven at HyperRogue's scale [1][3], but a Space Invaders arena could exceed the ~40-unit "diameter" guideline if ships roam freely; a hard arena radius (e.g. ≤ 20–30 hyperbolic units, enforced by culling/wraparound) keeps the continuous model safe. Decide the arena radius early; the discrete-tessellation fallback is a large chunk of work and out of scope for the math layer v1.
- **Movement semantics.** "Turn then move" vs "move then turn" is a gameplay-feel decision; pick one, document it in the math layer, and keep it consistent with `research/movement.md`.
- **Inertia.** Position-based movement (this doc) sidesteps velocity composition entirely; if momentum is desired, tangent-vector parallel transport + gyrovector addition [6][11] is the correct (and more complex) route — defer to a later ticket.
- **Spawn/difficulty tuning.** Uniform hyperbolic density needs the area measure $2\pi\sinh r$ [1]; naive Euclidean-uniform spawning will massively under-populate the periphery. Tuning convention should be shared with the game-design tickets.
- **Boundary culling vs. gameplay.** Culling at $|z| \approx 0.999$ is a rendering policy; gameplay (hit detection, AI) should use hyperbolic distance so nothing "pops" — needs a single shared radius constant between the math layer and the renderer.

---

## Citations

1. **HyperRogue source code** — `hyperpoint.cpp` / `hyper.h`, zenorogue/hyperrogue, master @ `afd70ba` (retrieved 2026-08-16). Minkowski hyperboloid `hyperpoint` comment; `cpush`/`xpush` boosts; `spin`/`spintoc`; `hdist`/`hdist0`; `normalize`; `fixmatrix`/`orthonormalize`; `gpushxto0`/`rgpushxto0`; `circlelength`/`area_auto`; `ld` typedef. https://github.com/zenorogue/hyperrogue/blob/master/hyperpoint.cpp
2. **E. Kopczyński, D. Celińska, M. Čtrnáct, "HyperRogue: Playing with Hyperbolic Geometry", Bridges 2017, pp. 9–16.** Poincaré display default; Minkowski hyperboloid internal model; projection family $p=0,1,\infty$. https://archive.bridgesmathart.org/2017/bridges2017-9.pdf
3. **Zeno Rogue, "HyperRogue — Programming" (developer notes).** "Minkowski hyperboloid model is usually better and more natural"; explicit boost formula; "the Poincaré disk model is the stereographic projection of the hyperboloid"; exponential precision-loss warning (~40 units) and cell-graph/tessellation fallback; $2^{240}$ coordinates vs radius-400 cell count. http://www.roguetemple.com/z/hyper/dev.php (archived: https://web.archive.org/web/2020/http://www.roguetemple.com/z/hyper/dev.php)
4. **Wikipedia, "Poincaré disk model".** Conformal property; geodesics = arcs orthogonal to boundary + diameters; isometry group PSU(1,1); $d(0,r)=2\operatorname{artanh}r$; cross-ratio distance; disk metric $ds^2 = 4|dz|^2/(1-|z|^2)^2$; Klein↔Poincaré conversions; cycles; boundary-scale warning. https://en.wikipedia.org/wiki/Poincar%C3%A9_disk_model
5. **Wikipedia, "Hyperboloid model".** $d(u,v)=\operatorname{arcosh}(-B(u,v))$; Poincaré disk as stereographic projection of the hyperboloid (vs. Klein = gnomonic, Gans = orthographic). https://en.wikipedia.org/wiki/Hyperboloid_model
6. **Wikipedia, "Gyrovector space".** Möbius addition as the Poincaré-ball gyrogroup operation. https://en.wikipedia.org/wiki/Gyrovector_space
7. **Jeremy Kun, `j2kun/hyperbolic-experiments`** (Poincaré-disk implementation; "Math ∩ Programming" hyperbolic-geometry series). `hyperbolic.py`: `PoincareDiskLine` reflection via circle inversion; `line_through` = circle orthogonal to unit circle or diameter when collinear with center. https://github.com/j2kun/hyperbolic-experiments (files: `hyperbolic.py`, `geometry.py`, `tessellation.py`)
8. **Jeremy Kun, "Möbius Transformations are Isometries of a Sphere" (2011)** — Möbius maps as the isometry toolkit. https://www.jeremykun.com/2011/07/23/mobius-transformations/
9. **J. W. Anderson, *Hyperbolic Geometry*, Springer GTM 112 (2nd ed. 2005)** — disk model, isometries, distance, geodesics (standard reference; Ch. 4).
10. **T. Needham, *Visual Complex Analysis*, Oxford (1997), Ch. 6** — Möbius transformations, disk automorphisms.
11. **A. A. Ungar, *Analytic Hyperbolic Geometry: Mathematical Foundations and Applications*, World Scientific (2005)** — gyrovector spaces; Möbius addition $\oplus$; gyrocommutativity.
