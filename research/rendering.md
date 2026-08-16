# Rendering the hyperbolic plane: WebGL vs canvas 2D & tessellation

Research findings for [Issue #3 — "Rendering technique: WebGL vs canvas & tessellation"](https://github.com/zachxwalton/Hyperbolic-Space-Invaders/issues/3).
Branch: `research/rendering`.

---

## 0. Question (restated)

How should the hyperbolic plane be rendered — WebGL or 2D canvas — and how is the tessellated
background drawn? Decide the rendering technique for the layered look (tessellated plane +
dark-space ambiance): a vertex/fragment-shader approach (rendering the tessellation in a
fragment shader by mapping each fragment back through the inverse transformation, distance
functions for tiling cells) vs canvas 2D path drawing (iterative recursive tessellation,
polygon clipping at the disk boundary). Recommend which hyperbolic tilings suit the game
({7,3}, {8,3}, {5,4} — how the Schläfli symbol, vertex/edge counts, and curvature work;
which gives the clearest Space-Invaders playfield), and how to layer the dark-space ambiance
over/under it. Also cover practical WebGL setup: projection from disk to screen,
precision/stability near the boundary, and performance for a 60fps loop.

## 1. Decisions (TL;DR)

1. **Render with WebGL 2 (GLSL ES 3.00), not Canvas 2D.** The tessellation is computed in a
   fragment shader: each fragment is mapped back through the inverse camera Möbius transform
   into the disk, then folded into a fundamental cell by a bounded number of circle-inversion
   reflections (the inverse of the Wythoff construction), and shaded with edge-distance
   functions. Cost is O(pixels), GPU-parallel, and independent of how far the camera is from
   the origin. Canvas 2D's alternative (recursive polygon tessellation + clipping) is
   CPU-bound and its polygon count grows exponentially with view radius — every existing
   canvas implementation caps recursion depth (e.g. hyperplay caps at 6) — so it cannot hold
   60fps under camera movement.
2. **Tiling: `{7,3}` (heptagonal, 3 heptagons per vertex) as the primary choice** — the
   most-play-tested hyperbolic grid (HyperRogue's default), smallest cells (finest playfield
   resolution), and the best-documented rendering math. **`{5,4}` (order-4 pentagonal) as
   the strongest alternative** if the designers want a square-grid feel: 4 cells meet at each
   vertex (like the Euclidean square tiling), which reads as clear rows/columns. **`{8,3}`
   (order-3 octagonal)** only if large chunky cells are wanted. All three satisfy the
   hyperbolicity condition `1/p + 1/q < 1/2`.
3. **Layering (dark-space ambiance):** clear to near-black → tessellation pass with a radial
   falloff that dissolves the grid into darkness well before the float32 pixelation zone →
   instanced sprite pass (painter's order by hyperbolic distance; sprite size ∝ (1−|z|²)) →
   screen-space vignette/scanline/flash pass. No offscreen framebuffer is needed for v1.
4. **WebGL specifics:** WebGL2 + `highp float` everywhere in the fragment shader; uniform-scale
   disk→screen projection that keeps the disk circular (with a margin); clamp `|z| < 1`,
   bounded fold iterations (~12–16), fade to dark by `|z| ≈ 0.999`; 3 draw calls per frame.

## 2. Rendering technique: WebGL fragment shader vs canvas 2D

### 2.1 Why the fragment-shader approach wins

The two candidate techniques differ in where the work happens and how it scales:

| | Fragment-shader fold (WebGL) | Recursive tessellation (Canvas 2D) |
|---|---|---|
| Work per frame | O(screen pixels) × bounded per-fragment loop, GPU-parallel | O(visible cells) polygon building + path fills, CPU (JS) |
| Cell count vs view radius | irrelevant (pixels are fixed) | grows exponentially: cells within radius r ≈ 2π(cosh r − 1)/A_cell; e.g. {7,3}: ≈ 440 cells at r=5, ≈ 8,900 at r=8, ≈ 66,000 at r=10 (derived from the hyperbolic circle-area formula `2π(cosh r − 1)`, [Wikipedia: Hyperbolic geometry](https://en.wikipedia.org/wiki/Hyperbolic_geometry)) |
| Boundary handling | analytic: fold budget + falloff color; no clipping | polygon clipping at the disk boundary per cell — the cells near the rim are tiny and numerous |
| Per-pixel effects (glow, falloff, dithering, vignette) | native | impossible/imitated with gradients |
| Precision control | explicit `highp`/`mediump` per variable | JS doubles (fine, but useless since the geometry generation is the bottleneck) |

The exponential-growth fact is the decisive one: "Because the hyperbolic space grows
exponentially, any representation based on a bunch of floating point values will lose
precision completely and amazingly quickly" and grid-based play over large worlds requires a
tessellation — this is exactly why HyperRogue's map is discrete
([HyperRogue dev guide](http://roguetemple.com/z/hyper/dev.php)). In a *renderer*, the
fragment-fold formulation pays O(pixels) regardless of how many cells are in view; a canvas
path renderer pays per cell and per boundary intersection, and it cannot amortize that across
frames when the camera moves every frame.

Real-world evidence for the canvas side's depth problem: Tim Hutton's hyperplay, a Canvas 2D
Wythoff-construction explorer, caps its reflection recursion at
`spec.depth = Math.max(2, Math.min(6, 8 - N))` ([hyperplay source](https://github.com/timhutton/hyperplay/blob/master/index.html)) —
an explicit admission that the mirror tree explodes. HyperRogue itself renders its 2D view as
discrete cell polygons (not a shader fold), but it is a C++ CPU game that culls everything
beyond a fixed `sightranges[geometry]` cell distance
([drawing.cpp](https://github.com/zenorogue/hyperrogue/blob/master/drawing.cpp)), which keeps
the per-frame polygon count bounded at the cost of never showing more than a few rings —
the opposite of what a "star field receding into dark space" look wants.

### 2.2 The algorithm (fragment shader, spelled out)

1. **Screen → disk.** Convert NDC/pixel to a complex number `z` in the unit disk:
   `z = (pixel − center) / scale` (see §5.1).
2. **Inverse camera transform.** The tiling is fixed in world space; the camera is at disk
   point `a` with rotation `θ`. Convert the fragment from view space to world space with the
   inverse Möbius isometry
   `w = (e^{iθ}·z + a) / (1 + ā·e^{iθ}·z)`,   `|w| < 1`
   (orientation-preserving isometries of the disk are `PSU(1,1)` Möbius maps,
   [Wikipedia: Poincaré disk model](https://en.wikipedia.org/wiki/Poincar%C3%A9_disk_model);
   general Möbius form `M(z) = (az+b)/(cz+d)`, `ad−bc=1`,
   [Bulatov, "Conformal Models of Hyperbolic Geometry"](http://bulatov.org/math/1001/)).
   Equivalently, transform the camera Möbius map to the vertex shader and let it run on the
   fullscreen quad's corners — per-fragment is fine at this cost.
3. **Fold into the fundamental cell.** The {p,q} tiling is generated by reflecting a
   fundamental p-gon (or, for the full symmetry group, a (2,p,q) Schwarz triangle — the
   symmetry group of the {7,3} tiling is the (2,3,7) triangle group,
   [Wikipedia: Heptagonal tiling](https://en.wikipedia.org/wiki/Order-3_heptagonal_tiling))
   across its edges. In the disk model, a reflection across a geodesic **is** a circle
   inversion in the Euclidean circle that represents that geodesic
   ([Wikipedia: Poincaré disk model](https://en.wikipedia.org/wiki/Poincar%C3%A9_disk_model):
   "lines are arcs of circles orthogonal to the boundary"): for a mirror circle with center
   `c` and radius `R` (orthogonal to the unit circle),
   `z' = c + (z − c) · R² / |z − c|²`
   — exactly hyperplay's `sphereInversion`
   ([hyperplay source](https://github.com/timhutton/hyperplay/blob/master/index.html),
   which builds its mirrors as "inversion spheres, each with radius R passing through two
   neighboring vertices" of the central cell). Loop: while `w` is outside the fundamental
   cell, reflect it across the offending edge; each reflection maps the point to the mirror
   cell. Bound the loop at `K ≈ 12–16` iterations.
4. **Shade the folded cell.** Inside the fundamental cell:
   - cell fill = hash of the fold word (e.g., parity of the reflections, or an integer
     accumulated per fold) → 2–4 alternating tints for a checkerboard;
   - edge glow = distance from `w` to the cell edges (point-in-polygon half-plane tests give
     the distance to each edge; smoothstep a band) — the "distance functions for tiling
     cells" from the ticket;
   - depth cue = darker with fold count (more folds = farther from the player).
5. **Far field.** If the budget `K` is exhausted, output the dark-space color instead of
   running forever. This single rule is what makes the boundary robust and cheap: the
   tessellation "ends" in darkness by design (see §4).

The mirror circles for the fundamental p-gon are precomputed once on the CPU (or hard-coded):
for a p-gon centered at the origin with vertex angle `2π/q`, vertices sit at Euclidean radius
`ρ` on the p-gon's symmetry rays, and each edge circle has center
`c = (ρ² + 1) / (2ρ·cos(π/p))` on the corresponding bisector and radius `√(c² − 1)`
(orthogonality to the unit circle; derived in
[hyperplay's `make_spec`](https://github.com/timhutton/hyperplay/blob/master/index.html)).
Fold against the p-gon directly (p edge tests) or, cheaper per iteration, against the
(2,p,q) triangle (3 edge tests); for p=7 the triangle fold is ~40% fewer edge tests per
iteration.

### 2.3 Rejected: canvas 2D path drawing

- Exponential per-frame geometry (§2.1); every reference implementation (hyperplay) caps
  depth, which visibly ends the pattern in a wall instead of our intended fade.
- Boundary clipping of the disk is per-cell polygon intersection work on top of the fill
  cost; and JS object churn at thousands of cells/frame is a GC hazard at 60fps.
- No per-pixel effects (the neon edge glow and the falloff are the look).
- Verdict: canvas 2D is a fine tool for *static* hyperbolic artwork and simple demos
  (e.g. ItsNickBarry/hyperbolic-canvas, a 2D-canvas Poincaré drawing app,
  [GitHub](https://github.com/ItsNickBarry/hyperbolic-canvas)), not for a camera-moving 60fps
  game background.

## 3. Which tiling: {7,3}, {8,3}, {5,4}

### 3.1 Schläfli symbols, decoded

`{p,q}` = regular tiling whose faces are **p**-gons with **q** faces meeting at every vertex
([Wikipedia: Schläfli symbol](https://en.wikipedia.org/wiki/Schl%C3%A4fli_symbol)). The
interior angle of each face is `2π/q` (q faces share the full turn around a vertex). The
tiling lives in the **hyperbolic** plane exactly when the angle sum is deficient, i.e.
`1/p + 1/q < 1/2` (the "angle defect cannot exist in ordinary space, but can be constructed
in hyperbolic space",
[Wikipedia: Schläfli symbol](https://en.wikipedia.org/wiki/Schl%C3%A4fli_symbol)) —
equivalently when the interior angle `2π/q` exceeds the Euclidean regular-p-gon angle
`(p−2)π/p`. `{6,3}` is exactly flat (`1/6+1/3 = 1/2`); `{7,3}`, `{8,3}`, `{5,4}` are all
hyperbolic.

By the Gauss–Bonnet theorem, a hyperbolic polygon has area `(p−2)π − Σ(angles)`; for our
regular p-gon with vertex angle `2π/q`:
`A = π(p − 2 − 2p/q)` (area of a hyperbolic triangle = `π −` angle sum,
[Wikipedia: Hyperbolic geometry](https://en.wikipedia.org/wiki/Hyperbolic_geometry)).

### 3.2 The three candidates, quantified

Geometry verified numerically in the disk model (bisecting the vertex radius until the
interior angle equals `2π/q`; distances via `d(0,ρ) = 2·artanh ρ`,
[Wikipedia: Poincaré disk model](https://en.wikipedia.org/wiki/Poincar%C3%A9_disk_model)):

| Tiling | faces | per vertex | `1/p+1/q` | interior angle | cell area | inradius (hype.) | edge length | vertex `ρ` in disk |
|---|---|---|---|---|---|---|---|---|
| **{7,3}** | heptagons | 3 | 0.476 | 120° | π/3 ≈ 1.05 | 0.545 | 0.566 | 0.301 |
| **{8,3}** | octagons | 3 | 0.458 | 120° | 2π/3 ≈ 2.09 | 0.764 | 0.727 | 0.406 |
| **{5,4}** | pentagons | 4 | 0.450 | 90° | π/2 ≈ 1.57 | 0.627 | 1.061 | 0.398 |

Cells within hyperbolic radius r of the player (circle area `2π(cosh r − 1)` ÷ cell area,
computed): {7,3}: ≈ 54 @ r=3, ≈ 439 @ r=5, ≈ 8,900 @ r=8, ≈ 66,000 @ r=10.

### 3.3 Recommendation

**Primary: `{7,3}`.**
- Most battle-tested hyperbolic grid in games: it is HyperRogue's default geometry
  (`S7 == 7` for heptagons, [hyper.h](https://github.com/zenorogue/hyperrogue/blob/master/hyper.h);
  the playable map is the *bitruncated* {7,3}, [source-doc.md](https://github.com/zenorogue/hyperrogue/blob/master/source-doc.md)),
  and the (2,3,7) triangle group is the canonical compact hyperbolic reflection group.
- Smallest cells (area π/3, inradius 0.545) → the finest grid resolution on screen: more
  cells visible in the disk means smoother-looking "rows" of invaders and a finer depth
  gradation as they march inward — the closest a hyperbolic tiling gets to the dense
  Euclidean grid the original Space Invaders uses.
- Best-documented rendering math (Bulatov's {4,2,5}→{7,3}-adjacent examples,
  hyperplay's {3,q} family, HyperRogue's heptagon machinery).

**Alternative worth prototyping: `{5,4}`.**
- 4 cells around each vertex — the vertex figure is a square — which is exactly the
  connectivity of the Euclidean square grid. Bulatov, who uses {5,4} for his demo tilings,
  calls it "analog of simple square tiling of the euclidean plane"
  ([Bulatov](http://bulatov.org/math/1001/)). If the designers want the playfield to read as
  rows/columns/lanes (invaders shuffling along geodesic "lanes"), {5,4} is the grid that
  feels most like the original game.
- Cells are 1.5× the area of {7,3} but have notably longer edges (1.06 vs 0.57) — pentagons
  are "roomier" per edge, which is good for sprite readability but means less spatial density.

**`{8,3}`:** largest cells (2× {7,3} area), 3 per vertex; yields a chunky, sparse look with
~4,500 cells at r=8 vs {7,3}'s ~8,900. Choose it only if the art direction wants
"colossal tiles" or a boss-arena feel; it gives the least grid resolution.

**Playfield notes (design implications):**
- The disk metric `ds = 2|dz|/(1−|z|²)` means an object of fixed hyperbolic size appears with
  Euclidean size ∝ (1−|z|²): an invader entering from the boundary is a speck that *grows*
  as it approaches the player at the center (0.36× at |z|=0.8, 0.02× at |z|=0.99). That is a
  free, built-in "march out of the dark" mechanic — enemies literally emerge from dark space
  and swell to full size.
- If the game logic is cell-based (the math-model ticket), the bitruncated {7,3} graph
  (7 neighbors per cell, HyperRogue-style) is a proven movement model; {5,4} and {7,3} share
  the same tree-based cell-encoding machinery
  ([HyperRogue dev guide](http://roguetemple.com/z/hyper/dev.php)).

## 4. Layering: tessellated plane + dark-space ambiance

Render order (all on the default framebuffer; no FBO needed for v1):

1. **Clear** to near-black (e.g. `rgb(2,4,10)`). This is the dark space *under* the plane.
2. **Tessellation pass** — one fullscreen quad (§2.2). Two falloff rules make the grid
   dissolve into darkness before anything can artifact:
   - radius falloff: `f = smoothstep(r_fade_end, r_fade_start, |z|)` with
     `r_fade_start ≈ 0.92`, `r_fade_end ≈ 0.995` (see §5.2 for why 0.995);
   - budget falloff: fragments that exhaust the fold budget output dark-space color.
   Multiply the cell color and edge glow by `f`; add cheap interleaved-gradient dithering to
   hide banding in the fade.
3. **Sprite pass** — one instanced draw call (texture atlas) for ship, invaders, bullets,
   explosions. Per entity, given its disk position `z` (the coordinate contract with the
   math model: hyperboloid/Weierstrass for simulation, disk coords for rendering):
   - screen position from §5.1;
   - sprite scale `= baseSize · (1 − |z|²)/2 · diskRadiusPx` (derived from `ds = 2|dz|/(1−|z|²)`),
     so hyperbolic-size-constant sprites shrink correctly toward the boundary;
   - painter's order: sort by hyperbolic distance from the player (equivalently by
     `2·artanh|z|`), far → near. The conformal top-down view has no true occlusion, so a
     sorted order is sufficient and cheaper than a depth buffer.
4. **Post pass** — one fullscreen quad: radial vignette (darkening toward the disk edge and
   the screen corners — the dark space *over* the plane), optional scanlines/CRT, additive
   flash for explosions/hits, optionally a faint glow ring at the boundary circle.

Why this layering: the dark space is both under (clear color + budget fallback) and over
(vignette), so the tessellated plane visibly *recedes* into the void — the "infinite but
dark" Space-Invaders-in-space feel — and the boundary of the disk never has to be rendered
sharply. If later iterations add blur or glow pooling, introduce an FBO then; the passes
already separate cleanly.

## 5. Practical WebGL setup

### 5.1 Disk → screen projection

The Poincaré disk is the final image; there is no 3D perspective. For a canvas of device
pixels `(w, h)` and a chosen margin `m` (fraction of the min dimension left dark around the
disk, e.g. 0.05–0.15):

```
s = min(w, h) / 2 · (1 − m)      // pixels per unit disk radius; UNIFORM scale keeps the disk circular
screenPx = (w/2, h/2) + (z.x · s, z.y · s)        // z = disk coords, |z| < 1
ndc = (screenPx.x · 2/w − 1, 1 − screenPx.y · 2/h)
```

`m > 0` keeps the boundary circle inside the canvas (or pick `m = 0` and let the disk fill
the screen, cropping the rim — the fade in §4 makes either safe). Set the drawing buffer to
`cssSize × devicePixelRatio`, capped (e.g. ≤ 2×) — per MDN's high-DPI and back-buffer
guidance ([MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)).
The same map is used for the tessellation quad and the sprites, so entities always sit in
their correct cells.

### 5.2 Precision and stability near the boundary

The metric `ds = 2|dz|/(1−|z|²)`
([Wikipedia: Poincaré disk model](https://en.wikipedia.org/wiki/Poincar%C3%A9_disk_model))
diverges as `|z| → 1`: Euclidean float precision buys almost no hyperbolic resolution near
the rim. With `highp` float32 in ESSL 3.00 (IEEE float32, 2⁻²⁴ relative precision — per
[MDN's ESSL300 minimum-requirements table](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices);
`mediump` is float16, 2⁻¹⁰, and MDN warns it "often results in corrupted rendering,
particularly on mobile"), one float32 ulp in radius is `r·2⁻²⁴`, which corresponds to a
hyperbolic distance of `2·ulp/(1−r²)`:

| |z| | hyperbolic distance per ulp | vs a {7,3} cell (inradius 0.545) |
|---|---|---|
| 0.999 | 6.0e−5 | 0.01% — fine |
| 0.9999 | 6.0e−4 | 0.1% — fine |
| 1 − 1e−6 | 6.0e−2 | 11% — visible jitter/pixelation |
| 1 − 1e−7 | 6.0e−1 | >100% — broken |

Rules that follow (all cheap):
- **Never render the rim.** Fade to dark by `|z| ≈ 0.999` (the §4 fade window
  `[0.92, 0.995]` sits safely inside the "fine" zone).
- **Clamp** `|z| < 1 − ε` (e.g. `0.9995`) before any `1/(1−|z|²)` or `artanh` use; guard the
  inversion denominator so `|z| ≥ 1` can never produce NaN/Inf (the fold keeps points inside
  the disk, but the *camera* transform can hand a fragment a point arbitrarily close to the
  boundary — clamp first).
- **Bounded folds.** Each Möbius/inversion step has ~2⁻²⁴ relative error; 16 folds × ~3 ops
  ≈ 3e−6 accumulated (computed) — far below cell scale inside the fade window. Do not raise
  the budget to chase the rim; the budget exhaustion *is* the dark-space fallback.
- **`highp float` everywhere in the fragment shader.** `mediump` float16 (2⁻¹⁰ ≈ 1e−3) is
  already >1e−3 absolute error on cell-size math — visible seams. WebGL 2 mandates float32
  `highp`; if a WebGL 1 fallback is ever needed, use the
  `#ifdef GL_FRAGMENT_PRECISION_HIGH` pattern (MDN) or drop WebGL 1 entirely.
- Optional future: render the far field in the band/half-plane model instead of fading
  (Bulatov's band model [Bulatov](http://bulatov.org/math/1001/); Zenorogue's
  [newconformist](https://github.com/zenorogue/newconformist) maps through the band model for
  exactly this reason) — only worth it if the "infinite" look needs to extend past the
  float32 horizon.

### 5.3 60fps performance

- **Draw calls:** 3/frame (§4): tessellation quad + one instanced sprite draw + post quad.
  Batch sprites into a single instanced call with a texture atlas
  ([MDN: "Batch draw calls"](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)).
- **Fragment cost:** ~2.1M fragments at 1080p; per fragment: 1 Möbius map + ≤ K=12–16 folds ×
  p edge tests × ~10 FLOPs ≈ ≤ 1,000 FLOPs → ~2 GFLOP/frame. Any discrete GPU (>1 TFLOP) and
  most iGPUs (0.5–1 TFLOP) clear 60fps by an order of magnitude. Keep the fold loop a
  *fixed-count* loop (no dynamic bounds) for uniform codegen.
- **Per-frame hygiene** (all from [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)):
  no `getError`/`getParameter`/`readPixels` in the loop; precompile + link shaders at load
  (compile all before linking any; use `KHR_parallel_shader_compile`); `texStorage` +
  `texSubImage` for sprite atlases; static VAOs (don't mutate attribs per frame); avoid
  `alpha:false` context creation (RGB emulation cost); `requestAnimationFrame` drives the
  loop (no manual `flush` needed with RAF).
- **DPR cap** (≤2×) and optional render-to-smaller-back-buffer at 0.75× with upscale for
  weak GPUs (MDN).

## 6. Open questions / risks

- **Visuals vs logic split:** the shader fold produces *pictures*, not cell IDs. All gameplay
  (lanes, collision, spawning) must come from the discrete math model; the renderer consumes
  disk coordinates only. Keep the interface exactly: simulation → `(x,y,t)` hyperboloid →
  disk `z = (x/(1+t), y/(1+t))`; renderer → screen. (Coordinated with the math-model ticket.)
- **Fade tuning:** the `[0.92, 0.995]` window is a starting point; fading too early kills the
  "infinite" feel, too late shows float32 jitter. Verify on mobile GPUs, where `mediump`
  surprises are common.
- **Cell coloring:** hashed checkerboard is cosmetic. Themed per-cell colors (danger zones,
  lanes, score multipliers) require either a coarse "cell color" texture looked up by folded
  coordinates or CPU-side color IDs passed per entity — defer to gameplay needs.
- **{5,4}'s long edges (1.06)** mean sprites overlap cell boundaries more than in {7,3};
  acceptable, but worth an art pass if {5,4} wins.
- **Boundary model upgrade:** if the far field must extend past r ≈ 0.999, switch to
  band-model rendering of the far region (newconformist precedent) — new math, deferred.
- **Push credential check:** this branch must be pushed to
  `origin/research/rendering`; if credentials fail, the commit exists locally.

## 7. Sources

- Wikipedia — [Poincaré disk model](https://en.wikipedia.org/wiki/Poincar%C3%A9_disk_model)
  (metric `ds = 2|dz|/(1−|z|²)`, `d(0,ρ) = 2 artanh ρ`, geodesics as circles orthogonal to the
  boundary, isometry group PSU(1,1))
- Wikipedia — [Schläfli symbol](https://en.wikipedia.org/wiki/Schl%C3%A4fli_symbol) ({p,q}
  meaning; negative angle defect → hyperbolic space)
- Wikipedia — [Heptagonal tiling {7,3}](https://en.wikipedia.org/wiki/Order-3_heptagonal_tiling)
  ((2,3,7) triangle group)
- Wikipedia — [Octagonal tiling {8,3}](https://en.wikipedia.org/wiki/Order-3_octagonal_tiling)
- Wikipedia — [Order-4 pentagonal tiling {5,4}](https://en.wikipedia.org/wiki/Order-4_pentagonal_tiling)
- Wikipedia — [Hyperbolic geometry](https://en.wikipedia.org/wiki/Hyperbolic_geometry)
  (hyperbolic triangle area, circle circumference/area `2π sinh r` / `2π(cosh r − 1)`)
- Vladimir Bulatov — [Conformal Models of Hyperbolic Geometry (MAA-AMS 2010)](http://bulatov.org/math/1001/)
  (Möbius isometries; {5,4} as "analog of simple square tiling"; band model)
- Eryk Kopczyński (zenorogue) — [HyperRogue dev guide](http://roguetemple.com/z/hyper/dev.php)
  (Poincaré for display, Minkowski hyperboloid for computation, exponential growth,
  tessellation required beyond ~40 units, tree encoding of {7,3}/{5,4})
- HyperRogue source — [source-doc.md](https://github.com/zenorogue/hyperrogue/blob/master/source-doc.md)
  (bitruncated {7,3} game graph), [hyper.h](https://github.com/zenorogue/hyperrogue/blob/master/hyper.h)
  (`S7` heptagons), [drawing.cpp](https://github.com/zenorogue/hyperrogue/blob/master/drawing.cpp)
  (sight-range cell culling), [shaders.cpp](https://github.com/zenorogue/hyperrogue/blob/master/shaders.cpp)
  (hyperboloid math + atanh/tanh precision tricks in production GLSL)
- Tim Hutton — [hyperplay](https://github.com/timhutton/hyperplay)
  (Wythoff construction, circle-inversion mirrors, recursion-depth cap `≤ 6`)
- ItsNickBarry — [hyperbolic-canvas](https://github.com/ItsNickBarry/hyperbolic-canvas)
  (canvas-2D Poincaré drawing app — the "static artwork" use case)
- Zenorogue — [newconformist](https://github.com/zenorogue/newconformist)
  (band-model conformal mapping; far-field precedent)
- MDN — [WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)
  (precision tables ESSL100/300, batch draw calls, avoid blocking calls, DPR/back-buffer,
  texture/precision hygiene)
- Khronos — [OpenGL ES Shading Language 3.00 spec](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf)
  (precision qualifiers, fragment-language defaults)

*Quantitative table values (§3.2, §3.3, §5.2) were computed from the cited formulas and
verified numerically against the disk-model geometry; cell counts use the hyperbolic
circle-area formula.*
