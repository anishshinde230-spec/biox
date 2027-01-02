/* The 3D site block. Loaded only when someone opens 3D. It reads the data already held by app.js
   (D, site, plot, radius, surface, painter…). Units are metres: x east, y up, z south. */
import * as THREE from 'three';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { readModel, settle, keepModel, getModel, dropModel, UNITS } from './model.js?v=6.1';

const box = $('#view3d'), stage = $('#v3-stage'), note = $('#v3-note');
// the satellite picture already shows real trees and roads, so the drawn ones start switched off there
const SETS = {map: {buildings: true, trees: true, water: true, roads: true, links: false, reserve: true}, sat: {buildings: true, trees: false, water: true, roads: false, links: false, reserve: true}};
let base = 'map', SHOW = SETS.map, photo = {key: '', tiles: []};
const NAMES = {buildings: 'Buildings', trees: 'Trees', water: 'Water and streams', roads: 'Roads', links: 'Green corridors', reserve: 'Forest reserve edge'};
const KNOWN = new THREE.Color('#e9b98a'), GUESS = new THREE.Color('#e4e1d8');
// quiet ground colours, so that trees, buildings and water stand out
const near3 = (lat, lon) => { const v = inWindow(model.win, lat, lon); return v === 51 || v === 52 ? 50 : v || coverAt(lat, lon); }; // sharp land cover where it is loaded
const GROUND = {51: '#d3cbbd', 52: '#e6e1d4', 10: '#b7cda9', 20: '#d8d3a6', 30: '#dadfae', 40: '#dccfb4', 50: '#d9d4c7', 60: '#d6cfc0', 80: '#a9cbe2', 90: '#b4d3cb', 95: '#a5cdb9'};
let renderer, scene, camera, controls, sun, buildings, built = '', raf = 0, model = {}, open = false, G;

const seeded = s => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
const wanted = () => [site?.lat, site?.lon, radius, plot ? plot.pts.join() : ''].join('|');
const X = lon => (lon - site.lon) * kx(site.lat), Z = lat => (site.lat - lat) * KY;

// the height map includes rooftops. In built-up land, take the ground between the buildings instead
function ground(R) {
  const n = 241, half = R * 1.04, px = 2 * half / n, h = surface(D.dem, D.demMeta, half, n).map(v => v / 10), city = new Float32Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) city[r * n + c] = coverAt(site.lat - ((r + .5) / n * 2 - 1) * half / KY, site.lon + ((c + .5) / n * 2 - 1) * half / kx(site.lat)) === 50 ? 1 : 0;
  const pass = (a, k, f) => { // one filter along rows, then along columns
    let s = a; for (const across of [true, false]) { const o = new Float32Array(n * n); for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { let v = f.start, m = 0; for (let d = -k; d <= k; d++) { const q = across ? c + d : r + d; if (q < 0 || q >= n) continue; v = f.add(v, s[across ? r * n + q : q * n + c]); m++; } o[r * n + c] = f.end ? f.end(v, m) : v; } s = o; } return s; };
  const LOW = {start: Infinity, add: Math.min}, HIGH = {start: -Infinity, add: Math.max}, MEAN = {start: 0, add: (a, b) => a + b, end: (v, m) => v / m};
  const k = Math.max(1, Math.round(75 / px)), open = pass(pass(pass(h, k, LOW), k, HIGH), k, MEAN), share = pass(city, k, MEAN);
  for (let i = 0; i < h.length; i++) { const t = Math.min(1, share[i] * 1.6); h[i] = Math.max(0, h[i] * (1 - t) + Math.min(open[i], h[i] + 3) * t); }
  const at = (x, z) => { const u = Math.max(0, Math.min(n - 1.001, (x / half + 1) / 2 * n - .5)), v = Math.max(0, Math.min(n - 1.001, (z / half + 1) / 2 * n - .5)), c = u | 0, r = v | 0, a = u - c, b = v - r, i = r * n + c; return (h[i] * (1 - a) + h[i + 1] * a) * (1 - b) + (h[i + n] * (1 - a) + h[i + n + 1] * a) * b; };
  let lo = Infinity, hi = -Infinity; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (Math.hypot(r - n / 2, c - n / 2) * px <= R) { lo = Math.min(lo, h[r * n + c]); hi = Math.max(hi, h[r * n + c]); }
  return {n, half, px, h, at, lo, hi, R};
}
const spot = () => [site.lat, site.lon, radius].join();
const onPhoto = () => base === 'sat' && photo.key === spot();
async function getPhoto() { const key = spot(); if (photo.key === key) return true; const tiles = await tilesFor(radius * 1.04, innerWidth <= 860 ? 1500 : 2900); if (!tiles.length) return false; if (key === spot()) photo = {key, tiles}; return true; }
function paintGround() {
  const sat = onPhoto(), size = sat && innerWidth > 860 ? Math.min(4096, renderer.capabilities.maxTextureSize) : 2048, cv = model.canvas || (model.canvas = document.createElement('canvas'));
  if (cv.width !== size) { cv.width = cv.height = size; model.texture?.dispose(); }
  const x = cv.getContext('2d'), u = size / 1700;
  x.clearRect(0, 0, size, size); x.save(); x.beginPath(); x.arc(size / 2, size / 2, size / 2 * G.R / G.half, 0, 7); x.clip();
  const P = painter(x, 0, 0, size, G.half, u);
  if (sat) P.photo(photo.tiles); else if (model.win) P.grid(i => GROUND[model.win.a[i]] || '#d9d4c7', 1, model.win.m); else P.grid(i => GROUND[D.lc10[i]] || '#d9d4c7', 1, D.fine);
  if (SHOW.water) { if (!sat) P.fill(D.water.features, f => ({mangrove: '#93c4aa', wetland: '#a8d2c4', water: '#8fbcdc'})[f.properties.kind], 1); P.each(D.streams.features, '#3f86cf', f => f.properties.km2 > 2 ? 6 : 3.5); P.each(D.rivers.features, '#3f86cf', 7); }
  if (SHOW.roads) { if (D.net) for (const c of [4, 3]) D.net[c].forEach(l => P.line(l, '#f6f3ea', (c === 3 ? 5.5 : 3) * Math.min(1.6, 1000 / G.R))); P.each(D.roads.features, '#fbfaf6', f => f.properties.class === 'Highway' ? 13 : 7); P.each(D.roads.features, '#8d897c', f => f.properties.class === 'Highway' ? 5 : 2); }
  if (SHOW.reserve) { const edge = D.reserves.features.filter(f => !isEsz(f)); if (sat) P.each(edge, '#12351c', 12); P.each(edge, sat ? '#a6ec6f' : '#1b7837', 6); }
  if (SHOW.links) { P.each(D.links.features, '#fff', 13); P.each(D.links.features, f => f.properties.main ? LINKS.main : LINKS.other, 8); }
  if (plot) { x.beginPath(); plot.pts.forEach((q, i) => x[i ? 'lineTo' : 'moveTo'](P.X(q[1]), P.Y(q[0]))); x.closePath(); x.fillStyle = 'rgba(165,50,28,.18)'; x.fill(); x.strokeStyle = '#A5321C'; x.lineWidth = Math.max(4, 5 * u); x.stroke(); }
  if (model.wind || SUN.look === 'hours' && model.hours) { const h = model.wind || model.hours, w = 2 * h.half * P.k; x.imageSmoothingEnabled = true; x.globalAlpha = .88; x.drawImage(h.pic, size / 2 - h.half * P.k, size / 2 - h.half * P.k, w, w); x.globalAlpha = 1; if (plot) P.line(plot.ring, '#A5321C', 5); }
  x.restore(); model.land?.material.color.setScalar(sat ? 1.7 : 1); // the photo is dark, so lift it
  if (model.texture) model.texture.needsUpdate = true;
}
function makeGround() {
  const g = new THREE.BufferGeometry(), n = G.n, p = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), ix = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const i = r * n + c; p.set([((c + .5) / n * 2 - 1) * G.half, G.h[i], ((r + .5) / n * 2 - 1) * G.half], i * 3); uv.set([(c + .5) / n, 1 - (r + .5) / n], i * 2); if (r < n - 1 && c < n - 1) ix.push(i, i + n, i + 1, i + 1, i + n, i + n + 1); }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals();
  paintGround(); const sat = onPhoto(), t = model.texture = new THREE.CanvasTexture(model.canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({map: t, alphaTest: .5})); m.receiveShadow = m.castShadow = true; model.land = m; m.material.color.setScalar(sat ? 1.7 : 1);
  // the cut edge of the block, like a site model
  const N = 360, w = [], q = [], base = G.lo - Math.max(18, G.R * .035);
  for (let i = 0; i <= N; i++) { const a = i / N * Math.PI * 2, x = Math.cos(a) * G.R, z = Math.sin(a) * G.R; w.push(x, G.at(x, z) + .3, z, x, base, z); if (i < N) q.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3); }
  const e = new THREE.BufferGeometry(); e.setAttribute('position', new THREE.Float32BufferAttribute(w, 3)); e.setIndex(q); e.computeVertexNormals();
  return [m, new THREE.Mesh(e, new THREE.MeshLambertMaterial({color: '#b9ad97', side: THREE.DoubleSide}))];
}
// heights not on the map are guessed from the size of the building, and drawn in grey
const guess = area => area < 60 ? 3.5 : area < 180 ? 7 : area < 500 ? 13 : 16;
function makeBuildings() {
  model.foot = [];
  const pos = [], nor = [], col = [], ix = [], k = kx(site.lat), R2 = G.R * G.R; let n = 0, known = 0;
  for (const [b, bx, by] of buildings) for (let i = 0, ox = (bx - site.lon) * k, oz = (site.lat - by) * KY; i < b.length;) {
    const h0 = b[i] / 10, m = b[i + 1], s = i + 2; i = s + m * 2;
    const x0 = ox + b[s] * 5e-6 * k, z0 = oz - b[s + 1] * 5e-6 * KY; if (x0 * x0 + z0 * z0 > R2 * 1.02) continue;
    let pts = [], far = false, base = Infinity; for (let j = 0; j < m; j++) { const x = ox + b[s + j * 2] * 5e-6 * k, z = oz - b[s + j * 2 + 1] * 5e-6 * KY; if (x * x + z * z > R2) { far = true; break; } pts.push(new THREE.Vector2(x, z)); base = Math.min(base, G.at(x, z)); }
    if (far) continue;
    if (DESIGN.clear && plot) { const x = pts.reduce((s, p) => s + p.x, 0) / pts.length, z = pts.reduce((s, p) => s + p.y, 0) / pts.length; if (inRing(site.lat - z / KY, site.lon + x / k, plot.ring)) continue; }
    let area = THREE.ShapeUtils.area(pts); if (area < 0) { pts.reverse(); area = -area; } if (area < (G.R > 2500 && !h0 ? 60 : 8)) continue; // in the widest view, huts are too small to see and too many for a small computer
    const top = base + (h0 || guess(area)), c = h0 ? KNOWN : GUESS; n++; known += h0 > 0; model.foot.push([pts, top]);
    for (let j = 0; j < pts.length; j++) { const p = pts[j], q = pts[(j + 1) % pts.length], l = Math.hypot(q.x - p.x, q.y - p.y) || 1, nx = (q.y - p.y) / l, nz = -(q.x - p.x) / l, v = pos.length / 3; pos.push(p.x, base - 2, p.y, q.x, base - 2, q.y, q.x, top, q.y, p.x, top, p.y); for (let t = 0; t < 4; t++) { nor.push(nx, 0, nz); col.push(c.r, c.g, c.b); } ix.push(v, v + 2, v + 1, v, v + 3, v + 2); }
    const v = pos.length / 3; for (const p of pts) { pos.push(p.x, top, p.y); nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) ix.push(v + f[0], v + f[2], v + f[1]);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(ix);
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({vertexColors: true, side: THREE.DoubleSide})); m.castShadow = m.receiveShadow = true; model.count = {n, known}; return m;
}
// one tree stands for a patch of tree cover, not for a real tree
function makeTrees() {
  const m = D.fine, dx = (m.x1 - m.x0) / m.w, dy = (m.y1 - m.y0) / m.h, k = kx(site.lat), rnd = seeded(11), spots = [];
  const c0 = Math.floor((site.lon - G.R / k - m.x0) / dx), c1 = Math.ceil((site.lon + G.R / k - m.x0) / dx), r0 = Math.floor((m.y1 - site.lat - G.R / KY) / dy), r1 = Math.ceil((m.y1 - site.lat + G.R / KY) / dy);
  for (let r = Math.max(0, r0); r <= Math.min(m.h - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(m.w - 1, c1); c++) { const v = D.lc10[r * m.w + c]; if (v !== 10 && v !== 95) continue; const x = (m.x0 + (c + .15 + rnd() * .7) * dx - site.lon) * k, z = (site.lat - m.y1 + (r + .15 + rnd() * .7) * dy) * KY; if (x * x + z * z < (G.R - 4) ** 2) spots.push([x, z, v]); }
  const cap = 14000, step = Math.max(1, spots.length / cap), big = Math.min(2.6, Math.sqrt(step)), n = Math.floor(spots.length / step);
  const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial(), n), trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(.12, .18, 1, 5), new THREE.MeshLambertMaterial({color: '#6b5640'}), n), o = new THREE.Object3D(), tone = ['#3f7f4c', '#5b9450', '#2f6b45', '#7aa24f'].map(c => new THREE.Color(c)), sea = ['#2f8a6b', '#3f9a78'].map(c => new THREE.Color(c));
  for (let i = 0; i < n; i++) { const [x, z, v] = spots[Math.floor(i * step)], y = G.at(x, z), w = v === 95, h = (w ? 3.5 + rnd() * 2.5 : 7 + rnd() * 6) * (1 + (big - 1) * .45), r = (w ? 2.4 : 3.1 + rnd() * 1.8) * big;
    o.rotation.set(0, rnd() * 6, 0); o.position.set(x, y + h * .66, z); const gone = model.mine?.some(q => inPoly(x, z, q)); o.scale.set(r, h * .4, r); if (gone) o.scale.setScalar(0); o.updateMatrix(); crown.setMatrixAt(i, o.matrix); crown.setColorAt(i, w ? sea[i % 2] : tone[rnd() * 4 | 0]);
    o.position.y = y + h * .25; o.scale.set(big * 1.6, h * .5, big * 1.6); if (gone) o.scale.setScalar(0); o.updateMatrix(); trunk.setMatrixAt(i, o.matrix); }
  crown.castShadow = true; crown.receiveShadow = true; const g = new THREE.Group(); g.add(crown, trunk); model.trees = n; return g;
}
function makeMark() {
  const g = new THREE.Group(), red = new THREE.MeshBasicMaterial({color: '#A5321C'});
  if (plot) { const v = [], q = [], h = Math.max(5, G.R * .012), pts = []; // follow the ground between corners
    plot.pts.forEach((a, i) => { const b = plot.pts[(i + 1) % plot.pts.length], L = metres(a[0], a[1], b[0], b[1]), s = Math.max(1, Math.ceil(L / 8)); for (let j = 0; j < s; j++) pts.push([X(a[1] + (b[1] - a[1]) * j / s), Z(a[0] + (b[0] - a[0]) * j / s)]); }); pts.push(pts[0]);
    pts.forEach(([x, z], i) => { const y = G.at(x, z); v.push(x, y, z, x, y + h, z); if (i) q.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1); });
    const e = new THREE.BufferGeometry(); e.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); e.setIndex(q); g.add(new THREE.Mesh(e, new THREE.MeshBasicMaterial({color: '#A5321C', side: THREE.DoubleSide, transparent: true, opacity: .55})));
    // a line that stays visible through trees and buildings
    const top = pts.map(([x, z]) => new THREE.Vector3(x, G.at(x, z) + h, z)), tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(top, false, 'catmullrom', 0), top.length * 2, Math.min(G.R * .0028, Math.max(.4, Math.sqrt(plot.m2) * .008)), 6), new THREE.MeshBasicMaterial({color: '#A5321C', depthTest: false, transparent: true})); tube.renderOrder = 5; g.add(tube);
  } else { const h = G.R * .11, y = G.at(0, 0), pole = new THREE.Mesh(new THREE.CylinderGeometry(G.R * .0022, G.R * .0022, h, 6), red), ball = new THREE.Mesh(new THREE.SphereGeometry(G.R * .013, 20, 14), red); pole.position.y = y + h / 2; ball.position.y = y + h; g.add(pole, ball); }
  return g;
}
/* ---------- sun and shade ---------- */
const SUN = {on: false, look: '', path: true, m: new Date().getMonth(), h: 10, get map() { return !!this.look; }, set map(v) { this.look = v ? 'hours' : ''; }};
const HOURS = [[2, '#35478c', 'Under 2 hours'], [4, '#84468f', '2 to 4'], [6, '#cf4a5c', '4 to 6'], [8, '#f38b35', '6 to 8'], [99, '#fbd94a', '8 or more']];
const HEAT = [[300, '#35478c', 'Under 300'], [600, '#84468f', '300 to 600'], [900, '#cf4a5c', '600 to 900'], [1300, '#f38b35', '900 to 1,300'], [1e9, '#fbd94a', '1,300 or more']];
// where the sun is on the 21st of a month, at an Indian clock time (NOAA's short method)
function sunAt(m, h) {
  const r = Math.PI / 180, day = Math.round((Date.UTC(2026, m, 21) - Date.UTC(2026, 0, 1)) / 864e5) + 1, g = 2 * Math.PI / 365 * (day - 1 + (h - 5.5 - 12) / 24), c = Math.cos, s = Math.sin;
  const eq = 229.18 * (.000075 + .001868 * c(g) - .032077 * s(g) - .014615 * c(2 * g) - .040849 * s(2 * g)), d = .006918 - .399912 * c(g) + .070257 * s(g) - .006758 * c(2 * g) + .000907 * s(2 * g) - .002697 * c(3 * g) + .00148 * s(3 * g);
  const a = ((h - 5.5) * 60 + eq + 4 * site.lon) / 4 - 180, t = a * r, f = site.lat * r, y = s(f) * s(d) + c(f) * c(d) * c(t), x = -c(d) * s(t), z = -(c(f) * s(d) - s(f) * c(d) * c(t));
  return {x, y, z, alt: Math.asin(y) / r, az: (Math.atan2(x, -z) / r + 360) % 360, eq, half: Math.acos(Math.max(-1, Math.min(1, c(90.833 * r) / (c(f) * c(d)) - Math.tan(f) * Math.tan(d)))) / r / 15};
}
const sunDay = m => { const p = sunAt(m, 12.5), noon = 12 - p.eq / 60 - site.lon / 15 + 5.5; return {rise: noon - p.half, set: noon + p.half, noon}; };
const clock = h => { const t = Math.round(h * 60), a = Math.floor(t / 60); return `${(a + 11) % 12 + 1}:${String(t % 60).padStart(2, '0')} ${a < 12 ? 'am' : 'pm'}`; };
function light() { // the light of the chosen hour, or the plain light of a model
  const R = G.R, p = SUN.on ? sunAt(SUN.m, SUN.h) : null, v = p ? [p.x, Math.max(.02, p.y), p.z] : [-.44, .74, .54];
  sun.target.position.set(0, G.lo, 0); sun.position.set(v[0] * R * 2, G.lo + v[1] * R * 2, v[2] * R * 2); sun.castShadow = !SUN.map;
  sun.intensity = p ? 2.6 * Math.max(0, Math.min(1, p.alt / 12)) : 2.3; sun.color.set(p && p.alt < 18 ? '#ffd2a0' : '#fff3dc'); renderer.shadowMap.needsUpdate = true;
}
// heights of ground and rooftops on a 3 m grid around the site, to follow the sun's rays through
function rooftops() {
  if (model.roof) return model.roof;
  const half = Math.min(G.R * .96, 350), reach = Math.min(G.R, half + 250), s = 3, n = Math.ceil(2 * reach / s), h = new Float32Array(n * n), built = new Uint8Array(n * n); let top = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) h[r * n + c] = G.at((c + .5) * s - reach, (r + .5) * s - reach);
  for (const [pts, y, mine, over] of model.foot) {
    const zs = pts.map(p => p.y), r0 = Math.max(0, Math.ceil((Math.min(...zs) + reach) / s - .5)), r1 = Math.min(n - 1, Math.floor((Math.max(...zs) + reach) / s - .5));
    for (let r = r0; r <= r1; r++) { const z = (r + .5) * s - reach, xs = []; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if ((pts[i].y > z) !== (pts[j].y > z)) xs.push(pts[i].x + (z - pts[i].y) / (pts[j].y - pts[i].y) * (pts[j].x - pts[i].x)); xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) for (let c = Math.max(0, Math.ceil((xs[i] + reach) / s - .5)); c <= Math.min(n - 1, Math.floor((xs[i + 1] + reach) / s - .5)); c++) { const up = over ? over((c + .5) * s - reach, z) : y; if (up === null) continue; h[r * n + c] = Math.max(h[r * n + c], up); built[r * n + c] = mine ? 2 : built[r * n + c] || 1; } }
  }
  for (const v of h) top = Math.max(top, v);
  return model.roof = {half, reach, s, n, h, built, top};
}
// the share of direct sun that gets through the usual cloud and haze, by month and hour
let haze = null, hazing = false;
async function getHaze() {
  if (haze || hazing) return; hazing = true;
  try { haze = (await (await load('sun.json')).json()).share; if (model.group) { model.year = null; if (SUN.on) sunSite(); } } catch (e) { console.warn('No cloud data', e); } hazing = false;
}
// hours of direct sun on a clear day, for each of the squares asked for. "real" has the same with the usual cloud
function sunHours(m, cells) {
  const {s, n, h, top} = rooftops(), d = sunDay(m), N = 24, step = (d.set - d.rise) / N, out = new Float32Array(cells.length); out.real = new Float32Array(cells.length);
  for (let t = 0; t < N; t++) {
    const at0 = d.rise + (t + .5) * step, through = haze ? haze[m][Math.floor(at0)] * step : 0, p = sunAt(m, at0), flat = Math.hypot(p.x, p.z), dx = p.x / flat, dz = p.z / flat, up = p.y / flat * s;
    for (let i = 0; i < cells.length; i++) { const at = cells[i]; let y = h[at] + .3 + up, c = at % n + .5 + dx, r = (at / n | 0) + .5 + dz, lit = true; while (y < top && c >= 0 && r >= 0 && c < n && r < n) { if (h[(r | 0) * n + (c | 0)] > y) { lit = false; break; } y += up; c += dx; r += dz; } if (lit) { out[i] += step; out.real[i] += through; } }
  }
  return out;
}
function siteCells() { // open ground in the plot, or within 15 m of the site point
  const q = rooftops(), l = []; let all = 0;
  for (let r = 0; r < q.n; r++) for (let c = 0; c < q.n; c++) { const x = (c + .5) * q.s - q.reach, z = (r + .5) * q.s - q.reach; if (plot ? !inRing(site.lat - z / KY, site.lon + x / kx(site.lat), plot.ring) : Math.hypot(x, z) > 15) continue; all++; if (!q.built[r * q.n + c]) l.push(r * q.n + c); }
  const k = Math.ceil(l.length / 900); return {l: l.filter((_, i) => i % k === 0), all};
}
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const sunWord = h => h >= 6 ? 'Full sun' : h >= 3 ? 'Sun or part shade' : h >= 1.5 ? 'Part shade' : 'Deep shade';
function hoursMap() {
  const q = rooftops(), k = Math.floor(q.half / q.s), mid = q.n / 2 | 0, w = 2 * k, cells = []; for (let r = 0; r < w; r++) for (let c = 0; c < w; c++) cells.push((mid - k + r) * q.n + mid - k + c);
  const v = sunHours(SUN.m, cells), pic = document.createElement('canvas'); pic.width = pic.height = w; const g = pic.getContext('2d'), im = g.createImageData(w, w);
  v.forEach((h, i) => { const c = num(HOURS.find(b => h < b[0])[1]), far = Math.hypot(i % w - k, (i / w | 0) - k) > k; im.data.set([c >> 16, c >> 8 & 255, c & 255, far ? 0 : 255], i * 4); });
  g.putImageData(im, 0, 0); model.hours = {half: k * q.s, pic, m: SUN.m};
}
function sunText() {
  const d = sunDay(SUN.m), p = sunAt(SUN.m, SUN.h), way = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(p.az / 45) % 8], e = $('#v3-hour');
  e.min = Math.ceil(d.rise * 6 + .5) / 6; e.max = Math.floor(d.set * 6 - .5) / 6; e.value = SUN.h; e.setAttribute('aria-valuetext', clock(SUN.h));
  $('#v3-time').textContent = `${clock(SUN.h)}, sun in the ${way}, ${Math.round(p.alt)}° high`; $('#v3-rise').textContent = `21 ${MON[SUN.m]}: sunrise ${clock(d.rise)}, sunset ${clock(d.set)}`;
}
function sunSite() { // the answer for the plot, for every month
  if (!model.year) { const {l} = siteCells(); model.real = []; model.year = l.length ? MON.map((_, m) => { const v = sunHours(m, l); model.real.push(mean(v.real)); return mean(v); }) : []; const q = rooftops(); model.shaded = l.filter(i => [10, 95].includes(coverAt(site.lat - ((i / q.n | 0) * q.s + q.s / 2 - q.reach) / KY, site.lon + (i % q.n * q.s + q.s / 2 - q.reach) / kx(site.lat)))).length / (l.length || 1); }
  const y = model.year, name = plot ? 'open ground in the plot' : 'open ground at the site'; if (!y.length) { $('#v3-sunsite').innerHTML = '<p>A building covers this spot, so there is no open ground to measure.</p>'; return; }
  const h = y[SUN.m], lo = y.indexOf(Math.min(...y)), top = Math.max(...y), f = v => String(Math.round(v * 2) / 2), woods = model.shaded > .3, cl = !!haze;
  $('#v3-sunsite').innerHTML = `<p><b>About ${f(h)} hours of direct sun</b> on ${name}, on a clear day.${cl ? ` <b>About ${f(model.real[SUN.m])} hours</b> with the usual cloud and haze in ${MON[SUN.m]}.` : ''}${woods ? ` That is above the trees. <b>Trees cover about ${Math.round(model.shaded * 100)}% of it, so the ground gets much less.</b> Keep them, and choose shade plants under them.</p><p>In the gaps, look for` : '<br>Look for'} plants marked <b>${sunWord(h) === 'Deep shade' ? 'Part shade' : sunWord(h)}</b>.${sunWord(h) === 'Deep shade' ? ' Few will grow well in this little light.' : ''}</p>
    <div class="v3-bars" role="img" aria-label="Hours of direct sun by month: ${y.map((v, i) => MON[i] + ' ' + f(v) + (cl ? ', with cloud ' + f(model.real[i]) : '')).join('; ')}">${y.map((v, i) => `<span title="${MON[i]}: ${f(v)} hours on a clear day${cl ? `, ${f(model.real[i])} with the usual cloud` : ''}"><i class="${i === SUN.m ? 'now' : ''}" style="height:${Math.max(2, v / top * 34)}px">${cl ? `<b style="height:${Math.round(model.real[i] / v * 100) || 0}%"></b>` : ''}</i>${MON[i][0]}</span>`).join('')}</div>
    <p class="soft">Least in ${MON[lo]}, ${f(y[lo])} hours. ${cl ? 'Pale bar: clear day. Dark part: with the usual cloud, from weather records for Mumbai.' : 'Clouds are not counted, so June to September will be lower.'} The plant label uses the clear day. Tree shade is not counted. Building heights are mostly estimates.</p>`;
}
function sunKey() {
  const key = SUN.look === 'heat' ? HEAT : HOURS; $('#v3-sunkey').innerHTML = !SUN.map ? '' : key.map(b => `<span><i style="background:${b[1]}"></i>${b[2]}</span>`).join(''); $('#v3-sunnote').innerHTML = !SUN.map ? '' : `<p class="soft">${SUN.look === 'heat' ? 'Energy of sunlight falling on each part in a year, in kWh per sq m, with the usual cloud. It is not the temperature of the wall.' : `Hours of direct sun on a clear 21 ${MON[SUN.m]}. The ground is coloured within about ${Math.round((model.hours?.half || 0) / 10) * 10} m.`} Trees are hidden, because they are not counted. Balconies, windows and overhangs are not on the map.</p>`;
}
/* ---------- sun on walls and roofs ---------- */
const SIDES = ['Roof', 'South', 'West', 'East', 'North'], sideOf = (x, y, z) => y > .7 ? 'Roof' : y < -.5 ? '' : Math.abs(x) > Math.abs(z) ? (x > 0 ? 'East' : 'West') : z > 0 ? 'South' : 'North';
let strength = null, crew = [], wallRun = 0;
const stopWalls = () => { wallRun++; crew.forEach(w => w.terminate()); crew = []; };
function dropWalls() { stopWalls(); for (const k of ['wallsMesh', 'hotMesh']) { drop(model[k]); model[k] = null; } model.walls = null; }
// every wall and roof near the site, cut into small patches, with the faces that can shade them
function wallPatches() {
  const phone = innerWidth <= 860, room = phone ? 14000 : 40000, mine = model.foot0.length, tri = [], pts = [], nor = [], two = [], pos = [], info = [], edges = [], F = model.foot.map(([l, top], i) => { const c = middle(l); return {l, top, i, c, d: Math.hypot(c.x, c.y), base: standsAt(l)}; }).sort((a, b) => a.d - b.d);
  const own = F.filter(f => f.i >= mine); let sub = own; if (!sub.length) sub = plot ? F.filter(f => inPlot(f.c)) : F.filter(f => inPoly(0, 0, f.l) || f.d < 25).slice(0, 1);
  const chosen = new Set(sub), name = own.length ? (own.length > 1 ? 'Your buildings' : 'Your building') : !sub.length ? '' : plot ? (sub.length > 1 ? 'The buildings in the plot' : 'The building in the plot') : 'The building here';
  const patch = (a, b, c, d, n, f, side, wall, both) => { // three or four corners
    const q = d ? [a, b, c, a, c, d] : [a, b, c], k = d ? 4 : 3, m = [0, 1, 2].map(j => (a[j] + b[j] + c[j] + (d ? d[j] : 0)) / k); pts.push(...m); nor.push(...n); two.push(both ? 1 : 0);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / (d ? 1 : 2); info.push({at: pos.length / 3, n: q.length, f, side, wall, area, high: m[1] - f.base}); for (const p of q) pos.push(p[0] + n[0] * .06, p[1] + n[1] * .06, p[2] + n[2] * .06); };
  const cut = (a, b, c, big, put, deep = 0) => { const L = [[a, b, c], [b, c, a], [c, a, b]].map(q => [Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1], q[0][2] - q[1][2]), q]).sort((x, y) => y[0] - x[0])[0]; if (L[0] <= big || deep > 12) return put(a, b, c); const [p, q, r] = L[1], m = [0, 1, 2].map(i => (p[i] + q[i]) / 2); cut(p, m, r, big, put, deep + 1); cut(m, q, r, big, put, deep + 1); };
  let reach = 0, full = false;
  const shade = f => { if (f.done) return; f.done = true; const s = MODS[DESIGN.list[f.i - mine]?.m]?.s; if (f.i >= mine && s) return solid(f, s, null);
    const l = THREE.ShapeUtils.area(f.l) < 0 ? [...f.l].reverse() : f.l, b = f.base - 2, t = f.top; for (const [p, q] of sides(l)) tri.push(p.x, b, p.y, q.x, b, q.y, q.x, t, q.y, p.x, b, p.y, q.x, t, q.y, p.x, t, p.y); for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(l, [])) tri.push(l[i].x, t, l[i].y, l[j].x, t, l[j].y, l[k].x, t, l[k].y); };
  const solid = (f, s, put) => { const b = DESIGN.list[f.i - mine], a = turned(b), co = Math.cos(a), si = Math.sin(a), T = s.tri, at = i => [f.c.x + T[i] * co - T[i + 2] * si, f.base + T[i + 1], f.c.y + T[i] * si + T[i + 2] * co]; for (let i = 0; i < T.length; i += 9) { const q = [at(i), at(i + 3), at(i + 6)]; put ? put(...q) : tri.push(...q[0], ...q[1], ...q[2]); } };
  for (const f of [...sub, ...F.filter(f => !chosen.has(f))]) {
    if (!chosen.has(f) && (f.d > 200 || info.length > room)) { full ||= info.length > room; break; } const fine = chosen.has(f) ? (phone ? 2.5 : 1.6) : 3, s = MODS[DESIGN.list[f.i - mine]?.m]?.s; if (!chosen.has(f)) reach = Math.max(reach, f.d);
    if (f.i >= mine && s) { const big = s.tri.length / 9 > 15000 ? 1e9 : Math.max(1.5, Math.sqrt(s.area / 300)); solid(f, s, (a, b, c) => { const u = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2])); if (u.length() < 1e-4) return; u.normalize(); const n = [u.x, u.y, u.z]; cut(a, b, c, big, (p, q, r) => patch(p, q, r, null, n, f, '', -1, true)); }); continue; }
    const l = THREE.ShapeUtils.area(f.l) < 0 ? [...f.l].reverse() : f.l;
    for (const [p, q] of sides(l)) {
      const L = p.distanceTo(q); if (L < .3) continue; const n = [(q.y - p.y) / L, 0, -(q.x - p.x) / L], g = Math.max(f.base, Math.min(f.top - 1, G.at((p.x + q.x) / 2, (p.y + q.y) / 2))), w = Math.max(1, Math.round(L / fine)), h = Math.max(1, Math.round((f.top - g) / fine)), side = sideOf(...n), P = (i, j) => [p.x + (q.x - p.x) * i / w, g + (f.top - g) * j / h, p.y + (q.y - p.y) * i / w];
      const id = edges.push({p, q, g, top: f.top, n, side, f, L}) - 1; for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) patch(P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), n, f, side, id);
    }
    for (const t of THREE.ShapeUtils.triangulateShape(l, [])) { const v = t.map(i => [l[i].x, f.top, l[i].y]); cut(...v, fine * 1.5, (a, b, c) => patch(a, b, c, null, [0, 1, 0], f, 'Roof', -1)); }
  }
  // a building far away only matters if it is tall enough to reach the sun's path
  const R = Math.max(reach, ...sub.map(f => f.d), 20); for (const f of F) if (f.d < R + 30 + (f.top - G.lo) * 12) shade(f);
  return {tri: Float32Array.from(tri), pts: Float32Array.from(pts), nor: Float32Array.from(nor), two: Uint8Array.from(two), pos: Float32Array.from(pos), info, edges, sub: chosen, name, R: Math.round(R / 10) * 10};
}
function sunDirs() { // 24 moments of the 21st of every month, each standing for its share of the day and of the month. The sky is brighter near the sun (Hay and Davies, 1980)
  const dirs = [], month = [], step = [], beam = [], days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; let sky = 0, ghi = 0, all = 0;
  for (let m = 0; m < 12; m++) { const d = sunDay(m), N = 24, s = (d.set - d.rise) / N; for (let t = 0; t < N; t++) { const h = d.rise + (t + .5) * s, p = sunAt(m, h), i = Math.floor(h), e0 = strength.beam[m][i], k = s * days[m] / 1000, e = e0 * k; if (p.y <= 0) continue; const glow = e0 / 1361 * strength.sky[m][i] * k; dirs.push(p.x, p.y, p.z); month.push(m); step.push(s); beam.push(e + glow / Math.max(.09, p.y)); ghi += e * p.y; sky -= glow; all += glow; } sky += strength.sky[m].reduce((a, v) => a + v, 0) / 1000 * days[m]; }
  return {dirs: Float32Array.from(dirs), month: Uint8Array.from(month), step: Float32Array.from(step), beam: Float32Array.from(beam), sky, ghi: ghi + sky + all};
}
async function wallsChanged() {
  const out = $('#v3-wallsite'); if (!SUN.on || !SUN.map) { stopWalls(); for (const k of ['wallsMesh', 'hotMesh']) if (model[k]) model[k].visible = false; out.innerHTML = ''; $('#v3-sunpick').textContent = ''; return; }
  if (model.walls) return paintWalls(); if (crew.length) return; const run = ++wallRun, ok = () => run === wallRun && SUN.on && SUN.map && model.group; crew = [null];
  const say = p => { if (ok()) out.innerHTML = `<p role="status">Following the sun around the buildings… ${Math.round(p * 100)}%</p>`; }; say(0); $('#v3-sunpick').textContent = '';
  try {
    strength ||= await (await load('sunheat.json')).json(); await new Promise(f => setTimeout(f, 40)); if (!ok()) return;
    const W = wallPatches(), N = W.info.length; if (!N) { crew = []; model.walls = {none: true}; return paintWalls(); } const n = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1), Math.ceil(N / 2000)), done = Array(n).fill(0), base = {...sunDirs(), tri: W.tri, land: {n: G.n, half: G.half, hi: G.hi, h: G.h}};
    crew = []; W.hours = new Float32Array(N * 12); W.heat = new Float32Array(N); W.seen = new Float32Array(N); W.warm = new Float32Array(N);
    await Promise.all(done.map((_, k) => new Promise((yes, no) => { // every n-th patch to each worker, so that they finish together
      const ids = []; for (let i = k; i < N; i += n) ids.push(i); const pick3 = a => { const o = new Float32Array(ids.length * 3); ids.forEach((i, j) => o.set(a.subarray(i * 3, i * 3 + 3), j * 3)); return o; }, w = new Worker(new URL('./sunwalls.js?v=6.4', import.meta.url)); crew.push(w);
      w.onerror = e => no(e); w.onmessage = ({data: d}) => { if (d.p != null) { done[k] = d.p; return say(mean(done)); } ids.forEach((i, j) => { W.hours.set(d.hours.subarray(j * 12, j * 12 + 12), i * 12); W.heat[i] = d.heat[j]; W.seen[i] = d.seen[j]; W.warm[i] = d.warm[j]; W.nor.set(d.nor.subarray(j * 3, j * 3 + 3), i * 3); if (!W.info[i].side) W.info[i].side = sideOf(...d.nor.subarray(j * 3, j * 3 + 3)); }); w.terminate(); yes(); };
      w.postMessage({...base, pts: pick3(W.pts), nor: pick3(W.nor), two: Uint8Array.from(ids, i => W.two[i])}); })));
    if (!ok()) return; crew = []; model.walls = W; paintWalls();
  } catch (e) { console.error(e); if (run === wallRun) { stopWalls(); out.innerHTML = '<p>The sun on the walls could not be worked out in this browser.</p>'; } }
}
function paintWalls() {
  const W = model.walls, out = $('#v3-wallsite'), heat = SUN.look === 'heat'; if (W.none) { out.innerHTML = '<p>No buildings are mapped near this spot.</p>'; return; }
  if (!model.wallsMesh) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(W.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(W.pos.length), 3));
    const line = []; for (const e of W.edges) line.push(e.p.x, e.top + .1, e.p.y, e.q.x, e.top + .1, e.q.y, e.p.x, e.g, e.p.y, e.p.x, e.top, e.p.y); const l = new THREE.BufferGeometry(); l.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2})), o = new THREE.Group(); o.add(m, new THREE.LineSegments(l, new THREE.LineBasicMaterial({color: '#2b2436', transparent: true, opacity: .45}))); model.group.add(model.wallsMesh = o); }
  const key = (heat ? HEAT : HOURS).map(b => [b[0], new THREE.Color(b[1])]), v = i => heat ? W.heat[i] : W.hours[i * 12 + SUN.m], c = model.wallsMesh.children[0].geometry.attributes.color; W.info.forEach((q, i) => { const t = key.find(b => v(i) < b[0])[1]; for (let j = q.at; j < q.at + q.n; j++) c.setXYZ(j, t.r, t.g, t.b); }); c.needsUpdate = true; model.wallsMesh.visible = SHOW.buildings;
  // the answer: which side of the building takes the most sun. Parts hidden inside a neighbour are left out
  const all = {}, wall = new Map(); W.info.forEach((q, i) => { if (!(W.seen[i] > 0) || !q.side || W.sub.size && !W.sub.has(q.f)) return; const a = all[q.side] ||= {m2: 0, h: 0, k: 0, w: 0}; a.m2 += q.area; a.h += q.area * W.hours[i * 12 + SUN.m]; a.k += q.area * W.heat[i]; a.w += q.area * W.warm[i]; if (q.wall >= 0) { const w = wall.get(q.wall) || {m2: 0, k: 0}; w.m2 += q.area; w.k += q.area * W.heat[i]; wall.set(q.wall, w); } });
  const S = SIDES.filter(s => all[s]?.m2 > 1).map(s => ({s, h: all[s].h / all[s].m2, k: all[s].k / all[s].m2, w: all[s].w / all[s].m2})), walls = S.filter(q => q.s !== 'Roof'), val = q => heat ? q.k : q.h, most = [...walls].sort((a, b) => b.k - a.k)[0], warm = [...walls].sort((a, b) => b.w - a.w)[0], top = Math.max(...S.map(val), .1), f = q => heat ? (Math.round(q.k / 10) * 10).toLocaleString('en-IN') : half(q.h) + ' h';
  let hot = null; if (W.sub.size) { const big = [...wall].filter(([id, w]) => w.m2 > 6 && W.edges[id].L > 2); for (const [id, w] of big) if (!hot || w.k / w.m2 > hot.k) hot = {id, k: w.k / w.m2}; }
  drop(model.hotMesh); model.hotMesh = null; if (hot) { const e = W.edges[hot.id], g = new THREE.Group(), m = new THREE.MeshBasicMaterial({color: '#ffffff'}), P = [[e.p, e.g], [e.q, e.g], [e.q, e.top], [e.p, e.top]].map(([p, y]) => new THREE.Vector3(p.x + e.n[0] * .3, y + .1, p.y + e.n[2] * .3)); P.forEach((a, i) => { const b = P[(i + 1) % 4], t = new THREE.Mesh(new THREE.CylinderGeometry(.22, .22, a.distanceTo(b), 6), m); t.position.copy(a).add(b).multiplyScalar(.5); t.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); g.add(t); }); g.visible = SHOW.buildings; model.group.add(model.hotMesh = g); }
  const TIP = {West: 'This is low afternoon sun, so a flat ledge above a window helps little. Use upright fins, a deep screen, or climbers on a frame.', East: 'This is low morning sun. Use upright fins, a screen, or climbers on a frame.', South: 'The sun is higher here, so a ledge (chajja) above each window works well.', North: 'This side gets sun mainly in summer. Light shading is enough.'};
  out.innerHTML = `<p><b>${W.name || `Buildings within ${W.R} m`}: ${heat ? 'heat from the sun in a year' : `hours of sun, 21 ${MON[SUN.m]}`}</b></p><div class="v3-faces">${S.map(q => `<div><span>${q.s}</span><i><b style="width:${Math.max(2, val(q) / top * 100)}%;background:${(heat ? HEAT : HOURS).find(b => val(q) < b[0])[1]}"></b></i><em>${f(q)}</em></div>`).join('')}</div>${most ? `<p><b>Most sun in the hot months, March to May: the ${all.Roof && S[0].w > warm.w ? 'roof, then the ' : ''}${warm.s.toLowerCase()} walls.</b> ${TIP[warm.s]}</p><p>${most === warm ? 'They also get the most over the whole year.' : `Over the whole year the ${most.s.toLowerCase()} walls get the most, much of it in winter. ${most.s === 'South' ? TIP.South : ''}`}${hot ? ' The single wall with the most in a year has a white frame.' : ''}</p>` : ''}<p class="soft">Averages for each side. Click a wall or roof to read its value. ${W.sub.size ? `Buildings within about ${W.R} m are coloured. ` : ''}Most building heights are estimates, and a wrong height gives wrong shade.</p>`; draw();
}
function readWall(e) { // the value under the pointer
  if (!model.walls?.info || !model.wallsMesh?.visible || sketch) return; const b = renderer.domElement.getBoundingClientRect(), r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), camera);
  const h = r.intersectObject(model.wallsMesh.children[0])[0], W = model.walls, I = W.info; if (!h) return; let a = 0, z = I.length - 1; while (a < z) { const m = a + z + 1 >> 1; if (I[m].at <= h.faceIndex * 3) a = m; else z = m - 1; }
  const q = I[a]; $('#v3-sunpick').textContent = `${q.side || 'Underside'}${q.side && q.side !== 'Roof' ? ' wall' : ''}, ${Math.round(q.high)} m up: ${W.hours[a * 12 + SUN.m].toFixed(1)} hours of sun on 21 ${MON[SUN.m]}, ${(Math.round(W.heat[a] / 10) * 10).toLocaleString('en-IN')} kWh per sq m in a year.`;
}
/* the path of the sun over the site: June, March and September, December, and the chosen month */
const TAGS = {}, tag = (t, size) => { if (!TAGS[t]) { const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d'); g.font = '600 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 8; g.strokeStyle = '#f4f1e8'; g.strokeText(t, 128, 32); g.fillStyle = '#5a2418'; g.fillText(t, 128, 32); TAGS[t] = new THREE.CanvasTexture(c); TAGS[t].colorSpace = THREE.SRGBColorSpace; } const s = new THREE.Sprite(new THREE.SpriteMaterial({map: TAGS[t], transparent: true, depthTest: false})); s.renderOrder = 6; s.scale.set(size * 4, size, 1); return s; };
function drawPath() {
  drop(model.pathMesh); model.pathMesh = null; if (!SUN.on || !SUN.path) return; const g = new THREE.Group(), R = Math.min(G.R * .8, 210), y0 = G.at(0, 0) + 1, at = (m, h, k = R) => { const p = sunAt(m, h); return new THREE.Vector3(p.x * k, y0 + Math.max(0, p.y) * k, p.z * k); };
  const line = (v, color, o = 1) => g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), new THREE.LineBasicMaterial({color, transparent: true, opacity: o}))), ring = k => Array.from({length: 97}, (_, i) => new THREE.Vector3(Math.sin(i / 48 * Math.PI) * k, y0, Math.cos(i / 48 * Math.PI) * k)); line(ring(R), '#8a3a28', .8); line(ring(R * 1.04), '#8a3a28', .8);
  for (let i = 0; i < 36; i++) { const a = i * Math.PI / 18, k = i % 9 ? 1.07 : 1.1; line([new THREE.Vector3(Math.sin(a) * R * 1.04, y0, Math.cos(a) * R * 1.04), new THREE.Vector3(Math.sin(a) * R * k, y0, Math.cos(a) * R * k)], '#8a3a28', .8); }
  for (const [t, x, z] of [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]]) { const s = tag(t, R * .09); s.position.set(x * R * 1.17, y0 + R * .03, z * R * 1.17); g.add(s); }
  const arc = m => { const d = sunDay(m); return Array.from({length: 65}, (_, i) => at(m, d.rise + (d.set - d.rise) * i / 64)); };
  for (const [m, t] of [[5, '21 Jun'], [2, '21 Mar'], [11, '21 Dec']]) { line(arc(m), '#8a3a28', .6); const s = tag(t, R * .06); s.position.copy(at(m, sunDay(m).noon)).add(new THREE.Vector3(0, R * .04, 0)); g.add(s); }
  for (let h = 6; h < 20; h++) { const v = []; for (let m = 0; m < 12; m++) if (sunAt(m, h).y > 0) v.push(at(m, h)); if (v.length > 2) line(v.length === 12 ? [...v, v[0]] : v, '#8a3a28', .25); }
  const d = sunDay(SUN.m), gold = new THREE.MeshBasicMaterial({color: '#f2a91e'}), tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc(SUN.m)), 64, R * .004, 5), gold); g.add(tube); const dot = new THREE.SphereGeometry(R * .011, 10, 8); for (let h = Math.ceil(d.rise); h < d.set; h++) { const o = new THREE.Mesh(dot, gold); o.position.copy(at(SUN.m, h)); g.add(o); }
  const ball = new THREE.Mesh(new THREE.SphereGeometry(R * .032, 20, 14), new THREE.MeshBasicMaterial({color: '#ffcf33'})); ball.position.copy(at(SUN.m, SUN.h)); g.add(ball); model.group.add(model.pathMesh = g);
}
/* ---------- suggested native plants on the plot ---------- */
const PLANTS = {on: false, seed: 3}, TINT = ['#1f6f4a', '#d98a2b', '#8fbf3f', '#b0497a', '#3f8fa8', '#e2c23c', '#7a5bb0', '#c9563c'];
const grown = t => t.h.length > 1 ? (t.h[0] + t.h[1]) / 2 : t.h[0]; // the middle of the recorded range
const crownOf = (h, form) => form === 'Herb' ? Math.max(.5, h * .8) : form === 'Shrub' ? Math.max(.8, h * .9) : Math.max(2.5, Math.min(14, h * .6)); // width in metres, our estimate
// why nothing can be placed, or nothing
function noPlanting(c) {
  if (!plot) return 'Draw your plot boundary first. The plants are placed inside it.';
  if (c.res.d === 0) return 'This plot is in or touches a protected area. Do not plant here without the Forest Department.';
  if (c.lc === 80) return 'This plot is mostly on water.';
  return '';
}
// the best few plants from the app's own list that have a recorded height and light need
function choosePlants(c) {
  const E = renderExpected.E ??= expected(c), used = new Set(), all = planting(c, 99).filter(([p]) => !p.startsWith('Creek')).flatMap(([, l]) => l).filter(x => { const t = D.traits[x.n]; if (used.has(x.n) || !x.s || x.s.o !== 'Native to India' || !t?.h || !t.s || /children/.test(t.x || '') || !['Tree', 'Small tree', 'Shrub', 'Herb'].includes(x.form)) return false; used.add(x.n); return true; });
  const score = x => E.eaters(x.n).length + (x.s.s || []).length + (beeInfo(x.s)?.b.length || 0), best = (f, n) => all.filter(x => x.form === f).sort((a, b) => score(b) - score(a)).slice(0, n);
  return [...best('Tree', 3), ...best('Small tree', 2), ...best('Shrub', 2), ...best('Herb', 1)].map((x, i) => { const t = D.traits[x.n], h = grown(t); return {s: x.s, n: x.n, form: x.form, t, h, w: crownOf(h, x.form), tint: TINT[i], feeds: score(x), put: []}; });
}
function layPlants() {
  const c = renderExpected.c, why = noPlanting(c); if (why) return {why};
  const kinds = choosePlants(c); if (!kinds.length) return {why: 'No listed plant with a known height and light need suits this ground' + (Object.values(pick).some(Boolean) ? ' and your filters.' : '.')};
  const q = rooftops(), {s, n, reach} = q, k = kx(site.lat), rnd = seeded(PLANTS.seed * 7919), ring = plot.ring, P = [], box = {x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9};
  for (const [lon, lat] of ring) { const x = X(lon), z = Z(lat); box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.z0 = Math.min(box.z0, z); box.z1 = Math.max(box.z1, z); }
  const touch = l => { let a = 1e9, b = -1e9, d = 1e9, e = -1e9; for (const [lon, lat] of l) { const x = X(lon), z = Z(lat); a = Math.min(a, x); b = Math.max(b, x); d = Math.min(d, z); e = Math.max(e, z); } return b > box.x0 - 15 && a < box.x1 + 15 && e > box.z0 - 15 && d < box.z1 + 15; };
  const roads = D.net ? [0, 8, 6, 4, 3].flatMap((w, i) => D.net[i].filter(touch).map(l => [l, w])) : [], brooks = [...D.streams.features, ...D.rivers.features].flatMap(f => parts(f.geometry)).filter(g => g.type === 'LineString' && touch(g.coordinates)).map(g => g.coordinates);
  const ponds = D.water.features.filter(f => parts(f.geometry).some(g => g.type === 'Polygon' && touch(g.coordinates[0])));
  const open = []; let trees = 0, all = 0;
  for (let r = 0; r < n; r++) for (let cc = 0; cc < n; cc++) {
    const x = (cc + .5) * s - reach, z = (r + .5) * s - reach; if (x < box.x0 || x > box.x1 || z < box.z0 || z > box.z1) continue;
    const lat = site.lat - z / KY, lon = site.lon + x / k; if (!inRing(lat, lon, ring)) continue; all++;
    if (q.built[r * n + cc] === 2) continue;
    const lc = near3(lat, lon); if (lc === 10 || lc === 95) { trees++; continue; } if (lc === 80 || lc === 90 || q.built[r * n + cc]) continue;
    if (roads.some(([l, w]) => segDist(lat, lon, l) < w) || brooks.some(l => segDist(lat, lon, l) < 5) || ponds.some(f => dist(lat, lon, f.geometry) < 2)) continue;
    open.push({at: r * n + cc, x, z, edge: segDist(lat, lon, ring)});
  }
  const area = open.length * s * s, share = trees / (all || 1); if (area < 30) return {why: share > .5 ? `Trees already cover about ${Math.round(share * 100)}% of this plot. Keep them. There is no open ground to fill.` : 'There is no open ground left in this plot after buildings, trees, roads and streams.', share};
  for (let i = open.length - 1; i > 0; i--) { const j = rnd() * (i + 1) | 0; [open[i], open[j]] = [open[j], open[i]]; }
  const spots = open.slice(0, 5000), months = [11, 2, 5].map(m => sunHours(m, spots.map(o => o.at))); spots.forEach((o, i) => { o.sun = (months[0][i] + months[1][i] + months[2][i]) / 3; });
  const clear = (o, d) => { const c0 = o.at % n, r0 = o.at / n | 0, e = Math.ceil(d / s); for (let a = -e; a <= e; a++) for (let b = -e; b <= e; b++) if (Math.hypot(a, b) * s <= d && q.built[(r0 + a) * n + c0 + b]) return false; return true; };
  // the share of open ground each layer may cover, tallest first. The rest stays open
  for (const [form, part, most] of [['Tree', .28, 150], ['Small tree', .12, 150], ['Shrub', .08, 250], ['Herb', .03, 100]]) {
    const l = kinds.filter(x => x.form === form); if (!l.length) continue; let left = area * part, turn = 0, count = 0;
    for (const o of spots) {
      if (left <= 0 || count >= most) break; if (o.used) continue;
      for (let i = 0; i < l.length; i++) {
        const x = l[(turn + i) % l.length], w = x.w * (.88 + rnd() * .24), r = w / 2, over = P.filter(p => p.r > 1.5 && Math.hypot(p.x - o.x, p.z - o.z) < p.r), shade = over.length > 0, need = x.t.s;
        if (need === 'S' ? shade || o.sun < 6 : need === 'P' ? !shade && o.sun >= 6 : shade ? false : o.sun < 3) continue;
        if (o.edge < Math.min(r, 4) || !clear(o, r + (form !== 'Tree' ? .5 : x.h >= 20 ? 6 : 2))) continue;
        if (P.some(p => { const d = Math.hypot(p.x - o.x, p.z - o.z); return need === 'P' && p.r > 1.5 ? d < 1 : d < (p.r + r) * .95; })) continue;
        const p = {x: o.x, z: o.z, r, h: x.h * (.92 + rnd() * .16), kind: x, sun: o.sun, shade}; P.push(p); x.put.push(p); o.used = true; left -= Math.PI * r * r; count++; turn++; break;
      }
    }
  }
  return {kinds: kinds.filter(x => x.put.length), P, area, share};
}
function drawPlants() {
  const old = model.plantsMesh; if (old) { old.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); o.isInstancedMesh && o.dispose(); }); model.group.remove(old); model.plantsMesh = null; }
  if (!PLANTS.on) return; const {P} = model.plants = layPlants(); if (!P?.length) return;
  const g = new THREE.Group(), o = new THREE.Object3D(), crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshLambertMaterial(), P.length), trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(.7, 1, 1, 7), new THREE.MeshLambertMaterial({color: '#6b5640'}), P.length);
  P.forEach((p, i) => {
    const y = G.at(p.x, p.z), low = ['Shrub', 'Herb'].includes(p.kind.form), bare = low ? .05 : .3, t = low ? .04 : Math.max(.1, p.h * .014);
    o.rotation.set(0, i, 0); o.position.set(p.x, y + p.h * (1 + bare) / 2, p.z); o.scale.set(p.r, p.h * (1 - bare) / 2, p.r); o.updateMatrix(); crown.setMatrixAt(i, o.matrix); crown.setColorAt(i, new THREE.Color(p.kind.tint));
    o.position.y = y + p.h * bare * .6; o.scale.set(t, p.h * bare * 1.4, t); o.updateMatrix(); trunk.setMatrixAt(i, o.matrix); });
  crown.castShadow = crown.receiveShadow = trunk.castShadow = true; g.add(crown, trunk); model.group.add(model.plantsMesh = g);
}
function plantsChanged() {
  if (!model.group) return; $('#v3-planton').checked = PLANTS.on; drawPlants(); renderer.shadowMap.needsUpdate = true; draw(); const el = $('#v3-plantlist'); if (!PLANTS.on) { el.innerHTML = ''; return; }
  PLANTS.picked = Object.values(pick).join(); // the filters of the plant list count here too
  const {why, kinds, area, share, P} = model.plants; if (why || !P.length) { el.innerHTML = `<p>${why || 'No listed plant fits the open ground here with safe spacing.'}</p>`; return; }
  const m = v => v < 3 ? +v.toFixed(1) : Math.round(v);
  el.innerHTML = `<p class="soft">Draft layout on about ${Math.round(area).toLocaleString('en-IN')} sq m of open ground.${share > .1 ? ` Trees already cover about ${Math.round(share * 100)}% of the plot and are kept.` : ''}</p>
    <ul>${kinds.map(x => `<li><button data-plant="${esc(x.n)}"><i style="background:${x.tint}"></i><b>${esc(nice(x.s))}</b> × ${x.put.length}<br><span class="soft">${x.form}, about ${m(x.h)} m · ${LIGHT[x.t.s]}${x.feeds ? ` · feeds ${x.feeds} kinds of animal` : ''}</span>${x.t.x ? `<br><span class="soft o2">Caution: ${esc(x.t.x)}</span>` : ''}</button></li>`).join('')}</ul>
    <div class="v3-line"><button id="v3-shuffle">Another layout</button><button id="v3-closer">Go to plot</button></div>
    <p class="soft">Shown fully grown, at the middle of the recorded height range. Crown widths are our estimate. Colours only tell the plants apart. A botanist must review the plants, and the layout ignores pipes, cables and soil depth.</p>`;
  el.querySelectorAll('[data-plant]').forEach(b => b.onclick = () => openCard(D.byName.get(b.dataset.plant), null));
  $('#v3-shuffle').onclick = () => { PLANTS.seed++; plantsChanged(); if (DESIGN.list.length) designPanel(); $('#v3-shuffle').focus({preventScroll: true}); }; $('#v3-closer').onclick = () => toPlot();
}
function toPlot(top) { // stand close to the plot
  const reach = Math.max(25, ...plot.pts.map(q => metres(site.lat, site.lon, q[0], q[1]))), y = G.at(0, 0), wide = Math.max(1, 1.45 / camera.aspect);
  controls.minDistance = Math.min(controls.minDistance, reach * .6); controls.target.set(0, y, 0); if (top === true) camera.position.set(0, y + reach * 4.1 * wide, reach * .05); else camera.position.set(reach * 1.3 * wide, y + reach * 1.9 * wide, reach * 2.7 * wide); controls.update(); draw();
}
/* ---------- the user's own building ---------- */
const DESIGN = {key: '', list: [], fh: 3.2, clear: false}; // list: {p: [[latitude, longitude]…], n: floors}
let sketch = null; // {pts: [Vector2…], at: pointer, move: index of a building being moved}
const inPoly = (x, z, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i].y > z) !== (p[j].y > z) && x < (p[j].x - p[i].x) * (z - p[i].y) / (p[j].y - p[i].y) + p[i].x) c = !c; return c; };
const flat = b => b.p.map(q => new THREE.Vector2(X(q[1]), Z(q[0]))), geo = l => l.map(p => [site.lat - p.y / KY, site.lon + p.x / kx(site.lat)]);
const sizeOf = l => Math.abs(THREE.ShapeUtils.area(l)), sides = l => l.map((p, i) => [p, l[(i + 1) % l.length]]);
const crosses = ([a, b], [c, d]) => { const t = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); return t(a, b, c) * t(a, b, d) < -1e-9 && t(c, d, a) * t(c, d, b) < -1e-9; };
function loadDesign() {
  const key = plot ? plot.pts.map(q => q.map(v => (+v).toFixed(6))).join() : ''; if (key === DESIGN.key) return; let d = null; try { d = JSON.parse(localStorage.getItem('biox-design') || '{}')[key]; } catch (e) { /* storage is off */ }
  sketch = null; Object.assign(DESIGN, {key, list: Array.isArray(d?.list) ? d.list : [], fh: +d?.fh || 3.2, clear: !!d?.clear}); wakeModels();
}
function keepDesign() { try { const all = JSON.parse(localStorage.getItem('biox-design') || '{}'); delete all[DESIGN.key]; if (DESIGN.list.length || DESIGN.clear) all[DESIGN.key] = {list: DESIGN.list, fh: DESIGN.fh, clear: DESIGN.clear}; const k = Object.keys(all); if (k.length > 20) delete all[k[0]]; localStorage.setItem('biox-design', JSON.stringify(all)); } catch (e) { /* storage is off */ } }
const noBuilding = () => !plot ? 'Draw your plot boundary first. The building goes inside it.' : renderExpected.c.res.d === 0 ? 'This plot is in or touches a protected area. The app does not place buildings here.' : renderExpected.c.lc === 80 ? 'This plot is mostly on water.' : '';
const inPlot = p => { const lat = site.lat - p.y / KY, lon = site.lon + p.x / kx(site.lat); return inRing(lat, lon, plot.ring) || segDist(lat, lon, plot.ring) < .3; };
const outside = l => sides(l).some(([a, b]) => { const n = Math.ceil(a.distanceTo(b)); for (let i = 0; i <= n; i++) if (!inPlot(a.clone().lerp(b, i / n))) return true; return false; });
function wrongShape(l, skip = -1) {
  if (l.length < 3 || sizeOf(l) < 9) return 'That is too small. A building needs at least 9 sq m.';
  const s = sides(l); if (s.some((a, i) => s.some((b, j) => j > i && crosses(a, b)))) return 'The walls cross each other.';
  if (DESIGN.list[skip]?.m) return ''; // an imported model may cross the line: the panel warns instead
  if (outside(l)) return 'The building must stay inside your plot.';
  if (DESIGN.list.some((b, i) => { if (i === skip) return false; const q = flat(b); return sides(q).some(a => s.some(c => crosses(a, c))) || inPoly(l[0].x, l[0].y, q) || inPoly(q[0].x, q[0].y, l); })) return 'It overlaps your other building.';
  return '';
}
const standsAt = l => { let b = Infinity; for (const p of l) b = Math.min(b, G.at(p.x, p.y)); return b; };
function placeDesign() { // hand the proposed buildings to the sun and planting sums
  model.mine = DESIGN.list.map(flat); model.foot = [...model.foot0, ...model.mine.map((l, i) => { const b = DESIGN.list[i], s = MODS[b.m]?.s; if (!s) return [l, standsAt(l) + highOf(b), true]; const base = standsAt(l), m = middle(l), a = turned(b), co = Math.cos(a), si = Math.sin(a); return [l, base + s.high, true, (x, z) => { const u = x - m.x, v = z - m.y, y = s.over(u * co + v * si, v * co - u * si); return y > 1 ? base + y : null; }]; })]; model.over = model.foot.slice(model.foot0.length).map(f => f[3]); model.roof = model.year = model.hours = null; dropWalls();
}
const drop = o => { if (!o) return; o.traverse(q => { q.geometry?.dispose(); q.material?.dispose(); q.isInstancedMesh && q.dispose(); }); model.group.remove(o); };
function drawDesign() {
  drop(model.designMesh); model.designMesh = null; if (!DESIGN.list.length) return; const g = new THREE.Group();
  model.mine.forEach((l, i) => {
    const b = DESIGN.list[i], one = new THREE.Group(); one.userData.i = i; g.add(one); if (MODS[b.m]?.s) return drawModel(one, l, b);
    const pts = THREE.ShapeUtils.area(l) < 0 ? [...l].reverse() : l, base = standsAt(l), top = base + highOf(b), pos = [], ix = [], line = [];
    for (const [p, q] of sides(pts)) { const v = pos.length / 3; pos.push(p.x, base - 2, p.y, q.x, base - 2, q.y, q.x, top, q.y, p.x, top, p.y); ix.push(v, v + 2, v + 1, v, v + 3, v + 2); for (let f = 0; f <= b.n; f++) { const y = base + f * highOf(b) / b.n; line.push(p.x, y, p.y, q.x, y, q.y); } line.push(p.x, base, p.y, p.x, top, p.y); }
    const v = pos.length / 3; pts.forEach(p => pos.push(p.x, top, p.y)); THREE.ShapeUtils.triangulateShape(pts, []).forEach(f => ix.push(v + f[0], v + f[2], v + f[1]));
    const e = new THREE.BufferGeometry(); e.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); e.setIndex(ix); const flatG = e.toNonIndexed(); flatG.computeVertexNormals(); e.dispose();
    const m = new THREE.Mesh(flatG, new THREE.MeshLambertMaterial({color: '#8fb3dc', side: THREE.DoubleSide})); m.castShadow = m.receiveShadow = true;
    const w = new THREE.BufferGeometry(); w.setAttribute('position', new THREE.Float32BufferAttribute(line, 3)); one.add(m, new THREE.LineSegments(w, new THREE.LineBasicMaterial({color: '#274b75'})));
  });
  model.group.add(model.designMesh = g);
}
function remake(name, make) { drop(model[name]); model.group.add(model[name] = make()); }
function designChanged(clearToo) {
  keepDesign(); if (clearToo) { remake('buildingsMesh', makeBuildings); model.foot0 = model.foot; model.buildingsMesh.visible = SHOW.buildings; }
  placeDesign(); remake('treesMesh', makeTrees); drawDesign(); sunChanged(true); if (WIND.on) windChanged(); plantsChanged(); designPanel();
}
// what the proposal does to the site
function designSums() {
  const l = model.mine, foot = l.reduce((s, _, i) => s + coversOf(i), 0), built = l.reduce((s, _, i) => s + coversOf(i) * DESIGN.list[i].n, 0), o = {foot, built, trees: 0, mang: 0, old: 0, stream: Infinity};
  l.forEach((q, i) => {
    const xs = q.map(p => p.x), zs = q.map(p => p.y); let n = 0, t = 0, m = 0, e = 0;
    for (let x = Math.min(...xs) + .5; x < Math.max(...xs); x++) for (let z = Math.min(...zs) + .5; z < Math.max(...zs); z++) if (inPoly(x, z, q) && (!model.over[i] || model.over[i](x, z) !== null)) { n++; const v = near3(site.lat - z / KY, site.lon + x / kx(site.lat)); t += v === 10; m += v === 95; e += model.near.some(f => inPoly(x, z, f)); }
    const a = coversOf(i) / (n || 1); o.trees += t * a; o.mang += m * a; o.old += e * a;
    for (const [lat, lon] of DESIGN.list[i].p) for (const f of D.streams.features) o.stream = Math.min(o.stream, dist(lat, lon, f.geometry));
  });
  // December sun on the ground that stays open, with and without the proposal
  const {l: cells} = siteCells(); if (cells.length) { o.after = mean(sunHours(11, cells)); const keep = [model.roof, model.foot]; model.roof = null; model.foot = model.foot0; o.before = mean(sunHours(11, cells)); [model.roof, model.foot] = keep; }
  return o;
}
const sq = v => Math.round(v).toLocaleString('en-IN') + ' sq m', half = v => String(Math.round(v * 2) / 2);
function designPanel(say = '') {
  const el = $('#v3-design'), why = noBuilding(); if (why) { el.innerHTML = `<p>${why}</p>`; return; }
  const L = DESIGN.list, P = PLANTS.on ? model.plants?.P : null;
  let sums = '';
  if (L.length) {
    const bounds = plot.ring.map(q => [X(q[0]), Z(q[1])]), x0 = Math.min(...bounds.map(q => q[0])), x1 = Math.max(...bounds.map(q => q[0])), z0 = Math.min(...bounds.map(q => q[1])), z1 = Math.max(...bounds.map(q => q[1]));
    model.near = model.foot0.map(f => f[0]).filter(f => f.some(p => p.x > x0 && p.x < x1 && p.y > z0 && p.y < z1));
    const o = designSums(), c = renderExpected.c, r = (a, b) => `<div class="v3-sum"><span>${a}</span><b>${b}</b></div>`;
    sums = r('Ground covered', `${sq(o.foot)}, ${Math.round(o.foot / plot.m2 * 100)}% of plot`) + r('Floor area', sq(o.built)) + r('Floor area ÷ plot area (FSI)', (o.built / plot.m2).toFixed(2)) + r('Plot not built on', sq(Math.max(0, plot.m2 - o.foot)))
      + (o.after != null ? r('December sun on open ground', `${half(o.before)} h before, ${half(o.after)} h after`) : '') + (P?.length ? r('Open ground left for planting', `${sq(model.plants.area)}, ${Math.round(model.plants.area / plot.m2 * 100)}% of plot`) : '')
      + (o.trees >= 5 ? `<p class="v3-warn"><b>It stands on about ${sq(o.trees)} of existing trees.</b> Try to move it to open ground.</p>` : `<p class="v3-ok">It avoids the tree cover on our map.</p>`)
      + (o.mang >= 1 ? '<p class="v3-warn"><b>It stands on mangroves.</b> Move it, and check the coastal zone rules.</p>' : '') + (o.stream < 30 ? `<p class="v3-warn"><b>A stream runs about ${Math.round(o.stream)} m away.</b> Keep its natural channel and a planted edge.</p>` : '')
      + (o.old >= 5 ? '<p class="v3-warn">It overlaps a building on the map. Tick the box below to clear the old buildings from the view.</p>' : '') + (c.esz.d === 0 ? '<p class="v3-warn">Our map places this plot in an eco-sensitive zone. Ask the authorities before you design.</p>' : '');
  }
  el.innerHTML = `${say ? `<p class="v3-warn" role="alert">${say}</p>` : ''}
    ${L.map((b, i) => `<div class="v3-bld"><b>${b.m ? esc(b.name) : `Building ${L.length > 1 ? i + 1 : ''}`}</b> · ${sq(coversOf(i))}, ${highOf(b).toFixed(1).replace('.0', '')} m high
      <div class="v3-line"><button data-do="less" data-i="${i}" aria-label="One floor less">−</button><label class="v3-floors"><input type="number" min="1" max="60" value="${b.n}" data-floors="${i}" aria-label="Floors"> floors</label><button data-do="more" data-i="${i}" aria-label="One floor more">+</button></div>
      <div class="v3-line"><button data-do="move" data-i="${i}">Move</button><button data-do="gone" data-i="${i}">Remove</button></div>
      <div class="v3-line v3-turn"><span>Turn</span><input type="range" min="0" max="359" step="1" value="${Math.round(b.a || 0) % 360}" data-turn="${i}" aria-label="Turn clockwise, in degrees"><input type="number" min="-360" max="360" step="any" value="${+(b.a || 0).toFixed(1)}" data-deg="${i}" aria-label="Degrees clockwise">°</div>${b.m ? modelRow(b, i) : ''}</div>`).join('')}
    <div class="v3-line"><button data-do="draw" class="v3-main">${L.length ? 'Draw another building' : 'Draw the footprint'}</button></div>
    <div class="v3-line v3-quick">or a block <input type="number" id="v3-w" min="3" max="200" value="12" aria-label="Width in metres"> × <input type="number" id="v3-d" min="3" max="200" value="18" aria-label="Depth in metres"> m <button data-do="block">Place</button></div>
    <div class="v3-line"><button data-do="file" class="v3-file">Add a SketchUp model</button><input type="file" id="v3-file" accept=".glb,.gltf,.dae,.obj,.stl,.skp" hidden></div>
    <p class="soft">In SketchUp: File, Export, 3D Model, as GLB, DAE, OBJ or STL. The file stays on this computer.</p>
    ${sums}
    <label><input type="checkbox" data-clear${DESIGN.clear ? ' checked' : ''}> Clear existing buildings from the plot</label>
    <label>Height of one floor <input type="number" id="v3-fh" min="2.4" max="8" step="0.1" value="${DESIGN.fh}"> m</label>
    <p class="soft">For early ideas only. It does not check building rules, setbacks, parking or paths. Kept on this computer only.</p>`;
}
function tryShape(i, l) { const w = wrongShape(l, i); if (w) { drawDesign(); draw(); return designPanel(w); } DESIGN.list[i].p = geo(l); designChanged(); return true; }
/* turning: degrees clockwise from the way it was drawn or imported */
const turned = b => (b.a || 0) * Math.PI / 180, spun = (l, a) => { const m = middle(l); return l.map(p => p.clone().rotateAround(m, a)); };
function turnShow(i, deg) { // while the slider moves, only the picture turns
  const g = model.designMesh?.children[i], l = model.mine[i]; if (!g) return; const a = (deg - (DESIGN.list[i].a || 0)) * Math.PI / 180, m = middle(l), c = Math.cos(a), s = Math.sin(a); g.rotation.y = -a; g.position.set(m.x - m.x * c + m.y * s, 0, m.y - m.x * s - m.y * c); renderer.shadowMap.needsUpdate = true; draw();
}
function turnTo(i, deg, from) { const b = DESIGN.list[i], was = b.a || 0; deg = ((Number.isFinite(deg) ? deg : was) % 360 + 360) % 360; if (deg === was) return designPanel(); b.a = deg; if (!tryShape(i, spun(model.mine[i], (deg - was) * Math.PI / 180))) { b.a = was; designPanel(`At ${+deg.toFixed(1)}° it does not fit: ${wrongShape(spun(model.mine[i], (deg - was) * Math.PI / 180), i).toLowerCase()}`); } $(`#v3-design [data-${from}="${i}"]`)?.focus({preventScroll: true}); }
/* models from SketchUp and other programs */
const MODS = {}, highOf = b => b.m ? b.h : b.n * DESIGN.fh, coversOf = i => MODS[DESIGN.list[i].m]?.s?.area ?? sizeOf(model.mine[i]);
const UNITNAMES = {m: 'metres', cm: 'centimetres', mm: 'millimetres', ft: 'feet', in: 'inches'};
function modelRow(b, i) {
  const s = MODS[b.m]?.s, wide = k => { const l = s.hull.map(q => q[k]); return (Math.max(...l) - Math.min(...l)).toFixed(1); }; if (!s) return MODS[b.m]?.lost ? '<p class="v3-warn">The model file is no longer kept in this browser, so a plain block stands in. Remove it and add the file again.</p>' : '<p class="soft">Opening the model…</p>';
  return `<p class="soft">The building is ${wide(0)} m × ${wide(1)} m. If the size looks wrong, change the unit.</p><div class="v3-line"><label>Unit <select data-unit="${i}">${Object.keys(UNITS).map(u => `<option value="${u}"${u === b.u ? ' selected' : ''}>${UNITNAMES[u]}</option>`).join('')}</select></label><button data-do="tip" data-i="${i}">Tip up or down</button></div>${outside(model.mine[i]) ? '<p class="v3-warn">Part of the model is outside your plot. Move or turn it.</p>' : ''}<p class="soft">For an imported model the floors only set the floor area. Sun and wind use the model’s own shape, filled down to the ground.</p>`;
}
function drawModel(g, l, b) {
  const M = MODS[b.m], m = middle(l); if (!M.geo) { M.geo = new THREE.BufferGeometry(); M.geo.setAttribute('position', new THREE.BufferAttribute(M.s.tri, 3)); M.geo.computeVertexNormals(); M.edge = M.s.tri.length < 9 * 60000 ? new THREE.EdgesGeometry(M.geo, 25) : null; }
  const mesh = new THREE.Mesh(M.geo, new THREE.MeshLambertMaterial({color: '#a9c3e2', side: THREE.DoubleSide})); mesh.castShadow = mesh.receiveShadow = true; const h = new THREE.Group(); h.add(mesh); if (M.edge) h.add(new THREE.LineSegments(M.edge, new THREE.LineBasicMaterial({color: '#274b75'}))); h.rotation.y = -turned(b); h.position.set(m.x, standsAt(l), m.y); g.add(h);
}
const setSize = (b, u, up) => { const s = settle(MODS[b.m].raw, u, up); if (!s.hull) return s; Object.assign(b, {u, up, h: s.high}); const M = MODS[b.m]; M.s = s; M.geo?.dispose(); M.edge?.dispose(); M.geo = M.edge = null; return s; };
const hullAt = (s, c, a) => s.hull.map(q => new THREE.Vector2(...q).rotateAround(new THREE.Vector2(), a).add(c));
async function addModel(file) {
  if (!file) return; designPanel('Reading the model…'); await new Promise(f => setTimeout(f, 30)); const key = DESIGN.key;
  try {
    const raw = await readModel(file); if (key !== DESIGN.key) return; const id = 'm' + Date.now().toString(36), b = {m: id, name: file.name.slice(0, 40), a: 0, n: 1}; MODS[id] = {raw};
    // the file may not say its unit: take the first one that gives a sensible building
    const w = Math.max(...settle(raw, 'm', raw.up).size), near = Object.keys(UNITS).find(u => Math.abs(UNITS[u] / raw.metre - 1) < .02), u = raw.metre && near ? near : w <= 250 && w >= 3 ? 'm' : ['in', 'cm', 'mm', 'ft'].find(k => w * UNITS[k] >= 6 && w * UNITS[k] <= 120) || 'm';
    const s = setSize(b, u, raw.up); if (!s.hull) { delete MODS[id]; return designPanel(`This model measures ${s.size.map(v => v.toFixed(1)).join(' × ')} m, which is not a building. Check its unit in SketchUp and export again.`); }
    const xs = plot.ring.map(q => X(q[0])), zs = plot.ring.map(q => Z(q[1])); let best = null; // the most open middle spot of the plot, at the angle that fits it best
    for (let i = 1; i < 16; i++) for (let j = 1; j < 16; j++) { const c = new THREE.Vector2(Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * i / 16, Math.min(...zs) + (Math.max(...zs) - Math.min(...zs)) * j / 16); if (!inPlot(c)) continue; const out = hullAt(s, c, 0).filter(p => !inPlot(p)).length, v = segDist(site.lat - c.y / KY, site.lon + c.x / kx(site.lat), plot.ring) - out * 1000; if (!best || v > best.v) best = {v, c}; }
    b.n = Math.max(1, Math.min(60, Math.round(s.high / DESIGN.fh))); b.p = geo(hullAt(s, best?.c || middle(plot.ring.slice(1).map(q => new THREE.Vector2(X(q[0]), Z(q[1])))), 0)); DESIGN.list.push(b); let kept = true; await keepModel(id, raw).catch(() => { kept = false; }); if (key !== DESIGN.key) return;
    designChanged(); toPlot(); if (!kept) designPanel('This browser could not keep the file, so the model will be gone when you close the page.');
  } catch (e) { designPanel(esc(e.message)); }
}
function resize(i, u, up) { const b = DESIGN.list[i], c = middle(model.mine[i]), old = [b.u, b.up], s = setSize(b, u, up); if (!s.hull) { setSize(b, ...old); return designPanel(`In ${UNITNAMES[u]} it would be ${Math.max(...s.size).toFixed(1)} m across, which is not a building.`); } b.n = Math.max(1, Math.min(60, Math.round(s.high / DESIGN.fh))); b.p = geo(hullAt(s, c, turned(b))); designChanged(); }
async function wakeModels() { // fetch kept models when the plot is opened again
  const key = DESIGN.key; for (const b of DESIGN.list) if (b.m && !MODS[b.m]) { MODS[b.m] = {}; const raw = await getModel(b.m).catch(() => null); if (raw) { MODS[b.m].raw = raw; setSize(b, b.u, b.up); } else MODS[b.m].lost = true; if (key === DESIGN.key && model.group) { placeDesign(); drawDesign(); sunChanged(true); if (WIND.on) windChanged(); designPanel(); } }
}
const middle = l => l.reduce((s, p) => s.add(p), new THREE.Vector2()).divideScalar(l.length);
function quickBlock(w, d) { // along the longest side of the plot, on the ground that is most open
  const r = plot.ring.map(q => new THREE.Vector2(X(q[0]), Z(q[1]))); let a = 0, long = 0; for (let i = 1; i < r.length; i++) { const v = r[i].clone().sub(r[i - 1]); if (v.length() > long) { long = v.length(); a = v.angle(); } }
  const xs = r.map(p => p.x), zs = r.map(p => p.y), O = new THREE.Vector2(); let best = null, any = false;
  for (const t of [a, a + Math.PI / 2]) for (let i = 1; i < 24; i++) for (let j = 1; j < 24; j++) {
    const c = new THREE.Vector2(Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * i / 24, Math.min(...zs) + (Math.max(...zs) - Math.min(...zs)) * j / 24), l = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => new THREE.Vector2(x * w / 2, y * d / 2).rotateAround(O, t).add(c));
    if (!l.every(inPlot) || wrongShape(l)) continue; any = true; let bad = 0; for (let u = 0; u <= 4; u++) for (let v = 0; v <= 4; v++) { const p = l[0].clone().lerp(l[1], u / 4).lerp(l[3].clone().lerp(l[2], u / 4), v / 4), k = coverAt(site.lat - p.y / KY, site.lon + p.x / kx(site.lat)); bad += k === 10 || k === 95 || k === 80 ? 3 : 0; if (model.foot0.some(f => Math.abs(f[0][0].x - p.x) < 120 && Math.abs(f[0][0].y - p.y) < 120 && inPoly(p.x, p.y, f[0]))) bad += 2; }
    const s = -bad * 100 + segDist(site.lat - c.y / KY, site.lon + c.x / kx(site.lat), plot.ring) * .1; if (!best || s > best.s) best = {s, l};
  }
  if (!any) return designPanel('A block of that size does not fit in the plot.'); DESIGN.list.push({p: geo(best.l), n: 3}); designChanged();
}
/* drawing on the ground: click the corners, click the first one again to finish */
function groundAt(e) { // where the pointer meets the ground
  const b = renderer.domElement.getBoundingClientRect(), r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), camera); if (r.ray.direction.y > -.02) return null;
  let y = G.at(controls.target.x, controls.target.z), p; for (let i = 0; i < 6; i++) { p = r.ray.at((y - r.ray.origin.y) / r.ray.direction.y, new THREE.Vector3()); y = G.at(p.x, p.z); } return new THREE.Vector2(p.x, p.z);
}
const onScreen = p => { const b = renderer.domElement.getBoundingClientRect(), v = new THREE.Vector3(p.x, G.at(p.x, p.y), p.y).project(camera); return [b.left + (v.x + 1) / 2 * b.width, b.top + (1 - v.y) / 2 * b.height]; };
function squared(p) { // pull a nearly square corner square
  const s = sketch.pts, n = s.length; if (n < 2 || !$('#v3-square').checked) return p; const b = s[n - 1], u = b.clone().sub(s[n - 2]).normalize(), v = new THREE.Vector2(-u.y, u.x), w = p.clone().sub(b), a = w.dot(u), c = w.dot(v), L = w.length();
  let dir = Math.abs(c) < L * .2 ? u : Math.abs(a) < L * .2 ? v : null; if (!dir) return p; let t = w.dot(dir); if (n > 2) { const q = s[0].clone().sub(b).dot(dir); if (Math.abs(q - t) < 1.5) t = q; } return b.clone().addScaledVector(dir, t);
}
function drawSketch(say) {
  drop(model.sketchMesh); model.sketchMesh = null; $('#v3-draw').hidden = !sketch; box.classList.toggle('sketching', !!sketch); if (!sketch) return draw(); const s = sketch, l = s.move != null ? (s.at ? model.mine[s.move].map(p => p.clone().sub(middle(model.mine[s.move])).add(s.at)) : []) : s.at ? [...s.pts, s.at] : s.pts, up = p => new THREE.Vector3(p.x, G.at(p.x, p.y) + .6, p.y), g = new THREE.Group();
  if (l.length > 1) { const v = l.map(up); if (l.length > 2) v.push(v[0]); const m = new THREE.LineBasicMaterial({color: '#0b3f86', depthTest: false}); const q = new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), m); q.renderOrder = 9; g.add(q); }
  for (const p of s.pts) { const d = new THREE.Mesh(new THREE.SphereGeometry(Math.max(.5, camera.position.distanceTo(controls.target) * .006), 12, 8), new THREE.MeshBasicMaterial({color: '#0b3f86', depthTest: false})); d.position.copy(up(p)); d.renderOrder = 9; g.add(d); }
  model.group.add(model.sketchMesh = g); const n = s.pts.length;
  $('#v3-say').textContent = say || (s.move != null ? 'Click where the middle of the building should go.' : !n ? 'Click the first corner, inside the red line. Green ground has trees.' : n < 3 ? `Click the next corner.${s.at ? ` This wall: ${s.pts[n - 1].distanceTo(s.at).toFixed(1)} m.` : ''}` : `Click the first corner again, or press Finish.${s.at ? ` This wall: ${s.pts[n - 1].distanceTo(s.at).toFixed(1)} m, ${sq(sizeOf(l))}.` : ''}`);
  $('#v3-undo').hidden = $('#v3-finish').hidden = s.move != null; $('#v3-square').parentNode.hidden = s.move != null; $('#v3-undo').disabled = !n; $('#v3-finish').disabled = n < 3; draw();
}
function startSketch(move) { sketch = {pts: [], at: null, move}; if (playing) stopPlay(); model.treesMesh.visible = false; if (model.plantsMesh) model.plantsMesh.visible = false; if (innerWidth <= 860) $('#v3-build').open = false; toPlot(true); drawSketch(); renderer.shadowMap.needsUpdate = true; }
function endSketch() { sketch = null; model.treesMesh.visible = SHOW.trees && !SUN.map; if (model.plantsMesh) model.plantsMesh.visible = true; renderer.shadowMap.needsUpdate = true; drawSketch(); }
function finishSketch() { const w = wrongShape(sketch.pts); if (w) return drawSketch(w); DESIGN.list.push({p: geo(sketch.pts), n: 3}); endSketch(); $('#v3-build').open = true; designChanged(); toPlot(); }
function sketchClick(e) {
  const g = groundAt(e); if (!g) return; if (sketch.move != null) { const i = sketch.move, l = model.mine[i], m = middle(l), q = l.map(p => p.clone().sub(m).add(g)), w = wrongShape(q, i); if (w) return drawSketch(w); DESIGN.list[i].p = geo(q); endSketch(); $('#v3-build').open = true; designChanged(); return toPlot(); }
  if (sketch.pts.length > 2) { const [x, y] = onScreen(sketch.pts[0]); if (Math.hypot(x - e.clientX, y - e.clientY) < 14) return finishSketch(); }
  const p = squared(g); if (!inPlot(p)) return drawSketch('That corner is outside your plot.'); if (sketch.pts.length && p.distanceTo(sketch.pts.at(-1)) < .5) return; sketch.pts.push(p); sketch.at = null; drawSketch();
}
function designControls(c) {
  let down = null; c.addEventListener('pointerup', e => { if (!sketch && down && e.button === 0 && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) readWall(e); }); c.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; }); c.addEventListener('pointerup', e => { if (sketch && down && e.button === 0 && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) sketchClick(e); down = null; });
  c.addEventListener('pointermove', e => { if (!sketch || e.buttons || e.pointerType === 'touch') return; const g = groundAt(e); if (g) { sketch.at = sketch.move != null ? g : squared(g); drawSketch(); } });
  $('#v3-undo').onclick = () => { sketch.pts.pop(); sketch.at = null; drawSketch(); }; $('#v3-finish').onclick = finishSketch; $('#v3-cancel').onclick = () => { endSketch(); $('#v3-build').open = true; };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && sketch) endSketch(); });
  $('#v3-design').onclick = e => {
    const b = e.target.closest('[data-do]'); if (!b) return; const i = +b.dataset.i, d = DESIGN.list[i], a = b.dataset.do;
    if (a === 'draw') return startSketch(); if (a === 'move') return startSketch(i); if (a === 'block') { const w = +$('#v3-w').value, q = +$('#v3-d').value; return w >= 3 && q >= 3 && w <= 200 && q <= 200 ? quickBlock(w, q) : designPanel('Give the width and depth in metres, from 3 to 200.'); }
    if (a === 'file') return $('#v3-file').click(); if (a === 'tip') return resize(i, d.u, d.up === 'z' ? 'y' : 'z');
    if (a === 'gone') { if (d.m) { dropModel(d.m).catch(() => {}); MODS[d.m]?.geo?.dispose(); MODS[d.m]?.edge?.dispose(); delete MODS[d.m]; } DESIGN.list.splice(i, 1); } if (a === 'less') d.n = Math.max(1, d.n - 1); if (a === 'more') d.n = Math.min(60, d.n + 1); designChanged(); $(`#v3-design [data-do="${a}"][data-i="${i}"]`)?.focus({preventScroll: true});
  };
  $('#v3-design').oninput = e => { const t = e.target; if (t.dataset.turn != null) { turnShow(+t.dataset.turn, +t.value); $(`#v3-design [data-deg="${t.dataset.turn}"]`).value = t.value; } };
  $('#v3-design').onchange = e => { const t = e.target; if (t.id === 'v3-file') { addModel(t.files[0]); return; } if (t.dataset.turn != null) return turnTo(+t.dataset.turn, +t.value, 'turn'); if (t.dataset.deg != null) return turnTo(+t.dataset.deg, parseFloat(t.value), 'deg'); if (t.dataset.unit != null) return resize(+t.dataset.unit, t.value, DESIGN.list[+t.dataset.unit].up); if (t.dataset.floors != null) { DESIGN.list[+t.dataset.floors].n = Math.max(1, Math.min(60, Math.round(+t.value) || 1)); designChanged(); } if (t.id === 'v3-fh') { DESIGN.fh = Math.max(2.4, Math.min(8, +t.value || 3.2)); designChanged(); } if (t.dataset.clear != null) { DESIGN.clear = t.checked; designChanged(true); } };
  $('#v3-build').addEventListener('toggle', e => { if (e.target.open && model.group) { designPanel(); if (plot && !sketch) toPlot(); } });
}
let playing = 0;
function sunChanged(monthToo) {
  if (SUN.on) getHaze();
  if (!model.group) return; const d = sunDay(SUN.m); SUN.h = Math.max(Math.ceil(d.rise * 6 + .5) / 6, Math.min(Math.floor(d.set * 6 - .5) / 6, SUN.h));
  $('#v3-sunon').checked = SUN.on; $('#v3-sunlook').value = SUN.look; $('#v3-sunpath').checked = SUN.path; $('#v3-month').value = SUN.m; $('#v3-sunbody').classList.toggle('off', !SUN.on);
  if (!SUN.on) wallsChanged(); drawPath(); if (SUN.on) { sunText(); if (monthToo) { sunSite(); if (SUN.look === 'hours' && model.hours?.m !== SUN.m) hoursMap(); wallsChanged(); } sunKey(); }
  model.treesMesh.visible = SHOW.trees && !SUN.map && !sketch; // the hours leave trees out, so hide them there
  if (monthToo) paintGround(); light(); draw();
}
function stopPlay() { clearInterval(playing); playing = 0; $('#v3-play').textContent = 'Play the day'; }
function sunControls() {
  $('#v3-month').innerHTML = MON.map((m, i) => `<option value="${i}">${m}</option>`).join('');
  const alone = e => { if (e.target.open && innerWidth <= 860) document.querySelectorAll('.v3-panel').forEach(q => { if (q !== e.target) q.open = false; }); };
  $('#v3-build').ontoggle = alone;
  $('#v3-plants').ontoggle = e => { alone(e); if (e.target.open && !PLANTS.on && !PLANTS.seen) { PLANTS.on = PLANTS.seen = true; plantsChanged(); if (DESIGN.list.length) designPanel(); if (model.plants?.P?.length) toPlot(); } };
  $('#v3-planton').onchange = e => { PLANTS.on = e.target.checked; plantsChanged(); if (DESIGN.list.length) designPanel(); };
  $('#v3-sun').ontoggle = e => { alone(e); if (e.target.open && !SUN.on && !SUN.seen) { SUN.on = SUN.seen = true; sunChanged(true); } };
  $('#v3-panel').ontoggle = alone; windControls(alone);
  $('#v3-sunon').onchange = e => { SUN.on = e.target.checked; if (!SUN.on) { SUN.map = false; stopPlay(); } sunChanged(true); };
  $('#v3-sunpath').onchange = e => { SUN.path = e.target.checked; drawPath(); draw(); };
  $('#v3-sunlook').onchange = e => { const first = !SUN.map; SUN.look = e.target.value; if (SUN.map && first && !plot) closer(); else if (SUN.map && first) toPlot(); if (SUN.map) { stopPlay(); if (WIND.on) { WIND.on = false; windChanged(); } } sunChanged(true); };
  $('#v3-month').onchange = e => { SUN.m = +e.target.value; sunChanged(true); };
  $('#v3-hour').oninput = e => { stopPlay(); SUN.h = +e.target.value; sunChanged(); };
  $('#v3-play').onclick = () => { if (playing) return stopPlay(); if (SUN.map) { SUN.map = false; sunChanged(true); } const d = sunDay(SUN.m); if (SUN.h > d.set - .5) SUN.h = d.rise; $('#v3-play').textContent = 'Stop'; playing = setInterval(() => { SUN.h += 1 / 12; if (!open || SUN.h >= d.set - .1) stopPlay(); sunChanged(); }, 90); };
}

/* ---------- wind path ---------- */
const WIND = {on: false, map: true, set: 'winter afternoon', job: null, res: null, run: 0}, WINDS = [[.25, '#8d8a80', 'Still, under a quarter'], [.6, '#5fa3c4', 'Light'], [1.1, '#1f5f9e', 'About the open wind'], [99, '#b0397a', 'Faster than open wind']];
const SEASONS = {winter: 'Winter, Dec to Feb', summer: 'Summer, Mar to May', monsoon: 'Monsoon, Jun to Sep', after: 'After the rains, Oct, Nov'}, HOURSET = {morning: 'Morning, 5 to 10', afternoon: 'Afternoon, 1 to 6', night: 'Night, 9 to 4'};
const WAY = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'], wayOf = d => WAY[Math.round(d / 45) % 8], windCol = v => WINDS.find(w => v < w[0])[1];
const WN = 128, WS = 4, WR = 215; // squares across, metres in a square, radius shown
let windData = null, air = 0;
// what stands in the air's way, turned so that the wind comes from the left
function windGrid(dir) {
  const a = dir * Math.PI / 180, d = [-Math.sin(a), Math.cos(a)], p = [-d[1], d[0]], solid = new Uint8Array(WN * WN), drag = new Float32Array(WN * WN), q = rooftops(), k = kx(site.lat);
  for (let r = 3; r < WN - 3; r++) for (let c = 8; c < WN - 4; c++) {
    let wall = 0, low = 0, tree = 0;
    for (const [e, f] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const s = (c + .5 - WN / 2) * WS + e, t = (r + .5 - WN / 2) * WS + f, x = s * d[0] + t * p[0], z = s * d[1] + t * p[1], i = Math.floor((z + q.reach) / q.s) * q.n + Math.floor((x + q.reach) / q.s);
      if (q.built[i]) q.h[i] - G.at(x, z) >= 6 ? wall++ : low++; else if ([10, 95].includes(coverAt(site.lat - z / KY, site.lon + x / k))) tree++; }
    const i = r * WN + c; if (wall > 1) solid[i] = 1; else drag[i] = (wall + low) * .2 + tree * .05;
  }
  return {n: WN, solid, drag, d, p};
}
const solve = (g, say) => new Promise((ok, no) => { WIND.job?.terminate(); const w = WIND.job = new Worker(new URL('./wind.js?v=4.3', import.meta.url), {type: 'module'}); w.onerror = e => { w.terminate(); no(e); }; w.onmessage = e => { if (e.data.ux) { w.terminate(); if (WIND.job === w) WIND.job = null; ok({...g, ...e.data}); } else say?.(e.data.p); }; w.postMessage({n: g.n, solid: g.solid, drag: g.drag, steps: 2400}); });
function windAt(f, x, z) { // wind at a place, as a share of the open wind, pointing the way it blows
  const c = (x * f.d[0] + z * f.d[1]) / WS + WN / 2 - .5, r = (x * f.p[0] + z * f.p[1]) / WS + WN / 2 - .5, a = Math.floor(c), b = Math.floor(r); if (a < 0 || b < 0 || a > WN - 2 || b > WN - 2) return null;
  const u = c - a, v = r - b, i = b * WN + a, m = k => (k[i] * (1 - u) + k[i + 1] * u) * (1 - v) + (k[i + WN] * (1 - u) + k[i + WN + 1] * u) * v, s = m(f.ux), t = m(f.uy);
  return {x: s * f.d[0] + t * f.p[0], z: s * f.d[1] + t * f.p[1], v: Math.hypot(s, t), wall: f.solid[Math.round(r) * WN + Math.round(c)]};
}
function windSite(f) { // open ground in the plot, or within 15 m of the point
  const q = rooftops(), v = siteCells().l.map(i => windAt(f, (i % q.n + .5) * q.s - q.reach, ((i / q.n | 0) + .5) * q.s - q.reach)).filter(w => w && !w.wall).map(w => w.v); return v.length ? mean(v) : NaN;
}
function windPicture(f) {
  const w = 216, pic = document.createElement('canvas'); pic.width = pic.height = w; const g = pic.getContext('2d'), im = g.createImageData(w, w);
  for (let r = 0; r < w; r++) for (let c = 0; c < w; c++) { const x = ((c + .5) / w * 2 - 1) * WR, z = ((r + .5) / w * 2 - 1) * WR, a = Math.hypot(x, z) < WR ? windAt(f, x, z) : null; if (!a) continue; const h = num(windCol(a.v)); im.data.set([h >> 16, h >> 8 & 255, h & 255, a.wall ? 0 : 255], (r * w + c) * 4); }
  g.putImageData(im, 0, 0); return pic;
}
// streaks that ride on the air
const STREAKS = 520, TAIL = 14;
function makeStreaks(f) {
  const g = new THREE.BufferGeometry(), n = STREAKS * TAIL * 2, ix = [], pos = new Float32Array(n * 3), col = new Float32Array(n * 4), rnd = seeded(5), born = () => { for (let k = 0; k < 40; k++) { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * WR, x = Math.cos(a) * r, z = Math.sin(a) * r, w = windAt(f, x, z); if (w && !w.wall && w.v > .06) return {t: [[x, z, w.v]], age: 0, end: 60 + rnd() * 110}; } return {t: [[0, 0, 0]], age: 0, end: 1}; };
  for (let s = 0; s < STREAKS; s++) for (let i = 0; i < TAIL - 1; i++) { const v = (s * TAIL + i) * 2; ix.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 4)); g.setIndex(ix);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide})); m.frustumCulled = false; m.renderOrder = 3;
  const list = Array.from({length: STREAKS}, born), tint = WINDS.map(w => new THREE.Color(WIND.map ? '#ffffff' : w[1]));
  m.userData.move = () => {
    list.forEach((q, s) => {
      const h = q.t[0], w = windAt(f, h[0], h[1]); q.age++;
      if (!w || w.wall || w.v < .04 || q.age > q.end || Math.hypot(h[0], h[1]) > WR) { q = list[s] = born(); } else { q.t.unshift([h[0] + w.x * 2.4, h[1] + w.z * 2.4, w.v]); if (q.t.length > TAIL) q.t.pop(); }
      const fade = Math.min(1, q.age / 12, (q.end - q.age) / 15);
      for (let i = 0; i < TAIL; i++) { const a = q.t[Math.min(i, q.t.length - 1)], b = q.t[Math.min(i + 1, q.t.length - 1)], e = q.t[Math.max(0, Math.min(i, q.t.length - 1) - 1)], dx = e[0] - b[0], dz = e[1] - b[1], l = Math.hypot(dx, dz) || 1, wd = 1.1 * (1 - i / TAIL), y = G.at(a[0], a[1]) + 3, v = (s * TAIL + i) * 2, c = tint[WINDS.findIndex(k => a[2] < k[0])];
        pos.set([a[0] - dz / l * wd, y, a[1] + dx / l * wd, a[0] + dz / l * wd, y, a[1] - dx / l * wd], v * 3); const o = Math.max(0, fade) * (1 - i / TAIL) * .95; col.set([c.r, c.g, c.b, o, c.r, c.g, c.b, o], v * 4); }
    });
    g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true;
  };
  return m;
}
const still = matchMedia('(prefers-reduced-motion: reduce)');
function blow() { // keep the streaks moving while the wind is shown
  cancelAnimationFrame(air); const m = model.streaks; if (!m || !WIND.on) return; if (still.matches) { for (let i = 0; i < 40; i++) m.userData.move(); return draw(); }
  let last = 0; const go = t => { if (!open || !WIND.on || model.streaks !== m) return; if (t - last > 32) { last = t; m.userData.move(); draw(); } air = requestAnimationFrame(go); }; air = requestAnimationFrame(go);
}
const fadeTrees = () => { const c = model.treesMesh?.children[0]; if (c) { c.material.transparent = WIND.on; c.material.opacity = WIND.on ? .3 : 1; c.material.depthWrite = !WIND.on; c.material.needsUpdate = true; } };
function showWind() {
  drop(model.streaks); model.streaks = null; const f = WIND.on ? WIND.res : null; model.wind = f && WIND.map ? {half: WR, pic: windPicture(f)} : null;
  fadeTrees(); if (f) { model.group.add(model.streaks = makeStreaks(f)); blow(); } paintGround(); draw();
}
const windWord = v => v < .25 ? 'hardly any wind' : v < .6 ? 'a light wind' : v < 1.1 ? 'nearly the full open wind' : 'faster than the open wind';
async function windChanged() {
  $('#v3-windon').checked = WIND.on; $('#v3-windmap').checked = WIND.map; $('#v3-windbody').classList.toggle('off', !WIND.on); const run = ++WIND.run, key = built, out = $('#v3-windsite');
  if (!WIND.on || !model.group) { WIND.job?.terminate(); WIND.job = WIND.res = null; if (model.group) showWind(); return; }
  if (!windData) try { windData = (await (await load('wind.json')).json()).sets; } catch (e) { out.innerHTML = '<p>The wind data could not be loaded.</p>'; return; }
  const w = windData[WIND.set], [sea, day] = WIND.set.split(' '), ok = () => run === WIND.run && key === built && WIND.on, note = p => { if (ok()) out.innerHTML = `<p role="status">Working out the wind path… ${Math.round(p * 100)}%</p>`; };
  $('#v3-sea').value = sea; $('#v3-day').value = day; WIND.res = null; showWind();
  $('#v3-windfrom').innerHTML = `<i style="transform:rotate(calc(var(--turn, 0rad) + ${w.dir + 180}deg))" aria-hidden="true">↑</i><span>From the <b>${wayOf(w.dir)}</b>, about ${w.speed} m/s in the open.${w.share < 45 ? ` The wind changes a lot at this time. It comes from about there only ${w.share}% of the time.` : ` It blows from about there ${w.share}% of the time.`}${w.calm >= 10 ? ` The air is calm in ${w.calm}% of hours.` : ''}</span>`;
  note(0); await new Promise(f => setTimeout(f, 30)); if (!ok()) return;
  try {
    const f = await solve(windGrid(w.dir), p => note(p * (DESIGN.list.length ? .5 : 1))); if (!ok()) return; WIND.res = f; showWind(); const v = windSite(f); let was = NaN;
    if (DESIGN.list.length) { const keep = [model.roof, model.foot]; model.roof = null; model.foot = model.foot0; const g = windGrid(w.dir); [model.roof, model.foot] = keep; const b = await solve(g, p => note(.5 + p / 2)); if (!ok()) return; was = windSite(b); }
    const pc = x => x < .05 ? 'under 5%' : Math.round(x * 20) * 5 + '%', name = plot ? 'Open ground in the plot' : 'Open ground at the site';
    out.innerHTML = (Number.isNaN(v) ? '<p>A building covers this spot, so there is no open ground to measure.</p>' : `<p><b>${name} gets ${windWord(v)}</b>, ${v < .05 ? '' : 'about '}${pc(v)} of the open wind.</p>${Number.isNaN(was) ? '' : `<p>Without your building it is ${was < .05 ? '' : 'about '}${pc(was)}.${was - v > .1 ? ' <b>Your building blocks part of the wind path.</b> Try turning it, or splitting it to leave a gap.' : v - was > .1 ? ' Your building speeds the wind up here.' : ' Your building changes it little.'}</p>`}`)
      ;
  } catch (e) { console.error(e); if (ok()) out.innerHTML = '<p>The wind path could not be worked out in this browser.</p>'; }
}
function closer() { // near enough to follow the streaks
  if (!G) return; const y = G.at(0, 0), w = Math.max(1, 1.45 / camera.aspect), R = Math.min(G.R, WR * 1.25); controls.target.set(0, y, 0); camera.position.set(R * .7 * w, y + R * 1.75 * w, R * 1.5 * w); controls.update(); draw();
}
function windControls(alone) {
  $('#v3-windnote').textContent = `A simplified, flat simulation of one layer of air near the ground, within ${WR} m. It leaves out hills, gusts, heat and wind over roofs. Lanes under about 4 m may look closed, and dense areas look stiller than they really are. The open wind comes from five years of Mumbai airport reports, so the coast and hills may differ. The flow around buildings is not checked against measurements. Use it to compare options, not for safety or comfort.`;
  $('#v3-sea').innerHTML = Object.entries(SEASONS).map(([k, v]) => `<option value="${k}">${v}</option>`).join(''); $('#v3-day').innerHTML = Object.entries(HOURSET).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('#v3-windkey').innerHTML = WINDS.map(w => `<span><i style="background:${w[1]}"></i>${w[2]}</span>`).join('');
  $('#v3-wind').ontoggle = e => { alone(e); if (e.target.open && !WIND.on && !WIND.seen) { WIND.on = WIND.seen = true; closer(); if (SUN.map) { SUN.map = false; sunChanged(true); } windChanged(); } };
  $('#v3-windon').onchange = e => { WIND.on = e.target.checked; if (WIND.on && SUN.map) { SUN.map = false; sunChanged(true); } windChanged(); };
  $('#v3-windmap').onchange = e => { WIND.map = e.target.checked; showWind(); };
  $('#v3-sea').onchange = $('#v3-day').onchange = () => { WIND.set = $('#v3-sea').value + ' ' + $('#v3-day').value; windChanged(); };
}
function wipe() { cancelAnimationFrame(air); stopWalls(); WIND.job?.terminate(); WIND.job = WIND.res = null; if (!model.group) return; model.group.traverse(o => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } o.isInstancedMesh && o.dispose(); }); scene.remove(model.group); model = {}; }

function home(top) {
  const R = G.R, y = G.at(0, 0), wide = Math.max(1, 1.45 / camera.aspect); controls.target.set(0, y, R * .04);
  camera.position.set(top ? 0 : R * .9 * wide, y + R * (top ? 3.5 : 1.35) * wide, top ? R * .05 : R * 2.05 * wide); controls.update(); draw();
}
function draw() { if (raf || !open) return; raf = requestAnimationFrame(() => { raf = 0; if (!open) return; const moving = controls.update(); $('#v3-north').style.transform = `rotate(${controls.getAzimuthalAngle()}rad)`; $('#v3-windfrom').style.setProperty('--turn', controls.getAzimuthalAngle() + 'rad'); renderer.render(scene, camera); if (moving) draw(); }); }
function fit() { const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); draw(); }
function start() {
  renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: true}); renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
  const c = renderer.domElement; c.tabIndex = 0; c.setAttribute('role', 'img'); stage.append(c);
  scene = new THREE.Scene(); scene.background = new THREE.Color('#EDEAE0'); camera = new THREE.PerspectiveCamera(32, 1, 1, 1e5);
  scene.add(new THREE.HemisphereLight('#ffffff', '#b8b09c', 1.7)); sun = new THREE.DirectionalLight('#fff3dc', 2.3); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); scene.add(sun, sun.target);
  controls = new OrbitControls(camera, c); controls.enableDamping = true; controls.dampingFactor = .12; controls.maxPolarAngle = Math.PI * .485; controls.addEventListener('change', draw);
  c.addEventListener('keydown', e => { const s = {ArrowLeft: [.12, 0, 1], ArrowRight: [-.12, 0, 1], ArrowUp: [0, -.08, 1], ArrowDown: [0, .08, 1], '+': [0, 0, .88], '=': [0, 0, .88], '-': [0, 0, 1.14]}[e.key]; if (!s) return; e.preventDefault(); const q = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target)); q.theta -= s[0]; q.phi = Math.max(.05, Math.min(controls.maxPolarAngle, q.phi + s[1])); q.radius = Math.max(controls.minDistance, Math.min(controls.maxDistance, q.radius * s[2])); camera.position.setFromSpherical(q).add(controls.target); draw(); });
  new ResizeObserver(fit).observe(stage);
  sunControls(); designControls(c); $('#v3-base').hidden = !HAS_SAT; $('#v3-base').onclick = e => { const b = e.target.closest('[data-base]')?.dataset.base; if (b) setBase(b); };
  $('#v3-tools').onclick = e => { const a = e.target.closest('[data-v3]')?.dataset.v3; if (a === 'home') home(); if (a === 'top') home(true); if (a === 'save') save(); };
  $('#v3-layers').onchange = e => { const k = e.target.value; SHOW[k] = e.target.checked; if (k === 'buildings') for (const w of ['wallsMesh', 'hotMesh']) if (model[w]) model[w].visible = SHOW[k] && SUN.map; if (model[k + 'Mesh']) { model[k + 'Mesh'].visible = SHOW[k]; renderer.shadowMap.needsUpdate = true; } else paintGround(); draw(); };
}
const credit = () => 'Buildings © OpenStreetMap, Google, Microsoft, by VIDA · Roads © OpenStreetMap' + (onPhoto() ? ` · Picture: ${SAT.by}` : ' · Land cover: Meta and WRI, Sentinel-2 2026, ESA');
function picture3d() { // the view with its credits written underneath
  renderer.render(scene, camera); const c = renderer.domElement, o = document.createElement('canvas'), f = Math.max(13, Math.min(26, c.width / 85)), g = o.getContext('2d');
  o.width = c.width; o.height = c.height + Math.round(f * 2); g.fillStyle = '#FBFAF6'; g.fillRect(0, 0, o.width, o.height); g.drawImage(c, 0, 0); g.fillStyle = '#46453E'; g.font = `${f}px sans-serif`; g.fillText(`BIO·X draft · ${DESIGN.list.length ? 'Blue: proposed building, a sketch · ' : ''}${SUN.on ? (SUN.look === 'heat' ? 'Heat from the sun in a year, kWh per sq m, estimate; sun path ' : SUN.map ? 'Hours of direct sun, clear day, ' : 'Sun at ' + clock(SUN.h) + ', ') + '21 ' + MON[SUN.m] + ' · ' : ''}${WIND.res ? `Wind from the ${wayOf(windData[WIND.set].dir)}, ${WIND.set.replace('after ', 'October and November ')}, simplified simulation · ` : ''}${PLANTS.on && model.plants?.P?.length ? 'Suggested plants, fully grown, not reviewed · ' : ''}${credit()}`, f, c.height + f * 1.35, o.width - f * 2); return o;
}
function save() { const a = document.createElement('a'); a.download = `BIO-X 3D ${site.lat.toFixed(4)} ${site.lon.toFixed(4)}${onPhoto() ? ' satellite' : ''}.png`; a.href = picture3d().toDataURL('image/png'); a.click(); }
function markBase() { document.querySelectorAll('#v3-base button').forEach(b => { const on = b.dataset.base === base; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); }); }
function dress() { // the list, the note and what is visible, for the ground chosen
  SHOW = SETS[base]; markBase(); model.buildingsMesh.visible = SHOW.buildings; model.treesMesh.visible = SHOW.trees; fadeTrees(); renderer.shadowMap.needsUpdate = true;
  $('#v3-layers').innerHTML = Object.entries(NAMES).map(([k, v]) => `<label><input type="checkbox" value="${k}"${SHOW[k] ? ' checked' : ''}> ${v}</label>`).join('');
  note.textContent = `${rlabel()} around the site · ground ${Math.round(G.lo)} to ${Math.round(G.hi)} m · ${onPhoto() ? 'picture may be some years old' : 'trees show tree cover, not each real tree'}${G.R > 2500 ? ' · buildings under 60 sq m left out' : ''} · ${credit()}`;
}
const wait = (on, text = 'Building the 3D model…') => { $('.v3-wait').textContent = text; box.classList.toggle('busy', on); };
async function setBase(to) {
  if (to === base || (to === 'sat' && !HAS_SAT)) return; base = to; markBase(); const key = built;
  if (to === 'sat' && photo.key !== spot()) { wait(true, 'Loading the satellite picture…'); const ok = await getPhoto(); if (key !== built || key !== wanted()) return; wait(false); if (base !== 'sat') return; if (!ok) { base = 'map'; dress(); note.textContent = 'The satellite picture could not be loaded. Check the internet connection and try again.'; return; } }
  if (key !== built || !model.group) return; dress(); paintGround(); draw();
}

async function build() {
  const key = wanted(); if (key === built || !site) return; built = key;
  wait(true); await new Promise(f => setTimeout(f, 40));
  if (!renderer) start();
  [buildings] = await Promise.all([loadBuilt(site.lon - radius / kx(site.lat), site.lat - radius / KY, site.lon + radius / kx(site.lat), site.lat + radius / KY), loadRoads().catch(() => {})]); if (key !== built) return;
  let lost = false; if (base === 'sat') { wait(true, 'Loading the satellite picture…'); lost = !await getPhoto(); if (key !== built) return; if (lost) base = 'map'; }
  let win = null; if (radius <= 2000) { win = (await sharpWindow(site.lat - radius * 1.05 / KY, site.lon - radius * 1.05 / kx(site.lat), site.lat + radius * 1.05 / KY, site.lon + radius * 1.05 / kx(site.lat)).catch(() => null)); if (key !== built) return; }
  wipe(); model.win = win; G = ground(radius); loadDesign(); $('#v3-draw').hidden = true; box.classList.remove('sketching');
  const g = model.group = new THREE.Group(); g.add(...makeGround()); g.add(model.buildingsMesh = makeBuildings()); model.foot0 = model.foot; placeDesign(); g.add(model.treesMesh = makeTrees()); g.add(makeMark()); scene.add(g);
  const R = G.R, s = sun.shadow.camera; s.left = s.bottom = -R * 1.05; s.right = s.top = R * 1.05; s.near = R * .3; s.far = R * 4; s.updateProjectionMatrix(); sun.shadow.normalBias = R * .0012; sun.shadow.bias = -.0004; drawDesign(); sunChanged(true); plantsChanged(); designPanel();
  camera.near = R / 150; camera.far = R * 14; controls.minDistance = R * .12; controls.maxDistance = R * 5.5; fit(); home();
  const {n, known} = model.count;
  $('#v3-key').innerHTML = n ? `<i style="background:#e9b98a"></i>Known height: ${known.toLocaleString('en-IN')}<br><i style="background:#e4e1d8"></i>Estimated height: ${(n - known).toLocaleString('en-IN')}` : 'No buildings mapped here.';
  renderer.domElement.setAttribute('aria-label', `3D model of ${rlabel()} around the site. Ground from ${Math.round(G.lo)} to ${Math.round(G.hi)} m above sea level, ${n} buildings. Use arrow keys to turn it, plus and minus to zoom.`);
  dress(); if (WIND.on) windChanged(); if (lost) note.textContent = 'The satellite picture could not be loaded, so the map is shown.';
  box.classList.remove('busy');
}
if (innerWidth <= 860) $('#v3-panel').open = false; // on a phone, start with the list folded
export const inside = () => ({THREE, model, G, sunAt, sunDay, sunHours, rooftops, siteCells, PLANTS, DESIGN, WIND, windAt, windSite, windGrid, camera, controls, onScreen, designSums, sketch, MODS, addModel, turnTo, resize}); // for checks
let watch = 0;
export async function show() {
  box.hidden = false; open = true; blow(); clearInterval(watch); watch = setInterval(() => { if (!open) return; if (wanted() !== built) build().catch(fail); else if (PLANTS.on && model.plants && PLANTS.picked !== Object.values(pick).join()) plantsChanged(); }, 400);
  try { await build(); fit(); } catch (e) { fail(e); }
}
function fail(e) { console.error(e); built = wanted(); box.classList.remove('busy'); note.textContent = 'The 3D view could not open here. It needs a browser with 3D graphics (WebGL) switched on.'; }
export function hide() { open = false; if (playing) stopPlay(); clearInterval(watch); box.hidden = true; }
