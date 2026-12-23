// Wind path around buildings: a flat (2D) lattice Boltzmann flow, one layer of air near the ground. Used as a module and as its own worker.
// Air enters from the left at speed 1. Solid squares stop it; drag (per square) slows it, for trees and low houses.
const CX = [0, 1, 0, -1, 0, 1, -1, -1, 1], CY = [0, 0, 1, 0, -1, 1, 1, -1, -1], WT = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36];
export function flow({n, solid, drag, steps = 5200, above = .004, say}) {
  const N = n * n, U = .1, t0 = .515, S = 9 * .16 * .16 * 2 * Math.SQRT2 * 2; // speed in grid units, base relaxation, small-eddy constant
  let f = CX.map((_, i) => new Float32Array(N)), g = CX.map(() => new Float32Array(N));
  const eq = (i, r, u, v) => { const c = CX[i] * u + CY[i] * v; return WT[i] * r * (1 + 3 * c + 4.5 * c * c - 1.5 * (u * u + v * v)); };
  for (let i = 0; i < 9; i++) f[i].fill(eq(i, 1, U, 0));
  const inU = CX.map((_, i) => eq(i, 1, U, 0)), ux = new Float32Array(N), uy = new Float32Array(N), from = Math.round(steps * .55); let taken = 0;
  const open = []; for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) if (!solid[y * n + x]) open.push(y * n + x);
  const A = Int32Array.from(open), M = A.length, aU = above * U;
  const step = (f, g, keep) => { // every direction is written out, because this runs millions of times
    const [f0, f1, f2, f3, f4, f5, f6, f7, f8] = f, [g0, g1, g2, g3, g4, g5, g6, g7, g8] = g;
    for (let j = 0; j < M; j++) {
      const a = A[j], z0 = f0[a], z1 = solid[a - 1] ? f3[a] : f1[a - 1], z2 = solid[a - n] ? f4[a] : f2[a - n], z3 = solid[a + 1] ? f1[a] : f3[a + 1], z4 = solid[a + n] ? f2[a] : f4[a + n],
        z5 = solid[a - 1 - n] ? f7[a] : f5[a - 1 - n], z6 = solid[a + 1 - n] ? f8[a] : f6[a + 1 - n], z7 = solid[a + 1 + n] ? f5[a] : f7[a + 1 + n], z8 = solid[a - 1 + n] ? f6[a] : f8[a - 1 + n];
      const r = z0 + z1 + z2 + z3 + z4 + z5 + z6 + z7 + z8, u = (z1 - z3 + z5 - z6 - z7 + z8) / r, v = (z2 - z4 + z5 + z6 - z7 - z8) / r, uu = u * u, vv = v * v;
      if (keep) { ux[a] += u; uy[a] += v; }
      const xx = z1 + z3 + z5 + z6 + z7 + z8 - r * (1 / 3 + uu), yy = z2 + z4 + z5 + z6 + z7 + z8 - r * (1 / 3 + vv), xy = z5 - z6 + z7 - z8 - r * u * v;
      const tau = (t0 + Math.sqrt(t0 * t0 + S * Math.sqrt(xx * xx + yy * yy + 2 * xy * xy) / r)) / 2;
      // drag of trees and low houses, and the light pull of the wind passing above
      const k = 1 / (1 + tau * drag[a] * Math.sqrt(uu + vv)), p = (u + tau * aU * (U - u)) * k, q = v * (1 - tau * aU) * k, e = 1 - 1.5 * (p * p + q * q), w = 1 / tau, m = 1 - w, s1 = w * r / 9, s2 = w * r / 36, d = p + q, h = q - p;
      g0[a] = m * z0 + w * r * 4 / 9 * e; g1[a] = m * z1 + s1 * (e + 3 * p + 4.5 * p * p); g3[a] = m * z3 + s1 * (e - 3 * p + 4.5 * p * p); g2[a] = m * z2 + s1 * (e + 3 * q + 4.5 * q * q); g4[a] = m * z4 + s1 * (e - 3 * q + 4.5 * q * q);
      g5[a] = m * z5 + s2 * (e + 3 * d + 4.5 * d * d); g7[a] = m * z7 + s2 * (e - 3 * d + 4.5 * d * d); g6[a] = m * z6 + s2 * (e + 3 * h + 4.5 * h * h); g8[a] = m * z8 + s2 * (e - 3 * h + 4.5 * h * h);
    }
  };
  for (let t = 0; t < steps; t++) {
    const keep = t >= from; if (keep) taken++; step(f, g, keep);
    for (let y = 0; y < n; y++) { const l = y * n, e = l + n - 1, p = e - 1; let r = 0, u = 0, v = 0; for (let i = 0; i < 9; i++) { g[i][l] = inU[i]; const z = solid[p] ? inU[i] : g[i][p]; r += z; u += CX[i] * z; v += CY[i] * z; } u /= r; v /= r; for (let i = 0; i < 9; i++) g[i][e] = eq(i, 1, Math.max(0, u), v); }
    for (let x = 0; x < n; x++) for (let i = 0; i < 9; i++) g[i][x] = g[i][(n - 1) * n + x] = inU[i];
    [f, g] = [g, f]; if (say && t % 260 === 0) say(t / steps);
  }
  for (let a = 0; a < N; a++) { ux[a] /= taken * U; uy[a] /= taken * U; }
  for (let i = 0; i < n; i++) for (const a of [i, (n - 1) * n + i, i * n, i * n + n - 1]) if (!solid[a]) { ux[a] = 1; uy[a] = 0; }
  return {ux, uy};
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = e => { const r = flow({...e.data, say: p => self.postMessage({p})}); self.postMessage(r, [r.ux.buffer, r.uy.buffer]); };
