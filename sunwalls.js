/* Sun on walls and roofs, worked out away from the page so that it stays smooth.
   Each patch looks towards the sun at many times of the year. Any building or hill in the way blocks it. */
onmessage = ({data: q}) => {
  const {tri, pts, two, dirs, month, step, beam, sky, ghi, land} = q, nor = q.nor, T = tri.length / 9, E = 1e-9;
  // boxes inside boxes, so that a ray meets only the faces near its path
  const ord = new Uint32Array(T), mid = new Float32Array(T * 3), lo = [], hi = [], kid = [], from = [], many = [];
  for (let i = 0; i < T; i++) { ord[i] = i; for (let a = 0; a < 3; a++) mid[i * 3 + a] = (tri[i * 9 + a] + tri[i * 9 + 3 + a] + tri[i * 9 + 6 + a]) / 3; }
  const split = (s, n) => {
    const id = from.length, l = [Infinity, Infinity, Infinity], h = [-Infinity, -Infinity, -Infinity], ml = [...l], mh = [...h]; from.push(s); many.push(n); kid.push(0);
    for (let i = s; i < s + n; i++) for (let a = 0; a < 3; a++) { const t = ord[i]; for (let c = 0; c < 3; c++) { const v = tri[t * 9 + c * 3 + a]; if (v < l[a]) l[a] = v; if (v > h[a]) h[a] = v; } const m = mid[t * 3 + a]; if (m < ml[a]) ml[a] = m; if (m > mh[a]) mh[a] = m; }
    lo.push(...l); hi.push(...h); if (n <= 4) return id;
    const d = [0, 1, 2].map(a => mh[a] - ml[a]), a = d.indexOf(Math.max(...d)); if (!(d[a] > 1e-6)) return id;
    const cut = (ml[a] + mh[a]) / 2; let i = s, j = s + n - 1; while (i <= j) if (mid[ord[i] * 3 + a] < cut) i++; else { const t = ord[i]; ord[i] = ord[j]; ord[j--] = t; }
    if (i === s || i === s + n) return id; many[id] = 0; split(s, i - s); kid[id] = split(i, s + n - i); return id;
  };
  if (T) split(0, T);
  const L = Float64Array.from(lo), H = Float64Array.from(hi), K = Uint32Array.from(kid), F = Uint32Array.from(from), M = Uint32Array.from(many), stack = new Uint32Array(128);
  const blocked = (ox, oy, oz, dx, dy, dz) => {
    const ix = 1 / (dx || E), iy = 1 / (dy || E), iz = 1 / (dz || E); let sp = 0; if (T) stack[sp++] = 0;
    while (sp) {
      const n = stack[--sp], k = n * 3; let a = (L[k] - ox) * ix, b = (H[k] - ox) * ix, near = Math.min(a, b), far = Math.max(a, b);
      a = (L[k + 1] - oy) * iy; b = (H[k + 1] - oy) * iy; near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b)); a = (L[k + 2] - oz) * iz; b = (H[k + 2] - oz) * iz; near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
      if (far < 0 || near > far + 1e-6) continue; if (!M[n]) { stack[sp++] = K[n]; stack[sp++] = n + 1; continue; }
      for (let i = F[n]; i < F[n] + M[n]; i++) { // does the ray cross this triangle
        const t = ord[i] * 9, x = tri[t], y = tri[t + 1], z = tri[t + 2], ax = tri[t + 3] - x, ay = tri[t + 4] - y, az = tri[t + 5] - z, bx = tri[t + 6] - x, by = tri[t + 7] - y, bz = tri[t + 8] - z;
        const px = dy * bz - dz * by, py = dz * bx - dx * bz, pz = dx * by - dy * bx, det = ax * px + ay * py + az * pz; if (Math.abs(det) < E) continue;
        const sx = ox - x, sy = oy - y, sz = oz - z, u = (sx * px + sy * py + sz * pz) / det; if (u < 0 || u > 1) continue;
        const qx = sy * az - sz * ay, qy = sz * ax - sx * az, qz = sx * ay - sy * ax, v = (dx * qx + dy * qy + dz * qz) / det; if (v < 0 || u + v > 1) continue;
        if ((bx * qx + by * qy + bz * qz) / det > 1e-4) return true;
      }
    }
    return false;
  };
  const gh = (x, z) => { const n = land.n, c = Math.round((x / land.half + 1) / 2 * n - .5), r = Math.round((z / land.half + 1) / 2 * n - .5); return c < 0 || r < 0 || c >= n || r >= n ? -1e9 : land.h[r * n + c]; };
  const hill = (ox, oy, oz, dx, dy, dz) => { const f = Math.hypot(dx, dz); if (f < .05) return false; const ux = dx / f * 25, uz = dz / f * 25, up = dy / f * 25; for (let y = oy + up, x = ox + ux, z = oz + uz; y < land.hi; y += up, x += ux, z += uz) { const g = gh(x, z); if (g < -1e8) return false; if (g > y + 1) return true; } return false; };
  const S = 64, dome = []; for (let i = 0; i < S; i++) { const y = (i + .5) / S, r = Math.sqrt(1 - y * y), a = i * 2.399963; dome.push([r * Math.cos(a), y, r * Math.sin(a)]); } // the whole sky, evenly
  const N = pts.length / 3, hours = new Float32Array(N * 12), heat = new Float32Array(N), warm = new Float32Array(N), seen = new Float32Array(N), D = dirs.length / 3;
  const skyAt = (i, s) => { const a = nor[i * 3] * s, b = nor[i * 3 + 1] * s, c = nor[i * 3 + 2] * s; let got = 0, all = 0; for (const d of dome) { const w = a * d[0] + b * d[1] + c * d[2]; if (w <= 0) continue; all += w; if (!blocked(pts[i * 3] + a * .05, pts[i * 3 + 1] + b * .05, pts[i * 3 + 2] + c * .05, d[0], d[1], d[2])) got += w; } return [got * 2 / S, all ? got / all : 0]; };
  let told = Date.now();
  for (let i = 0; i < N; i++) {
    let o = skyAt(i, 1); if (two[i]) { const b = skyAt(i, -1); if (b[1] > o[1]) { o = b; for (let a = 0; a < 3; a++) nor[i * 3 + a] *= -1; } } // drawing programs do not always say which side is out
    const a = nor[i * 3], b = nor[i * 3 + 1], c = nor[i * 3 + 2], x = pts[i * 3] + a * .05, y = pts[i * 3 + 1] + b * .05, z = pts[i * 3 + 2] + c * .05; let sum = 0;
    for (let d = 0; d < D; d++) { const dx = dirs[d * 3], dy = dirs[d * 3 + 1], dz = dirs[d * 3 + 2], w = a * dx + b * dy + c * dz; if (w <= .001 || blocked(x, y, z, dx, dy, dz) || hill(x, y, z, dx, dy, dz)) continue; hours[i * 12 + month[d]] += step[d]; sum += w * beam[d]; if (month[d] > 1 && month[d] < 5) warm[i] += w * beam[d]; } // warm: March to May
    heat[i] = sum + sky * o[0] + ghi * .2 * (1 - b) / 2 * o[1]; seen[i] = o[1]; // direct sun, light of the sky, and a fifth thrown back by the ground
    if (Date.now() - told > 200) { told = Date.now(); postMessage({p: i / N}); }
  }
  postMessage({hours, heat, warm, seen, nor}, [hours.buffer, heat.buffer, warm.buffer, seen.buffer, nor.buffer]);
};
