/* CAD drawing (DXF) of the study circle: buildings, roads, railways, water, contours, plot. No planting.
   Plain AutoCAD R12 text, which AutoCAD, BricsCAD, Rhino, SketchUp Pro, Revit and QGIS can open.
   1 drawing unit = 1 metre. 0,0 is the site, and north is up. Uses the globals of app.js. */
const CADL = { // layer: [AutoCAD colour, words, off at first]
  'BUILDINGS': [7, 'building outlines'], 'ROAD-EDGE-ASSUMED': [8, 'road edges at assumed widths'], 'ROAD-CENTRE-HIGHWAY': [1, 'highway centre lines'], 'ROAD-CENTRE-MAIN': [30, 'main road centre lines'],
  'ROAD-CENTRE-STREET': [9, 'street centre lines'], 'ROAD-CENTRE-LANE': [253, 'service lane centre lines'], 'RAILWAY': [6, 'railway and metro lines'], 'RAILWAY-UNDERGROUND': [213, 'underground lines'], 'WATER': [5, 'water edges'], 'RIVER-CENTRE': [4, 'river, stream and drain lines'],
  'CONTOUR-5M-ROUGH': [34, 'rough 5 m contours, switched off'], 'PLOT': [1, 'your plot'], 'STUDY-CIRCLE': [3, 'study circle'], 'NOTES': [2, 'notes and road names']};
const CADROAD = ['', 'ROAD-CENTRE-HIGHWAY', 'ROAD-CENTRE-MAIN', 'ROAD-CENTRE-STREET', 'ROAD-CENTRE-LANE'];
// true lengths of a degree at this latitude (WGS 84), so that the drawing measures correctly
function cadScale(lat) { const p = lat * Math.PI / 180; return {x: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p), y: 111132.95 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p)}; }
// the parts of a line inside a circle around 0,0
function cadClip(l, R) {
  const out = []; let now = null;
  for (let i = 1; i < l.length; i++) {
    const [ax, ay] = l[i - 1], dx = l[i][0] - ax, dy = l[i][1] - ay, a = dx * dx + dy * dy; if (!a) continue;
    const b = ax * dx + ay * dy, q = b * b - a * (ax * ax + ay * ay - R * R); if (q <= 0) { now = null; continue; }
    const t0 = Math.max(0, (-b - Math.sqrt(q)) / a), t1 = Math.min(1, (-b + Math.sqrt(q)) / a); if (t0 >= t1) { now = null; continue; }
    if (!now || t0 > 0) out.push(now = [[ax + dx * t0, ay + dy * t0]]);
    now.push([ax + dx * t1, ay + dy * t1]); if (t1 < 1) now = null;
  }
  return out;
}
// both edges of every road, with the parts that lie inside another road taken out, so junctions stay open
function cadEdges(roads) { // [half width, points]
  const S = [], G = new Map(), C = 40;
  for (const [w, l] of roads) for (let i = 1; i < l.length; i++) { const [ax, ay] = l[i - 1], [bx, by] = l[i], d = Math.hypot(bx - ax, by - ay); if (d > .05) S.push({ax, ay, ux: (bx - ax) / d, uy: (by - ay) / d, d, w}); }
  S.forEach((s, n) => { const bx = s.ax + s.ux * s.d, by = s.ay + s.uy * s.d; for (let x = Math.floor((Math.min(s.ax, bx) - s.w) / C); x <= Math.floor((Math.max(s.ax, bx) + s.w) / C); x++) for (let y = Math.floor((Math.min(s.ay, by) - s.w) / C); y <= Math.floor((Math.max(s.ay, by) + s.w) / C); y++) { const k = x + ':' + y; let q = G.get(k); if (!q) G.set(k, q = []); q.push(n); } });
  const out = [];
  S.forEach((s, n) => { for (const side of [1, -1]) {
    const px = s.ax - s.uy * s.w * side, py = s.ay + s.ux * s.w * side, cut = [], near = new Set();
    for (let t = 0; ; t += C / 2) { const v = Math.min(t, s.d); for (const k of G.get(Math.floor((px + s.ux * v) / C) + ':' + Math.floor((py + s.uy * v) / C)) || []) near.add(k); if (t >= s.d) break; }
    for (const k of near) { if (k === n) continue; const o = S[k], e = o.w - .02, rx = px - o.ax, ry = py - o.ay; // o is a strip with round ends
      const u0 = rx * o.ux + ry * o.uy, v0 = -rx * o.uy + ry * o.ux, du = s.ux * o.ux + s.uy * o.uy, dv = -s.ux * o.uy + s.uy * o.ux;
      let lo = 0, hi = s.d; for (const [p, q, a, b] of [[u0, du, 0, o.d], [v0, dv, -e, e]]) { if (Math.abs(q) < 1e-9) { if (p <= a || p >= b) hi = -1; } else { const m = (a - p) / q, z = (b - p) / q; lo = Math.max(lo, Math.min(m, z)); hi = Math.min(hi, Math.max(m, z)); } } if (lo < hi) cut.push([lo, hi]);
      for (const c of [0, o.d]) { const h = (u0 - c) * du + v0 * dv, q = h * h - ((u0 - c) ** 2 + v0 * v0 - e * e); if (q > 0) { const r = Math.sqrt(q), a = Math.max(0, -h - r), b = Math.min(s.d, -h + r); if (a < b) cut.push([a, b]); } } }
    cut.sort((a, b) => a[0] - b[0]); let at = 0; const keep = (a, b) => { if (b - a > .15) out.push([[px + s.ux * a, py + s.uy * a], [px + s.ux * b, py + s.uy * b]]); };
    for (const [a, b] of cut) { if (a > at) keep(at, a); at = Math.max(at, b); } keep(at, s.d);
  } });
  return cadJoin(out, .6);
}
// joins pieces whose ends meet into longer lines
function cadJoin(l, tol) {
  const key = p => Math.round(p[0] / tol) + ':' + Math.round(p[1] / tol), ends = new Map(), used = new Uint8Array(l.length), out = [];
  l.forEach((s, i) => { for (const p of [s[0], s.at(-1)]) { const k = key(p); let q = ends.get(k); if (!q) ends.set(k, q = []); q.push(i); } });
  const next = p => (ends.get(key(p)) || []).find(i => !used[i]);
  l.forEach((s, i) => { if (used[i]) return; used[i] = 1; const line = [...s];
    for (const back of [false, true]) { if (back) line.reverse(); for (let k; (k = next(line.at(-1))) !== undefined;) { used[k] = 1; const q = key(l[k][0]) === key(line.at(-1)) ? l[k] : [...l[k]].reverse(); line.push(...q.slice(1)); } }
    out.push(line); });
  return out;
}
// lines of equal height, from the 30 m height grid
function cadContours(X, Y, R, step) {
  const m = D.demMeta, dx = (m.x1 - m.x0) / m.w, dy = (m.y1 - m.y0) / m.h, s = cadScale(site.lat), out = [];
  const c0 = Math.max(0, Math.floor((site.lon - R / s.x - m.x0) / dx) - 1), c1 = Math.min(m.w - 2, Math.ceil((site.lon + R / s.x - m.x0) / dx)), r0 = Math.max(0, Math.floor((m.y1 - site.lat - R / s.y) / dy) - 1), r1 = Math.min(m.h - 2, Math.ceil((m.y1 - site.lat + R / s.y) / dy));
  const by = new Map(), H = (r, c) => D.dem[r * m.w + c] / 10 + .0137, at = (r, c) => [X(m.x0 + (c + .5) * dx), Y(m.y1 - (r + .5) * dy)];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const q = [[r, c], [r, c + 1], [r + 1, c + 1], [r + 1, c]], h = q.map(p => H(...p)), lo = Math.min(...h), hi = Math.max(...h);
    for (let z = Math.ceil(lo / step) * step; z <= hi; z += step) { const p = []; for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; if (h[i] > z !== h[j] > z) { const t = (z - h[i]) / (h[j] - h[i]), a = at(...q[i]), b = at(...q[j]); p.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } }
      if (!by.has(z)) by.set(z, []); for (let i = 0; i + 1 < p.length; i += 2) by.get(z).push([p[i], p[i + 1]]); } }
  for (const [z, l] of by) for (const j of cadJoin(l, .05)) for (const k of cadClip(j, R)) out.push([z, k]);
  return out;
}
async function cadDrawing() {
  const {lat, lon} = site, R = radius, s = cadScale(lat), X = v => (v - lon) * s.x, Y = v => (v - lat) * s.y, n = {}, body = [];
  const [files, , rail] = await Promise.all([loadBuilt(lon - R / kx(lat), lat - R / KY, lon + R / kx(lat), lat + R / KY), loadRoads(), D.rail ??= json('rail').catch(e => { D.rail = null; throw e; })]);
  const f = v => (Math.round(v * 1000) / 1000 || 0).toString(), hits = l => l.some(q => q[0] * q[0] + q[1] * q[1] <= R * R);
  const line = (layer, l, closed, z) => { if (l.length < 2) return; n[layer] = (n[layer] || 0) + 1; body.push(`0\nPOLYLINE\n8\n${layer}\n66\n1\n10\n0.0\n20\n0.0\n30\n${f(z || 0)}\n70\n${closed ? 1 : 0}\n` + l.map(q => `0\nVERTEX\n8\n${layer}\n10\n${f(q[0])}\n20\n${f(q[1])}\n30\n${f(z || 0)}\n`).join('') + `0\nSEQEND\n8\n${layer}\n`); };
  const text = (x, y, h, t, turn = 0) => { n.NOTES = (n.NOTES || 0) + 1; body.push(`0\nTEXT\n8\nNOTES\n10\n${f(x)}\n20\n${f(y)}\n30\n0.0\n40\n${f(h)}\n1\n${t.replace(/[^\x20-\x7e]/g, c => ({'·': '-', '’': "'"}[c] || '\\U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')))}\n50\n${f(turn)}\n`); };
  for (const [b, bx, by] of files) for (let i = 0; i < b.length;) {
    const m = b[i + 1], t = i + 2; i = t + m * 2; if (Math.abs(X(bx + b[t] * 5e-6)) > R + 700 || Math.abs(Y(by + b[t + 1] * 5e-6)) > R + 700) continue;
    const l = []; for (let j = 0; j < m; j++) l.push([X(bx + b[t + j * 2] * 5e-6), Y(by + b[t + j * 2 + 1] * 5e-6)]); if (!hits(l)) continue;
    const whole = Math.max(...l.map(q => Math.hypot(q[0], q[1]))) < R + 60; for (const l2 of ringsOf(l)) if (whole) line('BUILDINGS', l2, true); else for (const k of cadClip([...l2, l2[0]], R)) line('BUILDINGS', k);
  }
  const roads = []; for (const c of [1, 2, 3, 4]) for (const g of D.net[c]) { const l = g.map(q => [X(q[0]), Y(q[1])]); if (Math.min(...l.map(q => q[0])) > R + 20 || Math.max(...l.map(q => q[0])) < -R - 20 || Math.min(...l.map(q => q[1])) > R + 20 || Math.max(...l.map(q => q[1])) < -R - 20) continue; for (const k of cadClip(l, R)) line(CADROAD[c], k); for (const k of cadClip(l, R + 20)) roads.push([ROADW[c] / 2, k]); }
  for (const e of cadEdges(roads)) for (const k of cadClip(e, R)) line('ROAD-EDGE-ASSUMED', k);
  const put = (features, layer) => { for (const q of features) for (const p of parts(q.geometry)) for (const l of p.type === 'Polygon' ? p.coordinates : p.type === 'LineString' ? [p.coordinates] : []) for (const k of cadClip(l.map(v => [X(v[0]), Y(v[1])]), R)) line(layer, k); };
  put(rail.features.filter(q => !q.properties.u), 'RAILWAY'); put(rail.features.filter(q => q.properties.u), 'RAILWAY-UNDERGROUND'); put(D.water.features.filter(q => q.properties.kind === 'water'), 'WATER'); put(D.rivers.features, 'RIVER-CENTRE');
  for (const [z, l] of cadContours(X, Y, R, 5)) line('CONTOUR-5M-ROUGH', l, false, z);
  if (plot) line('PLOT', plot.pts.map(q => [X(q[1]), Y(q[0])]), true);
  n['STUDY-CIRCLE'] = 1; body.push(`0\nCIRCLE\n8\nSTUDY-CIRCLE\n10\n0.0\n20\n0.0\n30\n0.0\n40\n${R}\n`);
  // each main road is named once, along its longest straight part inside the circle
  const h = Math.max(3, R / 125), names = new Map();
  for (const q of D.roads.features) if (q.properties.name) for (const p of parts(q.geometry)) for (const k of cadClip(p.coordinates.map(v => [X(v[0]), Y(v[1])]), R)) for (let i = 1; i < k.length; i++) { const d = Math.hypot(k[i][0] - k[i - 1][0], k[i][1] - k[i - 1][1]), old = names.get(q.properties.name); if (d > (old?.d || 40)) names.set(q.properties.name, {d, a: k[i - 1], b: k[i]}); }
  for (const [t, q] of names) { let g = Math.atan2(q.b[1] - q.a[1], q.b[0] - q.a[0]) * 180 / Math.PI; const [a, b] = g > 90 || g <= -90 ? [q.b, q.a] : [q.a, q.b]; g = g > 90 ? g - 180 : g <= -90 ? g + 180 : g; text(a[0] + (b[0] - a[0]) * .1, a[1] + (b[1] - a[1]) * .1, h * .8, t, g); }
  const notes = [`BIO-X site drawing ${cleanName()}`.trim(), `Centre 0,0 = ${lat.toFixed(6)} N, ${lon.toFixed(6)} E (WGS 84). North is up. Radius ${rlabel()}. ${new Date().toLocaleDateString('en-GB')}`, '1 drawing unit = 1 metre. If asked, set insertion units to metres.', 'Roads, railways, water: OpenStreetMap contributors, ODbL.', 'Buildings: OpenStreetMap, Google and Microsoft outlines, combined by VIDA, ODbL. Most were traced by computer from satellite pictures.', 'Road edges use assumed widths: highway 18, main 12, street 6.4, lane 4 m. They are not surveyed.', 'Contours: Copernicus 30 m heights, which include roofs and trees. Layer is off. For study only, not a survey.'];
  notes.forEach((t, i) => text(-R, -R - h * 2.4 - i * h * 1.8, i ? h : h * 1.4, t));
  const L_ = Object.entries(CADL), head = `0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSBASE\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$EXTMIN\n10\n${-R}\n20\n${f(-R - h * 14)}\n30\n0.0\n9\n$EXTMAX\n10\n${R}\n20\n${R}\n30\n0.0\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLTYPE\n70\n1\n0\nLTYPE\n2\nCONTINUOUS\n70\n64\n3\nSolid line\n72\n65\n73\n0\n40\n0.0\n0\nENDTAB\n0\nTABLE\n2\nLAYER\n70\n${L_.length + 1}\n0\nLAYER\n2\n0\n70\n0\n62\n7\n6\nCONTINUOUS\n${L_.map(([k, [c]]) => `0\nLAYER\n2\n${k}\n70\n0\n62\n${k.startsWith('CONTOUR') ? -c : c}\n6\nCONTINUOUS\n`).join('')}0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n`;
  return {parts: [head, ...body, '0\nENDSEC\n0\nEOF\n'], n};
}
async function cadSave(btn, say) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Drawing…'; say.textContent = '';
  await new Promise(r => setTimeout(r, 30)); // let the button show it first
  try { const {parts: p, n} = await cadDrawing(), b = new Blob(p, {type: 'application/dxf'}); save(b, fileBase({n: 'CAD ' + rlabel()}) + '.dxf'); say.textContent = `Saved ${(n.BUILDINGS || 0).toLocaleString('en-IN')} building outlines with roads, railways and water, ${(b.size / 1e6).toFixed(1)} MB. 1 unit is 1 metre. ${CADNOTE}`; }
  catch (e) { console.error(e); say.textContent = 'The drawing could not be made. Check the internet and try again.'; }
  btn.disabled = false; btn.textContent = old;
}
const CADNOTE = 'Most building outlines were traced by computer from satellite pictures, and road widths are assumed. It is for study, not a survey.';
