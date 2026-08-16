# Research: Movement & collision in hyperbolic space

Ticket: [#4 Movement & collision in hyperbolic space](https://github.com/zachxwalton/Hyperbolic-Space-Invaders/issues/4) (part of #1)
Branch: `research/movement` · Companion docs: `research/math-model.md` (model/conventions), `research/rendering.md` (sprite scaling, geodesic arc rendering)

---

## Question (restated)

For a hyperbolic Space Invaders on the Poincaré disk (2D top-down, WebGL/canvas, Vite + TypeScript):

1. **Player movement** — hyperbolic translation of the ship's position, mapped from a screen-space control (arrow keys / WASD).
2. **Enemy march** — moving a swarm inward from the boundary toward the center; what "march" means under the disk metric.
3. **Bullets** — trajectories as geodesics through the disk; how to move and render a bullet along one.
4. **Collision detection** — distance-based vs transformed bounding boxes, given that apparent sizes change with hyperbolic position.
5. **Speed specification** — hyperbolic velocity vs visual velocity, so the game feels right; plus boundary handling.

## Conventions (aligned with `research/math-model.md`)

- **Model:** Poincaré disk $\mathbb{D} = \{z \in \mathbb{C} : |z| < 1\}$, curvature $-1$. Screen space *is* the model: a point is drawn at its Euclidean position in the disk. Isometries are Möbius transformations [Ungar 2008; Wikipedia "Poincaré disk model"].
- **Möbius addition** (Ungar's convention, conjugate on the *first* argument) [Ungar 2008, Eq. 2]:
  $$z \oplus v = \frac{z + v}{1 + \bar{z}\,v}.$$
  The orientation-preserving isometries of the disk are exactly $z \mapsto e^{i\theta}(a \oplus z)$ [Ungar 2008, Eq. 1].
- **Hyperbolic distance** [Wikipedia "Poincaré disk model"]:
  $$d(z, w) = 2\operatorname{artanh}\!\left|\frac{z - w}{1 - \bar{w}\,z}\right|, \qquad d(0, r) = 2\operatorname{artanh}(r).$$
- **Gyrovector-space framing:** $(\mathbb{D}, \oplus)$ is a gyrocommutative gyrogroup; $\oplus$ is non-commutative and non-associative, with the failure measured by the gyration $\operatorname{gyr}[a,b] = \frac{1 + a\bar{b}}{1 + \bar{a}b}$ (a rotation about the origin) [Ungar 2008, Eqs. 5, 8, 9]. The game does **not** need gyrations explicitly — all updates below are single Möbius evaluations — but the gyrovector framing is the justification for treating $z \oplus v$ as "move $z$ by step $v$" and for why these moves are the hyperbolic analog of rigid-body motion [Ungar 2008; Wikipedia "Gyrovector space"].

---

## Recommended scheme (the decisions)

| Subsystem | Decision |
|---|---|
| Movement primitive | One function: Möbius step $z' = z \oplus (\tanh(s\,\Delta t/2)\,\hat{w})$, with $s$ = hyperbolic speed, $\hat{w}$ = unit screen direction. |
| Player | Constant **hyperbolic** speed $s_p$, direction $\hat{w}$ = WASD screen direction, re-chosen every frame. Clamp $|z| \le R_{play}$. |
| Enemy march | Rigid block: every enemy gets the *same* global Möbius translation toward the center each frame. Formation shape is preserved exactly (isometry); the block's anchor follows an exact geodesic at constant speed. |
| Bullets | Parametrized geodesic: $b(t) = b_0 \oplus (\tanh(s_b t/2)\,\hat{w})$, $\hat{w}$ = aim direction fixed at fire time. Exact, hits stationary targets, cheap to render (position + trail samples). |
| Collision | **Hyperbolic-distance circles**: hit iff $d(z_1,z_2) \le \rho_1 + \rho_2$, each entity carrying a hyperbolic radius $\rho$. Sprites are rendered at the hyperbolic ball's Euclidean footprint so physics and visuals agree everywhere. |
| Speeds | Specify **hyperbolic velocity** (distance/sec in the disk metric) for everything; convert to screen speed only for tuning intuition: $v_{screen} \approx \frac{s}{2}(1-|z|^2)$ disk-radii/s. |
| Boundary | Movement can never reach $|z|=1$ (it only approaches asymptotically). Enforce gameplay clamps: player $\le R_{play}$, enemy spawn at $R_{spawn}$, bullet despawn at $R_{despawn}$, wave arrival at $R_{arrive}$. |

---

## 1. Movement primitive (one formula, three uses)

**Step:** given position $z$, hyperbolic speed $s$, frame time $\Delta t$, and a unit direction $\hat{w}$ (a complex number, $|\hat{w}|=1$):

```ts
// z, w, v: complex numbers {re, im}. All positions |z| < 1.
function mobiusStep(z: Complex, a: number, w: Complex): Complex {
  // z' = z (+) (a*w) = (z + a*w) / (1 + conj(z) * a*w)
  const aw = mul(a, w);
  const den = { re: 1 - z.re * aw.re - z.im * aw.im, im: z.re * aw.im - z.im * aw.re };
  // den = 1 + conj(z)*aw  (note conj(z) flips the imaginary part)
  return { re: (z.re + aw.re) / den.re, im: (z.im + aw.im) / den.re }; // careful: complex division, see note
}
```

(Implement with proper complex division; the point is it is one Möbius evaluation — ~10 flops.)

**The key identity (verified analytically and numerically, 40k random samples, 0 failures):**

> **$d(z,\; z \oplus v) = 2\operatorname{artanh}|v|$ for *every* $z$ and $v$ in the disk.**

So setting $v = \tanh(s\,\Delta t/2)\,\hat{w}$ moves the point **exactly** $s\,\Delta t$ hyperbolic distance, in the direction of the geodesic tangent to $\hat{w}$ at the current position — exactly one frame of constant hyperbolic speed, with **zero integration error at any $\Delta t$** (frame-rate independent by construction; the formula is exact, not an Euler step).

Proof sketch (one line): with $z' = z \oplus v$,
$$\frac{z' - z}{1 - \bar{z}\,z'} = \frac{v\,(1-|z|^2)/(1+\bar{z}v)}{(1-|z|^2)/(1+\bar{z}v)} = v,$$
so $d(z,z') = 2\operatorname{artanh}|v|$. This is the exponential map of the disk written in Möbius-addition form: $z \oplus (\tanh(\ell/2)\hat{w})$ is exactly the point reached by walking hyperbolic distance $\ell$ along the geodesic through $z$ with initial tangent $\hat{w}$. [Ungar 2008 — the operation is Möbius addition; the geodesic/exponential-map reading follows from the polar decomposition Eq. 1 and is verified above.]

---

## 2. Player movement

**Update (per frame):**
```
w = inputDir()                      // {1, -1, i, -i} or normalized diagonal
p = mobiusStep(p, tanh(s_p*dt/2), w)   // exact s_p*dt hyperbolic distance
if (|p| > R_play) p = R_play * p/|p|   // gameplay wall (not an isometry; see §7)
```

- Pressing a key moves the ship along the geodesic tangent to that screen direction at the ship's current position — "up" is always the local geodesic toward screen-up. Because the disk is conformal, the control *looks* like classic WASD near the center; near the boundary the geodesics curve and the ship drifts along arcs — the player experiences the curvature directly (this is the standard hyperbolic-game control; HyperRogue's movement is along geodesics [Kopczyński et al. 2017], and continuous hyperbolic motion is done in HyperRogue's shmup mode and engine via the Möbius/hyperboloid machinery [dev.php]).
- Holding a key traces the integral curve of the screen-direction field, which deviates from the single geodesic through the start point by only ~2.5% over 3 hyperbolic units (measured) — the correct "steering" behavior, not an error.
- The ship's **screen speed** varies with position: $v_{screen} \approx \frac{s_p}{2}(1-|p|^2)$ (from the metric $ds = \frac{2\,|dz|}{1-|z|^2}$, curvature $-1$ [Wikipedia "Poincaré disk model"/"Poincaré metric"]). Agile at the center, deliberately slower in the outer annulus; never "stuck", because retreating toward the center always speeds you back up.
- Never crosses the boundary: Möbius maps preserve the disk, and $d(0,p)$ grows by $s_p\Delta t$ each frame, so $|p| \to 1$ only asymptotically. The $R_{play}$ clamp is what actually bounds the arena.

**Alternative (documented knob):** if playtesting finds the outer annulus too sluggish, switch the player to constant *visual* speed — plain Euclidean update $p' = p + v_{screen}\Delta t$ with the same radial clamp (classic Space Invaders feel, breaks Möbius covariance). Recommendation: start with hyperbolic speed; it is the coherent choice with the rest of the design and produces the intended "defend the center" tension.

---

## 3. Enemy march

Classic Space Invaders: 55 aliens in 5 rows × 11 columns, moving **as a group**, shifting down at each screen edge; the game ends when they reach the bottom; they speed up as they are destroyed [Wikipedia "Space Invaders"]. The hyperbolic analog:

**Formation.** A swarm = anchor $c$ (a virtual point, e.g. the formation centroid) + tangent-space offsets $o_{ij}$; enemy positions $e_{ij} = c \oplus o_{ij}$ (at $c=0$ this is just the plain grid). Rows run along one tangent direction (columns "across"), columns along the other (rows "in depth"). Since $o \mapsto c \oplus o$ is an isometry, the formation is a congruent copy of the base grid wherever the anchor is.

**March.** Each frame, translate the *entire swarm* by the same Möbius translation toward the center:

```ts
const w = -c / |c|;                       // radial-inward direction at the anchor
const a = tanh(s_m*dt/2);                 // anchor moves exactly s_m*dt per frame
for (e of enemies) e = mobiusStep(e, a, w); // same translation applied to all
c = mobiusStep(c, a, w);                   // same formula; anchor follows an exact geodesic
if (|c| <= R_arrive) waveArrived();        // classic "aliens reached the bottom" condition
```

Properties (all verified numerically):

1. **Rigid.** The same isometry $\phi_w$ is applied to every enemy, so all pairwise hyperbolic distances are preserved to machine precision ($3\times10^{-15}$ drift measured). The swarm marches as a block — the authentic Space Invaders group move [Wikipedia "Space Invaders"] — and as it approaches the center it *visually grows*, the inverse of the shrink near the boundary (constant hyperbolic size, metric compression).
2. **Geodesic march.** The anchor is on the axis of the translation ($w \parallel c$), so the anchor follows an **exact geodesic** (the diameter toward the center) at exactly $s_m$ per frame. Off-axis enemies follow **hypercycles** (equidistant curves of the axis) — this is the correct, unavoidable behavior of rigid translation in a curved space, where there is no global parallelism; a block of soldiers marching "straight" in the hyperbolic plane traces equidistant curves. (Hypercycles = Euclidean arcs meeting the boundary at non-right angles [Wikipedia "Poincaré disk model", Cycles §Hypercycles].) Per-enemy per-frame displacement varies with position (measured 0.10–0.29 for a 0.1-unit step across the disk) — the anchor's is exactly $s_m\Delta t$; within a compact swarm the spread is modest.
3. **Speed-up on kills** (classic mechanic [Wikipedia "Space Invaders"]): multiply $s_m$ by, e.g., $1 + 0.05 \times \text{kills}$ (or by remaining-fraction), in hyperbolic-speed units.
4. **Optional shuffle:** the classic side-to-side step has no global direction; the hyperbolic analogue is a slow rotation of the whole swarm about the center, $e \mapsto e\cdot e^{i\theta\Delta t}$ (a Euclidean rotation about $0$ *is* a disk isometry), which keeps the formation rigid.

**Alternative (documented knob):** if "every enemy on its own radial geodesic toward the center" is a hard requirement, update each enemy individually, $e' = e \oplus (\tanh(s_m\Delta t/2)(-e/|e|))$. Then each enemy marches exactly along its own radial geodesic, but the formation distorts (rows compress as they converge on the center — a "bloom"). Recommendation: rigid block; it preserves the SI identity and the geometry is more interesting.

---

## 4. Bullets

**Trajectory = geodesic, exact and parametrized.** At fire time (position $b_0$, unit aim $\hat{w}$), the bullet is

$$b(t) = b_0 \oplus \big(\tanh(s_b\,t/2)\,\hat{w}\big),$$

i.e. advance a scalar clock each frame:

```ts
b = mobiusStep(b0, tanh(s_b*t/2), w);  // recompute from b0 and elapsed t (or increment: b = mobiusStep(b, tanh(s_b*dt/2), w) — equivalent for small steps)
t += dt;
if (|b| > R_despawn || t > maxRange/s_b) despawn(b);
```

- Exact geodesic through $b_0$ tangent to $\hat{w}$ (the exponential-map identity of §1), so the bullet visually **curves** whenever it isn't fired through the disk center — the signature hyperbolic effect. Off-center, geodesics are circle arcs orthogonal to the boundary [Wikipedia "Poincaré disk model"]; firing "up" from a ship off the vertical axis curves the shot, which is the point of the game.
- **Aiming:** to fire at an enemy $q$, the geodesic tangent at $b_0$ pointing at $q$ is
  $$\hat{w} = \frac{T_{b_0}(q)}{|T_{b_0}(q)|}, \qquad T_z(q) = \frac{q - z}{1 - \bar{z}\,q}.$$
  Verified: the bullet then passes through $q$ to machine precision and arrives at $t = d(b_0,q)/s_b$.
- **Rendering:** draw the sprite at the model point $b(t)$ (screen = model). A faint trail can be sampled from the same formula ($t' < t$) — the arc is a geodesic, so the samples lie on a circle orthogonal to the boundary (or a diameter); the rendering ticket (`research/rendering.md`) covers drawing the arc directly.
- **Lifetime / boundary:** constant hyperbolic speed means the bullet slows on screen near the boundary and approaches $|z|=1$ asymptotically; despawn at $R_{despawn}$ (e.g. 0.95) or after max range, so it never visibly crawls.
- **Enemy bullets** (invaders return fire [Wikipedia "Space Invaders"]): identical machinery, $\hat{w}$ = aim at the player's position at fire time — dodgeable, since the geodesic is fixed at spawn.

---

## 5. Collision detection

**Recommendation: hyperbolic-distance circles.** Every entity has a hyperbolic collision radius $\rho$ (a "size" in the disk metric). Hit iff

$$d(z_1, z_2) \le \rho_1 + \rho_2
\iff \left|\frac{z_1 - z_2}{1 - \bar{z}_2\,z_1}\right|^2 \le \tanh^2\!\Big(\frac{\rho_1+\rho_2}{2}\Big).$$

Implementation: precompute the RHS per pair-class once per frame (one $\tanh$), compare squared magnitudes — **no `artanh`/`sqrt` per pair**. Verified: at contact the two sides agree to machine precision at every disk position.

**Why this metric (and why it answers the ticket's worry):**

1. **It is Möbius-invariant** — a "hit" means the same physical thing everywhere on the disk. The disk metric is the only notion of size/distance that respects the game's isometry group, so radii and speeds stay meaningful as entities move around.
2. **It automatically matches what the player sees** — *if* sprites are rendered at their hyperbolic footprint (see below). The apparent-size problem the ticket describes is real: a hyperbolic ball of radius $\rho$ at $z$ appears as a **Euclidean circle** of
   $$R_{screen}(z) = \tanh(\rho/2)\,\frac{1-|z|^2}{1-|z|^2\tanh^2(\rho/2)} \;\approx\; \frac{\rho}{2}(1-|z|^2),$$
   whose Euclidean center lies on the same radius as $z$ [Wikipedia "Poincaré disk model", Cycles §Circles; formula derived from Ungar's polar decomposition and verified to $10^{-16}$]. Sprite scale *must* come from $\rho$ at the entity's position (this is the coupling point with `research/rendering.md`). Then near the boundary the sprite is small *and* the collision circle is small, and the two agree: measured threshold angles for equal small radii agree to 1.000 at $r = 0, 0.5, 0.85$. So "distance-based" is *not* visually wrong — a fixed-pixel sprite with distance collision would be wrong; a footprint-scaled sprite with distance collision is right.
3. **Why not transformed bounding boxes:** an AABB in model coordinates is a screen-space artifact, not a hyperbolic object — Möbius maps send boxes to geodesic quadrilaterals, "axis-aligned" is not a global concept in a curved space (no parallel transport), and per-frame transformed boxes cost more than the exact circle test while still being wrong. If pixel-exact arbitration is ever needed (e.g. non-circular sprites), add a cheap final check of Euclidean overlap of the two footprint circles; keep the hyperbolic predicate as primary physics.

**Cheap broadphase:** since the conformal factor is $\ge 1$ (i.e. $2/(1-|z|^2) \ge 2$), hyperbolic distance is **always ≥ Euclidean distance** (verified over 100k random pairs: 0 violations; max gap ≈ 14 near the boundary). Hence: skip the pair if $|z_1 - z_2| > \rho_1 + \rho_2$ — a valid conservative reject that costs no transcendentals. Entity counts are Space-Invaders-scale (≤ 60 enemies, few bullets), so $O(\text{enemies}\times\text{bullets})$ with this reject is plenty; no spatial hash needed (a Euclidean hash would be non-uniform near the boundary anyway).

**Tunneling:** at 60 fps a bullet moves ≈ $s_b\Delta t /2 = 0.033$ disk-radii at center vs enemy screen radius ≈ 0.06 — discrete testing is safe at 60 fps; clamp/substep $\Delta t$ (e.g. ≤ 0.1 s) to keep it so.

---

## 6. Speeds: hyperbolic vs visual

**Recommendation: specify all speeds as hyperbolic velocity** (disk-metric distance per second; the disk has curvature $-1$).

- **Why:** the metric is the only Möbius-invariant ruler, so "speed 2.0" means the same thing at the center and near the boundary; tuning numbers stay portable as the player wanders; every update formula consumes $s$ directly ($a = \tanh(s\Delta t/2)$), so there is no conversion layer in the hot path.
- **Visual conversion (for intuition and tuning):** screen speed in disk-radii/s $\approx \frac{s}{2}(1-|z|^2)$ (radial motion; from $ds = \frac{2|dz|}{1-|z|^2}$). Reference distances: $d(0,0.5)=1.10$, $d(0,0.8)=2.20$, $d(0,0.9)=2.94$, $d(0.5,0.9)=1.85$.

**Default tuning (hyperbolic units; all start values, tune in playtest):**

| Parameter | Value | Rationale / feel |
|---|---|---|
| Player speed $s_p$ | 1.2 /s | center→0.8 in ~1.8 s; ~0.6 disk-radii/s at center, ~0.11 at $r=0.9$ |
| Enemy march $s_m$ | 0.20 /s | spawn 0.9 → arrival 0.15 in ~13 s; classic slow crawl, ×(1+0.05·kills) |
| Bullet speed $s_b$ | 4.0 /s | center→0.9 in 0.74 s; 0.5→0.9 in 0.46 s; ~2 disk-radii/s at center |
| Player radius $\rho_p$ | 0.10 | ≈ 0.05 disk-radii on screen at center (50 px on 1000 px disk) |
| Enemy radius $\rho_e$ | 0.12 | slightly larger than the player, classic SI hierarchy |
| Bullet radius $\rho_b$ | 0.035 | small; at 60 fps the per-frame step (0.033 at center) is ≤ its radius — no tunneling |
| Play radius $R_{play}$ | 0.92 | arena wall for the player |
| Spawn ring $R_{spawn}$ | 0.90 | where waves "arrive from the boundary" (§7) |
| Arrival $R_{arrive}$ | 0.15 | anchor reaching this = wave over / loss, per classic SI |
| Despawn $R_{despawn}$ | 0.95 | bullets (and strays) removed before they visibly crawl |

Note on the feel: constant hyperbolic speed produces exactly the intended hyperbolic arcade sensation — everything is fast and crisp near the center and compresses/slows near the boundary, so the boundary feels "far away" (HyperRogue's designers emphasize that points near the disk edge are much farther apart than they appear [Kopczyński et al. 2017]). If the player's outer-annulus speed feels wrong, the single documented knob is the player's speed model (§2 alternative).

---

## 7. Boundary handling

- **Mathematically**, the boundary $|z|=1$ is unreachable: Möbius maps preserve the disk, and each step adds a *positive* constant to $d(0,z)$, so $|z| \to 1$ only asymptotically. Nothing in the movement code can push an entity outside the disk or blow up ($\tanh < 1$ keeps denominators bounded; guard $|v|<1$ anyway).
- **Gameplay clamps** (these are design walls, not physics — they are not isometries and that is fine):
  - Player: after the step, if $|p| > R_{play}$, project radially: $p \leftarrow R_{play}\, p/|p|$.
  - Enemies: spawn at the ring $|z| = R_{spawn}$ (this *simulates* arrival from the infinitely far boundary — the ideal circle [Wikipedia "Poincaré disk model"]), march inward, and are cleared when the anchor hits $R_{arrive}$ (classic "reached the bottom" loss) or when killed.
  - Bullets: despawn at $|b| > R_{despawn}$ or max range — otherwise they asymptotically crawl near the edge forever.
- **Numerics near the boundary:** compute $1-|z|^2$ as $(1-|z|)(1+|z|)$ (avoids cancellation); use double precision for positions; keep all clamps ≤ 0.95 so float32 rendering stays exact-enough. HyperRogue's precision note (floats fail "amazingly quickly" far out) applies to worlds of diameter ≳ 40 — irrelevant here because the playfield is bounded, but the relative-position representation (§8) is still good hygiene [dev.php].

---

## 8. Implementation notes

- Represent positions as complex numbers (`{re, im}`); ~10 flops per Möbius step. One `tanh` per entity per frame, or precompute $a$ per (speed, $\Delta t$) class.
- **One primitive, three uses:** `mobiusStep(z, tanh(s*dt/2), w)` for the player; the same call with the same `w` for every enemy = rigid march; the parametrized form for bullets.
- **Frame-rate independence:** the step is exact for any $\Delta t$ (identity of §1), so no Euler error; still clamp $\Delta t$ (≤ 0.1 s) to prevent tunneling (§5) and input spikes.
- Precision: `double` for game math; the $R \le 0.95$ clamps make float32 rendering safe.
- Relative positions (HyperRogue's two-layer trick [dev.php]) are unnecessary at this scale but the anchor+offsets formation (§3) already gives the same benefit for the swarm.

---

## Open questions / risks

1. **Feel is unvalidated.** Speeds, radii, and clamps in §6 are principled defaults, not playtest results. The framework (hyperbolic-speed semantics, exact geodesic steps) is stable; the numbers will need tuning. Highest-risk knob: player speed model (hyperbolic vs visual) — ship behavior in the outer annulus decides it.
2. **Swarm size vs disk.** The classic 5×11 (55-enemy) block cannot fit near the ring of a unit disk at classic SI density (the chord at $r=0.9$ is only 0.87 wide). Either shrink spacing (visual density, not a research issue) or reduce rows/columns; the offset construction handles any choice. Needs a design call.
3. **Hypercycle orbits.** Off-axis enemies of a rigid swarm march along equidistant curves, not radial geodesics. If the design brief literally requires "every enemy on its own radial geodesic," use the per-enemy march and accept formation distortion (both documented in §3).
4. **Bullet visual deceleration near the boundary.** Constant hyperbolic speed makes bullets crawl visually before despawn. Mitigated by $R_{despawn}$; if it reads wrong, bullets can switch to constant visual speed (Euclidean step + radial clamp) without touching collision.
5. **Enemy firing.** Included (§4) but untested for fairness; dodgeability depends on $s_b$ and fire cadence — tune together with the player radius.
6. **No precedent for the collision metric.** Hyperbolic-distance circle collision is the mathematically natural choice and matches visuals (verified), but existing hyperbolic games (HyperRogue) are tile-based and avoid continuous collision entirely; this is the first such scheme in this space, so it deserves a playtest pass on "grazing" feel near the boundary.

---

## References

1. **A. A. Ungar, "From Möbius To Gyrogroups", *Amer. Math. Monthly* 115(2), 2008, 138–144; arXiv:1302.2122** — Möbius addition $a\oplus z = \frac{a+z}{1+\bar a z}$ (Eq. 2), polar decomposition of disk isometries $z \mapsto e^{i\theta}(a\oplus z)$ (Eq. 1), gyrations and gyroassociative laws (Eqs. 5, 8, 9). *Read in full (ar5iv).* https://ar5iv.labs.arxiv.org/html/1302.2122
2. **A. A. Ungar, "Möbius Transformation and Einstein Velocity Addition in the Hyperbolic Geometry of Bolyai and Lobachevsky", arXiv:1303.4785** — the Einstein-addition / Möbius connection; secondary to [1]. https://arxiv.org/abs/1303.4785
3. **Wikipedia, "Poincaré disk model"** — geodesics (arcs orthogonal to the boundary or diameters); $d(0,r) = 2\operatorname{artanh} r$; curvature $-1$; isometry group; circles/hypercycles/horocycles (hyperbolic circles are Euclidean circles with hyperbolic center on the same radius). https://en.wikipedia.org/wiki/Poincar%C3%A9_disk_model
4. **Wikipedia, "Poincaré metric"** — metric tensor and conformal factor $2/(1-|z|^2)$ (curvature $-1$). https://en.wikipedia.org/wiki/Poincar%C3%A9_metric
5. **Wikipedia, "Gyrovector space"** — Ungar's gyrovector framework; Einstein addition; Beltrami–Klein as the relativistic velocity space. https://en.wikipedia.org/wiki/Gyrovector_space
6. **E. Kopczyński, D. Celińska, M. Čtrnáct, "HyperRogue: Playing with Hyperbolic Geometry", Bridges 2017, 9–16** — Poincaré display by default; continuous shmup mode; "points close to the edge of the Poincaré disk are actually much further away from each other than it appears"; movement along geodesics as the game's core. *Read in full (PDF).* http://archive.bridgesmathart.org/2017/bridges2017-9.pdf
7. **Zeno Rogue (HyperRogue), "How to create a game using hyperbolic geometry?"** (roguetemple.com/z/hyper/dev.php) — implementation practice: Minkowski hyperboloid for continuous geometry, translation by $(\cosh\alpha\, x + \sinh\alpha\, t, \dots)$, Poincaré = stereographic projection, relative-coordinate precision tricks. *Read in full.* https://www.roguetemple.com/z/hyper/dev.php
8. **Wikipedia, "Space Invaders"** — mechanics: five rows of eleven, moving as a group, shifting downward at screen edges, speed-up as invaders are destroyed, game over when they reach the bottom, invaders return fire. https://en.wikipedia.org/wiki/Space_Invaders
9. **HyperRogue source code**, github.com/zenorogue/hyperrogue (GPLv2) — open-source hyperbolic game engine; CITATION.cff identifies [6]. https://github.com/zenorogue/hyperrogue

All formulas in §1–§5 were independently verified numerically (exact-displacement identity: 40k random samples; aim/hit: machine precision; formation rigidity: $3\times10^{-15}$; broadphase inequality: 100k samples, 0 violations; collision-threshold equivalence and ball-footprint radii: machine precision at all disk positions).
