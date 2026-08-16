// PROTOTYPE — throwaway math layer for the renderer validation ticket.
// Grounded in research/math-model.md + research/movement.md. Main branch keeps
// only validated decisions; this file is a primary source on prototype/renderer.

export interface C {
  re: number;
  im: number;
}

export const c = (re: number, im: number): C => ({ re, im });
export const cadd = (a: C, b: C): C => c(a.re + b.re, a.im + b.im);
export const csub = (a: C, b: C): C => c(a.re - b.re, a.im - b.im);
export const cmul = (a: C, b: C): C => c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const cconj = (a: C): C => c(a.re, -a.im);
export const cabs2 = (a: C): number => a.re * a.re + a.im * a.im;
export const cabs = (a: C): number => Math.sqrt(cabs2(a));
export const cscale = (a: C, s: number): C => c(a.re * s, a.im * s);

// Complex division a/b (guard b != 0; positions stay |z| < 1 so denominators are fine).
export const cdiv = (a: C, b: C): C => {
  const d = cabs2(b);
  return c((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};

// Möbius step: z' = z ⊕ (a·w) = (z + a·w) / (1 + conj(z)·a·w), a = tanh(s·dt/2).
// Moves z exactly s·dt hyperbolic distance along the geodesic tangent to unit w.
// The single movement primitive (research/movement.md §1): player, enemies, bullets.
export function mobiusStep(z: C, a: number, w: C): C {
  const aw = cscale(w, a);
  return cdiv(cadd(z, aw), cadd(c(1, 0), cmul(cconj(z), aw)));
}

// Rotation about the origin (disk isometry): z ↦ e^{iθ}·z.
export const rotate = (z: C, theta: number): C =>
  c(z.re * Math.cos(theta) - z.im * Math.sin(theta), z.re * Math.sin(theta) + z.im * Math.cos(theta));

// Hyperbolic distance d(z1, z2) = 2·artanh(|z1−z2| / |1−conj(z2)·z1|).
export function dist(z1: C, z2: C): number {
  const num = cabs(csub(z1, z2));
  const den = cabs(csub(c(1, 0), cmul(cconj(z2), z1)));
  return 2 * Math.atanh(Math.min(num / den, 0.999999));
}

// d(0, z) = 2·artanh|z|.
export const distFromOrigin = (z: C): number => 2 * Math.atanh(Math.min(cabs(z), 0.999999));

// Hyperbolic ball of radius rho at z renders as a Euclidean circle of this radius
// (disk units) — sprite scale must come from here so physics and visuals agree
// (research/movement.md §5.2).
export function ballFootprint(rho: number, z: C): number {
  const r2 = cabs2(z);
  const t = Math.tanh(rho / 2);
  return (t * (1 - r2)) / (1 - r2 * t * t);
}

// Radial clamp — a design wall, not an isometry (research/movement.md §7).
export function clampRadius(z: C, rMax: number): C {
  const r = cabs(z);
  return r > rMax ? cscale(z, rMax / r) : z;
}
