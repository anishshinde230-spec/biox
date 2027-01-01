'use strict';
const $ = s => document.querySelector(s);
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

const LC = {10: ['Trees', '#2c6e3f'], 95: ['Mangroves', '#1f9e84'], 30: ['Open green', '#c3d67c'], 60: ['Bare ground', '#d8c49a'], 50: ['Built-up', '#c9836f'], 80: ['Water', '#4a90cf']};
// the sharp map splits built-up land into three. Bare soil is hard to tell from paving, so the name says so
const FINE = {...LC, 51: ['Buildings', '#8c3b2e'], 52: ['Roads', '#5b5a55'], 50: ['Other paved or bare ground', '#dcc4b8']};
const SL = [[3, 'Flat, under 3°', '#e8f3e1'], [8, 'Gentle, 3 to 8°', '#c6e08c'], [15, 'Moderate, 8 to 15°', '#fdd66b'], [30, 'Steep, 15 to 30°', '#f28c38'], [91, 'Very steep, over 30°', '#b5202a']];
const AS = [['Flat', '#e6e6e6'], ['North', '#3b4cc0'], ['North-east', '#6fa8dc'], ['East', '#76c7a3'], ['South-east', '#c5d86d'], ['South', '#f4d35e'], ['South-west', '#ee964b'], ['West', '#d1495b'], ['North-west', '#8e5ea2']];
const ORI = {'Native to India': ['o1', '#1b7837'], 'Introduced': ['o2', '#d7301f'], 'Sources disagree': ['o3', '#e08a1e'], 'Not confirmed': ['o3', '#888888']};
const GROUPS = ['Plants', 'Birds', 'Insects', 'Animals'];
const ANIMAL_COLOUR = {Mammals: '#8c510a', Reptiles: '#01665e', Amphibians: '#2166ac'};
// Recorded here and widely reported as invasive in India. Draft: needs botanist review.
const INVASIVE = new Set(['Lantana camara', 'Chromolaena odorata', 'Leucaena leucocephala', 'Prosopis juliflora', 'Mesosphaerum suaveolens', 'Ageratum conyzoides', 'Ipomoea carnea', 'Sphagneticola trilobata', 'Antigonon leptopus', 'Synedrella nodiflora', 'Tridax procumbens', 'Argemone mexicana', 'Acacia auriculiformis', 'Ipomoea hederifolia', 'Gliricidia sepium', 'Spathodea campanulata', 'Passiflora foetida', 'Mimosa pudica', 'Cascabela thevetia', 'Cestrum nocturnum']);
// every threatened species of the area, most threatened first. Never shown at a place
const LEVEL = ['Critically endangered', 'Endangered', 'Vulnerable'], threatened = () => D.species.filter(s => s.x).sort((a, b) => LEVEL.indexOf(a.t) - LEVEL.indexOf(b.t));

const D = {};
let radius = 1000, site = null, tab = 'Plants', birds = {state: 'none', list: []}, req = null, found = null, showAll = false, shown = [];

const map = L.map('map', {preferCanvas: true, minZoom: 11, maxZoom: 19, zoomControl: false}).setView([19.225, 72.875], 13);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Copernicus DEM · ESA WorldCover · GBIF'}).addTo(map);
L.control.zoom({position: 'topright'}).addTo(map);
L.control.scale({imperial: false, position: 'bottomleft'}).addTo(map);
const siteLayer = L.layerGroup().addTo(map), dotLayer = L.layerGroup().addTo(map);
map.on('mousemove', e => { $('#coords').textContent = `${e.latlng.lat.toFixed(4)}°N · ${e.latlng.lng.toFixed(4)}°E`; });

const loadOnce = f => fetch('data/' + f, {cache: 'no-cache'}).then(r => { if (!r.ok) throw Error(f); return r; });
const load = f => loadOnce(f).catch(() => new Promise(ok => setTimeout(ok, 1500)).then(() => loadOnce(f))); // a weak connection gets a second try
const json = f => load(f + '.json').then(r => r.json());
const bin = (f, T) => load(f + '.bin').then(r => r.arrayBuffer()).then(b => new T(b));

// finer grids are stored compressed
const zbin = (f, T) => load(f + '.gz.bin').then(r => new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).then(b => new T(b));

/* ---------- geometry, in local metres ---------- */
const KY = 110600;
const kx = lat => 111320 * Math.cos(lat * Math.PI / 180);
const metres = (a, o, b, p) => Math.hypot((b - a) * KY, (p - o) * kx(a));
function segDist(lat, lon, line) {
  const k = kx(lat);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const x1 = (line[i - 1][0] - lon) * k, y1 = (line[i - 1][1] - lat) * KY;
    const dx = (line[i][0] - line[i - 1][0]) * k, dy = (line[i][1] - line[i - 1][1]) * KY;
    const t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy));
  }
  return best;
}
function inRing(lat, lon, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if ((r[i][1] > lat) !== (r[j][1] > lat) && lon < (r[j][0] - r[i][0]) * (lat - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  }
  return c;
}
const parts = g => g.type === 'GeometryCollection' ? g.geometries.flatMap(parts)
  : g.type.startsWith('Multi') ? g.coordinates.map(c => ({type: g.type.slice(5), coordinates: c})) : [g];
// the BMC ward a place is in, from OpenStreetMap
const placeIn = (list, lat, lon) => list.features.find(f => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).some(p => inRing(lat, lon, p[0]) && !p.slice(1).some(h => inRing(lat, lon, h))));
const wardAt = (lat, lon) => { const f = placeIn(D.wards, lat, lon); return f ? `${f.properties.ward} (${f.properties.about})` : ''; };
// people by ward, Census 2011, and the small watershed the site drains in
const peopleAt = (lat, lon) => { const q = placeIn(D.wards, lat, lon)?.properties; return q ? `${q.people.toLocaleString('en-IN')} in the ward · about ${q.density.toLocaleString('en-IN')} per sq km` : ''; };
const microAt = (lat, lon) => { const q = placeIn(D.micro, lat, lon)?.properties; return q ? `${esc(q.code)}, ${q.km2} sq km` : 'None mapped'; };
// nearest listed BMC garden, and how many are in the circle
function parksNear(lat, lon) {
  let best = null, d = Infinity, n = 0;
  for (const p of D.parks) { if (metres(lat, lon, p[1], p[2]) <= radius) n++; const e = plot ? (inRing(p[1], p[2], plot.ring) ? 0 : segDist(p[1], p[2], plot.ring)) : metres(lat, lon, p[1], p[2]); if (e < d) { d = e; best = p; } }
  return {p: best, d, n};
}
const PARKC = '#3f8f2e', MIYA = '#0f5a4a', PEOPLE = [[10000, '#efe6f5', 'Under 10,000'], [20000, '#cdb5e0', '10,000 to 20,000'], [40000, '#a583c4', '20,000 to 40,000'], [60000, '#7a5299', '40,000 to 60,000'], [Infinity, '#4f2a6b', '60,000 or more']], peopleColour = f => PEOPLE.find(q => f.properties.density < q[0])[1];
function dist(lat, lon, g) {
  let best = Infinity;
  for (const p of parts(g)) {
    if (p.type === 'LineString') best = Math.min(best, segDist(lat, lon, p.coordinates));
    else if (p.type === 'Polygon') {
      if (p.coordinates.reduce((c, r) => inRing(lat, lon, r) ? !c : c, false)) return 0;
      for (const r of p.coordinates) best = Math.min(best, segDist(lat, lon, r));
    }
  }
  return best;
}
const nearest = (lat, lon, fs) => fs.reduce((b, f) => { const d = dist(lat, lon, f.geometry); return d < b.d ? {d, p: f.properties} : b; }, {d: Infinity, p: null});
const far = d => !isFinite(d) ? 'none mapped' : d < 1 ? (plot ? 'in or touching the plot' : 'here') : d < 995 ? `${Math.max(10, Math.round(d / 10) * 10)} m away` : `${(d / 1000).toFixed(1)} km away`;

/* ---------- grids ---------- */
function cell(lat, lon, m = D.meta) {
  const c = Math.floor((lon - m.x0) / (m.x1 - m.x0) * m.w), r = Math.floor((m.y1 - lat) / (m.y1 - m.y0) * m.h);
  return c < 0 || r < 0 || c >= m.w || r >= m.h ? -1 : r * m.w + c;
}
const coverAt = (lat, lon) => D.lc10[cell(lat, lon, D.fine)];
/* ---------- sharp land cover, squares of about 1.8 m, read only where it is needed ---------- */
const packs = {}, sharp = new Map();
const getPack = n => packs[n] ??= load(`cover_${String(n).padStart(2, '0')}.bin`).then(r => r.arrayBuffer()).catch(e => { delete packs[n]; throw e; });
async function getSharp(t) {
  if (sharp.has(t)) { const v = sharp.get(t); if (v instanceof Uint8Array) { sharp.delete(t); sharp.set(t, v); } return v; }
  const e = D.cover.tiles[t], job = typeof e === 'number' ? Promise.resolve(new Uint8Array(D.cover.t ** 2).fill(e))
    : getPack(e[0]).then(b => new Response(new Blob([b.slice(e[1], e[1] + e[2])]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()).then(b => new Uint8Array(b));
  sharp.set(t, job);
  try { const v = await job; sharp.set(t, v); for (const [k, q] of sharp) { if (sharp.size <= 90) break; if (q instanceof Uint8Array && k !== t) sharp.delete(k); } return v; } catch (err) { sharp.delete(t); throw err; }
}
// one block of the sharp map around a place: {m: where it lies, a: codes}
async function sharpWindow(y0, x0, y1, x1) {
  const m = D.cover, T = m.t, c0 = Math.max(0, Math.floor((x0 - m.x0) / m.dx)), c1 = Math.min(m.w - 1, Math.floor((x1 - m.x0) / m.dx)), r0 = Math.max(0, Math.floor((m.y1 - y1) / m.dy)), r1 = Math.min(m.h - 1, Math.floor((m.y1 - y0) / m.dy));
  const w = c1 - c0 + 1, h = r1 - r0 + 1, a = new Uint8Array(w * h), jobs = [];
  for (let ty = r0 / T | 0; ty <= r1 / T; ty++) for (let tx = c0 / T | 0; tx <= c1 / T; tx++) jobs.push(getSharp(ty * (m.w / T) + tx).then(q => {
    const a0 = Math.max(c0, tx * T), a1 = Math.min(c1, tx * T + T - 1);
    for (let y = Math.max(r0, ty * T); y <= Math.min(r1, ty * T + T - 1); y++) a.set(q.subarray((y - ty * T) * T + a0 - tx * T, (y - ty * T) * T + a1 - tx * T + 1), (y - r0) * w + a0 - c0);
  }));
  await Promise.all(jobs);
  return {a, m: {x0: m.x0 + c0 * m.dx, x1: m.x0 + (c1 + 1) * m.dx, y1: m.y1 - r0 * m.dy, y0: m.y1 - (r1 + 1) * m.dy, w, h}};
}
const inWindow = (q, lat, lon) => { const i = q ? cell(lat, lon, q.m) : -1; return i < 0 ? 0 : q.a[i]; };
// building outlines sorted into small boxes, for drawing only those in view
const boxes = new Map(), boxed = new Map();
const getBoxes = (x0, y0, x1, y1) => loadBuilt(x0, y0, x1, y1).then(fs => {
  for (const [b, bx, by] of fs) { if (boxed.has(b)) continue; boxed.set(b, 1);
    for (let i = 0; i < b.length; i += 2 + b[i + 1] * 2) { const k = Math.floor((bx + b[i + 2] * 5e-6 - 72.76) / .003) + ':' + Math.floor((by + b[i + 3] * 5e-6 - 18.86) / .003), q = boxes.get(k); if (q) q.push([b, bx, by, i]); else boxes.set(k, [[b, bx, by, i]]); } }
  return boxes;
});
const rgb = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
const CoverLayer = L.GridLayer.extend({createTile(at, done) {
  const cv = document.createElement('canvas'), S = cv.width = cv.height = 256, x = cv.getContext('2d'), z = at.z, n = 256 * 2 ** z;
  const lonOf = px => (at.x * 256 + px) / n * 360 - 180, latOf = py => Math.atan(Math.sinh(Math.PI * (1 - 2 * (at.y * 256 + py) / n))) * 180 / Math.PI;
  const paint = (a, m, table) => { // the nearest four squares vote, so edges stay smooth when zoomed in
    const im = x.createImageData(S, S), col = Object.fromEntries(Object.entries(table).map(([k, v]) => [k, rgb(v[1])])), cx = [], big = (lonOf(1) - lonOf(0)) * 1.6 < (m.x1 - m.x0) / m.w;
    for (let i = 0; i < S; i++) cx.push((lonOf(i + .5) - m.x0) / (m.x1 - m.x0) * m.w);
    for (let j = 0; j < S; j++) { const ry = (m.y1 - latOf(j + .5)) / (m.y1 - m.y0) * m.h; if (ry < 0 || ry >= m.h) continue;
      for (let i = 0; i < S; i++) { const c = cx[i]; if (c < 0 || c >= m.w) continue; let v = a[(ry | 0) * m.w + (c | 0)];
        if (big) { const u = c - .5, t = ry - .5, c0 = Math.max(0, Math.floor(u)), r0 = Math.max(0, Math.floor(t)), c1 = Math.min(m.w - 1, c0 + 1), r1 = Math.min(m.h - 1, r0 + 1), fu = u - c0, ft = t - r0, q = [[a[r0 * m.w + c0], (1 - fu) * (1 - ft)], [a[r0 * m.w + c1], fu * (1 - ft)], [a[r1 * m.w + c0], (1 - fu) * ft], [a[r1 * m.w + c1], fu * ft]]; let best = -1; for (const [k] of q) { let w = 0; for (const [l, y] of q) if (l === k) w += y; if (w > best + 1e-9) { best = w; v = k; } } }
        const k = col[v]; if (k) { const o = (j * S + i) * 4; im.data[o] = k[0]; im.data[o + 1] = k[1]; im.data[o + 2] = k[2]; im.data[o + 3] = 255; } } }
    x.putImageData(im, 0, 0);
  };
  if (z < 15) { paint(D.lc10, D.fine, LC); setTimeout(() => done(null, cv)); return cv; }
  const y0 = latOf(S), y1 = latOf(0), x0 = lonOf(0), x1 = lonOf(S), e = 2e-5, m = D.cover;
  if (x1 < m.x0 || x0 > m.x0 + m.w * m.dx || y0 > m.y1 || y1 < m.y1 - m.h * m.dy) { setTimeout(() => done(null, cv)); return cv; }
  Promise.all([sharpWindow(y0 - e, x0 - e, y1 + e, x1 + e), z > 15 ? getBoxes(x0, y0, x1, y1).catch(() => null) : null]).then(([w, g]) => {
    paint(w.a, w.m, g ? {...FINE, 51: FINE[50]} : FINE);
    if (g) { // true building outlines
      const px = lon => (lon + 180) / 360 * n - at.x * 256, py = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n - at.y * 256;
      x.fillStyle = FINE[51][1]; x.strokeStyle = '#fbfaf6'; x.lineWidth = z > 16 ? 1 : .4; x.beginPath();
      for (const [b, bx, by, o] of boxesIn(g, x0, y0, x1, y1)) { for (let k = 0; k < b[o + 1]; k++) x[k ? 'lineTo' : 'moveTo'](px(bx + b[o + 2 + k * 2] * 5e-6), py(by + b[o + 3 + k * 2] * 5e-6)); x.closePath(); }
      x.fill(); x.stroke();
    }
    done(null, cv);
  }).catch(err => { paint(D.lc10, D.fine, LC); done(null, cv); });
  return cv;
}});
function coverShares(lat, lon, rad, grid = D.lc10) {
  const m = D.fine, dx = (m.x1 - m.x0) / m.w, dy = (m.y1 - m.y0) / m.h, n = new Array(256).fill(0), kx1 = kx(lat); let t = 0;
  const r0 = Math.max(0, Math.floor((m.y1 - lat - rad / KY) / dy)), r1 = Math.min(m.h - 1, Math.floor((m.y1 - lat + rad / KY) / dy));
  for (let r = r0; r <= r1; r++) {
    const y = (m.y1 - (r + .5) * dy - lat) * KY; if (Math.abs(y) > rad) continue;
    const half = Math.sqrt(rad * rad - y * y) / kx1, c0 = Math.max(0, Math.ceil((lon - half - m.x0) / dx - .5)), c1 = Math.min(m.w - 1, Math.floor((lon + half - m.x0) / dx - .5));
    for (let c = c0; c <= c1; c++) { n[grid[r * m.w + c]]++; t++; }
  }
  return n.map((v, k) => [k, v / t]).filter(x => x[1] && (grid !== D.lc10 || LC[x[0]])).sort((a, b) => b[1] - a[1]);
}
function area(lat, lon, rad) {
  const m = D.meta, dx = (m.x1 - m.x0) / m.w, dy = (m.y1 - m.y0) / m.h, sl = SL.map(() => 0);
  let land = 0, lo = Infinity, hi = -Infinity;
  const c0 = Math.max(0, Math.floor((lon - rad / kx(lat) - m.x0) / dx)), c1 = Math.min(m.w - 1, Math.floor((lon + rad / kx(lat) - m.x0) / dx));
  const r0 = Math.max(0, Math.floor((m.y1 - lat - rad / KY) / dy)), r1 = Math.min(m.h - 1, Math.floor((m.y1 - lat + rad / KY) / dy));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    if (metres(lat, lon, m.y1 - (r + .5) * dy, m.x0 + (c + .5) * dx) > rad) continue;
    const i = r * m.w + c, k = D.landcover[i];
    lo = Math.min(lo, D.height[i]); hi = Math.max(hi, D.height[i]);
    if (k !== 80) { land++; sl[SL.findIndex(s => D.slope[i] < s[0])]++; }
  }
  return {lc: coverShares(lat, lon, rad), sl: sl.map(v => land ? v / land : 0), lo, hi};
}
function picture(colour, opacity, m = D.meta) {
  const cv = document.createElement('canvas');
  cv.width = m.w; cv.height = m.h;
  const x = cv.getContext('2d'), im = x.createImageData(m.w, m.h);
  for (let i = 0; i < m.w * m.h; i++) {
    const c = colour(i);
    if (c) { const v = parseInt(c.slice(1), 16); im.data[i * 4] = v >> 16; im.data[i * 4 + 1] = v >> 8 & 255; im.data[i * 4 + 2] = v & 255; im.data[i * 4 + 3] = 255; }
  }
  x.putImageData(im, 0, 0);
  return L.imageOverlay(cv.toDataURL(), [[m.y0, m.x0], [m.y1, m.x1]], {opacity});
}

/* ---------- satellite picture ---------- */
// the shared copy leaves it out until the picture's owner allows public use (see tools/share)
const HAS_SAT = document.documentElement.dataset.satellite !== 'off';
const SAT = {url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', by: 'Esri, Vantor, Earthstar Geographics, and the GIS User Community', z: 19};
let satTiles = [], satClose = [], satInfo = '', satFor = '';
// half the width of the close-up, in metres: the whole plot with some surroundings
const closeHalf = () => Math.min(radius * .7, plot ? Math.max(90, 1.5 * Math.max(...plot.pts.map(q => metres(site.lat, site.lon, q[0], q[1])))) : 150);
async function tilesFor(half, px) {
  const z = Math.max(12, Math.min(SAT.z, Math.round(Math.log2(156543 * Math.cos(site.lat * Math.PI / 180) * px / (2 * half))))), n = 2 ** z, tx = lon => (lon + 180) / 360 * n, ty = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n, lonOf = x => x / n * 360 - 180, latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI, dx = half / kx(site.lat), dy = half / KY, jobs = [];
  for (let y = Math.floor(ty(site.lat + dy)); y <= ty(site.lat - dy); y++) for (let x = Math.floor(tx(site.lon - dx)); x <= tx(site.lon + dx); x++) jobs.push(new Promise(ok => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => ok({im, x0: lonOf(x), x1: lonOf(x + 1), y1: latOf(y), y0: latOf(y + 1)}); im.onerror = () => ok(null); im.src = SAT.url.replace('{z}', z).replace('{y}', y).replace('{x}', x); }));
  const got = await Promise.race([Promise.all(jobs), new Promise(ok => setTimeout(() => ok([]), 25000))]);
  return got.length && got.every(Boolean) ? got : [];
}
// when the picture at the site was taken, and how fine it is
async function satDate() {
  try {
    const q = new URLSearchParams({geometry: site.lon + ',' + site.lat, geometryType: 'esriGeometryPoint', sr: 4326, layers: 'all:0', tolerance: 1, mapExtent: [site.lon - .01, site.lat - .01, site.lon + .01, site.lat + .01].join(), imageDisplay: '800,800,96', returnGeometry: false, f: 'json'});
    const a = (await fetch('https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/identify?' + q, {signal: AbortSignal.timeout(8000)}).then(r => r.json())).results[0].attributes, d = String(a['DATE (YYYYMMDD)']);
    return /^\d{8}$/.test(d) ? `Taken in ${MON[+d.slice(4, 6) - 1]} ${d.slice(0, 4)}, about ${+a['RESOLUTION (M)']} m per dot.` : '';
  } catch (e) { return ''; }
}
// the pictures behind the report maps
async function loadSatellite() {
  if (!HAS_SAT) return;
  const at = () => [site.lat, site.lon, radius, closeHalf()].join(), key = at(); if (satFor === key) return;
  const [a, b, t] = await Promise.all([tilesFor(radius * 1.08, 1400), tilesFor(closeHalf(), 1800), satDate()]);
  if (key !== at()) return;
  satTiles = a; satClose = b; satInfo = t; satFor = a.length && b.length ? key : '';
}

/* ---------- map layers ---------- */
const hex = v => '#' + v.toString(16).padStart(2, '0').repeat(3);
const isEsz = f => f.properties.category === 'Eco-sensitive zone';
const WATER = {mangrove: '#1f9e74', wetland: '#7cc9b0', water: '#3f86cf'};
/* ---------- road network and watershed names ---------- */
const NET = [null, ['Highway', '#A5321C'], ['Main road', '#46453E'], ['Street', '#8a8272'], ['Service lane', '#b3ab9a']];
let netLoad = null;
// every road and street, read only when it is needed. D.net[class] = lines of [longitude, latitude]
// stored in two halves, north and south of 19.10
const HALVES = [['', 19.1], ['_s', 18.86]];
const loadRoads = () => netLoad ??= Promise.all(HALVES.map(h => zbin('roadnet' + h[0], Uint16Array))).then(two => {
  const n = [[], [], [], [], []];
  two.forEach((b, k) => { for (let i = 0; i < b.length;) { const c = b[i], m = b[i + 1], l = []; i += 2; for (let j = 0; j < m; j++, i += 2) l.push([72.76 + b[i] * 5e-6, HALVES[k][1] + b[i + 1] * 5e-6]); n[c].push(l); } });
  D.net = n;
}).catch(e => { netLoad = null; throw e; });
const netGeo = () => D.net ? {features: [1, 2, 3, 4].flatMap(c => D.net[c].map(l => ({type: 'Feature', properties: {class: NET[c][0]}, geometry: {type: 'LineString', coordinates: l}})))} : D.roads;
function roadLayer() {
  const g = L.layerGroup(), kids = [];
  const size = () => { const z = map.getZoom(), k = Math.max(.5, (z - 9) / 5); kids.forEach(([c, l]) => { const see = c < 3 || z >= (c === 3 ? 13 : 15); if (see) { if (!g.hasLayer(l)) g.addLayer(l); l.setStyle({weight: [0, 4.5, 2.6, 1.3, .9][c] * k}); } else g.removeLayer(l); }); };
  loadRoads().then(() => { for (const c of [4, 3, 2, 1]) kids.push([c, L.polyline(D.net[c].map(l => l.map(q => [q[1], q[0]])), {color: NET[c][1], interactive: false, smoothFactor: 1.5})]); size(); g.on('add', size); map.on('zoomend', () => map.hasLayer(g) && size()); })
    .catch(() => { $('#msg').textContent = 'The road network could not be loaded. Switch it off and on to try again.'; delete live['Road network']; });
  return g;
}
// the roomiest place for a name inside an area, within the part of the map in view
function roomIn(g, v) {
  const r = parts(g).flatMap(p => p.coordinates[0]), w = Math.max(v.w, Math.min(...r.map(q => q[0]))), e = Math.min(v.e, Math.max(...r.map(q => q[0]))), s = Math.max(v.s, Math.min(...r.map(q => q[1]))), n = Math.min(v.n, Math.max(...r.map(q => q[1])));
  let best = null; if (w >= e || s >= n) return null;
  for (let i = 1; i < 16; i++) for (let j = 1; j < 16; j++) { const lat = s + (n - s) * i / 16, lon = w + (e - w) * j / 16, k = kx(lat); if (!inRing(lat, lon, r)) continue; const d = Math.min(segDist(lat, lon, r), (lon - v.w) * k, (v.e - lon) * k, (lat - v.s) * KY, (v.n - lat) * KY); if (!best || d > best.d) best = {lat, lon, d}; }
  return best;
}
const mainRivers = () => D.rivers.features.filter(f => D.watersheds.features.some(w => w.properties.name === f.properties.name));
function watershedLayer() {
  const names = L.layerGroup(), g = L.layerGroup([L.geoJSON(D.watersheds, {interactive: false, style: {color: '#6a0dad', weight: 2.5, fillColor: '#6a0dad', fillOpacity: .05}}), L.geoJSON({type: 'FeatureCollection', features: mainRivers()}, {interactive: false, style: {color: '#0b5cad', weight: 3.5}}), names]);
  const place = () => { if (!map.hasLayer(g)) return; names.clearLayers(); const b = map.getBounds(), v = {w: b.getWest(), e: b.getEast(), s: b.getSouth(), n: b.getNorth()}; for (const f of D.watersheds.features) { const p = roomIn(f.geometry, v); if (p) names.addLayer(L.tooltip({permanent: true, direction: 'center', className: 'ws-name', interactive: false}).setLatLng([p.lat, p.lon]).setContent(`<b>${esc(f.properties.name)}</b>${map.getZoom() < 13 ? '' : `<br>watershed, ${Math.round(f.properties.km2)} sq km`}`)); } };
  g.on('add', () => setTimeout(place)); map.on('moveend', place); return g;
}
function satLayer() {
  const l = L.tileLayer(SAT.url, {maxNativeZoom: SAT.z, maxZoom: 19, zIndex: 2, attribution: 'Satellite: ' + esc(SAT.by)}), words = 'Satellite pictures are not loading. This network may block server.arcgisonline.com, or the internet is weak.'; let got = 0, lost = 0;
  const say = t => { if (t || $('#msg').textContent === words) $('#msg').textContent = t; };
  return l.on('loading', () => { got = lost = 0; }).on('tileload', () => { if (!got++) say(''); }).on('tileerror', () => { if (++lost > 3 && !got) say(words); }).on('remove', () => say(''));
}
/* ---------- figure-ground: buildings black, everything else white ---------- */
const FIGKEY = [['#111111', 'Mapped building'], ['#ffffff', 'Open ground, roads, water, or a building missing from the map']];
function* boxesIn(g, x0, y0, x1, y1) { for (let i = Math.floor((x0 - 72.76) / .003) - 1; i <= Math.floor((x1 - 72.76) / .003) + 1; i++) for (let j = Math.floor((y0 - 18.86) / .003) - 1; j <= Math.floor((y1 - 18.86) / .003) + 1; j++) yield* g.get(i + ':' + j) || []; }
const FigureLayer = L.GridLayer.extend({createTile(at, done) {
  const cv = document.createElement('canvas'), r = Math.min(2, window.devicePixelRatio || 1), S = 256, x = cv.getContext('2d'), n = S * 2 ** at.z; cv.width = cv.height = S * r; x.scale(r, r); x.fillStyle = '#fff'; x.fillRect(0, 0, S, S);
  const lonOf = px => (at.x * S + px) / n * 360 - 180, latOf = py => Math.atan(Math.sinh(Math.PI * (1 - 2 * (at.y * S + py) / n))) * 180 / Math.PI, px = lon => (lon + 180) / 360 * n - at.x * S, py = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n - at.y * S;
  const x0 = lonOf(0), x1 = lonOf(S), y0 = latOf(S), y1 = latOf(0);
  (at.z < 14 ? farBuilt().then(im => { // seen from far: a small picture made from the same outlines
    const u = v => (v - 72.76) / .24 * im.width, v = q => (19.34 - q) / .48 * im.height; x.drawImage(im, u(x0), v(y1), u(x1) - u(x0), v(y0) - v(y1), 0, 0, S, S);
  }) : getBoxes(x0, y0, x1, y1).then(g => {
    x.fillStyle = '#111';
    for (const [b, bx, by, o] of boxesIn(g, x0, y0, x1, y1)) { x.beginPath(); for (let k = 0; k < b[o + 1]; k++) x[k ? 'lineTo' : 'moveTo'](px(bx + b[o + 2 + k * 2] * 5e-6), py(by + b[o + 3 + k * 2] * 5e-6)); x.fill(); }
  })).then(() => {
    done(null, cv);
  }).catch(e => { $('#msg').textContent = 'The building outlines could not be loaded. Switch the layer off and on to try again.'; delete live['Figure-ground']; done(e, cv); });
  return cv;
}});
// building outlines around the site, for the report map and its map file
function builtNear() {
  const h = VIEW(), a = h / kx(site.lat), b = h / KY, out = [];
  for (const [q, bx, by, o] of boxesIn(boxes, site.lon - a, site.lat - b, site.lon + a, site.lat + b)) { const r = []; for (let k = 0; k < q[o + 1]; k++) r.push([+(bx + q[o + 2 + k * 2] * 5e-6).toFixed(6), +(by + q[o + 3 + k * 2] * 5e-6).toFixed(6)]); out.push({type: 'Feature', properties: {height_m: q[o] ? q[o] / 10 : null}, geometry: {type: 'Polygon', coordinates: ringsOf(r).map(l => [...l, l[0]])}}); }
  return {features: out};
}
const LAYERS = [
  ['Background', 'Satellite view', '#4d6b57', satLayer, () => [['#4d6b57', 'About 0.5 m detail, dates vary']]],
  ['Terrain', 'Slope', '#b5202a', () => picture(i => D.landcover[i] === 80 ? null : SL.find(s => D.slope[i] < s[0])[2], .65), () => SL.map(s => [s[2], s[1]])],
  ['Terrain', 'Aspect', '#8e5ea2', () => picture(i => D.aspect[i] > 8 ? null : AS[D.aspect[i]][1], .65), () => AS.map(a => [a[1], a[0]])],
  ['Terrain', 'Hill shading', '#8a8a8a', () => picture(i => hex(D.hillshade[i]), .5)],
  ['Water', 'River watersheds', '#6a0dad', watershedLayer, () => [['#6a0dad', 'Watershed edge'], ['#0b5cad', 'Its main river, where mapped']]],
  ['Water', 'Micro-watersheds', '#a0459b', () => L.geoJSON(D.micro, {interactive: false, style: {color: '#a0459b', weight: 2, dashArray: '5 4', fillOpacity: .03}, onEachFeature: (f, l) => l.bindTooltip(f.properties.code, {permanent: true, direction: 'center', className: 'tiny-name near-only'})}), () => [['#a0459b', 'Micro-watershed edge. Zoom in for its code']]],
  ['Water', 'Streams, calculated', '#0b5cad', () => L.geoJSON(D.streams, {interactive: false, style: f => ({color: '#0b5cad', weight: f.properties.km2 > 10 ? 4 : f.properties.km2 > 2 ? 2.5 : 1.2})})],
  ['Water', 'Mangroves and wetlands', '#1f9e74', () => L.geoJSON(D.water, {interactive: false, style: f => ({stroke: false, fillOpacity: .65, fillColor: WATER[f.properties.kind]})}), () => [[WATER.mangrove, 'Mangroves'], [WATER.wetland, 'Other wetlands'], [WATER.water, 'Water']]],
  ['Ecology', 'Land cover', '#2f7d3b', () => new CoverLayer({opacity: .88, maxZoom: 19, zIndex: 3, attribution: 'Land cover: Meta and WRI, Sentinel-2 2026, ESA'}), () => [10, 95, 30, 60, 50, 80].map(k => [LC[k][1], LC[k][0]]).concat([51, 52, 50].map(k => [FINE[k][1], (k === 51 ? 'Zoomed in: ' : '') + FINE[k][0].toLowerCase()]), [['transparent', 'Right at about 3 of 4 places tested. Bare soil may show as paved']])],
  ['Ecology', 'Green corridors', '#c2410c', () => L.layerGroup([picture(patchColour, .6), L.geoJSON(D.links, {interactive: false, style: {color: '#fff', weight: 6, opacity: .8}}), L.geoJSON(D.links, {interactive: false, style: f => ({color: f.properties.main ? LINKS.main : LINKS.other, weight: f.properties.main ? 4 : 3})})]), () => [[PATCH.big, 'Green patch, 5 hectares or more'], [PATCH.small, 'Small green patch'], [LINKS.main, 'Main link, draft'], [LINKS.other, 'Other link, draft']]],
  ['Ecology', 'Forest reserves*', '#1e6b36', () => L.geoJSON(D.reserves, {interactive: false, style: f => ({color: isEsz(f) ? '#c77d0a' : '#1e6b36', weight: 2, dashArray: isEsz(f) ? '6 5' : null, fillOpacity: isEsz(f) ? .05 : .2})}), () => [['#1e6b36', 'National park or sanctuary'], ['#c77d0a', 'Eco-sensitive zone'], ['transparent', '* not official boundaries']]],
  ['City', 'Figure-ground', '#111111', () => new FigureLayer({maxZoom: 19, zIndex: 4, attribution: 'Buildings © OpenStreetMap, Google, Microsoft, by VIDA'}), () => FIGKEY],
  ['City', 'BMC wards', '#7a5bb0', () => L.geoJSON(D.wards, {interactive: false, style: {color: '#7a5bb0', weight: 2, fillOpacity: .03}, onEachFeature: (f, l) => l.bindTooltip(f.properties.ward, {permanent: true, direction: 'center', className: 'river-name'})}), () => [['#7a5bb0', 'Ward edge, not official']]],
  ['City', 'Parks and gardens', PARKC, () => L.layerGroup(D.parks.map(p => L.circleMarker([p[1], p[2]], {radius: 5, weight: 3, color: p[3] ? MIYA : PARKC, fillColor: p[3] ? '#9fe0c8' : '#fff', fillOpacity: 1}).bindTooltip(`<b>${esc(p[0])}</b><br>${p[3] ? 'Miyawaki garden' : 'Park or garden'} · ward ${esc(p[4])}`))), () => [[PARKC, 'Ring: BMC park, garden or playground'], [MIYA, 'Dark ring: Miyawaki garden'], ['transparent', 'Points only, positions not checked']]],
  ['City', 'Population, 2011', '#7a5299', () => L.geoJSON(D.wards, {interactive: false, style: f => ({color: '#fff', weight: 1.5, fillColor: peopleColour(f), fillOpacity: .62}), onEachFeature: (f, l) => l.bindTooltip(`${f.properties.ward}<br>${Math.round(f.properties.density / 1000)}k`, {permanent: true, direction: 'center', className: 'tiny-name'})}), () => [...PEOPLE.map(q => [q[1], q[2]]), ['transparent', 'People per sq km, Census 2011. 58k means 58,000']]],
  ['City', 'Road network', '#46453E', roadLayer, () => [...NET.slice(1, 3).map(q => [q[1], q[0]]), [NET[3][1], 'Street, when zoomed in'], [NET[4][1], 'Service lane, zoomed in more']]],
  ['City', 'DP 2034 sheet', '#e69800', () => new DpSheet(), () => DPKEY],
];
if (DP.off) LAYERS.splice(LAYERS.findIndex(q => q[1] === 'DP 2034 sheet'), 1);
if (!HAS_SAT) LAYERS.splice(LAYERS.findIndex(q => q[1] === 'Satellite view'), 1);
const farView = () => map.getContainer().classList.toggle('far-view', map.getZoom() < 13); map.on('zoomend', farView); farView(); // some labels show only when zoomed in
const live = {};
const isOn = n => live[n] && map.hasLayer(live[n]);
function hud() {
  const on = LAYERS.filter(l => isOn(l[1])).length;
  $('#hud').textContent = `Mumbai pilot · ${on} layer${on === 1 ? '' : 's'} on${site ? ' · ' + rlabel() + ' radius' : ' · click a site'}`;
}
function toggle(n, btn) {
  const l = LAYERS.find(x => x[1] === n), on = !isOn(n);
  if (on) (live[n] ??= l[3]()).addTo(map); else live[n].remove();
  btn.setAttribute('aria-pressed', on);
  $('#legend').innerHTML = LAYERS.filter(x => x[4] && isOn(x[1]))
    .map(x => `<div class="key"><b>${esc(x[1])}</b>${x[4]().map(k => `<div><span class="sw" style="background:${k[0]}"></span>${esc(k[1])}</div>`).join('')}${x[1] === 'DP 2034 sheet' ? `<label class="fade">DP strength <input type="range" id="dp-fade" min="10" max="100" value="${Math.round(dpFade * 100)}" aria-label="How solid the DP sheet is"></label>` : ''}</div>`).join('');
  if ($('#dp-fade')) $('#dp-fade').oninput = e => { dpFade = e.target.value / 100; live['DP 2034 sheet']?.setOpacity(dpFade); };
  hud();
}
function layerPanel() {
  const g = [...new Set(LAYERS.map(l => l[0]))];
  $('#layerlist').innerHTML = g.map(t => `<div class="group"><div class="group-title">${t}</div>${LAYERS.filter(l => l[0] === t).map(l =>
    `<button class="layer-row" aria-pressed="false" data-layer="${esc(l[1])}"><span class="layer-swatch" style="background:${l[2]}"></span><span class="layer-name">${esc(l[1])}</span><span class="toggle-box"></span></button>`).join('')}</div>`).join('');
  $('#layerlist').querySelectorAll('.layer-row').forEach(b => b.onclick = () => toggle(b.dataset.layer, b));
}

/* ---------- folded sections of the site panel ---------- */
const openFolds = new Set(); // stay open while the user moves between sites
const folded = (id, title, sum, body) => `<details class="fold" data-fold="${id}"${openFolds.has(id) ? ' open' : ''}><summary><h2>${title}</h2><span class="soft">${sum}</span></summary><div>${body}</div></details>`;
const moreOf = (l, f, n) => (l.length ? f(l.slice(0, n)) : '') + (l.length > n ? `<details class="more-of"><summary>Show ${l.length - n} more</summary>${f(l.slice(n))}</details>` : '');
document.addEventListener('toggle', e => { const k = e.target.dataset?.fold; if (k && e.target.isConnected) openFolds[e.target.open ? 'add' : 'delete'](k); }, true);

/* ---------- rain and flooding ---------- */
// India Meteorological Department averages, 1991 to 2020, as listed on Wikipedia. Colaba agrees within 2% with the Japan Meteorological Agency's table
const STATIONS = [
  {n: 'Santacruz', lat: 19.1, lon: 72.85, days: 79, mm: [0.2, 0.2, 0.1, 0.1, 7.3, 526.3, 919.9, 560.8, 383.5, 91.3, 11.0, 1.6]},
  {n: 'Colaba', lat: 18.9, lon: 72.82, days: 76, mm: [0.6, 0.4, 0.7, 0.2, 15.9, 506.0, 768.5, 471.9, 355.6, 81.7, 8.5, 3.4]},
];
let station, RAIN, RAINDAYS, rainYear, rainWet, rainDry;
// use the weather station nearest to the site
function setRain() {
  const far = q => site ? metres(site.lat, site.lon, q.lat, q.lon) : 0;
  station = STATIONS.reduce((a, b) => far(b) < far(a) ? b : a); RAIN = station.mm; RAINDAYS = station.days;
  const sum = f => RAIN.reduce((t, v, i) => t + (f(i) ? v : 0), 0);
  rainYear = Math.round(sum(() => true)); rainWet = Math.round(sum(i => i > 4 && i < 9) / rainYear * 100); rainDry = Math.round(sum(i => i > 9 || i < 5));
}
/* ---------- where the rain goes: roofs, paving and open ground in the plot ---------- */
// share of the rain that runs off, lowest and highest published figure.
// Roofs, concrete and soil: Rainwater Harvesting Trainers' Manual (KUIDFC, Karnataka). Trees, planted and bare ground: Raghunath (1995)
const SURFACE = {
  roof: ['Roofs on the map', '#8a5a44', .8, .9], paved: ['Roads, paving and some bare ground', '#8d877b', .6, .8], tree: ['Trees', '#2f7d3b', .1, .2],
  green: ['Grass and other open ground', '#b9c95e', .1, .6], bare: ['Bare ground', '#c9b48a', .2, .8], wet: ['Water and mangroves', '#3f86cf', 0, 0],
};
const ROADW = [0, 18, 12, 6.4, 4], builtFiles = {}; // rough road widths in metres, and building outlines
// outlines come in squares of 0.08 degrees; each building sits in the square of its south-west corner
const BUILT = '0_0 0_1 0_2 0_3 0_4 0_5 1_0 1_1 1_2 1_3 1_4 1_5 2_1 2_2 2_3 2_4 2_5'.split(' ');
const loadBuilt = (x0, y0, x1, y1) => Promise.all(BUILT.map(k => [k, ...k.split('_').map((v, i) => +((i ? 18.86 : 72.76) + v * .08).toFixed(2))]).filter(([, a, b]) => a <= x1 + .004 && a + .086 >= x0 && b <= y1 + .004 && b + .086 >= y0)
  .map(async ([k, a, b]) => [await (builtFiles[k] ??= zbin('built/' + k, Uint8Array).then(unpacked).catch(e => { delete builtFiles[k]; throw e; })), a, b]));
// undo the packing: low bytes then high bytes, each point as a step from the one before (see data/scripts/built_read.py)
function unpacked(u) {
  const n = u.length / 2, a = new Uint16Array(n); for (let i = 0; i < n; i++) a[i] = u[i] | u[n + i] << 8;
  for (let i = 0, x = 0, y = 0; i < n;) { const e = i + 2 + a[i + 1] * 2, s = i + 2; a[s] += x; a[s + 1] += y; for (let j = s + 2; j < e; j++) a[j] += a[j - 2]; x = a[s]; y = a[s + 1]; i = e; }
  return a;
}
const farBuilt = () => builtFiles.far ??= load('built/overview.png').then(r => r.blob()).then(createImageBitmap).catch(e => { delete builtFiles.far; throw e; });
// a courtyard is joined to the outer edge by a double line; take the two rings apart again
function ringsOf(r) {
  const same = (a, b) => a[0] === b[0] && a[1] === b[1], holes = [];
  for (let go = true; go;) { go = false; for (let i = 0; i < r.length && !go; i++) for (let j = i + 4; j < r.length; j++) if (same(r[i], r[j]) && same(r[i + 1], r[j - 1])) { holes.push(r.slice(i + 1, j - 1)); r = [...r.slice(0, i), ...r.slice(j)]; go = true; break; } }
  return [r, ...holes];
}
async function plotWater() {
  const q = plot; if (!q || q.water) return;
  const xs = q.pts.map(a => a[1]), ys = q.pts.map(a => a[0]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = kx(y0), pad = 12;
  const files = await Promise.all([loadBuilt(x0, y0, x1, y1), loadRoads()]).then(q => q[0]);
  const w = (x1 - x0) * k, h = (y1 - y0) * KY, s = Math.max(.5, Math.sqrt(w * h / 60000)), nx = Math.ceil(w / s), ny = Math.ceil(h / s), g = new Uint8Array(nx * ny); // 1 roof, 2 road
  const fill = (pts, v) => { // pts in squares; even-odd fill, row by row
    const lo = Math.max(0, Math.floor(Math.min(...pts.map(p => p[1])))), hi = Math.min(ny - 1, Math.ceil(Math.max(...pts.map(p => p[1]))));
    for (let r = lo; r <= hi; r++) { const c = [], y = r + .5; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [ax, ay] = pts[i], [bx, by] = pts[j]; if ((ay > y) !== (by > y)) c.push(ax + (y - ay) / (by - ay) * (bx - ax)); } c.sort((a, b) => a - b);
      for (let i = 0; i + 1 < c.length; i += 2) for (let x = Math.max(0, Math.ceil(c[i] - .5)); x + .5 < c[i + 1] && x < nx; x++) g[r * nx + x] = v; }
  };
  const at = (lon, lat) => [(lon - x0) * k / s, (y1 - lat) * KY / s];
  D.net.forEach((ls, c) => { const half = ROADW[c] / 2 / s; for (const l of ls) for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i]; if (Math.max(a[0], b[0]) < x0 - pad / k || Math.min(a[0], b[0]) > x1 + pad / k || Math.max(a[1], b[1]) < y0 - pad / KY || Math.min(a[1], b[1]) > y1 + pad / KY) continue;
    const [ax, ay] = at(...a), [bx, by] = at(...b), d = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / d * half, uy = (by - ay) / d * half;
    fill([[ax - uy - ux, ay + ux - uy], [bx - uy + ux, by + ux + uy], [bx + uy + ux, by - ux + uy], [ax + uy - ux, ay - ux - uy]], 2);
  } });
  for (const [b, bx, by] of files) for (let i = 0; i < b.length;) {
    const m = b[i + 1], t = i + 2; i = t + m * 2; let far = true; const pts = [];
    if (Math.abs(bx + b[t] * 5e-6 - (x0 + x1) / 2) * k > w / 2 + 600 || Math.abs(by + b[t + 1] * 5e-6 - (y0 + y1) / 2) * KY > h / 2 + 600) continue;
    for (let j = 0; j < m; j++) { const p = at(bx + b[t + j * 2] * 5e-6, by + b[t + j * 2 + 1] * 5e-6); pts.push(p); if (p[0] > -600 / s && p[1] > -600 / s) far = false; }
    if (!far) fill(pts, 1);
  }
  const n = {roof: 0, paved: 0, tree: 0, green: 0, bare: 0, wet: 0}; let all = 0;
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
    const lon = x0 + (c + .5) * s / k, lat = y1 - (r + .5) * s / KY; if (!inRing(lat, lon, q.ring)) continue; all++;
    const v = g[r * nx + c], l = inWindow(q.win, lat, lon) || coverAt(lat, lon);
    n[v === 1 ? 'roof' : v === 2 || l >= 50 && l <= 52 ? 'paved' : l === 10 ? 'tree' : l === 60 ? 'bare' : l === 80 || l === 90 || l === 95 ? 'wet' : 'green']++;
  }
  for (const key in n) n[key] *= q.m2 / (all || 1);
  q.water = n;
}
const tidy = v => (+v.toPrecision(2)).toLocaleString('en-IN'), span = (a, b) => tidy(a) === tidy(b) ? tidy(a) : `${tidy(a)} to ${tidy(b)}`;
const litres = (m2, mm, f) => m2 * mm * f / 1000; // cubic metres
function runoff(n, hard) { // hard: as if all open ground were paved
  let lo = 0, hi = 0; for (const k in SURFACE) { const q = hard && ['tree', 'green', 'bare'].includes(k) ? SURFACE.paved : SURFACE[k]; lo += litres(n[k], rainYear, q[2]); hi += litres(n[k], rainYear, q[3]); } return [lo, hi];
}
const roofWords = a => a >= 1 ? `<b>${span(litres(a, rainYear, .8), litres(a, rainYear, .9))} cubic metres</b> a year from ${tidy(a)} sq m of roof.${a <= 2500 ? ` A 10,000 litre tank fills after about ${Math.round(10000 / (a * .8))} mm of rain on it.` : ''}` : 'Type a roof area to see what it could collect.';
const WATERNOTE = 'A rough estimate from average rain and published runoff shares, not checked on any site. 1 cubic metre is 1,000 litres. Soil soaked by days of heavy rain sheds more than this. Do not size drains with it, because drains depend on the hardest hour of rain. Buildings missing from the map count as paved or open ground.';
function waterTable(n) {
  const l = Object.entries(SURFACE).filter(([k]) => n[k] >= plot.m2 * .005), land = plot.m2 - n.wet, [a, b] = runoff(n), [c, d] = runoff(n, true), open = n.tree + n.green + n.bare;
  if (land < plot.m2 * .05) return '<p>This plot is almost all water or mangroves, so no runoff is worked out.</p>';
  return `<div class="bar">${l.map(([k, q]) => `<i style="width:${n[k] / plot.m2 * 100}%;background:${q[1]}"></i>`).join('')}</div>
    <table class="water"><tr><th>Ground</th><th>Sq m</th><th>Rain that runs off</th></tr>${l.map(([k, q]) => `<tr><td><i style="background:${q[1]}"></i>${q[0]}</td><td>${tidy(n[k])}</td><td>${k === 'wet' ? 'Not counted' : `${Math.round(q[2] * 100)} to ${Math.round(q[3] * 100)}%`}</td></tr>`).join('')}</table>
    <p><b>Runs off now:</b> about ${span(a, b)} cubic metres a year.${open > land * .05 ? ` <b>If all the open ground were paved:</b> ${span(c, d)}.` : ' Almost all the ground is already hard.'}</p>`;
}
function drawWater() {
  const el = $('#water'); if (!el || !plot) return; const n = plot.water;
  if (!n) { el.innerHTML = '<p class="soft">Working out the roofs and paving…</p>'; const q = plot; plotWater().then(() => { if (plot === q) drawWater(); }).catch(() => { const e = $('#water'); if (e && plot === q) e.innerHTML = '<p class="soft">The building or road outlines could not be loaded. Choose the site again to retry.</p>'; }); return; }
  if (n.wet > plot.m2 * .95) { el.innerHTML = waterTable(n); return; }
  el.innerHTML = `${waterTable(n)}<h3>What a roof could collect</h3><label class="roof-in">Roof area <input type="number" id="roof-m2" min="0" max="${Math.round(plot.m2)}" step="10" value="${Math.round(n.roof)}"> sq m</label><p id="roof-out">${roofWords(n.roof)}</p>
    <ul class="protect"><li>${rainWet}% of this comes from June to September. Unless the tank is very large, plan to use it in the monsoon and lead the rest into the ground.</li><li>Let the first rain of the season wash the roof before you collect.</li><li>Near the creek or the sea, groundwater can be salty or close to the surface. Test it before you build a recharge pit.</li></ul><p class="soft">${WATERNOTE}</p>`;
  $('#roof-m2').oninput = e => { const v = Math.max(0, +e.target.value || 0); $('#roof-out').innerHTML = v > plot.m2 ? 'This roof is larger than the plot.' : roofWords(v); };
}
const lowGround = c => c.hand != null && c.hand <= 3 && c.flow <= 300 && c.lc !== 80;
const handText = c => c.lc === 80 ? 'Water' : c.hand == null ? 'Not known' : c.hand < 1 ? 'Less than 1 m' : `About ${Math.round(c.hand)} m`;
const catchText = () => plot ? `About ${(+(plot.m2 * rainYear / 1000).toPrecision(2)).toLocaleString('en-IN')} cubic metres of rain fall on this plot in an average year.` : '';
const rainFig = () => columns(RAIN.map(v => Math.round(v)), MON.map(m => m[0]), {on: month - 1, label: 'Average rain by month in millimetres', w: 300});
const FLOODNOTE = 'Do not read this as flood risk. We tested it against 26 known flooding spots and it could not tell them from other streets, because drains and subways decide most street flooding. Ask the municipal corporation for flood history and the official flood line.';
const rainAdvice = c => `<li>Almost no rain falls from November to May, about ${rainDry} mm. New plants need watering through at least their first dry season, unless they cope with drought.</li><li>Let the monsoon soak in: keep open soil, and lead roof and path water to planted hollows.</li>${lowGround(c) ? '<li>This is low ground near a stream. Prefer plants marked "stands flooding".</li>' : ''}`;
const stationText = () => { const d = metres(site.lat, site.lon, station.lat, station.lon) / 1000; return d < 3 ? 'close by' : `about ${Math.round(d)} km away`; };
const rainSection = c => `<section>${folded('rain', 'Rain, runoff and flooding', `${rainYear.toLocaleString('en-IN')} mm a year, ${rainWet}% from June to September`, `${rainFig()}<p class="soft">Average rain by month, in mm. Red: this month.</p>
    ${row('Rain in a year', `${rainYear.toLocaleString('en-IN')} mm on ${RAINDAYS} rainy days`)}${row('June to September', rainWet + '% of it')}${row('Height above nearest stream', handText(c))}
    ${plot ? `<p>${catchText()}</p><h3>Where the rain goes · estimate</h3><div id="water"></div>` : '<p class="soft">Draw your plot to see how much rain its roofs could collect and how much runs off.</p>'}<ul class="protect">${rainAdvice(c)}</ul>
    <p><b>Flooding:</b> ${FLOODNOTE}</p>
    <p class="soft">Rain is from the ${station.n} weather station, ${stationText()}. Rain differs across the city.</p>`)}</section>`;

/* ---------- green corridors ---------- */
const PATCH = {big: '#2f7d3b', small: '#a3c585'}, LINKS = {main: '#c2410c', other: '#f0954a'};
const patchColour = i => { const v = D.patches[i]; return !v ? null : D.links.sizes[v] >= 5 ? PATCH.big : PATCH.small; };
const patchName = v => D.links.names[v] || `green patch of ${D.links.edge.includes(v) ? 'more than ' : ''}${Math.round(D.links.sizes[v]).toLocaleString('en-IN')} hectares`;
// nearest green patch of 5 hectares or more, from the map squares
function nearPatch() {
  const m = D.meta, dx = (m.x1 - m.x0) / m.w, dy = (m.y1 - m.y0) / m.h, at = plot ? [...plot.pts, [site.lat, site.lon]] : [[site.lat, site.lon]]; let best = {d: Infinity, v: 0};
  for (const [la, lo] of at) {
    const k = kx(la), c = (lo - m.x0) / dx - .5, r = (m.y1 - la) / dy - .5;
    for (let i = 0; i < D.patches.length; i++) { const v = D.patches[i]; if (!v || D.links.sizes[v] < 5) continue; const y = Math.max(0, Math.abs((i / m.w | 0) - r) - .5) * dy * KY; if (y >= best.d) continue; const d = Math.hypot(y, Math.max(0, Math.abs(i % m.w - c) - .5) * dx * k); if (d < best.d) best = {d, v}; }
  }
  return best;
}
const onLink = c => c.link.p && c.link.d <= 100 && c.lc !== 80;
const linkEnds = p => { const e = t => /forest/.test(t) ? 'the ' + t : `a green patch of ${t.replace(' ha', ' hectares')}`; return `${e(p.from)} and ${e(p.to)}`; };
const gapText = p => `It is about ${p.m} m long. ${p.gap >= 60 ? `About ${p.gap >= p.m ? 'all' : p.gap + ' m'} of it is less than half covered by trees.` : 'Most of it has trees.'}${p.hw ? ' It crosses or touches a highway.' : ''}`;
const linkAdvice = c => onLink(c) ? `This ${plot ? 'plot' : 'site'} is ${c.link.d < 1 ? 'on' : 'close to'} the link. Keep its trees, and plant native trees where it is open.`
  : c.patch.d < 1 ? 'This place is part of a large green patch. Keep it whole and avoid cutting it into pieces.' : `Plant trees in lines or groups towards the nearest large green patch, ${far(c.patch.d)}. Trees help birds cross open ground.`;
const LINKNOTE = 'Draft links. Tree cover comes from our land cover map, which was right at about 3 of 4 places tested. They follow the ground that forest birds crossed most readily in a study in Japan. In Mumbai, places near large forest had more forest birds, but our records cannot prove the exact routes. An ecologist must check them.';
const linkRows = c => row('Nearest large green patch', c.patch.v ? `${cap(patchName(c.patch.v))}, ${far(c.patch.d)}` : 'None mapped') + row('Nearest draft link', c.link.p ? cap(far(c.link.d)) : 'None mapped');
const linkWords = c => `<p>${c.link.p && c.link.d <= 1000 ? `The nearest link joins ${linkEnds(c.link.p)}. ${gapText(c.link.p)} ` : ''}${c.lc === 80 ? '' : linkAdvice(c)}</p>`;
const linkSection = c => `<section>${folded('links', 'Green corridors', c.patch.v ? (c.patch.d < 1 ? 'Part of a large green patch' : `Nearest large green patch: ${far(c.patch.d)}`) : 'No large green patch mapped', `${linkRows(c)}${linkWords(c)}<p class="soft">Turn on "Green corridors" in the map layers to see them.</p><p class="soft">${LINKNOTE}</p>`)}</section>`;

/* ---------- plot boundary ---------- */
let plot = null, drawing = null;
const drawLayer = L.layerGroup().addTo(map);
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const meet = (a, b, c, d) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
// shortest distance from the plot edge to a map feature; 0 when they touch or overlap
function plotDist(ring, g) {
  let best = Infinity;
  for (const p of parts(g)) {
    const poly = p.type === 'Polygon';
    if (poly && p.coordinates.reduce((c, l) => inRing(ring[0][1], ring[0][0], l) ? !c : c, false)) return 0;
    for (const l of poly ? p.coordinates : p.type === 'LineString' ? [p.coordinates] : []) {
      for (let i = 0; i < l.length; i++) {
        if (inRing(l[i][1], l[i][0], ring)) return 0;
        if (i) for (let j = 1; j < ring.length; j++) if (meet(l[i - 1], l[i], ring[j - 1], ring[j])) return 0;
        best = Math.min(best, segDist(l[i][1], l[i][0], ring));
      }
      for (const v of ring) best = Math.min(best, segDist(v[1], v[0], l));
    }
  }
  return best;
}
const nearestPlot = fs => fs.reduce((b, f) => { const d = plotDist(plot.ring, f.geometry); return d < b.d ? {d, p: f.properties} : b; }, {d: Infinity, p: null});
// ring is [lon, lat], closed. Returns the measured plot, or a message saying what is wrong.
function measure(pts, win) {
  pts = pts.filter((q, i) => !i || metres(q[0], q[1], pts[i - 1][0], pts[i - 1][1]) > .5);
  if (pts.length < 3) return 'A plot needs at least three corners.';
  if (pts.some(q => cell(q[0], q[1]) < 0)) return 'Part of this plot is outside the Mumbai study area.';
  const ring = [...pts, pts[0]].map(q => [q[1], q[0]]), n = pts.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) if ((i || j < n - 1) && meet(ring[i], ring[i + 1], ring[j], ring[j + 1])) return 'The plot lines cross each other. Draw the corners in order around the edge.';
  const la = pts[0][0], lo = pts[0][1], xy = ring.map(q => [(q[0] - lo) * kx(la), (q[1] - la) * KY]);
  let a = 0, per = 0;
  for (let i = 1; i < xy.length; i++) { a += xy[i - 1][0] * xy[i][1] - xy[i][0] * xy[i - 1][1]; per += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]); }
  const m2 = Math.abs(a) / 2;
  if (m2 < 20) return 'This plot is too small to measure on this map.';
  if (m2 > 5e6) return 'This plot is larger than 5 sq km. Draw a smaller one.';
  // sample the plot evenly, then read the map squares underneath
  const ys = pts.map(q => q[0]), xs = pts.map(q => q[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), x0 = Math.min(...xs), x1 = Math.max(...xs), N = 60;
  const mid = [ys.reduce((t, v) => t + v, 0) / n, xs.reduce((t, v) => t + v, 0) / n], lc = {}, sl = SL.map(() => 0), seen = new Set();
  let k = 0, land = 0, h = 0, sp = 0, low = Infinity, high = -Infinity, at = null, near = Infinity;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const y = y0 + (i + .5) / N * (y1 - y0), x = x0 + (j + .5) / N * (x1 - x0);
    if (!inRing(y, x, ring)) continue;
    const c = cell(y, x), d = metres(mid[0], mid[1], y, x), q = inWindow(win, y, x), v = q === 51 || q === 52 ? 50 : q || coverAt(y, x);
    if (d < near) { near = d; at = [y, x]; }
    k++; seen.add(c); lc[v] = (lc[v] || 0) + 1; h += D.height[c]; low = Math.min(low, D.height[c]); high = Math.max(high, D.height[c]);
    if (v !== 80) { land++; sp += D.slope[c]; sl[SL.findIndex(t => D.slope[c] < t[0])]++; }
  }
  if (!k) return 'This plot is too thin to measure on this map.';
  return {ring, pts, m2, per, at, squares: seen.size, h: Math.round(h / k), s: land ? Math.round(sp / land) : 0, lo: low, hi: high, sl: sl.map(v => land ? v / land : 0),
    lc: Object.entries(lc).map(([q, v]) => [+q, v / k]).filter(q => LC[q[0]]).sort((q, t) => t[1] - q[1])};
}
const areaText = m => `${Math.round(m).toLocaleString('en-IN')} sq m (${(m / 4046.86).toFixed(m < 40469 ? 2 : 1)} acres)`;
function setPlot(pts) {
  const m = measure(pts);
  if (typeof m === 'string') { $('#msg').textContent = m; return false; }
  plot = m;
  // read the sharp land cover for this plot, then measure it again
  const e = 2e-4, ys = m.pts.map(q => q[0]), xs = m.pts.map(q => q[1]);
  sharpWindow(Math.min(...ys) - e, Math.min(...xs) - e, Math.max(...ys) + e, Math.max(...xs) + e).then(w => { if (plot !== m) return; const n = measure(pts, w); if (typeof n === 'string') return; Object.assign(m, n, {win: w, at: m.at, water: undefined}); render(); plotTools(); }).catch(() => {});
  const reach = Math.max(...pts.map(q => metres(m.at[0], m.at[1], q[0], q[1])));
  radius = [500, 1000, 2000, 5000].find(v => v >= Math.max(radius, reach)) || 5000; mark();
  return choose(m.at[0], m.at[1], true);
}
function sketch() {
  drawLayer.clearLayers();
  if (!drawing) return;
  if (drawing.length > 1) L.polygon(drawing, {color: '#A5321C', weight: 2, dashArray: '4 4', fillOpacity: .12, interactive: false}).addTo(drawLayer);
  drawing.forEach((q, i) => L.circleMarker(q, {radius: i ? 4 : 6, color: '#FBFAF6', weight: 2, fillColor: '#A5321C', fillOpacity: 1, interactive: false}).addTo(drawLayer));
}
function plotTools() {
  const n = drawing?.length;
  $('#plot-tools').innerHTML = drawing
    ? `<p class="soft">${n ? `${n} corner${n > 1 ? 's' : ''} marked. ${n < 3 ? 'Keep clicking around the edge.' : 'Press Finish when the outline is right.'}` : 'Click each corner of the plot on the map, in order.'}</p><div class="radius-row"><button data-p="undo"${n ? '' : ' disabled'}>Undo</button><button data-p="cancel">Cancel</button><button data-p="finish" class="go"${n > 2 ? '' : ' disabled'}>Finish</button></div>`
    : `<div class="radius-row"><button data-p="draw">${plot ? 'Redraw plot' : 'Draw plot boundary'}</button>${plot ? '<button data-p="clear">Remove plot</button>' : ''}${site ? '<button data-p="report" class="go">Site report</button>' : ''}</div>${site ? `<div class="radius-row" style="margin-top:8px"><button data-p="cad">CAD drawing (DXF), ${rlabel()}</button></div><p id="cad-say" class="soft" role="status"></p>` : ''}`;
  $('#plot-tools').querySelectorAll('button').forEach(b => b.onclick = () => plotAct(b.dataset.p));
}
function plotAct(a) {
  $('#msg').textContent = '';
  if (a === 'report') return openReport();
  if (a === 'cad') return cadSave($('[data-p="cad"]'), $('#cad-say'));
  if (a === 'draw') { drawing = []; dotLayer.clearLayers(); map.doubleClickZoom.disable(); $('#map').scrollIntoView({block: 'nearest'}); }
  if (a === 'undo') drawing.pop();
  if (a === 'finish') { if (!setPlot(drawing)) return; drawing = null; map.fitBounds(L.latLngBounds(plot.pts).pad(1)); }
  if (a === 'cancel') { drawing = null; drawDots(); }
  if (a === 'clear') { plot = null; choose(site.lat, site.lon); }
  if (!drawing) setTimeout(() => map.doubleClickZoom.enable(), 300);
  sketch(); plotTools();
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawing) plotAct('cancel'); });

/* ---------- choose a site ---------- */
function choose(lat, lon, keepPlot) {
  $('#msg').textContent = ''; if (!keepPlot) $('#place-note').textContent = '';
  if (cell(lat, lon) < 0) {
    $('#msg').textContent = 'That place is outside the Mumbai study area. Choose a point inside the dashed outline on the map.';
    return false;
  }
  site = {lat, lon}; showAll = false;
  if (!keepPlot) plot = null;
  $('#coord').value = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  siteLayer.clearLayers();
  L.circle([lat, lon], {radius, color: '#0E0E0C', weight: 1.5, dashArray: '5 4', fillColor: '#FBFAF6', fillOpacity: .1, interactive: false}).addTo(siteLayer);
  L.circleMarker([lat, lon], {radius: 6, color: '#FBFAF6', weight: 2, fillColor: '#A5321C', fillOpacity: 1, interactive: false}).addTo(siteLayer);
  if (plot) L.polygon(plot.pts, {color: '#A5321C', weight: 2.5, fillOpacity: .12, interactive: false}).addTo(siteLayer);
  const n = new Map();
  for (const r of D.records) if (metres(lat, lon, r[2], r[1]) <= radius) n.set(r[0], (n.get(r[0]) || 0) + 1);
  found = {Plants: [], Insects: [], Animals: []};
  n.forEach((v, i) => { const s = D.species[i]; (found[s.g] || found.Animals).push({s, n: v}); });
  Object.values(found).forEach(a => a.sort((x, y) => y.n - x.n));
  loadBirds(); render(); drawDots(); hud(); plotTools();
  // keeps the site when the page is reloaded
  history.replaceState(null, '', plot ? `#plot=${plot.pts.map(q => q.map(v => v.toFixed(6)).join(',')).join(';')}&r=${radius}` : `#at=${lat.toFixed(5)},${lon.toFixed(5)}&r=${radius}`);
  return true;
}
const birdMemory = new Map(); // places already asked about
async function loadBirds() {
  req?.abort();
  const me = req = new AbortController();
  birds = {state: 'load', list: []};
  const limit = setTimeout(() => me.abort(), 60000), key = [site.lat.toFixed(5), site.lon.toFixed(5), radius].join();
  try {
    if (birdMemory.has(key)) birds = {state: 'ok', list: birdMemory.get(key)}; else {
    const q = new URLSearchParams({geoDistance: `${site.lat.toFixed(5)},${site.lon.toFixed(5)},${radius / 1000}km`, classKey: 212, limit: 0, facet: 'speciesKey', facetLimit: 1000});
    const ask = () => fetch('https://api.gbif.org/v1/occurrence/search?' + q, {signal: me.signal}).then(r => { if (!r.ok) throw Error(r.status); return r; });
    let r; for (const pause of [0, 2000, 6000]) { if (pause) await new Promise(f => setTimeout(f, pause)); if (me !== req) return; try { r = await ask(); break; } catch (e) { if (me.signal.aborted || pause === 6000) throw e; } }
    const c = (await r.json()).facets[0]?.counts || [];
    if (me !== req) return;
    birds = {state: 'ok', list: c.map(x => ({s: D.byKey.get(x.name), n: x.count})).filter(x => x.s && !x.s.x)}; birdMemory.set(key, birds.list); }
  } catch (e) {
    if (me !== req) return;
    birds = {state: 'fail', list: []};
  } finally { clearTimeout(limit); }
  renderExpected(); renderSeason();
  if (tab === 'Birds') renderSpecies();
  else { const b = $('[data-tab="Birds"]'); if (b) b.textContent = 'Birds ' + count('Birds'); }
}
function drawDots() {
  dotLayer.clearLayers();
  if (!site || tab === 'Birds') return;
  for (const r of D.records) {
    const s = D.species[r[0]], g = found[s.g] ? s.g : 'Animals';
    if (g !== tab || metres(site.lat, site.lon, r[2], r[1]) > radius) continue;
    const c = g === 'Plants' ? ORI[s.o][1] : g === 'Insects' ? '#7b3294' : ANIMAL_COLOUR[s.g];
    L.circleMarker([r[2], r[1]], {radius: 5, color: '#FBFAF6', weight: 1, fillColor: c, fillOpacity: .95, bubblingMouseEvents: false})
      .bindTooltip(`${esc(s.e || s.n)}${r[3] ? ' · ' + r[3] : ''}`)
      .on('click', () => openCard(s, null)).addTo(dotLayer);
  }
}

/* ---------- results ---------- */
const pct = v => v > 0 && v < .01 ? 'under 1%' : Math.round(v * 100) + '%';
const rlabel = () => radius < 1000 ? radius + ' m' : radius / 1000 + ' km';
const ROUGH = 'Slope and height come from map squares about 30 m wide, and land cover from squares about 10 m wide, so treat them as a first look and survey the plot.';
const lcBar = l => `<div class="bar" role="img" aria-label="Land cover shares">${l.map(([k, v]) => `<span style="width:${v * 100}%;background:${LC[k][1]}"></span>`).join('')}</div>
    <div class="key">${l.map(([k, v]) => `<span><span class="sw" style="background:${LC[k][1]}"></span>${LC[k][0]} ${pct(v)}</span>`).join('')}</div>`;
const row = (k, v) => `<div class="spec-row"><span class="spec-label">${k}</span><span class="spec-value">${v}</span></div>`;
// rough soil estimate: a worldwide model with little training data in India
function soilAt(lat, lon) {
  const n = 240 * 480, i = cell(lat, lon, {...D.meta, w: 240, h: 480}), [clay, sand, ph, c0, c1, p0, p1] = [0, 1, 2, 3, 4, 5, 6].map(k => D.soil[k * n + i]);
  if ([clay, sand, ph, c0, c1, p0, p1].includes(255)) return null;
  const silt = 100 - clay - sand, t = clay >= 40 ? 'clay' : clay >= 27 ? sand > 45 ? 'sandy clay loam' : 'clay loam' : clay >= 20 && silt < 28 && sand > 45 ? 'sandy clay loam' : silt >= 28 && sand <= 52 ? 'loam' : 'sandy loam';
  return {t, clay: `${c0} to ${c1}%`, ph: `${(p0 / 10).toFixed(1)} to ${(p1 / 10).toFixed(1)}`};
}
const SOILNOTE = lc => 'This comes from a worldwide computer model that gives nearly the same answer across the city, so it cannot compare sites. ' + (lc === 50 ? 'City ground is often filled or disturbed. ' : lc === 95 || lc === 90 ? 'It does not show salt. ' : '') + 'Test the soil before choosing plants.';
function conditions() {
  const {lat, lon} = site, i = cell(lat, lon), near = fs => plot ? nearestPlot(fs) : nearest(lat, lon, fs);
  const kind = k => D.water.features.filter(f => f.properties.kind === k), road = k => D.roads.features.filter(f => f.properties.class === k);
  const c = {
    a: area(lat, lon, radius), hand: D.hand[i] === 255 ? null : D.hand[i] / 2, h: D.height[i], s: D.slope[i], asp: D.aspect[i], lc: coverAt(lat, lon), soil: soilAt(lat, lon),
    stream: near(D.streams.features), anyRiver: near(D.rivers.features), river: near(D.rivers.features.filter(f => f.properties.name)),
    ws: D.watersheds.features.find(f => dist(lat, lon, f.geometry) === 0)?.properties,
    mang: near(kind('mangrove')), wet: near(kind('wetland')),
    res: near(D.reserves.features.filter(f => !isEsz(f))), esz: near(D.reserves.features.filter(isEsz)),
    hw: near(road('Highway')), main: near(road('Main road')),
  };
  c.park = parksNear(lat, lon); c.link = near(D.links.features); c.patch = nearPatch();
  c.flow = Math.min(c.stream.d, c.anyRiver.d);
  if (plot) { c.h = plot.h; c.s = plot.s; c.lc = plot.lc[0]?.[0] ?? c.lc; }
  return c;
}
// Each item has a weight, so the most serious come first. The weights are our draft judgement.
function protect(c) {
  const o = [], add = (w, t) => o.push({w, t}), here = plot ? 'This plot' : 'This point', sh = (k, l) => (l.find(x => x[0] === k) || [0, 0])[1];
  const steepOf = l => l[3] + l[4], steep = steepOf(c.a.sl), pSteep = plot ? steepOf(plot.sl) : 0, trees = sh(10, c.a.lc), pTrees = plot ? sh(10, plot.lc) : 0, inside = d => plot && d === 0;
  if (c.res.d === 0) add(100, `<b>Protected area.</b> ${here} ${plot ? 'overlaps' : 'is inside'} ${esc(c.res.p.name)} on our map. Check the official boundary and rules with the Forest Department before any design.`);
  else if (c.res.d <= Math.max(radius, 1000)) add(c.res.d <= 200 ? 78 : 58, `<b>Link to protected habitat.</b> ${esc(c.res.p.name)} is ${far(c.res.d)}. Use continuous native planting to connect the site to it.`);
  if (c.res.d > 0 && c.esz.d === 0) add(90, `<b>Eco-sensitive zone.</b> Our map places ${plot ? 'all or part of this plot' : 'this point'} in the ${esc(c.esz.p.name)}. Confirm this officially.`);
  if (c.mang.d <= radius) add(c.mang.d <= 100 ? 95 : 60, inside(c.mang.d) ? '<b>Mangroves in or touching the plot.</b> Keep them, do not fill or block tidal water, and check coastal zone rules.' : `<b>Mangroves ${far(c.mang.d)}.</b> Keep them, do not fill or block tidal water, and check coastal zone rules.`);
  if (c.wet.d <= radius) add(c.wet.d <= 100 ? 80 : 45, `<b>Wetland ${far(c.wet.d)}.</b> Keep its water supply and edges natural.`);
  if (c.flow <= radius) add(c.flow <= 30 ? 85 : c.flow <= 100 ? 68 : 40, `<b>Stream or river ${far(c.flow)}.</b> Keep the natural channel and a planted edge. Avoid paving up to it.`);
  if (onLink(c)) add(c.link.p.main ? 79 : 57, `<b>Green corridor.</b> A draft link between ${linkEnds(c.link.p)} is ${far(c.link.d)}. Keep trees here and plant the open parts, so birds can cross.`);
  if (lowGround(c)) add(66, `<b>Low ground near a stream.</b> The height map puts it ${c.hand < 1 ? 'less than 1 m' : 'about ' + Math.round(c.hand) + ' m'} above the water. Ask the municipal corporation for the flood line before design, and keep it open and planted.`);
  if (pSteep >= .05) add(72, `<b>Steep ground in the plot.</b> About ${pct(pSteep)} of it is steeper than 15°. Keep it planted and avoid cutting it.`);
  else if (steep >= .05) add(plot ? 35 : 50, `<b>Steep ground.</b> ${pct(steep)} of the land in the circle is steeper than 15°. Keep it planted and avoid cutting it.`);
  if (pTrees >= .1) add(82, `<b>Trees in the plot.</b> They cover about ${pct(pTrees)} of it. Survey and keep them before adding new planting.`);
  else if (trees >= .2) add(trees >= .5 ? 70 : 55, `<b>Existing trees.</b> Trees cover ${pct(trees)} of the circle. Survey and keep them before adding new planting.`);
  if (sh(50, c.a.lc) >= .6) add(48, `<b>Dense city.</b> ${pct(sh(50, c.a.lc))} of the circle is built-up. Small linked patches matter most, such as street trees, courtyards and roofs.`);
  if (c.hw.d <= 300) add(30, `<b>Highway ${far(c.hw.d)}.</b> Plan a planted buffer for noise, dust and light.`);
  const inv = found.Plants.filter(x => INVASIVE.has(x.s.n));
  if (inv.length) add(42, `<b>Plants to control.</b> Recorded in the circle: ${inv.slice(0, 6).map(x => `<i>${esc(x.s.n)}</i>`).join(', ')}${inv.length > 6 ? ` and ${inv.length - 6} more` : ''}.`);
  return o.sort((x, y) => y.w - x.w).map(x => x.t);
}
const LIGHT = {S: 'Full sun', SP: 'Sun or part shade', P: 'Part shade'}, LEAF = {E: 'Evergreen', D: 'Drops its leaves in the dry season'};
const NEEDS = {D: 'copes with drought once established', M: 'likes moist, well-drained soil', F: 'stands flooding', S: 'stands salty soil'};
const cap = t => t[0].toUpperCase() + t.slice(1), tall = t => t && t.h ? `${t.h.length > 1 ? t.h.join(' to ') : 'up to ' + t.h[0]} m` : '';
const waterText = t => cap([...t.w].map(k => NEEDS[k]).join('; '));
const pick = {light: '', height: '', water: ''};
const fits = n => {
  const t = D.traits[n] || {};
  return (!pick.light || (t.s || '').includes(pick.light)) && (!pick.height || (t.h && t.h.at(-1) <= +pick.height)) && (!pick.water || (t.w || '').includes(pick.water));
};
function traitRows(s) {
  const t = D.traits[s.n];
  if (!t) return D.shortlist.some(x => x.n === s.n) ? row('Plant details', '<span class="soft">Not found in our source</span>') : '';
  return (t.h ? row('Height when grown', cap(tall(t))) : '') + (t.c ? row('Crown', t.c) : '') + (t.l ? row('Leaves', LEAF[t.l]) : '') + (t.g ? row('Growth', t.g) : '')
    + (t.s ? row('Light', LIGHT[t.s]) : '') + (t.w ? row('Water', waterText(t)) : '') + (t.r ? row('Roots', t.r) : '') + (t.x ? row('Caution', `<span class="o2">${esc(t.x)}</span>`) : '')
    + `<p class="soft">Plant details: <a href="${esc(t.u)}" target="_blank" rel="noopener">Useful Tropical Plants</a>. Check with a botanist before use.</p>`;
}
const SALT = 'Near tidal water: plants that stand salty soil';
function planting(c, most = 8) {
  const P = [], tidal = c.mang.d <= 300 && c.h <= 10, tight = plot && plot.m2 < 4000 && c.lc === 50; // large trees do not suit small built-up plots
  if ((c.mang.d < 60 || c.lc === 95) && c.h <= 5) P.push('Creek edge, tidal land only');
  if (tidal) P.push(SALT);
  else if (c.flow < 100) P.push('Stream edge or moist ground');
  if (tidal) { /* salt decides here */ }
  else if (c.s >= 8 && c.lc !== 50) P.push('Hill slope or large open ground');
  if (tidal) { /* salt decides here */ }
  else if (c.lc === 50) P.push('Hedge, garden or small plot', 'Park or wide avenue');
  else if (!P.length) P.push('Park or wide avenue', 'Hill slope or large open ground');
  const here = new Map(found.Plants.map(x => [x.s.n, x.n])), links = x => (x.s.s || []).length;
  return P.slice(0, 2).map(p => [p, D.shortlist.filter(x => (p === SALT ? (D.traits[x.n]?.w || '').includes('S') && (!x.place.startsWith('Creek') || x.form === 'Small tree') : x.place === p) && !(tight && x.form === 'Tree') && fits(x.n)).map(x => ({...x, s: D.byName.get(x.n), here: here.get(x.n) || 0}))
    .sort((a, b) => (b.here > 0) - (a.here > 0) || links(b) - links(a)).slice(0, most)]);
}
const sel = (k, label, o) => `<select data-pick="${k}" aria-label="${label}">${o.map(([v, t]) => `<option value="${v}"${pick[k] === v ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
// the one plant list: what suits the ground, how it grows and what it feeds
function renderIdeas(c) {
  const el = $('#ideas'), E = renderExpected.E ??= expected(c);
  if (c.lc === 80) { el.innerHTML = '<p>This site is mostly on water.</p>'; return; }
  const some = (n, one, many) => n ? `${n} ${n > 1 ? many : one}` : '';
  const feeds = x => { const l = [some(x.eat.length, 'bird', 'birds'), some(x.fly, 'butterfly or moth', 'butterflies or moths'), some(x.bee, 'bee', 'bees')].filter(Boolean); return l.length ? 'Feeds ' + l.join(', ') : ''; };
  const full = x => ({...x, eat: x.eat || E.eaters(x.n), fly: (x.s.s || []).length, bee: beeInfo(x.s)?.b.length || 0}), score = x => x.eat.length + x.fly + x.bee;
  const item = x => {
    const t = D.traits[x.n] || {}, m = beeMonths(x.s), low = [feeds(x), m.length && 'flowers ' + runs(m).replace('All year', 'all year')].filter(Boolean).join(' · ');
    return `<li><button data-name="${esc(x.n)}"><b>${esc(nice(x.s))}</b>${x.s.m ? ' · ' + esc(x.s.m) : ''}<br><span class="soft">${[x.s.e && `<i>${esc(x.n)}</i>`, ...[x.form, tall(t), t.s && LIGHT[t.s]].filter(Boolean).map(esc), x.here && 'recorded here'].filter(Boolean).join(' · ')}${low ? '<br>' + cap(low) : ''}</span>${t.x ? `<br><span class="soft o2">Caution: ${esc(t.x)}</span>` : ''}</button></li>`;
  }, list = l => `<ul class="plant">${l.map(item).join('')}</ul>`;
  const wire = () => el.querySelectorAll('[data-name]').forEach(b => b.onclick = () => openCard(D.byName.get(b.dataset.name), null));
  if (c.res.d === 0) {
    el.innerHTML = `<p>This site is in or touches a protected area. Do not plant here without the Forest Department.</p>${E.plants.length ? `<details class="more-of"><summary>${E.plants.length} native plants to look for in a survey</summary>${list(E.plants.map(full).sort((a, b) => score(b) - score(a)))}</details>` : ''}`;
    wire(); return;
  }
  const used = new Set(), groups = planting(c, 99).map(([p, l]) => [p, l.filter(x => !used.has(x.n) && used.add(x.n)).map(full).sort((a, b) => score(b) - score(a))]);
  el.innerHTML = `<div class="picks">${sel('light', 'Light', [['', 'Any light'], ['S', 'Full sun'], ['P', 'Part shade']])}${sel('height', 'Height', [['', 'Any height'], ['3', 'Up to 3 m'], ['10', 'Up to 10 m'], ['20', 'Up to 20 m']])}${sel('water', 'Water', [['', 'Any water need'], ['D', 'Copes with drought'], ['F', 'Stands flooding'], ['S', 'Stands salt']])}</div>
    ${Object.values(pick).some(Boolean) ? '<p class="soft">Plants without this detail in our source are left out.</p>' : ''}
    ${groups.map(([p, l]) => `<h3>${esc(p)} · ${l.length}</h3>${l.length ? moreOf(l, list, 4) : '<p class="soft">No shortlisted plant fits these choices.</p>'}`).join('')}
    ${E.more.length && !Object.values(pick).some(Boolean) ? `<details class="more-of"><summary>${E.more.length} other native plants that feed birds</summary><p class="soft">Recorded in the Mumbai area. We have not checked that they suit this ground.</p>${list(E.more.map(full))}</details>` : ''}`;
  el.querySelectorAll('[data-pick]').forEach(b => b.onchange = () => { const k = b.dataset.pick; pick[k] = b.value; renderIdeas(c); renderCheck(c); $(`[data-pick="${k}"]`).focus({preventScroll: true}); });
  wire();
}
/* ---------- site checklist: ask, keep, protect, plant ---------- */
const STEPS = {ask: ['Check first', 'before design starts'], keep: ['Keep', 'what is already there'], protect: ['Protect', 'during design and building'], plant: ['Plant', 'only after keeping']};
// the most useful suggested plants, two or three for each kind of place
function bestPlants(c, E) {
  const used = new Set(), g = planting(c, 99), score = x => E.eaters(x.n).length + (x.s.s || []).length + (beeInfo(x.s)?.b.length || 0);
  return g.flatMap(([, l]) => l.filter(x => !used.has(x.n)).sort((a, b) => score(b) - score(a)).slice(0, g.length > 1 ? 3 : 5).map(x => { used.add(x.n); return x.s; }));
}
function checklist(c, E) {
  const o = [], add = (g, id, t) => o.push({g, id, t}), sh = (k, l) => (l.find(x => x[0] === k) || [0, 0])[1], water = c.lc === 80, inRes = c.res.d === 0, here = plot ? 'plot' : 'site';
  const trees = sh(10, plot ? plot.lc : c.a.lc), steep = plot ? plot.sl[3] + plot.sl[4] : c.s >= 15 ? 1 : 0, stream = c.flow <= 100, mang = c.mang.d <= 300, inv = found.Plants.filter(x => INVASIVE.has(x.s.n));
  // check first
  if (inRes) add('ask', 'forest', `Ask the Forest Department about the boundary and rules of ${esc(c.res.p.name)}. Our map places this ${here} in or touching it.`);
  else if (c.esz.d === 0) add('ask', 'esz', `Confirm the ${esc(c.esz.p.name)} with the authorities. Our map places ${plot ? 'all or part of this plot' : 'this site'} in it.`);
  if (c.mang.d <= 500 || c.lc === 95) add('ask', 'coast', `Check the coastal zone rules. Mangroves are ${far(c.mang.d)}.`);
  if (lowGround(c) || stream) add('ask', 'flood', 'Ask the municipal corporation for the flood line and flood history.');
  add('ask', 'survey', 'Have an ecologist survey the site: once in the monsoon for plants, insects and frogs, and once in winter for visiting birds.');
  if (!water) { add('ask', 'trees', 'Get every tree measured, named and mapped before the layout is drawn.'); add('ask', 'soil', 'Test the soil. City ground is often filled.'); }
  // keep
  if (!water) add('keep', 'trees', trees >= .01 ? `Keep the existing trees, old native ones first. Trees cover ${pct(trees)} of the ${plot ? 'plot' : 'circle'}.` : 'Keep any existing trees, old native ones first.');
  if (c.flow <= 100) add('keep', 'stream', `Keep the stream's natural channel and a planted edge. It is ${far(c.flow)}.`);
  if (mang || c.lc === 95) add('keep', 'mangrove', 'Keep all mangroves and the tidal water that reaches them.');
  if (c.wet.d <= 300) add('keep', 'wetland', `Keep the wetland's water supply and edges. It is ${far(c.wet.d)}.`);
  if (!water && c.patch.d < 1) add('keep', 'patch', 'Keep the large green patch here whole. Do not cut it into pieces.');
  if (steep >= .05 && !water) add('keep', 'slope', plot ? `Keep the steep ground planted. About ${pct(steep)} of the plot is steeper than 15°.` : 'Keep the steep ground planted, and avoid cutting into it.');
  if (!water) { add('keep', 'nests', 'Keep tree hollows, some dead wood where it is safe, and a patch of sunny bare soil, for birds and bees.'); add('keep', 'open', 'Keep as much ground unpaved as you can, so the monsoon rain can soak in.'); }
  // protect
  add('protect', 'nesting', 'Check for nests before any cutting or pruning. Tree cutting also needs official permission.');
  if (!water) add('protect', 'roots', 'Fence the ground around kept trees, at least as wide as the crown. No digging, parking or storage inside.');
  if (stream || mang || c.wet.d <= 300 || water) add('protect', 'runoff', 'Keep building waste, cement water and silt out of the water.');
  if (!water) add('protect', 'topsoil', 'Save the topsoil, keep it covered, and use it again on the site.');
  if (inv.length) add('protect', 'weeds', `Control ${inv.slice(0, 4).map(x => `${esc(nice(x.s))} (<i>${esc(x.s.n)}</i>)`).join(', ')}${inv.length > 4 ? ` and ${inv.length - 4} more` : ''} if found on the ${here}. Recorded within ${rlabel()}.`);
  add('protect', 'spray', 'Avoid insecticide. Leave honeycombs alone, and call a trained remover if one is a danger.');
  add('protect', 'light', `Keep night lighting low and pointed down${inRes || c.res.d <= 1000 || c.patch.d <= 300 || mang ? ', above all facing the green side' : ''}.`);
  // plant
  if (!water && !inRes) {
    const best = bestPlants(c, E), may = c.lc === 80 ? [] : beeData(c), gap = (may.add || []).filter(may.fills).slice(0, 2);
    if (best.length) add('plant', 'choose', `Choose native plants that suit the ground, such as ${best.map(s => esc(nice(s))).join(', ')}. Have a botanist confirm the list.`);
    if (gap.length) add('plant', 'bees', `Add ${gap.map(s => esc(nice(s))).join(' or ')} to feed bees in ${runs(may.lean)}, when few native bee plants flower.`);
    if (onLink(c)) add('plant', 'link', `Plant the open parts of the green corridor between ${linkEnds(c.link.p)}.`);
    else if (c.patch.v && c.patch.d >= 1) add('plant', 'line', `Plant trees in lines or groups towards the nearest large green patch, ${far(c.patch.d)}.`);
    if (c.hw.d <= 300) add('plant', 'buffer', `Plant a buffer towards the highway, ${far(c.hw.d)}, for noise and dust.`);
    add('plant', 'layers', 'Plant trees, shrubs and ground plants together, rather than lawn.');
    add('plant', 'when', 'Plant at the start of the monsoon, in June, and water through the first dry season.');
  } else if (inRes) add('plant', 'none', 'Do not plant here without the Forest Department.');
  return o;
}
// ticks are kept in this browser only
const tickKey = () => `biox-check-${site.lat.toFixed(4)},${site.lon.toFixed(4)}`;
function ticks() { try { return new Set(JSON.parse(localStorage.getItem(tickKey()) || '[]')); } catch (e) { return new Set(); } }
const CHECKNOTE = 'Draft, made from our map layers and general good practice. An ecologist must check it.';
function renderCheck(c) {
  const el = $('#check'); if (!el) return;
  const l = checklist(c, renderExpected.E), t = ticks(), id = x => x.g + '-' + x.id, sum = () => { const n = l.filter(x => t.has(id(x))).length; return n ? `${n} of ${l.length} done` : `${l.length} steps for this ${plot ? 'plot' : 'site'}`; };
  el.innerHTML = folded('check', 'Site checklist', sum(), Object.entries(STEPS).map(([g, [name, sub]]) => { const q = l.filter(x => x.g === g); return q.length ? `<h3>${name} <span class="soft">${sub}</span></h3><div class="ticks">${q.map(x => `<label><input type="checkbox" data-tick="${id(x)}"${t.has(id(x)) ? ' checked' : ''}><span>${x.t}</span></label>`).join('')}</div>` : ''; }).join('') + `<p class="soft">Ticks are saved in this browser and show in the site report. ${CHECKNOTE}</p>`);
  el.querySelectorAll('[data-tick]').forEach(b => b.onchange = () => {
    t[b.checked ? 'add' : 'delete'](b.dataset.tick);
    try { localStorage.setItem(tickKey(), JSON.stringify([...t])); } catch (e) { /* private window: ticks last until the page closes */ }
    el.querySelector('summary .soft').textContent = sum();
  });
}
function checkReport(R) {
  const l = checklist(R.c, R.exp), t = ticks(), col = gs => `<div>${gs.map(g => { const q = l.filter(x => x.g === g); return q.length ? `<h3>${STEPS[g][0]} · ${STEPS[g][1]}</h3><ul class="r-ticks">${q.map(x => `<li${t.has(g + '-' + x.id) ? ' class="done"' : ''}><span>${x.t}</span></li>`).join('')}</ul>` : ''; }).join('')}</div>`;
  return `<h2>5 · Site checklist · draft</h2><p>Work from top to bottom: check first, then keep, protect, and only then plant.</p><div class="r-two r-even">${col(['ask', 'keep'])}${col(['protect', 'plant'])}</div><h3>Notes from the site visit</h3><div class="r-notes"></div><p class="cap">${CHECKNOTE}</p>`;
}
function render() {
  setRain();
  const c = conditions(), water = c.lc === 80;
  const edge = !inRing(site.lat, site.lon, D.area) || segDist(site.lat, site.lon, D.area) < radius;
  const noisy = c.lc === 50 ? ', unreliable because of buildings' : '';
  const sens = threatened();
  const all = protect(c), top = all.slice(0, 3), rest = all.slice(3);
  $('#out').innerHTML = `
  ${water && !plot ? '<section><p class="caution"><b>This point is in water.</b> Choose a point on land for advice about a building site.</p></section>' : ''}<section><h2>What matters most</h2>
    ${top.length ? `<ol class="top3">${top.map(x => `<li>${x}</li>`).join('')}</ol>` : '<p>Our map layers show no specific feature here. Survey the site before deciding.</p>'}
    ${rest.length ? `<details class="more-of"><summary>Show ${rest.length} more</summary><ul class="protect">${rest.map(x => `<li>${x}</li>`).join('')}</ul></details>` : ''}
    <p class="soft">Draft. No ecologist has checked this yet.</p></section>
  <section id="check"></section>
  <section><h2>Site conditions</h2>
    ${plot ? row('Plot area', areaText(plot.m2)) + row('Plot edge', `${Math.round(plot.per).toLocaleString('en-IN')} m`) : ''}
    ${edge ? '<p class="soft">Part of this circle is outside the area where plant, insect and animal records were collected, so those lists may be short.</p>' : ''}
    ${row('Height', plot ? `${plot.lo} to ${plot.hi} m` : `${c.h} m · ${c.a.lo} to ${c.a.hi} m in circle`)}
    ${row('Slope', water ? 'Water' : `About ${c.s}°${noisy}`)}
    ${wardAt(site.lat, site.lon) ? row('BMC ward', wardAt(site.lat, site.lon)) + row('People, 2011 census', peopleAt(site.lat, site.lon)) : ''}${row('Nearest stream', far(c.flow))}
    ${row('Forest reserve', c.res.p ? `${esc(c.res.p.name)}, ${far(c.res.d)}` : 'None mapped')}
    ${row('Nearest park or garden', c.park.d < 20000 ? `${esc(c.park.p[0])}, ${far(c.park.d)}<br><span class="soft">${c.park.n} within ${rlabel()}</span>` : 'None listed')}
    <details class="more-of"><summary>Soil, watershed, roads and more</summary>
    ${row('Faces', water || c.asp > 8 ? 'Not applicable' : AS[c.asp][0] + (c.asp ? noisy : ''))}
    ${row('Watershed', c.ws ? `${esc(c.ws.name)}, ${c.ws.km2} sq km` : 'Outside the five mapped')}
    ${row('Micro-watershed', microAt(site.lat, site.lon))}
    ${row('Named river', c.river.p ? `${esc(c.river.p.name)}, ${far(c.river.d)}` : 'None mapped')}
    ${row('Main road', far(c.main.d))}
    ${row('Highway', far(c.hw.d))}
    ${row('Soil, rough estimate', c.soil && !water ? `${cap(c.soil.t)} · clay ${c.soil.clay} · pH ${c.soil.ph}` : 'No estimate')}
    ${c.soil && !water ? `<p class="soft">${SOILNOTE(c.lc)}</p>` : ''}</details>
    ${plot ? `<p class="soft">${ROUGH}</p><h3>Land cover in the plot</h3>${lcBar(plot.lc)}` : ''}
    <h3>Land cover within ${rlabel()}</h3>
    ${lcBar(c.a.lc)}
  </section>
  <section id="species"></section>
  <section><h2>Plants to add · draft</h2><div id="ideas"></div>
    <p class="soft">Not confirmed as native to Mumbai. Ask a botanist before use.</p></section>
  <section>${folded('sens', 'Sensitive species', `${sens.length} threatened species in the wider area`, `<p>${sens.map(s => `${esc(nice(s))} (${esc(s.t.toLowerCase())})`).join(', ')}.</p>
    <p class="soft">Their locations are hidden to protect them. Ask an ecologist to check the site.</p>`)}</section>
  <section id="expected"></section>
  ${beeSection(c)}
  <section id="season"></section>
  ${linkSection(c)}
  ${planSection()}
  ${rainSection(c)}
  <section>${folded('sure', 'How sure is this?', 'What to trust, and what to check', `<ul class="protect sure"><li>No record does not mean a species is absent. Few people record wildlife on most plots.</li><li><b>Birds expected here:</b> tested on 270 surveyed places the method had not seen. Birds it called likely were really recorded there about 9 times in 10.</li><li><b>Plants to add:</b> they follow habitat rules, because there are too few records to test. They are native to India by at least one source.</li><li><b>Food for birds, butterflies and bees:</b> from published studies, many from other regions.</li><li><b>Nesting and other advice:</b> general principles. An ecologist must check them.</li><li>Most plant, insect and animal records are licensed for non-commercial use only.</li></ul>`)}</section>`;
  renderExpected.c = c; renderExpected.E = null;
  renderIdeas(c);
  document.querySelectorAll('#bees [data-key]').forEach(b => b.onclick = () => openCard(D.byKey.get(b.dataset.key), null));
  renderSpecies(); renderExpected(); renderSeason(); drawWater(); drawPlan();
}
const count = g => g !== 'Birds' ? found[g].length : birds.state === 'ok' ? birds.list.length : birds.state === 'load' ? '…' : '?';
function renderSpecies() {
  const el = $('#species');
  if (!el) return;
  el.innerHTML = `<h2>Species within ${rlabel()}</h2>
    <div class="tabs">${GROUPS.map(g => `<button data-tab="${g}" aria-pressed="${g === tab}">${g} ${count(g)}</button>`).join('')}</div>
    <div class="find"><input id="q" placeholder="Find a name" aria-label="Find a name">${tab === 'Plants' ? `<select id="ori" aria-label="Origin"><option value="">All origins</option>${Object.keys(ORI).map(o => `<option>${o}</option>`).join('')}</select>` : ''}</div>
    <div id="list"></div>`;
  el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; showAll = false; renderSpecies(); drawDots(); });
  $('#q').oninput = list;
  if ($('#ori')) $('#ori').onchange = list;
  list();
}
function list() {
  const box = $('#list');
  if (tab === 'Birds' && birds.state !== 'ok') {
    box.innerHTML = birds.state === 'load' ? '<p class="soft">Getting bird records from GBIF. This can take up to a minute.</p>' : '<p class="soft">Bird records could not be loaded. Check your internet connection.</p><button class="pill more" id="again">Try again</button>';
    if ($('#again')) $('#again').onclick = () => { loadBirds(); renderSpecies(); renderSeason(); };
    return;
  }
  const q = $('#q').value.trim().toLowerCase(), o = $('#ori')?.value;
  const all = (tab === 'Birds' ? birds.list : found[tab]).filter(({s}) => (!o || s.o === o) && (!q || [s.n, s.e, s.m, s.h, s.f, ...(s.a || [])].some(t => t && t.toLowerCase().includes(q))));
  shown = showAll ? all : all.slice(0, 8);
  box.innerHTML = (shown.map(({s, n}, i) => `<button class="sp" data-i="${i}"><span class="thumb"${titleOf(s) ? ` data-t="${esc(titleOf(s))}"` : ''}></span>
    <span><b>${esc(s.e || s.n)}${s.m ? ' · ' + esc(s.m) : ''}</b><i>${esc(s.n)}</i></span>
    <span class="n">${n.toLocaleString('en-IN')} rec.${s.o ? `<br><span class="${ORI[s.o][0]}">${s.o}</span>` : ''}${s.x ? `<br><span class="o2">${esc(s.t)}</span>` : ''}</span></button>`).join('')
    || `<p class="soft">${q || o ? 'Nothing matches.' : 'No records in this circle. Try a larger radius.'}</p>`)
    + (all.length > shown.length ? `<button class="pill more" id="more">Show all ${all.length}</button>` : '');
  if ($('#more')) $('#more').onclick = () => { showAll = true; list(); };
  box.querySelectorAll('.sp').forEach(b => b.onclick = () => openCard(shown[b.dataset.i].s, shown[b.dataset.i].n));
  fillThumbs(box);
  getPhotos(shown.map(x => x.s)).then(() => { if (box.isConnected) fillThumbs(box); });
}

/* ---------- photos from Wikipedia and Wikimedia Commons ---------- */
const PHOTO = new Map();   // Wikipedia title -> {src, file, by, lic} or null
const WIKI = 'https://en.wikipedia.org/wiki/';
const okSrc = u => /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(u || '');
const titleOf = s => s && s.w && s.w.startsWith(WIKI) ? decodeURIComponent(s.w.slice(WIKI.length)).replace(/_/g, ' ') : s && D.photos?.[s.n] ? s.n : null; // a species without a Wikipedia page can still have a hand-picked photo
const plain = h => new DOMParser().parseFromString(h || '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
// each photo is asked for once. If the internet fails, it is asked for again the next time it is needed
const photoJobs = new Map();
async function getPhotos(items) {
  const all = [...new Set(items.map(titleOf).filter(Boolean))], fresh = all.filter(t => !PHOTO.has(t) && !photoJobs.has(t));
  if (fresh.length) { const job = fetchPhotos(fresh).finally(() => fresh.forEach(t => photoJobs.delete(t))); fresh.forEach(t => photoJobs.set(t, job)); }
  await Promise.all([...new Set(all.map(t => photoJobs.get(t)).filter(Boolean))]);
}
const wikiAsk = (host, q) => fetch(`https://${host}/w/api.php?` + new URLSearchParams({action: 'query', format: 'json', origin: '*', ...q})).then(r => { if (!r.ok) throw Error(r.status); return r.json(); }).then(d => d.query || {});
async function fetchPhotos(all) {
  const own = all.filter(t => D.photos[t]), want = all.filter(t => !(t in D.photos)), settle = l => l.forEach(t => { if (!PHOTO.has(t)) PHOTO.set(t, null); });
  settle(all.filter(t => D.photos[t] === '')); // only a drawing exists
  // hand-picked photos, where Wikipedia shows a drawing or nothing
  for (let i = 0; i < own.length; i += 50) {
    const part = own.slice(i, i + 50), by = new Map(part.map(t => ['File:' + D.photos[t], t]));
    try {
      const m = await wikiAsk('commons.wikimedia.org', {prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: 600, iiextmetadatafilter: 'Artist|LicenseShortName', titles: [...by.keys()].join('|')});
      for (const pg of Object.values(m.pages || {})) { const q = pg.imageinfo?.[0], t = by.get(pg.title); if (t && okSrc(q?.thumburl)) PHOTO.set(t, {src: q.thumburl, file: D.photos[t], by: plain(q.extmetadata?.Artist?.value).slice(0, 80), lic: plain(q.extmetadata?.LicenseShortName?.value)}); }
      settle(part);
    } catch (e) { /* photos are optional */ }
  }
  for (let i = 0; i < want.length; i += 50) {
    const part = want.slice(i, i + 50);
    try {
      const d = await wikiAsk('en.wikipedia.org', {prop: 'pageimages', piprop: 'thumbnail|name', pithumbsize: 600, pilimit: 50, redirects: 1, titles: part.join('|')});
      const to = new Map([...(d.normalized || []), ...(d.redirects || [])].map(x => [x.from, x.to])), end = t => { for (let k = 0; to.has(t) && k < 5; k++) t = to.get(t); return t; };
      const files = new Map(), got = new Map();
      for (const pg of Object.values(d.pages || {})) {
        if (!pg.pageimage || !okSrc(pg.thumbnail?.source)) continue;
        for (const t of part.filter(q => end(q) === pg.title)) { const ph = {src: pg.thumbnail.source, file: pg.pageimage, by: '', lic: ''}, f = 'File:' + pg.pageimage.replace(/_/g, ' '); got.set(t, ph); files.set(f, [...(files.get(f) || []), ph]); }
      }
      if (files.size) {
        const m = await wikiAsk('commons.wikimedia.org', {prop: 'imageinfo', iiprop: 'extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName', titles: [...files.keys()].join('|')}), from = new Map((m.normalized || []).map(x => [x.to, x.from]));
        for (const pg of Object.values(m.pages || {})) { const e = pg.imageinfo?.[0]?.extmetadata; if (e) for (const ph of files.get(pg.title) || files.get(from.get(pg.title)) || []) { ph.by = plain(e.Artist?.value).replace(/\s*\d{1,2}:\d{2}, .*\(UTC\)$/, '').slice(0, 80); ph.lic = plain(e.LicenseShortName?.value); } }
      }
      got.forEach((ph, t) => PHOTO.set(t, ph)); settle(part);
    } catch (e) { /* photos are optional: the lists still work without them */ }
  }
}
const credit = ph => `Photo: ${esc(ph.by || 'unknown author')}${ph.lic ? ' · ' + esc(ph.lic) : ''} · <a href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(ph.file)}" target="_blank" rel="noopener">Wikimedia Commons</a>`;
function fillThumbs(box) {
  box.querySelectorAll('.thumb[data-t]').forEach(el => {
    const ph = PHOTO.get(el.dataset.t);
    if (ph === undefined) return;
    el.removeAttribute('data-t');
    if (ph) el.innerHTML = `<img src="${esc(ph.src)}" alt="" loading="lazy">`;
  });
}

/* ---------- seasons ---------- */
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let month = new Date().getMonth() + 1;
const seasonOf = s => D.seasons.sp[s.k];
// months as runs, joining December to January: [11,12,1,2] -> "November to February"
function runs(m) {
  if (m.length >= 11) return 'All year';
  const has = new Set(m), prev = x => x === 1 ? 12 : x - 1, next = x => x === 12 ? 1 : x + 1;
  return m.filter(x => !has.has(prev(x))).map(a => { let b = a; while (has.has(next(b))) b = next(b); return a === b ? MON[a - 1] : `${MON[a - 1]} to ${MON[b - 1]}`; }).join(', ');
}
function seasonBars(s) {
  const x = seasonOf(s);
  if (!x) return s.g === 'Plants' ? '<h3>Flowering months</h3><p class="soft">Too few flowering notes to show a season.</p>' : '';
  const plant = x.t === 'f', where = s.g === 'Birds' ? 'in the Mumbai area' : 'on the Konkan coast';
  return `<h3>${plant ? 'Flowering months' : 'When it is seen'}</h3><p><b>${runs(x.m)}</b></p>
    <div class="months" role="img" aria-label="${plant ? 'Flowering' : 'Seen'} mainly ${runs(x.m)}">${x.v.map((v, i) => `<div class="mo${x.m.includes(i + 1) ? '' : ' low'}" title="${MON[i]}: ${v ? v + '% of the peak month' : 'no notes'}"><span class="mb"><span style="height:${v}%"></span></span><span class="ml">${MON[i][0]}</span></div>`).join('')}</div>
    <p class="soft">From ${x.n.toLocaleString('en-IN')} ${plant ? 'flowering notes' : 'records'} ${where}, corrected for how much people recorded each month.${plant ? '' : ' This shows sightings, not breeding.'}</p>`;
}
function renderSeason() {
  const el = $('#season');
  if (!el) return;
  const on = x => { const q = seasonOf(x.s); return q && q.m.includes(month); };
  const strength = x => seasonOf(x.s).v[month - 1];
  const fl = found.Plants.filter(on).sort((a, b) => strength(b) - strength(a)), known = found.Plants.filter(x => seasonOf(x.s)).length;
  const bd = birds.list.filter(x => on(x) && seasonOf(x.s).m.length <= 8).sort((a, b) => b.n - a.n);
  const E = renderExpected.E, items = (l, none) => l.length ? moreOf(l, q => `<ul class="plant">${q.map(x => `<li><button data-key="${esc(x.s.k)}"><b>${esc(x.s.e || x.s.n)}</b>${x.s.m ? ' · ' + esc(x.s.m) : ''}<br><span class="soft">${runs(seasonOf(x.s).m)}</span></button></li>`).join('')}</ul>`, 5) : `<p class="soft">${none}</p>`;
  el.innerHTML = folded('season', 'In season', `${MON[month - 1]}: ${fl.length} plant${fl.length === 1 ? '' : 's'} in flower${birds.state === 'ok' ? `, ${bd.length} seasonal birds` : ''}`, `<div class="month-row" role="group" aria-label="Month">${MON.map((m, i) => `<button data-m="${i + 1}" aria-label="${m}" aria-pressed="${i + 1 === month}">${m[0]}</button>`).join('')}</div>
    <h3>Plants in flower in ${MON[month - 1]}</h3>${items(fl, 'None of the plants recorded here have enough notes for this month.')}
    <p class="soft">${known} of the ${found.Plants.length} plants in this circle have enough flowering notes.</p>
    <h3>Seasonal birds in ${MON[month - 1]}</h3>${birds.state === 'load' ? '<p class="soft">Waiting for bird records.</p>' : birds.state === 'fail' ? '<p class="soft">Bird records could not be loaded.</p>' : items(bd, 'No strongly seasonal birds recorded here for this month.')}
    ${birds.state === 'ok' && E?.visit.length ? `<h3>When seasonal birds visit</h3>${moreOf(E.visit, calendar, 8)}<p class="soft">Darker months have more sightings in the Mumbai area. Includes recorded and expected birds.</p>` : ''}
    <p>Bird breeding months are not included. Ask an ecologist before cutting or pruning trees.</p>`);
  el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { month = +b.dataset.m; renderSeason(); $(`[data-m="${month}"]`).focus({preventScroll: true}); });
  el.querySelectorAll('[data-key]').forEach(b => b.onclick = () => openCard(D.byKey.get(b.dataset.key), null));
}

/* ---------- expected here, not recorded ---------- */
const LIKELY = .7, MAYBE = .5, NEAREST = 20;
// how the 500 m around the site looks, in the same terms as the surveyed places
function habitat() {
  const {lat, lon} = site, sh = new Map(coverShares(lat, lon, 500)), f = (...k) => Math.sqrt(k.reduce((t, q) => t + (sh.get(q) || 0), 0));
  const read = (a, m) => { const o = [], dx = (m.x1 - m.x0) / m.w, dy = (m.y1 - m.y0) / m.h, rx = 500 / kx(lat) / dx, ry = 500 / KY / dy, cx = (lon - m.x0) / dx - .5, cy = (m.y1 - lat) / dy - .5; for (let r = Math.max(0, Math.ceil(cy - ry)); r <= Math.min(m.h - 1, cy + ry); r++) for (let c = Math.max(0, Math.ceil(cx - rx)); c <= Math.min(m.w - 1, cx + rx); c++) if (((c - cx) / rx) ** 2 + ((r - cy) / ry) ** 2 <= 1) o.push(a[r * m.w + c]); return o; };
  const h = read(D.dem, D.demMeta).sort((a, b) => a - b), s = read(D.slope, D.meta), mid = h.length % 2 ? h[h.length >> 1] : (h[h.length / 2] + h[h.length / 2 - 1]) / 2;
  return [f(10), f(50), f(95, 90), f(80), f(20, 30, 40, 60), Math.log1p(Math.max(mid / 10, 0)) / 6, Math.min(s.reduce((a, b) => a + b, 0) / s.length, 25) / 25];
}
// chance of each bird, from places nearby with similar land
function birdChances() {
  const E = D.expected, me = habitat(), d = E.places.map(p => p[0].reduce((t, v, i) => t + (v - me[i]) ** 2, 0)), w = d.map(v => Math.exp(-v / .18)), sum = w.reduce((a, b) => a + b, 0), hit = E.base.map(v => v * .5), near = new Array(E.birds.length).fill(0);
  E.places.forEach((p, i) => p[1].forEach(b => { hit[b] += w[i]; }));
  d.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]).slice(0, NEAREST).forEach(([, i]) => E.places[i][1].forEach(b => { near[b]++; }));
  return E.birds.map((k, i) => ({s: D.byKey.get(k), p: hit[i] / (sum + .5), near: near[i]})).filter(x => x.s && !x.s.x);
}
function placesFor(c) {
  const P = [], tidal = c.mang.d <= 300 && c.h <= 10;
  if ((c.mang.d < 60 || c.lc === 95) && c.h <= 5) P.push('Creek edge, tidal land only');
  if (tidal) return [...P, SALT];
  if (c.flow < 100) P.push('Stream edge or moist ground');
  if (c.s >= 8 && c.lc !== 50) P.push('Hill slope or large open ground');
  if (c.lc === 50) P.push('Hedge, garden or small plot', 'Park or wide avenue');
  return P.length ? P : ['Park or wide avenue', 'Hill slope or large open ground'];
}
const inPlace = (x, p) => p === SALT ? (D.traits[x.n]?.w || '').includes('S') && (!x.place.startsWith('Creek') || x.form === 'Small tree') : x.place === p;
function expected(c) {
  const seen = new Set(birds.list.map(x => x.s.k)), here = new Set(found.Plants.map(x => x.s.n)), all = birdChances(), chance = new Map(all.map(x => [x.s.k, x.p]));
  const bird = all.filter(x => !seen.has(x.s.k) && x.p >= MAYBE).sort((a, b) => b.p - a.p);
  const local = new Set([...seen, ...bird.map(x => x.s.k)]); // birds recorded or expected here
  const eaters = n => (D.expected.links[n] || []).filter(q => local.has(q[0])).map(q => D.byKey.get(q[0])).sort((a, b) => (chance.get(b.k) || 0) - (chance.get(a.k) || 0));
  const tight = plot && plot.m2 < 4000 && c.lc === 50, full = (s, x) => ({s, n: s.n, form: x.form, place: x.place, eat: eaters(s.n), fly: (s.s || []).length}), rank = (a, b) => b.eat.length + b.fly - a.eat.length - a.fly;
  const places = c.lc === 80 ? [] : placesFor(c), used = new Set();
  const plants = places.flatMap(p => D.shortlist.filter(x => inPlace(x, p) && !used.has(x.n) && !here.has(x.n) && !(tight && x.form === 'Tree')).map(x => { used.add(x.n); return full(D.byName.get(x.n), {...x, place: p}); })).filter(x => x.s && !x.s.x).sort(rank);
  const listed = new Set(D.shortlist.map(x => x.n)), more = !places.length || places.includes(SALT) ? [] : D.species.filter(s => s.g === 'Plants' && s.o === 'Native to India' && !s.x && !listed.has(s.n) && !here.has(s.n)).map(s => full(s, {})).filter(x => x.eat.length >= 5).sort(rank).slice(0, 12);
  const visit = [...birds.list.map(x => ({s: x.s, seen: true})), ...bird.map(x => ({s: x.s, seen: false}))].filter(x => { const q = seasonOf(x.s); return q && q.m.length <= 8; }).sort((a, b) => (b.s.c || 0) - (a.s.c || 0));
  return {bird, likely: bird.filter(x => x.p >= LIKELY), maybe: bird.filter(x => x.p < LIKELY), plants, more, places, visit, eaters};
}
const kindOfVisit = m => m.includes(12) && m.includes(1) && !m.includes(7) ? 'Winter' : m.includes(7) && !m.includes(1) ? 'Monsoon' : 'Other';
const calendar = l => `<div class="cal"><span></span><span class="cal-m">${MON.map((m, i) => `<i${i + 1 === month ? ' class="now"' : ''}>${m[0]}</i>`).join('')}</span>${l.map(x => { const q = seasonOf(x.s); return `<button data-key="${esc(x.s.k)}">${esc(x.s.e || x.s.n)}</button><span class="cal-m" role="img" aria-label="${runs(q.m)}">${q.v.map((v, i) => `<i style="background:${q.m.includes(i + 1) ? `rgba(44,92,63,${(.35 + .65 * v / 100).toFixed(2)})` : '#eceae1'}"></i>`).join('')}</span>`; }).join('')}</div>`;
function renderExpected() {
  const el = $('#expected');
  if (!el) return;
  const c = renderExpected.c, E = renderExpected.E = expected(c), ok = birds.state === 'ok';
  if ($('#ideas')) renderIdeas(c);
  renderCheck(c);
  const bl = l => `<ul class="plant">${l.map(x => { const q = seasonOf(x.s); return `<li><button data-key="${esc(x.s.k)}"><b>${esc(nice(x.s))}</b>${x.s.m ? ' · ' + esc(x.s.m) : ''}<br><span class="soft">Seen at ${x.near} of the ${NEAREST} most similar places${q && q.m.length <= 8 ? ' · ' + runs(q.m) : ''}</span></button></li>`; }).join('')}</ul>`;
  el.innerHTML = folded('expected', 'Birds expected here', ok ? (E.likely.length || E.maybe.length ? `${E.likely.length} likely, ${E.maybe.length} possible, not yet recorded` : 'All likely birds are already recorded') : birds.state === 'load' ? 'Waiting for bird records' : 'Bird records could not be loaded',
    !ok ? '<p class="soft">This needs the bird records.</p>' : `<p>No one has recorded these birds in this circle, but the place suits them.</p>
    <h3>Likely · ${E.likely.length}</h3>${E.likely.length ? moreOf(E.likely, bl, 6) : '<p class="soft">Every bird we would call likely is already recorded.</p>'}
    ${E.maybe.length ? `<h3>Possible · ${E.maybe.length}</h3><details class="more-of"><summary>Show ${E.maybe.length}</summary>${bl(E.maybe)}</details>` : ''}`);
  el.querySelectorAll('[data-key]').forEach(b => b.onclick = () => openCard(D.byKey.get(b.dataset.key), null));
}
// food links on the species cards
function beeLinks(s, names) {
  const i = s.g === 'Plants' && beeInfo(s), l = i ? i.b.map(k => D.byKey.get(k)) : isBee(s) ? Object.entries(D.bees.plants).filter(([, v]) => v.b.includes(s.k)).map(([n]) => D.byName.get(n)).filter(q => q.o === 'Native to India') : [], nest = isBee(s) && NESTS[D.bees.bees[s.k]];
  if (!i && !isBee(s)) return '';
  l.sort((a, b) => (b.c || 0) - (a.c || 0));
  return (nest ? `<h3>Nesting</h3><p>${nest[0]} ${nest[1]}. ${nest[2]}</p>` : '') + (l.length ? `<h3>${i ? 'Bees that use its flowers' : 'Native plants it feeds on'}</h3><p>${names(l.slice(0, 16))}${l.length > 16 ? ` and ${l.length - 16} more` : ''}.</p>` : i ? '<h3>Bees</h3><p>Honey bees visited its flowers in a Maharashtra survey.</p>' : '') + (l.length || i ? '<p class="soft">Source: GloBI and two Maharashtra surveys. Many links are from other regions.</p>' : '');
}
function foodLinks(s) {
  const names = l => l.map(q => `<button class="link" data-go="${esc(q.k)}">${esc(q.e || q.n)}</button>`).join(', '), bee = beeLinks(s, names);
  const l = s.g === 'Plants' ? (D.expected.links[s.n] || []).map(q => D.byKey.get(q[0])) : s.g === 'Birds' ? Object.entries(D.expected.links).filter(([, v]) => v.some(q => q[0] === s.k)).map(([n]) => D.byName.get(n)).filter(q => q.o === 'Native to India') : [];
  if (!l.length) return bee;
  l.sort((a, b) => (b.c || 0) - (a.c || 0));
  return bee + `<h3>${s.g === 'Plants' ? 'Birds that feed on it' : 'Native plants it feeds on'}</h3><p>${names(l.slice(0, 16))}${l.length > 16 ? ` and ${l.length - 16} more` : ''}.</p><p class="soft">From published studies, many from other regions. Source: GloBI and two Indian surveys.</p>`;
}

/* ---------- bees ---------- */
// where each group of bees nests, and what that means for a design
const NESTS = {
  soil: ['Sweat bees', 'nest in the ground', 'Leave some sunny soil bare, unpaved and undug.'],
  wood: ['Carpenter bees', 'nest in dead wood and bamboo', 'Keep dead branches and old bamboo where it is safe.'],
  stem: ['Small carpenter bees', 'nest in dry hollow stems', 'Leave some dry stems standing instead of cutting everything back.'],
  hole: ['Leafcutter and wall bees', 'nest in small holes', 'Keep old walls and wood with small holes.'],
  hollow: ['Indian honey bee', 'nests in tree hollows', 'Keep old trees with hollows.'],
  shrub: ['Dwarf honey bee', 'hangs one small comb in shrubs', 'Keep some dense or thorny shrubs unpruned.'],
  open: ['Giant honey bee', 'hangs large combs high on trees and buildings', 'Do not burn or knock down combs. Keep people away and call a trained remover if there is a danger.'],
  guest: ['Cuckoo bees', 'lay eggs in the nests of other bees', 'They need healthy numbers of ground-nesting bees.'],
};
const isBee = s => !!D.bees.bees[s.k], beeInfo = s => D.bees.plants[s.n];
const beeMonths = s => seasonOf(s)?.m || beeInfo(s)?.m || [];
const beeCount = s => { const b = beeInfo(s).b.length; return b ? `feeds ${b} local bee${b > 1 ? 's' : ''}` : 'visited by honey bees'; };
function beeData(c) {
  const seen = found.Insects.filter(x => isBee(x.s)), here = found.Plants.filter(x => beeInfo(x.s) && x.s.o === 'Native to India').map(x => x.s).sort((a, b) => beeInfo(b).b.length - beeInfo(a).b.length), own = here.filter(s => beeMonths(s).length), few = own.length < 10;
  // too few here for a calendar: use every native bee plant of the Mumbai area
  const dated = few ? Object.keys(D.bees.plants).map(n => D.byName.get(n)).filter(s => s && !s.x && s.o === 'Native to India' && beeMonths(s).length) : own;
  const count = MON.map((_, i) => dated.filter(s => beeMonths(s).includes(i + 1)).length), least = Math.min(...count), lean = count.map((v, i) => [v, i + 1]).filter(q => q[0] === least).map(q => q[1]);
  const has = new Set(found.Plants.map(x => x.s.n)), used = new Set(), tight = plot && plot.m2 < 4000 && c.lc === 50, fills = s => lean.filter(m => beeMonths(s).includes(m)).length;
  const add = c.lc === 80 || c.res.d === 0 ? [] : placesFor(c).flatMap(p => D.shortlist.filter(x => inPlace(x, p) && !used.has(x.n) && !has.has(x.n) && !(tight && x.form === 'Tree')).map(x => { used.add(x.n); return D.byName.get(x.n); })).filter(s => s && !s.x && s.o === 'Native to India' && beeInfo(s)).sort((a, b) => fills(b) - fills(a) || beeInfo(b).b.length - beeInfo(a).b.length);
  return {seen, here, dated, count, lean, add, few, fills};
}
const BEENOTE = 'Bee and flower links come from the GloBI database and two Maharashtra surveys, many from other regions. Flowering months are rough. Nesting is general to each bee group. An ecologist must check this.';
const leanText = B => `${B.few ? `Too few are recorded here with known months, so this shows the ${B.dated.length} known across the Mumbai area` : `From the ${B.dated.length} recorded here with known months`}. Fewest in ${runs(B.lean)}${Math.min(...B.count) ? ' (yellow)' : ', when none is known to flower'}. Plants that flower then help most.`;
const nestList = c => `<ul class="protect">${['soil', 'wood', 'hollow', 'shrub', 'open'].filter(k => c.lc !== 95 || k !== 'soil').map(k => `<li><b>${NESTS[k][0]}</b> ${NESTS[k][1]}. ${NESTS[k][2]}</li>`).join('')}<li><b>All bees:</b> avoid spraying insecticide, above all while plants are in flower.</li></ul>`;
const beeFig = B => columns(B.count, MON.map(m => m[0]), {colour: i => B.lean.includes(i + 1) ? '#e0a526' : GREEN, label: 'Native bee plants in flower by month', w: 300});
function beeSection(c) {
  if (c.lc === 80) return '';
  const B = beeData(c), li = l => `<ul class="plant">${l.map(s => { const m = beeMonths(s); return `<li><button data-key="${esc(s.k)}"><b>${esc(nice(s))}</b>${s.m ? ' · ' + esc(s.m) : ''}<br><span class="soft">${cap(beeCount(s))}${m.length ? ' · flowers ' + runs(m).replace('All year', 'all year') : ''}</span></button></li>`; }).join('')}</ul>`;
  const link = s => `<button class="link" data-key="${esc(s.k)}">${esc(nice(s))}</button>`, fill = B.add.filter(B.fills).slice(0, 5);
  return `<section id="bees">${folded('bees', 'Bees', `${B.seen.length} recorded, ${B.here.length} native food plant${B.here.length === 1 ? '' : 's'}`, `<p>${B.seen.length ? `<b>Recorded here:</b> ${B.seen.map(x => link(x.s)).join(', ')}.` : 'No bee is recorded here.'} <span class="soft">Few people record bees, so more are likely.</span></p>
    ${B.here.length ? `<h3>Native bee plants recorded here</h3>${moreOf(B.here, li, 4)}` : ''}
    <h3>Bee food through the year</h3>${beeFig(B)}<p class="soft">Native bee plants in flower, by month. ${leanText(B)}</p>
    ${fill.length ? `<p><b>Good plants for that gap:</b> ${fill.map(link).join(', ')}.</p>` : c.res.d === 0 ? '<p>This is a protected area. Keep its wild flowers, dead wood and old trees rather than planting.</p>' : ''}
    <h3>Places to nest</h3>${nestList(c)}<p class="soft">${BEENOTE}</p>`)}</section>`;
}
function beeReport(R, F) {
  const B = R.bee; if (!B) return '';
  return `<h2>Bees</h2><div class="r-two r-even"><div>${F(`Native bee plants in flower, by month. ${leanText(B)}`, beeFig(B))}</div><div><p>${B.seen.length ? `Recorded here: ${B.seen.slice(0, 5).map(x => esc(nice(x.s))).join(', ')}${B.seen.length > 5 ? ` and ${B.seen.length - 5} more` : ''}.` : 'No bee is recorded here, but few people record bees.'}${B.add.length ? ` <b>Native plants to add for bees:</b> ${B.add.slice(0, 5).map(s => esc(nice(s)) + (B.fills(s) ? ` (flowers in ${runs(B.lean.filter(m => beeMonths(s).includes(m)))})` : '')).join(', ')}.` : ''}</p><p>Keep some bare soil, dead wood, old trees with hollows and dense shrubs for nests. Avoid insecticide.</p></div></div>`;
}

/* ---------- catalogue card ---------- */
let lastFocus = null;
function openModal(nav, body) {
  lastFocus = document.activeElement;
  $('#cat-nav').textContent = nav;
  $('#cat-body').innerHTML = body;
  $('#catalog').hidden = false;
  $('#cat-close').focus();
}
function closeModal() {
  openCard.run = (openCard.run || 0) + 1;
  if ($('#catalog').hidden) return;
  $('#catalog').hidden = true; stopCall();
  lastFocus?.focus?.();
}
$('#cat-close').onclick = closeModal;
$('#catalog').onclick = e => { if (e.target.id === 'catalog') closeModal(); };
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
  if (e.key === 'Tab' && !$('#catalog').hidden) {
    const f = [...$('#catalog').querySelectorAll('button, a[href], input, select')].filter(x => x.offsetParent);
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
  }
});
const GROUP_WORD = {Plants: 'Plant', Birds: 'Bird', Insects: 'Insect', Mammals: 'Mammal', Reptiles: 'Reptile', Amphibians: 'Amphibian'};
/* click a species photo to hear it */
const player = new Audio(); player.preload = 'none';
let playing = null;
function callState(t) {
  const b = $('#call'); if (!b) return;
  const on = playing === b.dataset.k; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
  b.querySelector('.call-tag').textContent = t || (on ? 'Playing · click to stop' : 'Click to hear it');
}
function stopCall() { playing = null; player.pause(); player.removeAttribute('src'); callState(); }
function toggleCall(k) {
  if (playing === k) return stopCall();
  playing = k; player.src = D.calls[k].u; callState('Loading sound…');
  player.play().catch(() => { if (playing === k) { playing = null; callState('This recording did not load. Try again.'); } });
}
player.onplaying = () => callState();
player.onended = stopCall;
$('#cat-body').addEventListener('click', e => { const go = e.target.closest('[data-go]'); if (go) { openCard(D.byKey.get(go.dataset.go), null); return; } const b = e.target.closest('#call'); if (b) toggleCall(b.dataset.k); });
const SOUNDS = new Set(['Birds', 'Amphibians', 'Mammals']);
function media(s, img, cred) {
  const c = D.calls[s.k];
  return (c ? `<button type="button" class="call" id="call" data-k="${esc(s.k)}" aria-pressed="false" aria-label="Hear ${esc(s.e || s.n)}">${img}<span class="call-tag">Click to hear it</span></button>` : img) + (cred || '')
    + (c ? `<div class="credit">Sound: ${esc(c.by)} · ${esc(c.lic)} · ${esc([c.b, c.c].filter(Boolean).join(', '))} · <a href="${esc(c.p)}" target="_blank" rel="noopener">${esc(c.src)}</a></div>` : SOUNDS.has(s.g) ? '<div class="credit">No free recording found for this species.</div>' : '');
}
/* the species card: pictures first, then why it matters, then a few facts, then the rest folded */
const DIAL = {
  ring: '<circle cx="25" cy="25" r="24"/>',
  height: '<path d="M11 40h28M29 40V25"/><circle cx="29" cy="18" r="9" fill="#cfe0d2"/><circle cx="16" cy="32.500" r="1.600" fill="currentColor"/><path d="M16 35v5" stroke-width="2.600"/>',
  light: '<circle cx="25" cy="25" r="8"/>' + [...Array(8)].map((_, i) => `<path d="M25 13V8.500" transform="rotate(${i * 45} 25 25)"/>`).join(''),
  half: '<circle cx="25" cy="25" r="8"/><path d="M25 17a8 8 0 0 0 0 16z" fill="currentColor"/>' + [...Array(8)].map((_, i) => `<path d="M25 13V8.500" transform="rotate(${i * 45} 25 25)"/>`).join(''),
  water: '<path d="M25 10c6 8 9 12 9 17a9 9 0 0 1-18 0c0-5 3-9 9-17z"/><path d="M16.500 29.500h17a9 9 0 0 1-17 0z" fill="#9cc3dd"/>',
  seen: '<path d="M8 25c5-8 11-11 17-11s12 3 17 11c-5 8-11 11-17 11S13 33 8 25z"/><circle cx="25" cy="25" r="5.500" fill="currentColor"/>',
  threat: '<path d="M25 9l13 5v10c0 8-5 14-13 17-8-3-13-9-13-17V14z"/>',
};
const monthDial = x => x.v.map((v, i) => { const a = i * 30 * Math.PI / 180 - Math.PI / 2, b = a + 26 * Math.PI / 180, q = (r, t) => (25 + r * Math.cos(t)).toFixed(1) + ' ' + (25 + r * Math.sin(t)).toFixed(1); return `<path d="M${q(20.5, a)}A20.500 20.500 0 0 1 ${q(20.5, b)}L${q(10.5, b)}A10.500 10.500 0 0 0 ${q(10.5, a)}Z" stroke="none" fill="${x.m.includes(i + 1) ? '#2D5A3D' : '#dedacd'}"/>`; }).join('');
const dial = (label, art, words) => `<div class="dial"><svg viewBox="0 0 50 50" aria-hidden="true">${DIAL.ring}${art}</svg><div><span>${label}</span><b>${words}</b></div></div>`;
function dials(s) {
  const t = D.traits[s.n] || {}, x = seasonOf(s), o = [];
  if (x) o.push(dial(x.t === 'f' ? 'Flowers' : 'Mostly seen', monthDial(x), runs(x.m)));
  if (t.h) o.push(dial('Height', DIAL.height, cap(tall(t))));
  if (t.s) o.push(dial('Light', t.s === 'S' ? DIAL.light : DIAL.half, LIGHT[t.s]));
  if (t.w) o.push(dial('Water', DIAL.water, waterText(t).split('; ')[0].replace(' once established', '')));
  if (o.length < 4) o.push(dial('Records in the Mumbai area', DIAL.seen, (s.c || 0).toLocaleString('en-IN')));
  if (o.length < 4) o.push(dial('Threat status', DIAL.threat, `<span class="${s.x ? 'o2' : ''}">${esc(s.t)}</span>`));
  return `<div class="dials">${o.slice(0, 4).join('')}</div>`;
}
// animals that use a plant, or plants that an animal uses
function relatives(s) {
  const far = (a, b) => (b.c || 0) - (a.c || 0), good = l => [...new Set(l.filter(Boolean))].filter(q => !q.x).sort(far);
  if (s.g === 'Plants') {
    const b = good((D.expected.links[s.n] || []).map(q => D.byKey.get(q[0]))), f = good((s.s || []).map(q => D.byName.get(q[0]))), h = good((beeInfo(s)?.b || []).map(k => D.byKey.get(k)));
    return {title: 'Who uses it', counts: [[b.length, 'bird', 'birds'], [(s.s || []).length, 'butterfly or moth', 'butterflies or moths'], [h.length, 'bee', 'bees']], list: [...b.slice(0, 4).map(q => [q, 'bird']), ...f.slice(0, 3).map(q => [q, 'butterfly or moth']), ...h.slice(0, 2).map(q => [q, 'bee'])]};
  }
  const l = s.g === 'Birds' ? good(Object.entries(D.expected.links).filter(([, v]) => v.some(q => q[0] === s.k)).map(([n]) => D.byName.get(n))) : isBee(s) ? good(Object.entries(D.bees.plants).filter(([, v]) => v.b.includes(s.k)).map(([n]) => D.byName.get(n))) : good((s.p || []).map(n => D.byName.get(n)));
  const native = l.filter(q => q.o === 'Native to India');
  return {title: 'Native plants it feeds on', counts: [], list: native.slice(0, 8).map(q => [q, '']), native};
}
// one clear verdict, one short line, and a few big numbers
function verdict(s, R) {
  const names = l => { const n = l.slice(0, 3).map(q => esc(nice(q))); return n.length > 1 ? n.slice(0, -1).join(', ') + ' or ' + n.at(-1) : n[0]; }, t = D.traits[s.n] || {}, short = D.shortlist.find(q => q.n === s.n);
  const PLACE = {'Hill slope or large open ground': 'hill slopes and large open ground', 'Stream edge or moist ground': 'stream edges and moist ground', 'Hedge, garden or small plot': 'hedges, gardens and small plots', 'Park or wide avenue': 'parks and wide avenues', 'Creek edge, tidal land only': 'tidal creek edges only'};
  let v = ['', '', ''];
  if (s.x) v = ['stop', 'Protect it', `${esc(s.t)}. Leave it where it lives and call an ecologist.`];
  else if (s.g === 'Plants') v = INVASIVE.has(s.n) ? ['stop', 'Do not plant', 'It spreads and crowds out local plants.']
    : short ? ['go', 'Good to plant · draft', `For ${PLACE[short.place] || short.place.toLowerCase()}.`]
    : s.o === 'Native to India' ? ['go', 'Keep it', 'Native to India. Keep it if it grows on your site.']
    : s.o === 'Introduced' ? ['wait', 'Keep, but do not add more', 'Listed as introduced. Choose native plants for new planting.'] : ['wait', 'Check first', 'We could not confirm whether it is native.'];
  else if (isBee(s) && NESTS[D.bees.bees[s.k]]) { const q = NESTS[D.bees.bees[s.k]]; v = ['go', 'How to help it', q[2]]; }
  else if (R.list.length) v = ['go', 'How to help it', `Keep or plant ${names(R.native)}.`];
  const big = R.counts.filter(q => q[0]).map(q => [q[0], q[0] > 1 ? q[2] : q[1]]); if (R.native?.length) big.push([R.native.length, `native food plant${R.native.length > 1 ? 's' : ''}`]);
  return (v[1] ? `<div class="verdict v-${v[0]}"><b>${v[1]}</b><span>${v[2]}</span></div>` : '') + (t.x ? `<p class="caution"><b>Caution:</b> ${esc(t.x)}</p>` : '')
    + (big.length && !INVASIVE.has(s.n) ? `<div class="big"><h3>${s.g === 'Plants' ? 'Feeds' : 'Eats from'}</h3><div>${big.map(([n, w]) => `<span><b>${n}</b>${w}</span>`).join('')}</div></div>` : '');
}
// where the precise records are, inside the pilot area
function recordMap(s) {
  if (s.x) return '<p class="soft">Its locations are hidden to protect it.</p>';
  const i = D.species.indexOf(s), l = D.records.filter(q => q[0] === i); if (!l.length) return '';
  const x0 = 72.77, x1 = 72.99, y0 = 18.885, y1 = 19.322, k = kx(19.1) / KY, w = 220, sc = w / ((x1 - x0) * k), h = Math.round((y1 - y0) * sc), X = v => ((v - x0) * k * sc).toFixed(1), Y = v => ((y1 - v) * sc).toFixed(1);
  const path = g => parts(g).flatMap(q => q.type === 'Polygon' ? q.coordinates : []).map(q => 'M' + q.map(c => X(c[0]) + ' ' + Y(c[1])).join('L') + 'Z').join('');
  recordMap.base ??= D.watersheds.features.map(f => `<path d="${path(f.geometry)}" fill="none"/>`).join('') + D.reserves.features.filter(f => !isEsz(f)).map(f => `<path d="${path(f.geometry)}" fill="#cfe0d2"/>`).join('');
  return `<figure class="rec-map"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${l.length} mapped records">${recordMap.base}${l.slice(0, 400).map(q => `<circle cx="${X(q[1])}" cy="${Y(q[2])}" r="3.200"/>`).join('')}${site ? `<path class="here" d="M${X(site.lon)} ${(Y(site.lat) - 8).toFixed(1)}v16M${(X(site.lon) - 8).toFixed(1)} ${Y(site.lat)}h16"/>` : ''}</svg><figcaption><b>Where it was recorded</b><br>Red dots: ${l.length} precise record${l.length > 1 ? 's' : ''}. Green: protected forest. Lines: river watersheds.${site ? ' Cross: your site.' : ''}</figcaption></figure>`;
}
const thumbOf = q => `<span class="thumb"${titleOf(q) ? ` data-t="${esc(titleOf(q))}"` : ''}></span>`;
async function openCard(s, n) {
  if (!s) return;
  stopCall();
  const me = openCard.run = (openCard.run || 0) + 1, idx = D.species.indexOf(s) + 1, ori = s.o ? ORI[s.o] : null, R = relatives(s), why = verdict(s, R), name = esc(nice(s));
  const facts = row('Family', esc(s.f || 'Unknown')) + (s.a ? row('Also called', esc(s.a.slice(0, 4).join(', '))) : '') + (s.h ? row('Hindi', esc(s.h)) : '') + row('Threat status', `<span class="${s.x ? 'o2' : ''}">${esc(s.t)}</span>`)
    + (n ? row('Records in circle', n.toLocaleString('en-IN')) : '') + row('Records in the Mumbai area', (s.c || 0).toLocaleString('en-IN')) + traitRows(s);
  const more = `${facts}${seasonBars(s)}${foodLinks(s)}${s.s ? `<h3>Butterflies and moths that use it</h3><p class="soft">${s.s.map(x => esc(x[1] || x[0])).join(', ')}</p>` : ''}${s.p ? `<h3>Caterpillar food plants recorded nearby</h3><p class="soft">${s.p.map(x => `<i>${esc(x)}</i>`).join(', ')}</p>` : ''}`;
  const wiki = !!(s.w && s.w.startsWith(WIKI)), none = '<div class="noimg">No free photo found</div>';
  openModal(`Species catalogue · ${String(idx).padStart(4, '0')} / ${D.species.length}`, `<div class="card2">
    <div class="pics"><div class="real" id="cat-pic">${media(s, wiki ? '<div class="noimg">Loading photo…</div>' : none)}</div></div>
    <div class="tell"><div class="catalog-eyebrow ${ori ? ori[0] : ''}" style="${ori ? '' : 'color:var(--green)'}">${esc(s.o ? s.o + ' · ' : '')}${GROUP_WORD[s.g] || s.g}</div>
      <div class="catalog-title" id="cat-title">${name}</div>${s.m ? `<div class="mar" lang="mr">${esc(s.m)}</div>` : ''}<div class="catalog-sci">${esc(s.n)}</div>
      ${why || '<div id="cat-wiki"></div>'}
      ${dials(s)}
      <details class="more-of"><summary>More about this species</summary>${why ? '<div id="cat-wiki"></div>' : ''}${recordMap(s)}${more}</details></div></div>
    ${R.list.length ? `<div class="rel-strip"><h3>${R.title}</h3><div>${R.list.map(([q, kind]) => `<button data-go="${esc(q.k)}">${thumbOf(q)}<b>${esc(nice(q))}</b>${kind ? `<span>${kind}</span>` : ''}</button>`).join('')}</div><p class="soft">Found in the Mumbai area. Links are from published studies. Open a species for its photo credit.</p></div>` : ''}
    <div class="catalog-footer"><span>Source: GBIF records · Kew WCVP · GRIIS · IUCN via GBIF${s.w ? ' · Wikipedia' : ''}</span><span>BIO·X</span></div>`);
  $('.catalog-card').scrollTop = 0;
  const live = () => me === openCard.run && !$('#catalog').hidden && $('#cat-pic');
  getPhotos([s, ...R.list.map(q => q[0])]).then(() => {
    if (!live()) return;
    const ph = PHOTO.get(titleOf(s));
    $('#cat-pic').innerHTML = ph ? media(s, `<img src="${esc(ph.src)}" alt="Photo of ${name}">`, `<div class="credit"><b>Photo</b> ${credit(ph).replace(/^Photo: /, '').replace('>Wikimedia Commons<', '>source<')}</div>`) : media(s, titleOf(s) && !PHOTO.has(titleOf(s)) ? '<div class="noimg">The photo could not be loaded. Check the internet, then open this card again.</div>' : none);
    callState(); fillThumbs($('#cat-body'));
  });
  if (!wiki) return;
  let text = '';
  try {
    const w = await fetch('https://en.wikipedia.org/api/rest_v1/page/summary/' + s.w.slice(WIKI.length)).then(r => r.ok ? r.json() : {});
    const ex = (w.extract || '').match(/^.{0,420}[.](?=\s|$)/s)?.[0] || (w.extract || '').slice(0, 420);
    if (ex) text = `<div class="note"><b style="color:var(--ink)">From Wikipedia:</b> ${esc(ex)} <a href="${esc(s.w)}" target="_blank" rel="noopener">Read more</a><br><span style="font-size:10px">Text CC BY-SA 4.0. Wikipedia text is not checked by an expert.</span></div>`;
  } catch (e) { text = `<div class="note"><a href="${esc(s.w)}" target="_blank" rel="noopener">Read on Wikipedia</a></div>`; }
  if (live() && $('#cat-wiki')) $('#cat-wiki').innerHTML = text;
}
function about() {
  openModal('About BIO·X', `<div class="about"><p class="soft">Version 6.0, 2 January 2027. This version has 17 map layers, including Satellite view and DP 2034 sheet. If you see fewer, ask for the new link.</p>
    <h3>Goal</h3><p>Help retain and preserve the local ecosystem. Every layer is here because it explains which species can live on a site and how a design can protect them.</p>
    <h3>What this pilot covers</h3><ul><li>Greater Mumbai, from Colaba to Dahisar and Mulund, with Sanjay Gandhi National Park and part of Mira-Bhayandar.</li><li>Plants, insects and animals recorded in this area, at records accurate to 250 m. Birds come live from GBIF.</li><li>Terrain from a 30 m elevation model, land cover from tree heights and 2026 satellite pictures, streams and watersheds calculated from terrain.</li><li>Land cover: we compared 360 random places with satellite pictures. The map was right at about 3 of 4. Bare soil may show as paved.</li><li>Buildings: 7.4 lakh outlines. Of 236 built-up places we checked, half lie inside an outline and about 3 in 4 are within 4 m of one, so some buildings are still missing. Most outlines were traced by computer from satellite pictures and can be a few metres off. New buildings may be absent. Nearly all heights in 3D are estimates.</li><li>Rain collection and runoff use published shares for roofs, paving and soil. They are rough and not checked on any site.</li></ul>
    <h3>Please keep in mind</h3><ul><li>No record does not mean a species is absent.</li><li>Ward edges come from OpenStreetMap and are not official.</li><li>People by ward are from the 2011 census, so they are old. Parks come from BMC’s garden list as points, without their size. In a test on 95 parks with a matching name in OpenStreetMap, about half were within 70 m.</li><li>Micro-watershed edges agree well, not exactly, with the watersheds we calculated.</li>${document.documentElement.dataset.wind === 'off' ? '' : '<li>Wind paths are a simplified simulation, using Mumbai airport wind reports for 2021 to 2025.</li>'}${DP.off ? '' : '<li>Planning details are read live from the map service of BMC’s DP 2034 page. They are not a DP remark. Get the official remark before you design.</li>'}<li>Locations of threatened species are hidden to protect them.</li><li>Forest reserve boundaries come from OpenStreetMap and are not official.</li><li>Seasons come from dated sightings and volunteer flowering notes. They do not show breeding.</li><li>Slope and aspect are unreliable inside the built-up city.</li><li>Native status, planting ideas and protection advice need review by a botanist or ecologist.</li><li>Soil is a rough estimate from a worldwide model, and does not cover the south of the city yet. Aquifers are not available yet.</li><li>Rain is from the nearer of the Santacruz and Colaba weather stations. The app does not predict flooding.</li><li>Green corridors are draft links. The exact routes are not proven.</li></ul>
    <h3>Who made it</h3><p>Concept and design by Ar. Anish. BIO·X, Mumbai pilot, first draft, 2026. Please name BIO·X and the maker when you show or cite it.</p>
    <h3>Sources</h3><p class="soft">GBIF.org · Kew World Checklist of Vascular Plants · GRIIS India · IUCN Red List via GBIF · HOSTS, Natural History Museum London · Global Biotic Interactions (GloBI) · Wikidata and Wikipedia · Copernicus DEM · ESA WorldCover 2021 · Copernicus Sentinel-2 2026 · Meta and World Resources Institute tree heights · OpenLandMap-soildb · India Meteorological Department · Mumbai airport reports from Iowa Environmental Mesonet · Climate.OneBuilding weather files · ${HAS_SAT ? 'Esri World Imagery · ' : ''} OpenStreetMap contributors · Google and Microsoft building outlines, combined by VIDA. The full list is in the project's references document.</p>
    <p class="soft">Most precisely located species records are licensed for non-commercial use only.</p></div>`);
}

/* ---------- map drawing for reports and downloads ---------- */
// draws one square map, centred on the site, into a canvas area
function painter(x, ox, oy, size, half, u) {
  const m = D.meta, k = size / (2 * half), X = lon => ox + size / 2 + (lon - site.lon) * kx(site.lat) * k, Y = lat => oy + size / 2 - (lat - site.lat) * KY * k;
  const P = {
    X, Y, k,
    begin() { x.save(); x.beginPath(); x.rect(ox, oy, size, size); x.fillStyle = '#fff'; x.fill(); x.clip(); },
    end() { x.restore(); x.setLineDash([]); x.strokeStyle = '#0E0E0C'; x.lineWidth = 3 * u; x.strokeRect(ox + 1, oy + 1, size - 2, size - 2); },
    grid(colour, alpha, m = D.meta) {
      const f = windowOf(half, m), cv = document.createElement('canvas'); cv.width = f.w; cv.height = f.h;
      const g = cv.getContext('2d'), im = g.createImageData(f.w, f.h);
      for (let r = 0; r < f.h; r++) for (let c = 0; c < f.w; c++) { const h = colour((f.r0 + r) * m.w + f.c0 + c); if (h) { const v = parseInt(h.slice(1), 16); im.data.set([v >> 16, v >> 8 & 255, v & 255, 255], (r * f.w + c) * 4); } }
      g.putImageData(im, 0, 0);
      x.imageSmoothingEnabled = false; x.globalAlpha = alpha; x.drawImage(cv, X(f.x0), Y(f.y1), X(f.x1) - X(f.x0), Y(f.y0) - Y(f.y1)); x.globalAlpha = 1;
    },
    // smooth drawing: colour(i) for every pixel of the map, i counts pixels row by row
    pixels(colour, alpha) {
      const cv = document.createElement('canvas'); cv.width = cv.height = size; const g = cv.getContext('2d'), im = g.createImageData(size, size), a = im.data;
      for (let i = 0, q = 0; i < size * size; i++, q += 4) { const v = colour(i); if (v < 0) continue; a[q] = v >> 16; a[q + 1] = v >> 8 & 255; a[q + 2] = v & 255; a[q + 3] = 255; }
      g.putImageData(im, 0, 0); x.globalAlpha = alpha; x.drawImage(cv, ox, oy); x.globalAlpha = 1;
    },
    photo(l) { x.imageSmoothingEnabled = true; if (!l.length) { x.fillStyle = '#46453E'; x.font = `${30 * u}px sans-serif`; x.fillText('Satellite picture could not be loaded', ox + 220 * u, oy + size * .4); } l.forEach(t => x.drawImage(t.im, X(t.x0), Y(t.y1), X(t.x1) - X(t.x0) + .5, Y(t.y0) - Y(t.y1) + .5)); },
    shade(alpha) { const h = relief(size, half); P.pixels(i => { const v = Math.round(255 * h.light[i]); return v << 16 | v << 8 | v; }, alpha); },
    path(l) { l.forEach((q, i) => x[i ? 'lineTo' : 'moveTo'](X(q[0]), Y(q[1]))); },
    line(l, c, w, dash) { x.beginPath(); P.path(l); x.strokeStyle = c; x.lineWidth = w * u; x.setLineDash((dash || []).map(v => v * u)); x.stroke(); },
    each(fs, c, w, dash) { fs.forEach(f => parts(f.geometry).forEach(q => (q.type === 'Polygon' ? q.coordinates : q.type === 'LineString' ? [q.coordinates] : []).forEach(l => P.line(l, typeof c === 'function' ? c(f) : c, typeof w === 'function' ? w(f) : w, dash)))); },
    fill(fs, c, alpha) { x.globalAlpha = alpha; fs.forEach(f => parts(f.geometry).forEach(q => { if (q.type !== 'Polygon') return; x.beginPath(); q.coordinates.forEach(P.path); x.fillStyle = typeof c === 'function' ? c(f) : c; x.fill('evenodd'); })); x.globalAlpha = 1; },
    label(t, lat, lon) { x.setLineDash([]); x.font = `bold ${30 * u}px sans-serif`; x.textAlign = 'center'; const w = x.measureText(t).width / 2 + 8 * u, cx = Math.max(ox + w, Math.min(ox + size - w, X(lon))); x.lineWidth = 8 * u; x.lineJoin = 'round'; x.strokeStyle = '#fff'; x.strokeText(t, cx, Y(lat)); x.fillStyle = '#4b0a7a'; x.fillText(t, cx, Y(lat)); x.textAlign = 'left'; },
    dot(lat, lon, r, c) { x.beginPath(); x.arc(X(lon), Y(lat), r * u, 0, 7); x.fillStyle = c; x.fill(); x.lineWidth = 1.5 * u; x.setLineDash([]); x.strokeStyle = '#fff'; x.stroke(); },
    roads(c = '#6b675d') { P.each(D.roads.features, c, f => f.properties.class === 'Highway' ? 6 : 2.5); },
    circle(c = '#0E0E0C') { x.beginPath(); x.arc(ox + size / 2, oy + size / 2, radius * k, 0, 7); x.setLineDash([12 * u, 9 * u]); x.strokeStyle = c; x.lineWidth = 3 * u; x.stroke(); },
    site(w = 5) { if (plot) P.line(plot.ring, '#A5321C', w); else P.dot(site.lat, site.lon, 10, '#A5321C'); },
    scale() {
      const nice = [10, 20, 50, 100, 200, 500, 1000, 2000].filter(v => v * k < size * .35).at(-1) || 10, bx = ox + 22 * u, by = oy + size - 24 * u;
      x.setLineDash([]); x.fillStyle = 'rgba(251,250,246,.9)'; x.fillRect(ox + 10 * u, by - 40 * u, Math.max(nice * k, 90 * u) + 26 * u, 54 * u);
      x.fillStyle = '#0E0E0C'; x.fillRect(bx, by, nice * k, 5 * u); x.textAlign = 'left'; x.font = `${26 * u}px sans-serif`; x.fillText(nice < 1000 ? nice + ' m' : nice / 1000 + ' km', bx, by - 10 * u);
    },
    north() {
      const r = ox + size, t = oy; x.fillStyle = 'rgba(251,250,246,.9)'; x.fillRect(r - 66 * u, t + 12 * u, 54 * u, 84 * u);
      x.fillStyle = '#0E0E0C'; x.beginPath(); x.moveTo(r - 39 * u, t + 20 * u); x.lineTo(r - 24 * u, t + 58 * u); x.lineTo(r - 54 * u, t + 58 * u); x.fill();
      x.font = `bold ${28 * u}px sans-serif`; x.textAlign = 'center'; x.fillText('N', r - 39 * u, t + 88 * u); x.textAlign = 'left';
    },
  };
  return P;
}
// the block of grid squares covering a square of half-width "half" around the site
function windowOf(half, m = D.meta) {
  const dx = (m.x1 - m.x0) / m.w, dy = (m.y1 - m.y0) / m.h, clip = (v, n) => Math.max(0, Math.min(n, v));
  const c0 = clip(Math.floor((site.lon - half / kx(site.lat) - m.x0) / dx), m.w - 1), c1 = clip(Math.ceil((site.lon + half / kx(site.lat) - m.x0) / dx), m.w);
  const r0 = clip(Math.floor((m.y1 - site.lat - half / KY) / dy), m.h - 1), r1 = clip(Math.ceil((m.y1 - site.lat + half / KY) / dy), m.h);
  return {c0, r0, w: c1 - c0, h: r1 - r0, dx, dy, x0: m.x0 + c0 * dx, x1: m.x0 + c1 * dx, y1: m.y1 - r0 * dy, y0: m.y1 - r1 * dy};
}
// smooth surface through the map squares (cubic B-spline), n x n pixels around the site
function surface(a, m, half, n) {
  const dx = (m.x1 - m.x0) / m.w, dy = (m.y1 - m.y0) / m.h, lim = (v, t) => Math.max(0, Math.min(t - 1, v)), out = new Float32Array(n * n);
  const line = (at, size) => { const o = new Int32Array(n * 4), w = new Float32Array(n * 4); for (let i = 0; i < n; i++) { const g = at(i), b = Math.floor(g), t = g - b, u = 1 - t; [u * u * u, 3 * t * t * t - 6 * t * t + 4, 3 * u * u * u - 6 * u * u + 4, t * t * t].forEach((v, j) => { o[i * 4 + j] = lim(b - 1 + j, size); w[i * 4 + j] = v / 6; }); } return [o, w]; };
  const [co, cw] = line(j => (site.lon + ((j + .5) / n * 2 - 1) * half / kx(site.lat) - m.x0) / dx - .5, m.w), [ro, rw] = line(i => (m.y1 - site.lat + ((i + .5) / n * 2 - 1) * half / KY) / dy - .5, m.h), rows = new Map();
  const across = r => { if (!rows.has(r)) { const l = new Float32Array(n), b = r * m.w; for (let j = 0, q = 0; j < n; j++, q += 4) l[j] = a[b + co[q]] * cw[q] + a[b + co[q + 1]] * cw[q + 1] + a[b + co[q + 2]] * cw[q + 2] + a[b + co[q + 3]] * cw[q + 3]; rows.set(r, l); } return rows.get(r); };
  for (let i = 0; i < n; i++) { const L4 = [0, 1, 2, 3].map(k => across(ro[i * 4 + k])), [a0, a1, a2, a3] = rw.subarray(i * 4, i * 4 + 4); for (let j = 0; j < n; j++) out[i * n + j] = L4[0][j] * a0 + L4[1][j] * a1 + L4[2][j] * a2 + L4[3][j] * a3; }
  return out;
}
let reliefCache = new Map();
// heights in metres, light from the north-west, and facing direction, for every pixel
function relief(n, half) {
  const key = n + '/' + half; if (reliefCache.has(key)) return reliefCache.get(key);
  const h = surface(D.dem, D.demMeta, half, n), light = new Float32Array(n * n), face = new Uint8Array(n * n), px = 2 * half / n, ze = Math.cos(Math.PI / 4);
  for (let i = 0; i < h.length; i++) h[i] /= 10;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const i = r * n + c, a = c ? i - 1 : i, b = c < n - 1 ? i + 1 : i, u = r ? i - n : i, d = r < n - 1 ? i + n : i, gx = (h[b] - h[a]) / ((b - a) * px || 1), gy = (h[u] - h[d]) / ((d - u) / n * px || 1), k = Math.hypot(1, gx, gy);
    light[i] = Math.max(0, Math.min(1, (ze + (gx - gy) * .5) / k)); // sun 45 degrees high, from the north-west
    face[i] = Math.hypot(gx, gy) < .0524 ? 0 : Math.floor((((Math.atan2(-gx, -gy) * 180 / Math.PI + 360) % 360 + 22.5) % 360) / 45) + 1;
  }
  const o = {h, light, face}; if (reliefCache.size > 3) reliefCache.clear(); reliefCache.set(key, o); return o;
}
const num = c => parseInt(c.slice(1), 16);
// is each pixel water, from the 10 m land cover
function wet(n, half) { const m = D.fine, o = new Uint8Array(n * n); for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) o[r * n + c] = coverAt(site.lat - ((r + .5) / n * 2 - 1) * half / KY, site.lon + ((c + .5) / n * 2 - 1) * half / kx(site.lat)) === 80 ? 1 : 0; return o; }
const VIEW = () => radius * 1.08;
function plan(px) {
  const cv = document.createElement('canvas'), x = cv.getContext('2d'), u = px / 1000; cv.width = cv.height = px;
  const frame = (ox, oy, size, half, inset) => {
    const P = painter(x, ox, oy, size, half, u); P.begin();
    if (repWin) P.grid(i => (FINE[repWin.a[i]] || [])[1], .45, repWin.m); else P.grid(i => (LC[D.lc10[i]] || [])[1], .38, D.fine); P.roads();
    P.each(D.reserves.features.filter(f => !isEsz(f)), '#1e6b36', 5); P.each(D.reserves.features.filter(isEsz), '#c77d0a', 4, [14, 10]);
    P.each(D.streams.features, '#0b5cad', f => f.properties.km2 > 2 ? 4 : 2); P.each(D.rivers.features, '#0b5cad', 5);
    if (!inset) P.circle();
    P.site(inset ? 7 : 5); P.scale(); P.end();
    return P;
  };
  const P = frame(0, 0, px, VIEW());
  if (plot) { const reach = Math.max(...plot.pts.map(q => metres(site.lat, site.lon, q[0], q[1]))); if (reach < radius * .4) frame(px * .64, px * .64, px * .36, reach * 1.35, true); }
  P.north();
  return cv.toDataURL('image/png');
}

/* ---------- map layers for the report and for download ---------- */
const RAMP = ['#f3ead8', '#e0c9a0', '#c7a266', '#9f7638', '#6b4a1d'];
// five height bands on round numbers, with contour lines that match them
function heightSteps() {
  const h = relief(300, VIEW()).h; let lo = Infinity, hi = -Infinity;
  for (const v of h) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const step = [5, 10, 20, 25, 50, 100].find(v => (hi - lo) / v <= 14) || 100, base = Math.floor(lo / step) * step;
  let s = step; while (base + 5 * s < hi) s += step;
  return {lo: base, s, hi, step};
}
const OSM = '© OpenStreetMap contributors, ODbL', DEM = 'Copernicus DEM, 30 m', LCS = 'BIO·X, from Meta and WRI tree heights, Sentinel-2 2026, OpenStreetMap and ESA WorldCover 2021';
const SHEETS = [
  {id: 'sat', n: 'Satellite view', src: SAT.by, plain: true, paint: P => P.photo(satTiles), key: () => []},
  {id: 'land', n: 'Land cover', src: LCS, grid: 'lc10', fine: true, about: Object.entries(LC).map(([k, v]) => k + '=' + v[0]).join(', '), paint: P => repWin ? P.grid(i => (FINE[repWin.a[i]] || [])[1], .85, repWin.m) : P.grid(i => (LC[D.lc10[i]] || [])[1], .8, D.fine), key: () => { if (repWin) { const on = new Set(repWin.a); return [10, 95, 30, 60, 80, 51, 52, 50].filter(k => on.has(k)).map(k => [FINE[k][1], FINE[k][0]]); } const f = windowOf(VIEW(), D.fine), on = new Set(); for (let r = 0; r < f.h; r++) for (let c = 0; c < f.w; c++) on.add(D.lc10[(f.r0 + r) * D.fine.w + f.c0 + c]); return Object.entries(LC).filter(([k]) => on.has(+k)).map(([, a]) => [a[1], a[0]]); }},
  {id: 'links', n: 'Green corridors, draft', src: 'Calculated from the BIO·X land cover map, with bird crossing rates from Shimazaki et al. 2016', vec: () => D.links, paint: P => { P.grid(patchColour, .75); P.each(D.links.features, '#fff', 11); P.each(D.links.features, f => f.properties.main ? LINKS.main : LINKS.other, 7); }, key: () => [[PATCH.big, 'Green patch, 5 hectares or more'], [PATCH.small, 'Small green patch'], [LINKS.main, 'Main link'], [LINKS.other, 'Other link']]},
  {id: 'water', n: 'Water bodies and mangroves', src: OSM, vec: () => D.water, paint: P => { P.fill(D.water.features, f => WATER[f.properties.kind], .85); P.each(D.water.features, f => WATER[f.properties.kind], 4); }, key: () => [[WATER.water, 'Water'], [WATER.mangrove, 'Mangroves'], [WATER.wetland, 'Other wetlands']]},
  {id: 'streams', n: 'Streams and rivers', src: 'Streams calculated from ' + DEM + '; rivers ' + OSM, vec: () => ({features: [...D.streams.features.map(f => ({...f, properties: {...f.properties, layer: 'calculated stream'}})), ...D.rivers.features.map(f => ({...f, properties: {...f.properties, layer: 'mapped river'}}))]}), paint: P => { P.each(D.streams.features, '#5b9bd5', f => f.properties.km2 > 2 ? 5 : 3); P.each(D.rivers.features, '#0b3f7d', 7); }, key: () => [['#5b9bd5', 'Stream, calculated'], ['#0b3f7d', 'River, mapped']]},
  {id: 'watershed', n: 'River watersheds', src: 'Calculated from ' + DEM, vec: () => D.watersheds, paint: P => { P.each(D.streams.features, '#5b9bd5', 2.5); P.each(mainRivers(), '#0b5cad', 7); P.each(D.watersheds.features, '#6a0dad', 7); const h = VIEW(), a = h / kx(site.lat), b = h / KY; D.watersheds.features.forEach(f => { const p = roomIn(f.geometry, {w: site.lon - a, e: site.lon + a, s: site.lat - b, n: site.lat + b}); if (p && p.d > h * .06) P.label(f.properties.name, p.lat, p.lon); }); }, key: () => [['#6a0dad', 'Watershed edge'], ['#0b5cad', 'Main river'], ['#5b9bd5', 'Stream']]},
  {id: 'micro', n: 'Micro-watersheds', src: 'OpenCity. The file does not name its maker', vec: () => D.micro, paint: P => { P.each(D.streams.features, '#5b9bd5', 2.5); P.each(D.micro.features, '#a0459b', 6, [14, 9]); const h = VIEW(), a = h / kx(site.lat), b = h / KY; D.micro.features.forEach(f => { const p = roomIn(f.geometry, {w: site.lon - a, e: site.lon + a, s: site.lat - b, n: site.lat + b}); if (p && p.d > h * .06) P.label(f.properties.code, p.lat, p.lon); }); }, key: () => [['#a0459b', 'Micro-watershed edge'], ['#5b9bd5', 'Stream, calculated']]},
  {id: 'height', n: 'Height', src: DEM + ', drawn smooth', grid: 'height', about: 'metres above sea level', paint: (P, n) => {
    const q = heightSteps(), {h, light} = relief(n, VIEW()), band = RAMP.map(num), t = n > 1000 ? 2 : 1;
    P.pixels(i => { const c = band[Math.max(0, Math.min(4, Math.floor((h[i] - q.lo) / q.s)))], k = .72 + .4 * light[i], f = v => Math.min(255, v * k) | 0; return f(c >> 16) << 16 | f(c >> 8 & 255) << 8 | f(c & 255); }, 1);
    P.pixels(i => { const v = Math.floor(h[i] / q.step); for (let j = 1; j <= t; j++) if ((i % n + j < n && Math.floor(h[i + j] / q.step) !== v) || (i + j * n < n * n && Math.floor(h[i + j * n] / q.step) !== v)) return 0x5a3a12; return -1; }, .65);
  }, key: () => { const h = heightSteps(); return [...RAMP.map((c, i) => [c, `${h.lo + i * h.s} to ${h.lo + (i + 1) * h.s} m`]).slice(0, Math.ceil((h.hi - h.lo) / h.s)), ['#5a3a12', `Contour every ${h.step} m`]]; }},
  {id: 'slope', n: 'Slope', src: 'Calculated from ' + DEM + ', drawn smooth', grid: 'slope', about: 'degrees', paint: (P, n) => { const v = surface(D.slope, D.meta, VIEW(), n), w = wet(n, VIEW()), c = SL.map(s => num(s[2])); P.pixels(i => w[i] ? -1 : c[SL.findIndex(s => v[i] < s[0])], .85); }, key: () => SL.map(s => [s[2], s[1]])},
  {id: 'aspect', n: 'Aspect', src: 'Calculated from ' + DEM + ', drawn smooth', grid: 'aspect', about: AS.map((a, i) => i + '=' + a[0]).join(', '), paint: (P, n) => { const f = relief(n, VIEW()).face, w = wet(n, VIEW()), c = AS.map(a => num(a[1])); P.pixels(i => w[i] ? -1 : c[f[i]], .8); }, key: () => AS.map(a => [a[1], a[0]])},
  {id: 'hill', n: 'Hill shading', src: 'Calculated from ' + DEM + ', drawn smooth', grid: 'hillshade', about: 'shade value 0 to 255', paint: P => P.shade(1), key: () => []},
  {id: 'reserve', n: 'Forest reserves', src: OSM + '. Not an official boundary', vec: () => D.reserves, paint: P => { const r = D.reserves.features; P.fill(r.filter(f => !isEsz(f)), '#1e6b36', .3); P.each(r.filter(f => !isEsz(f)), '#1e6b36', 5); P.each(r.filter(isEsz), '#c77d0a', 5, [14, 10]); }, key: () => [['#1e6b36', 'National park or sanctuary'], ['#c77d0a', 'Eco-sensitive zone']]},
  {id: 'parks', n: 'Parks and gardens', src: 'BMC garden list, through OpenCity. Points only, positions not checked', vec: () => ({features: D.parks.map(p => ({type: 'Feature', properties: {name: p[0], kind: p[3] ? 'Miyawaki garden' : 'Park or garden', ward: p[4]}, geometry: {type: 'Point', coordinates: [p[2], p[1]]}}))}), paint: P => D.parks.forEach(p => P.dot(p[1], p[2], 10, p[3] ? MIYA : PARKC)), key: () => [[PARKC, 'BMC park, garden or playground'], [MIYA, 'Miyawaki garden']]},
  {id: 'people', n: 'Population by ward, 2011', src: 'Census of India 2011 and BMC ward map, through OpenCity', vec: () => D.wards, paint: P => { P.fill(D.wards.features, peopleColour, .6); P.each(D.wards.features, '#fff', 5); const h = VIEW(), a = h / kx(site.lat), b = h / KY; D.wards.features.forEach(f => { const p = roomIn(f.geometry, {w: site.lon - a, e: site.lon + a, s: site.lat - b, n: site.lat + b}); if (p && p.d > h * .06) P.label(`${f.properties.ward}: ${f.properties.density.toLocaleString('en-IN')}`, p.lat, p.lon); }); }, key: () => PEOPLE.map(q => [q[1], q[2] + ' per sq km'])},
  {id: 'roads', n: 'Road network', src: OSM, vec: netGeo, paint: P => { if (D.net) for (const c of [4, 3]) D.net[c].forEach(l => P.line(l, NET[c][1], c === 3 ? 2.2 : 1.3)); P.each(D.roads.features, f => f.properties.class === 'Highway' ? '#A5321C' : '#46453E', f => f.properties.class === 'Highway' ? 7 : 4); }, key: () => NET.slice(1).map(q => [q[1], q[0]])},
  {id: 'figure', n: 'Figure-ground', src: '© OpenStreetMap contributors, Google and Microsoft, combined by VIDA, ODbL', vec: builtNear, white: true, paint: P => P.fill(builtNear().features, '#111111', 1), key: () => FIGKEY},
  {id: 'records', n: 'Species records', src: 'GBIF. Threatened species are left out', paint: P => { for (const r of D.records) { const s = D.species[r[0]], g = s.g; P.dot(r[2], r[1], 7, g === 'Plants' ? '#1b7837' : g === 'Insects' ? '#7b3294' : '#b35806'); } }, key: () => [['#1b7837', 'Plant'], ['#7b3294', 'Insect'], ['#b35806', 'Other animal']]},
];
const chosen = new Set(HAS_SAT ? ['sat', 'land', 'links', 'height'] : ['land', 'links', 'height']);
if (!HAS_SAT) SHEETS.splice(SHEETS.findIndex(q => q.id === 'sat'), 1);
let sheetCache = new Map();
// sharp close-up of the plot from above
function closeUp(px) {
  const cv = document.createElement('canvas'), x = cv.getContext('2d'); cv.width = cv.height = px;
  const P = painter(x, 0, 0, px, closeHalf(), px / 1700); P.begin(); P.photo(satClose);
  if (plot) { P.line(plot.ring, '#fff', 11); P.line(plot.ring, '#D8381B', 6); } else P.dot(site.lat, site.lon, 12, '#D8381B');
  P.scale(); P.north(); P.end();
  return cv.toDataURL('image/jpeg', .9);
}
function sheet(l, px) {
  const key = l.id + px;
  if (!sheetCache.has(key)) {
    const cv = document.createElement('canvas'), x = cv.getContext('2d'); cv.width = cv.height = px;
    const P = painter(x, 0, 0, px, VIEW(), px / 1000); P.begin();
    if (!l.grid && !l.plain && !l.white) P.shade(.25);
    l.paint(P, px); if (l.id !== 'roads' && !l.plain && !l.white) P.roads('rgba(70,69,62,.45)');
    P.circle(l.plain ? '#fff' : undefined); P.site(6); P.scale(); P.north(); P.end(); sheetCache.set(key, cv);
  }
  return sheetCache.get(key);
}
const fileBase = l => `BIO-X ${l.n} ${(cleanName() || site.lat.toFixed(4) + ' ' + site.lon.toFixed(4))}`.replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, '').trim().replace(/\s+/g, '-');
const cleanName = () => $('#rep-name').value.trim();
function save(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
// a finished map sheet: title, map, legend and source
function sheetPNG(l) {
  const W = 1500, map = sheet(l, 1400), key = l.key(), rows = Math.ceil(key.length / 3), cv = document.createElement('canvas'), x = cv.getContext('2d');
  cv.width = W; cv.height = 150 + 1400 + 40 + rows * 42 + 110; x.fillStyle = '#fff'; x.fillRect(0, 0, W, cv.height);
  x.fillStyle = '#0E0E0C'; x.font = 'bold 44px sans-serif'; x.fillText(l.n, 50, 68); x.font = '26px sans-serif'; x.fillStyle = '#46453E';
  x.fillText(`${cleanName() ? cleanName() + ' · ' : ''}${site.lat.toFixed(5)}° N, ${site.lon.toFixed(5)}° E · dotted circle ${rlabel()} · red: ${plot ? 'plot' : 'site'}`, 50, 114, W - 100);
  x.drawImage(map, 50, 140);
  key.forEach(([c, t], i) => { const a = 50 + (i % 3) * 470, b = 1590 + Math.floor(i / 3) * 42; x.fillStyle = c; x.fillRect(a, b - 20, 26, 26); x.strokeStyle = '#46453E'; x.lineWidth = 1; x.strokeRect(a, b - 20, 26, 26); x.fillStyle = '#0E0E0C'; x.font = '25px sans-serif'; x.fillText(t, a + 40, b + 3); });
  x.font = '22px sans-serif'; x.fillStyle = '#46453E'; x.fillText(`Source: ${l.src}. BIO·X, ${new Date().toLocaleDateString('en-IN')}. First look only, not a survey.`, 50, cv.height - 34, W - 100);
  return cv;
}
// a small GeoTIFF (longitude and latitude, WGS 84) that QGIS and ArcGIS can open
function geotiff(l) {
  const M = l.fine ? D.fine : D.meta, f = windowOf(VIEW(), M), a = D[l.grid], two = l.grid === 'height', bytes = two ? 2 : 1, size = f.w * f.h * bytes;
  const text = `${l.n}. ${l.about}. Source: ${l.src}`.replace(/[^\x20-\x7e]/g, '') + '\0', keys = [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326];
  const tags = [[256, 4, [f.w]], [257, 4, [f.h]], [258, 3, [bytes * 8]], [259, 3, [1]], [262, 3, [1]], [270, 2, text], [273, 4, [0]], [277, 3, [1]], [278, 4, [f.h]], [279, 4, [size]], [339, 3, [two ? 2 : 1]], [33550, 12, [f.dx, f.dy, 0]], [33922, 12, [0, 0, 0, f.x0, f.y1, 0]], [34735, 3, keys]];
  const wide = {2: 1, 3: 2, 4: 4, 12: 8}; let extra = 8 + 2 + tags.length * 12 + 4; extra += extra % 8 ? 8 - extra % 8 : 0;
  const place = tags.map(t => { const n = t[2].length * wide[t[1]]; if (n <= 4) return 0; const at = extra; extra += n + (8 - n % 8) % 8; return at; }), v = new DataView(new ArrayBuffer(extra + size));
  v.setUint16(0, 0x4949); v.setUint16(2, 42, true); v.setUint32(4, 8, true); v.setUint16(8, tags.length, true);
  tags.forEach(([id, ty, val], i) => {
    if (id === 273) val = [extra];
    const e = 10 + i * 12, at = place[i] || e + 8; v.setUint16(e, id, true); v.setUint16(e + 2, ty, true); v.setUint32(e + 4, val.length, true); if (place[i]) v.setUint32(e + 8, at, true);
    for (let j = 0; j < val.length; j++) { if (ty === 2) v.setUint8(at + j, val.charCodeAt(j)); else if (ty === 3) v.setUint16(at + j * 2, val[j], true); else if (ty === 4) v.setUint32(at + j * 4, val[j], true); else v.setFloat64(at + j * 8, val[j], true); }
  });
  for (let r = 0; r < f.h; r++) for (let c = 0; c < f.w; c++) { const q = a[(f.r0 + r) * M.w + f.c0 + c], at = extra + (r * f.w + c) * bytes; if (two) v.setInt16(at, q, true); else v.setUint8(at, q); }
  return v.buffer;
}
// section lines, plot and study circle for Google Earth
function kml() {
  const at = (x, y) => `${(site.lon + x / kx(site.lat)).toFixed(6)},${(site.lat + y / KY).toFixed(6)},0`, name = esc(cleanName() || 'BIO-X site'), R = radius;
  const line = (n, p, c, w = 3) => `<Placemark><name>${n}</name><Style><LineStyle><color>${c}</color><width>${w}</width></LineStyle></Style><LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode><coordinates>${p.join(' ')}</coordinates></LineString></Placemark>`;
  let lines = line('Section west to east, study circle', [at(-R, 0), at(R, 0)], 'ff00d7ff') + line('Section south to north, study circle', [at(0, -R), at(0, R)], 'ffffd700');
  if (plot) { const e = plot.pts.map(q => [(q[1] - site.lon) * kx(site.lat), (q[0] - site.lat) * KY]), xs = e.map(q => q[0]), ys = e.map(q => q[1]), pad = 20; lines += line('Section west to east, plot', [at(Math.min(...xs) - pad, 0), at(Math.max(...xs) + pad, 0)], 'ff00a5ff', 4) + line('Section south to north, plot', [at(0, Math.min(...ys) - pad), at(0, Math.max(...ys) + pad)], 'ffff9000', 4); }
  const ring = Array.from({length: 73}, (_, i) => at(R * Math.sin(i * Math.PI / 36), R * Math.cos(i * Math.PI / 36)));
  const area = plot ? `<Placemark><name>Plot</name><Style><LineStyle><color>ff1c32a5</color><width>3</width></LineStyle><PolyStyle><color>331c32a5</color></PolyStyle></Style><Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${plot.ring.map(q => `${q[0].toFixed(6)},${q[1].toFixed(6)},0`).join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>` : `<Placemark><name>Site</name><Point><coordinates>${at(0, 0)}</coordinates></Point></Placemark>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${name}</name><open>1</open>${area}${line('Study circle', ring, 'ffffffff', 2)}${lines}</Document></kml>`;
}
function geojson(l) {
  const f = windowOf(VIEW()), hit = g => parts(g).some(p => { const lines = p.type === 'Polygon' ? p.coordinates : p.type === 'LineString' ? [p.coordinates] : []; if (p.type === 'Point') { const [x, y] = p.coordinates; return x >= f.x0 && x <= f.x1 && y >= f.y0 && y <= f.y1; } return lines.some(q => q.some((e, i) => { const d = q[i - 1] || e; return Math.max(d[0], e[0]) >= f.x0 && Math.min(d[0], e[0]) <= f.x1 && Math.max(d[1], e[1]) >= f.y0 && Math.min(d[1], e[1]) <= f.y1; })) || (p.type === 'Polygon' && inRing(site.lat, site.lon, p.coordinates[0])); });
  return JSON.stringify({type: 'FeatureCollection', name: l.n, source: l.src, features: l.vec().features.filter(q => hit(q.geometry)).map(q => ({type: 'Feature', properties: q.properties, geometry: q.geometry}))});
}
function layerSide() {
  $('#rep-layers').innerHTML = `<h2>Map layers</h2><p class="soft">Tick the maps you want in the report, or download any of them.</p>
    ${SHEETS.map(l => `<div class="lay"><label><input type="checkbox" data-l="${l.id}"${chosen.has(l.id) ? ' checked' : ''}> ${esc(l.n)}</label><span><button data-png="${l.id}" aria-label="Download ${esc(l.n)} as an image">Image</button>${l.grid || l.vec ? `<button data-gis="${l.id}" aria-label="Download ${esc(l.n)} as a map file">Map file</button>` : ''}</span></div>`).join('')}
    <div class="lay off"><label><input type="checkbox" disabled> Soil type</label><span class="soft">No reliable map</span></div>
    <p class="soft">Soil is given as a rough estimate in the report text. The free soil map shows almost the same soil everywhere here, so it would mislead as a map.</p>
    <h3>CAD drawing</h3><p class="soft">Buildings, roads, railways, water and rough contours in the study circle, on separate layers. For AutoCAD, SketchUp Pro, Revit or Rhino.</p><button class="pill" id="get-cad">CAD drawing (DXF)</button><p class="soft" id="cad-say2" role="status"></p>
    <h3>Site section in Google Earth</h3><p class="soft">Download this file and open it in Google Earth Pro. Right-click a section line in the list, then choose Show Elevation Profile.</p><button class="pill" id="get-kml">Google Earth file</button>
    ${plot ? '<button class="pill" id="get-plot">Download plot boundary</button>' : ''}
    <p class="soft">Map files open in QGIS or ArcGIS: GeoTIFF for squares, GeoJSON for lines and shapes. They cover the study circle. Keep the source credit when you use them.</p>`;
  const L_ = id => SHEETS.find(l => l.id === id), box = $('#rep-layers');
  box.querySelectorAll('[data-l]').forEach(b => b.onchange = () => { chosen[b.checked ? 'add' : 'delete'](b.dataset.l); if (mode !== 'full') setMode('full'); else drawReport(); });
  box.querySelectorAll('[data-png]').forEach(b => b.onclick = () => { const l = L_(b.dataset.png); sheetPNG(l).toBlob(q => save(q, fileBase(l) + '.png')); });
  box.querySelectorAll('[data-gis]').forEach(b => b.onclick = () => { const l = L_(b.dataset.gis); if (l.grid) save(new Blob([geotiff(l)], {type: 'image/tiff'}), fileBase(l) + '.tif'); else save(new Blob([geojson(l)], {type: 'application/geo+json'}), fileBase(l) + '.geojson'); });
  $('#get-cad').onclick = () => cadSave($('#get-cad'), $('#cad-say2'));
  $('#get-kml').onclick = () => save(new Blob([kml()], {type: 'application/vnd.google-earth.kml+xml'}), fileBase({n: 'Site sections'}) + '.kml');
  if ($('#get-plot')) $('#get-plot').onclick = () => save(new Blob([JSON.stringify({type: 'FeatureCollection', name: 'Plot', features: [{type: 'Feature', properties: {name: cleanName(), area_sq_m: Math.round(plot.m2)}, geometry: {type: 'Polygon', coordinates: [plot.ring]}}]})], {type: 'application/geo+json'}), fileBase({n: 'Plot boundary'}) + '.geojson');
}

/* ---------- figures ---------- */
const INK = '#0E0E0C', SOFT = '#5d5b52', GREEN = '#2C5C3F', RED = '#A5321C';
const svg = (w, h, b, label) => `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">${b}</svg>`;
const txt = (x, y, t, o = {}) => `<text x="${x}" y="${y}" font-size="${o.s || 9}" fill="${o.c || SOFT}" text-anchor="${o.a || 'start'}"${o.b ? ' font-weight="600"' : ''}>${esc(t)}</text>`;
function donut(l, label) {
  const R = 44, r = 27; let a = -Math.PI / 2, b = '';
  const big = l.filter(q => q[1] >= .01);
  big.forEach(([k, v]) => {
    const t = big.length === 1 ? Math.PI * 1.9999 : v * 2 * Math.PI, p = (q, z) => `${(55 + q * Math.cos(z)).toFixed(2)} ${(55 + q * Math.sin(z)).toFixed(2)}`, f = t > Math.PI ? 1 : 0;
    b += `<path d="M${p(R, a)}A${R} ${R} 0 ${f} 1 ${p(R, a + t)}L${p(r, a + t)}A${r} ${r} 0 ${f} 0 ${p(r, a)}Z" fill="${LC[k][1]}" stroke="#fff" stroke-width="1.5"/>`; a += t;
  });
  b += txt(55, 55, pct(l[0]?.[1] || 0), {s: 15, a: 'middle', c: INK, b: 1}) + txt(55, 66, l[0] ? LC[l[0][0]][0] : '', {s: 7.5, a: 'middle'});
  l.slice(0, 7).forEach(([k, v], i) => { b += `<rect x="116" y="${12 + i * 13}" width="8" height="8" fill="${LC[k][1]}"/>` + txt(129, 19.5 + i * 13, LC[k][0], {c: INK}) + txt(222, 19.5 + i * 13, pct(v), {a: 'end'}); });
  return svg(226, 110, b, label);
}
function columns(vals, names, o = {}) {
  const W = o.w || 230, H = 92, n = vals.length, st = W / n, mx = Math.max(...vals, o.min || 1), bw = Math.min(24, st - 3);
  return svg(W, H, vals.map((v, i) => { const h = v / mx * 58, x = i * st + (st - bw) / 2; return (v ? `<path d="M${x} 76V${76 - h + 3}q0-3 3-3h${bw - 6}q3 0 3 3V76Z" fill="${o.colour ? o.colour(i) : o.on === i ? RED : GREEN}"${o.colour ? ' stroke="#46453E" stroke-width=".4"' : ''}/>` : '') + txt(i * st + st / 2, 72 - h, o.fmt ? o.fmt(v) : v, {a: 'middle', s: 8, c: INK}) + txt(i * st + st / 2, 87, names[i], {a: 'middle', s: 8}); }).join('') + `<path d="M0 76H${W}" stroke="#46453E" stroke-width=".7"/>`, o.label || '');
}
// height between map squares, by straight-line blending
function heightAt(lat, lon) {
  const m = D.demMeta, x = Math.max(0, Math.min(m.w - 1.001, (lon - m.x0) / (m.x1 - m.x0) * m.w - .5)), y = Math.max(0, Math.min(m.h - 1.001, (m.y1 - lat) / (m.y1 - m.y0) * m.h - .5)), c = x | 0, r = y | 0, i = r * m.w + c, u = x - c, v = y - r;
  return ((D.dem[i] * (1 - u) + D.dem[i + 1] * u) * (1 - v) + (D.dem[i + m.w] * (1 - u) + D.dem[i + m.w + 1] * u) * v) / 10;
}
// a slice through the land, from the height grid
function section(dir) {
  const n = 160, pts = [], we = dir === 'we';
  for (let i = 0; i <= n; i++) { const d = (i / n * 2 - 1) * radius, la = site.lat + (we ? 0 : d / KY), lo = site.lon + (we ? d / kx(site.lat) : 0), c = cell(la, lo); if (c >= 0) pts.push([d, heightAt(la, lo), plot ? inRing(la, lo, plot.ring) : false]); }
  if (pts.length < 2) return '';
  const hs = pts.map(p => p[1]), lo = Math.floor(Math.min(...hs)), hi = Math.ceil(Math.max(...hs)), top = Math.max(hi, lo + 10), X = d => 34 + (d / radius + 1) / 2 * 430, Y = h => 72 - (h - lo) / (top - lo) * 54;
  const l = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(''), on = pts.filter(p => p[2]);
  const a = on.length ? X(on[0][0]) : X(0), z = on.length ? Math.max(a + 1.5, X(on.at(-1)[0])) : a + 1.5;
  return svg(470, 92, `<rect x="${a}" y="10" width="${z - a}" height="62" fill="${RED}" opacity=".28"/><path d="${l}L${X(pts.at(-1)[0])} 72L${X(pts[0][0])} 72Z" fill="#c7a266" opacity=".55"/><path d="${l}" fill="none" stroke="#6b4a1d" stroke-width="1.4"/><path d="M34 72H464" stroke="#46453E" stroke-width=".7"/>`
    + txt(30, 75, lo + ' m', {a: 'end', s: 8}) + txt(30, Y(hi) + 3, hi + ' m', {a: 'end', s: 8}) + txt(34, 85, we ? 'West' : 'South', {s: 8}) + txt(464, 85, we ? 'East' : 'North', {a: 'end', s: 8}) + txt(Math.min(430, Math.max(60, (a + z) / 2)), 85, plot ? 'plot' : 'site', {a: 'middle', s: 8, c: RED, b: 1}), `Land height from ${we ? 'west to east' : 'south to north'}, ${lo} to ${hi} m`);
}
function distances(c) {
  const l = [['Stream or river', c.flow, '#0b5cad'], ['Mangroves', c.mang.d, WATER.mangrove], ['Other wetland', c.wet.d, '#3a9d84'], ['Forest reserve', c.res.d, '#1e6b36'], ['Main road', c.main.d, '#6b675d'], ['Highway', c.hw.d, '#46453E']].filter(q => isFinite(q[1])).sort((a, b) => a[1] - b[1]), mx = Math.max(...l.map(q => q[1]), 100);
  return svg(230, l.length * 15 + 4, l.map(([n, d, k], i) => `${txt(0, 11 + i * 15, n, {c: INK, s: 8.5})}<path d="M72 ${8 + i * 15}h${(d / mx * 98).toFixed(1)}" stroke="${k}" stroke-width="2.5"/><circle cx="${72 + d / mx * 98}" cy="${8 + i * 15}" r="3.6" fill="${k}"/>${txt(80 + d / mx * 98, 11 + i * 15, d < 1 ? (plot ? 'touches plot' : 'here') : far(d).replace(' away', ''), {s: 8.5})}`).join(''), 'Distances from the site');
}
function originBar(l) {
  const o = Object.keys(ORI).map(k => [k, l.filter(x => x.s.o === k).length]).filter(q => q[1]), t = o.reduce((a, q) => a + q[1], 0); let x = 0;
  return svg(230, 22 + o.length * 13, o.map(([k, n], i) => { const w = n / t * 230, r = `<rect x="${x}" y="2" width="${Math.max(1, w - 1.5)}" height="11" fill="${ORI[k][1]}"/><rect x="0" y="${20 + i * 13}" width="8" height="8" fill="${ORI[k][1]}"/>${txt(13, 27.5 + i * 13, k, {c: INK})}${txt(230, 27.5 + i * 13, n, {a: 'end'})}`; x += w; return r; }).join(''), 'Origin of the recorded plants');
}
// plants drawn to the same height scale, beside a person
function heights(l) {
  const L2 = l.map(x => ({x, h: D.traits[x.n]?.h})).filter(q => q.h); if (!L2.length) return '';
  const top = Math.max(...L2.map(q => q.h.at(-1)), 5), st = 440 / L2.length, H = h => h / top * 100, base = 120, step = top > 30 ? 10 : top > 12 ? 5 : top > 6 ? 2 : 1; let b = '';
  for (let h = step; h <= top; h += step) b += `<path d="M26 ${base - H(h)}H500" stroke="#dedbd0" stroke-width=".6"/>${txt(22, base - H(h) + 3, h + ' m', {a: 'end', s: 7.5})}`;
  b += `<circle cx="40" cy="${base - H(1.55)}" r="${Math.max(.9, H(.16))}" fill="${INK}"/><path d="M40 ${base}V${base - H(1.4)}" stroke="${INK}" stroke-width="${Math.max(1.4, H(.35))}"/>${txt(40, 130, 'Person', {a: 'middle', s: 7})}`;
  L2.forEach(({x, h}, i) => { const cx = 60 + st * i + st / 2, t = H(h.at(-1)), tree = /tree|mangrove/i.test(x.form), cr = Math.min(st * .36, Math.max(4, t * .34)), nm = (x.s.e || x.n).split(' '), a = nm.slice(0, Math.ceil(nm.length / 2)).join(' '), z = nm.slice(Math.ceil(nm.length / 2)).join(' ');
    b += tree ? `<path d="M${cx} ${base}V${base - t * .55}" stroke="#7a5a35" stroke-width="2.4"/><ellipse cx="${cx}" cy="${base - t * .68}" rx="${cr}" ry="${t * .32}" fill="${GREEN}" opacity=".85"/>` : `<ellipse cx="${cx}" cy="${base - t / 2}" rx="${cr}" ry="${t / 2}" fill="#5c8f52"/>`;
    b += txt(cx, base - t - 3, (h.length > 1 ? h.join('–') : h[0]) + ' m', {a: 'middle', s: 7.5, c: INK, b: 1}) + txt(cx, 130, a.slice(0, 14), {a: 'middle', s: 7}) + txt(cx, 138, z.slice(0, 14), {a: 'middle', s: 7}); });
  return svg(505, 142, b + `<path d="M26 ${base}H500" stroke="#46453E" stroke-width=".8"/>`, 'Plant heights beside a person');
}
const ICON = {
  leaf: '<path d="M4 20C4 9 11 4 20 4c0 10-5 16-13 16M4 20l8-9"/>', bird: '<path d="M3 14c4 0 5-7 10-7 3 0 4 2 4 4l4 1-4 2c-1 4-5 6-9 6H4l4-3"/><circle cx="13.6" cy="10.4" r=".6"/>', bug: '<path d="M12 7v13M12 9C8 2 2 5 4 10c1 3 5 3 8 1M12 9c4-7 10-4 8 1-1 3-5 3-8 1M12 14c-4-1-7 1-6 4 1 2 4 2 6-1M12 14c4-1 7 1 6 4-1 2-4 2-6-1"/>',
  paw: '<ellipse cx="12" cy="16" rx="5" ry="4"/><circle cx="5.5" cy="10.5" r="1.8"/><circle cx="9.8" cy="6.5" r="1.8"/><circle cx="14.2" cy="6.5" r="1.8"/><circle cx="18.5" cy="10.5" r="1.8"/>', drop: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11Z"/>', tree: '<path d="M12 21v-8M12 3a6 6 0 0 0-5 9 4 4 0 0 0 5 2 4 4 0 0 0 5-2 6 6 0 0 0-5-9Z"/>', area: '<path d="M4 7l9-3 7 6-3 10-12-2Z"/>', alert: '<path d="M12 4l9 16H3ZM12 10v5M12 17.5v.5"/>'
};
const icon = n => `<svg class="r-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;
const iconFor = t => /corridor/i.test(t) ? 'leaf' : /tree/i.test(t) ? 'tree' : /stream|river|mangrove|wetland/i.test(t) ? 'drop' : /plants/i.test(t) ? 'leaf' : /protected|zone/i.test(t) ? 'alert' : /habitat/i.test(t) ? 'leaf' : 'area';

// 12-month calendar of seasonal birds
function calendarFig(l) {
  const X = i => 128 + i * 31, b = MON.map((m, i) => txt(X(i) + 14, 9, m.slice(0, 3), {a: 'middle', s: 7.5, c: i + 1 === month ? RED : SOFT, b: i + 1 === month})).join('') + l.map((x, r) => { const q = seasonOf(x.s), y = 14 + r * 12.5; return txt(0, y + 8, nice(x.s).slice(0, 27), {s: 8, c: INK}) + q.v.map((v, i) => `<rect x="${X(i)}" y="${y}" width="29" height="10" rx="1.5" fill="${q.m.includes(i + 1) ? GREEN : '#eceae1'}"${q.m.includes(i + 1) ? ` opacity="${(.35 + .65 * v / 100).toFixed(2)}"` : ''}/>`).join(''); }).join('');
  return svg(500, 16 + l.length * 12.5, b, 'Months in which seasonal birds are seen');
}
// which birds feed on which plants
function feedFig(l, E) {
  const n = new Map(); l.forEach(x => x.eat.forEach(s => n.set(s.k, (n.get(s.k) || 0) + 1)));
  const col = [...n].sort((a, b) => b[1] - a[1]).slice(0, 12).map(q => D.byKey.get(q[0])), top = 78; if (!col.length) return '';
  l = l.filter(x => x.eat.some(s => col.includes(s)));
  const X = i => 142 + i * 26, b = col.map((s, i) => `<text transform="translate(${X(i) + 3} ${top - 6}) rotate(-48)" font-size="7.6" fill="${INK}">${esc(nice(s).split('/')[0].slice(0, 22))}</text>`).join('') + l.map((x, r) => { const y = top + 6 + r * 14; return `<path d="M0 ${y + 7}H500" stroke="#e4e1d6" stroke-width=".6"/>` + txt(0, y + 3, nice(x.s).slice(0, 27), {s: 8, c: INK}) + col.map((s, i) => x.eat.includes(s) ? `<circle cx="${X(i)}" cy="${y}" r="4" fill="${GREEN}"/>` : `<circle cx="${X(i)}" cy="${y}" r="1" fill="#c9c6ba"/>`).join(''); }).join('');
  return svg(500, top + 4 + l.length * 14, b, 'Birds that feed on each plant');
}
function expectedPage(R, F) {
  const E = R.exp; if (!E) return '';
  const bird = E.bird.filter(x => PHOTO.get(titleOf(x.s))).slice(0, 6), plant = E.plants.filter(x => PHOTO.get(titleOf(x.s))).slice(0, 6), feed = [...E.plants, ...E.more].filter(x => x.eat.length).sort((a, b) => b.eat.length - a.eat.length).slice(0, 9), visit = E.visit.slice(0, 12);
  return `<h2>3 · Expected here, not recorded</h2><p>Few people record wildlife on most plots. The species below have no record within ${rlabel()}, but the place suits them. Treat them as a checklist for the site survey, not as findings.</p>
    ${birds.state === 'ok' ? `<h3>${E.likely.length} birds likely, ${E.maybe.length} more possible</h3>${bird.length ? `<div class="shots">${bird.map(x => shot(x.s, `<em>Seen at ${x.near} of ${NEAREST} similar places</em>`)).join('')}</div>` : '<p>Every bird we would call likely or possible is already recorded.</p>'}` : '<p>Bird records could not be loaded.</p>'}
    <h3>${E.plants.length} native plants suit this ground</h3>${plant.length ? `<div class="shots">${plant.map(x => shot(x.s, `<em>${[x.eat.length && `${x.eat.length} local bird${x.eat.length > 1 ? 's' : ''}`, x.fly && `${x.fly} butterfl${x.fly > 1 ? 'ies' : 'y'} or moth${x.fly > 1 ? 's' : ''}`].filter(Boolean).join(', ')}</em>`)).join('')}</div>` : '<p>None from our shortlist.</p>'}
    ${feed.length ? F('Unrecorded native plants and the local birds known to feed on their fruit, seed or nectar. No dot means no study found, not that the bird avoids it.', feedFig(feed, E), 'wide') : ''}
    ${visit.length ? F('When seasonal birds are seen in the Mumbai area. Darker means more sightings. Red: this month. Recorded and expected birds. Shows sightings, not breeding.', calendarFig(visit), 'wide') : ''}`;
}

/* ---------- reports ---------- */
let reportFocus, repWin = null, repPlan = null, repCond = null, mode = 'full', picks = null;
const nice = s => s.e || s.n;
function reportData() {
  const c = repCond ??= conditions(), blocked = c.lc === 80 ? 'This site is mostly on water.' : c.res.d === 0 ? 'No planting ideas: the site is in or touches a protected area. Speak to the Forest Department.' : '';
  const groups = blocked ? [] : planting(c), seen = new Set(), used = groups.flatMap(([p, l]) => l.filter(x => !seen.has(x.n)).slice(0, groups.length > 1 ? 4 : 8).map(x => { seen.add(x.n); return {...x, p}; }));
  const seasonal = m => birds.state === 'ok' ? birds.list.filter(x => { const q = seasonOf(x.s); return q && q.m.length <= 8 && q.m.includes(m); }) : [];
  const flower = m => found.Plants.filter(x => seasonOf(x.s)?.m.includes(m));
  return {c, blocked, used, seasonal, flower, img: repPlan ??= plan(1000), top: protect(c), native: found.Plants.filter(x => x.s.o === 'Native to India'), name: cleanName(), by: $('#rep-by').value.trim(), filters: Object.values(pick).some(Boolean),
    exp: expected(c), bee: c.lc === 80 ? null : beeData(c), sens: threatened(), date: new Date().toLocaleDateString('en-IN', {day: 'numeric', month: 'long', year: 'numeric'}), birdN: birds.state === 'ok' ? birds.list.length : '–'};
}
// species worth a picture: often recorded, one row each for birds, plants, and insects with animals
function pictureSets(R) {
  const has = x => PHOTO.get(titleOf(x.s)), take = (l, n) => l.filter(has).slice(0, n), b = R.seasonal(month).map(x => x.s.k);
  const often = birds.list.slice(0, 40), sea = often.filter(x => b.includes(x.s.k));
  const bird = [...new Set([...take(often, 4), ...take(sea, 3), ...take(often, 24)])].slice(0, R.native.length ? 12 : 6), animal = take(found.Animals, 3);
  return [['Birds', bird], ['Insects and other animals', [...take(found.Insects, 6 - animal.length), ...animal]]];
}
const shot = (s, extra = '') => { const p = PHOTO.get(titleOf(s)); return `<figure class="shot">${p ? `<img src="${esc(p.src)}" alt="${esc(nice(s))}">` : '<div class="nopic">No free photo</div>'}<figcaption><b>${esc(nice(s))}</b><i>${esc(s.n)}</i>${extra}${p ? `<small>${esc((p.by || 'Unknown').slice(0, 80))} · ${esc(p.lic || 'see Commons')}</small>` : ''}</figcaption></figure>`; };
// every native plant recorded around the site, with a photo where a free one exists
function nativePages(R) {
  const l = R.native;
  const info = x => { const s = x.s, t = D.traits[s.n] || {}, m = beeMonths(s), birdsFed = (D.expected.links[s.n] || []).length, bee = beeInfo(s)?.b.length || 0, some = (k, one, many) => k ? `${k} ${k > 1 ? many : one}` : '', feeds = [some(birdsFed, 'bird', 'birds'), some((s.s || []).length, 'butterfly or moth', 'butterflies or moths'), some(bee, 'bee', 'bees')].filter(Boolean).join(', ');
    return `${s.m ? `<em>${esc(s.m)}</em>` : ''}<em>Family: ${esc(s.f || 'not known')}</em>${tall(t) || t.s ? `<em>${cap([tall(t), t.s && LIGHT[t.s].toLowerCase()].filter(Boolean).join(', '))}</em>` : ''}${m.length ? `<em>Flowers: ${runs(m)}</em>` : ''}${feeds ? `<em>Feeds ${feeds}</em>` : ''}<em>${x.n} record${x.n > 1 ? 's' : ''} here</em>${t.x ? `<em class="o2">${esc(t.x)}</em>` : ''}`; };
  // rows are packed by their estimated height, so that no page runs over
  const plainText = h => h.replace(/<\/em>/g, '\n').replace(/<[^>]+>/g, ''), lines = x => { const ph = PHOTO.get(titleOf(x.s)); return [nice(x.s), x.s.n, ...plainText(info(x)).split('\n').filter(Boolean)].reduce((t, q) => t + Math.ceil(q.length / 23), 0) * 3.4 + (ph ? Math.min(2, Math.ceil(((ph.by || '').length + (ph.lic || '').length + 3) / 36)) * 2.7 : 0); };
  const packs = [[]]; let left = 248;
  for (let i = 0; i < l.length; i += 5) { const q = l.slice(i, i + 5), h = 31 + Math.max(...q.map(lines)); if (h > left && packs.at(-1).length) { packs.push([]); left = 257; } packs.at(-1).push(...q); left -= h; }
  const pages = l.length ? packs.length : 0;
  return Array.from({length: pages}, (_, i) => `<h2>2 · Native plants recorded within ${rlabel()}${pages > 1 ? ` (${i + 1} of ${pages})` : ''}</h2>${i ? '' : `<p>All ${l.length} plants recorded here that are native to India, most recorded first. They are not confirmed as native to Mumbai. Threatened plants are left out to protect them.</p>`}<div class="shots five">${packs[i].map(x => shot(x.s, info(x))).join('')}</div>${i === pages - 1 ? '<p class="cap">Photos show the species in general, not this site. Missing details are not in our sources. Animals fed: from published studies, many from other regions. Sources: Wikimedia Commons, Useful Tropical Plants, GloBI, HOSTS.</p>' : ''}`);
}
function fullReport(R) {
  const {c, top} = R, tree = (c.a.lc.find(q => q[0] === 10) || [0, 0])[1], title = R.name || 'Untitled site', maps = SHEETS.filter(l => chosen.has(l.id)); let fig = 0;
  const F = (t, b, cls = '') => `<figure class="fig ${cls}">${b}<figcaption><b>Figure ${++fig}.</b> ${t}</figcaption></figure>`;
  const tile = (i, v, t) => `<div class="tile">${icon(i)}<b>${v}</b><span>${t}</span></div>`;
  const where = c.ws ? `the ${esc(c.ws.name)} watershed` : 'the Mumbai study area', sets = pictureSets(R), months = MON.map(m => m[0]);
  const P = [];
  P.push(`<h1>${esc(title)}</h1><p class="r-sub">An ecological first look · ${site.lat.toFixed(5)}° N, ${site.lon.toFixed(5)}° E</p>
    <div class="abstract"><b>Abstract.</b> This report describes ${plot ? `a plot of ${areaText(plot.m2)}` : 'a site'} in ${where} and the land within ${rlabel()} of it. The main land cover is ${LC[c.a.lc[0][0]][0].toLowerCase()}, at ${pct(c.a.lc[0][1])}. Open records list ${found.Plants.length} plants, ${R.birdN} birds, ${found.Insects.length} insects and ${found.Animals.length} other animals. ${top[0] ? `The most serious design point is: ${top[0].match(/<b>(.*?)\.?<\/b>/)[1].toLowerCase()}.` : ''} It uses open data only and does not replace a field survey.</div>
    <div class="tiles">${plot ? tile('area', plot.m2 < 1e5 ? Math.round(plot.m2).toLocaleString('en-IN') : (plot.m2 / 1e4).toFixed(0), plot.m2 < 1e5 ? 'sq m plot' : 'hectare plot') : tile('area', c.h + ' m', 'above sea level')}${tile('tree', pct(tree), 'tree cover')}${tile('leaf', found.Plants.length, 'plants')}${tile('bird', R.birdN, 'birds')}${tile('bug', found.Insects.length, 'insects')}${tile('paw', found.Animals.length, 'other animals')}</div>
    <div class="r-two r-cover"><figure class="fig"><img src="${R.img}" alt="Site plan"><figcaption><b>Figure ${++fig}.</b> Site plan. Red: ${plot ? 'plot' : 'site'}. Blue: streams and rivers. Grey: main roads. Green line: reserve. Orange dashes: eco-sensitive zone. Dotted circle: ${rlabel()}. Background: land cover.</figcaption></figure>
    <div><h2>What matters most</h2>${top.slice(0, 3).map((t, i) => `<div class="matter"><span class="m-ico">${icon(iconFor(t))}</span><p>${t}</p></div>`).join('') || '<p>Our map layers show no specific feature here. Survey the site.</p>'}<h2>Distance from the ${plot ? 'plot edge' : 'site'}</h2>${distances(c)}</div></div><h2>Green corridors · draft</h2>${linkRows(c)}${linkWords(c)}`);
  const rainPic = () => F(`Average rain by month, in mm, at ${station.n} weather station, 1991 to 2020. Red: this month.`, rainFig()), rainWords = `${plot ? '' : '<h3>Rain and flooding</h3>'}<p>${rainYear.toLocaleString('en-IN')} mm falls in an average year, ${rainWet}% of it from June to September. ${catchText()}</p><ul class="r-list">${rainAdvice(c)}</ul>`;
  P.push(`<h2>1 · Land and water</h2><div class="r-two r-even">${plot ? F('Land cover inside the plot.', donut(plot.lc, 'Land cover in the plot')) : F('Share of land by slope.', columns(c.a.sl.map(v => Math.round(v * 100)), ['Flat', 'Gentle', 'Moderate', 'Steep', 'V. steep'], {colour: i => SL[i][2], fmt: v => v + '%', min: 10, label: 'Slope shares'}))}${F(`Land cover within ${rlabel()}.`, donut(c.a.lc, 'Land cover in the circle'))}</div>
    ${F(`Slices through the land across the study circle, west to east and south to north. The red band is the ${plot ? 'plot' : 'site'}. Heights are stretched to be readable, and include trees and buildings.`, section('we') + section('sn'), 'wide')}
    <div class="r-two r-even">${plot ? F(`Share of land by slope within ${rlabel()}. Flat is under 3°, gentle 3 to 8°, moderate 8 to 15°, steep 15 to 30°.`, columns(c.a.sl.map(v => Math.round(v * 100)), ['Flat', 'Gentle', 'Moderate', 'Steep', 'V. steep'], {colour: i => SL[i][2], fmt: v => v + '%', min: 10, label: 'Slope shares'})) : ''}<div><h3>Site conditions</h3>${row('Height', plot ? `${plot.lo} to ${plot.hi} m` : c.h + ' m')}${row('Average slope', c.lc === 80 ? 'Water' : `About ${c.s}°${c.lc === 50 ? ' (unreliable)' : ''}`)}${row('Watershed', c.ws ? esc(c.ws.name) : 'Not mapped')}${row('Micro-watershed', microAt(site.lat, site.lon))}${row('Named river', c.river.p ? esc(c.river.p.name) : 'None mapped')}${row('Forest reserve', c.res.p ? esc(c.res.p.name) : 'None mapped')}${row('Soil, rough estimate', c.soil && c.lc !== 80 ? `${cap(c.soil.t)}<br>clay ${c.soil.clay}, pH ${c.soil.ph}` : 'None')}${row('Above nearest stream', handText(c))}${wardAt(site.lat, site.lon) ? row('BMC ward', wardAt(site.lat, site.lon)) + row('People, 2011 census', peopleAt(site.lat, site.lon)) : ''}${row('Parks and gardens', `${c.park.n} within ${rlabel()}${c.park.d < 20000 ? `<br>nearest: ${esc(c.park.p[0])}, ${far(c.park.d)}` : ''}`)}${row('Aquifer', 'No data yet')}</div>${plot ? '' : `<div>${rainPic()}${rainWords}</div>`}${plot ? '' : '<div></div>'}</div>
    ${top.length > 3 ? `<h3>Also protect</h3><ul class="r-list">${top.slice(3).map(t => `<li>${t}</li>`).join('')}</ul>` : ''}`);
  if (planPage()) P.push(planPage()); if (rulePage()) P.push(rulePage());
  if (plot) P.push(`<h2>Rain and runoff</h2><div class="r-two r-even">${rainPic()}<div>${rainWords}</div></div>${plot.water ? `<h3>Where the rain goes · estimate</h3><div class="r-two r-even"><div>${waterTable(plot.water)}</div><div>${plot.water.roof >= 10 ? `<p>The roofs on the map could collect ${roofWords(plot.water.roof)}</p>` : '<p>No roof is mapped in this plot.</p>'}<p class="cap">${WATERNOTE}</p></div></div>` : ''}`);
  P.push(`<h2>2 · Life recorded within ${rlabel()}</h2><div class="r-two r-even">${F(`Origin of the ${found.Plants.length} recorded plants, from Kew and GRIIS. Native means native to India, not confirmed for Mumbai.`, found.Plants.length ? originBar(found.Plants) : '<p>No plants recorded.</p>')}<div><h3>Sensitive species in the wider area</h3><p>${R.sens.slice(0, 12).map(s => `${esc(nice(s))} (${esc(s.t.toLowerCase())})`).join(', ')}${R.sens.length > 12 ? ` and ${R.sens.length - 12} more` : ''}. Their locations are withheld. Ask an ecologist to check the site.</p></div></div>
    <div class="r-two r-even">${F('Recorded plants in flower, by month. Red: this month.', columns(MON.map((_, i) => R.flower(i + 1).length), months, {on: month - 1, label: 'Plants in flower by month'}))}${birds.state === 'ok' ? F('Seasonal birds present, by month. Red: this month. Shows sightings, not breeding.', columns(MON.map((_, i) => R.seasonal(i + 1).length), months, {on: month - 1, label: 'Seasonal birds by month'})) : '<p>Bird records could not be loaded.</p>'}</div>
    ${sets.map(([t, l]) => l.length ? `<h3>${t}</h3><div class="shots">${l.map(x => shot(x.s)).join('')}</div>` : '').join('')}<p class="cap">${R.native.length ? 'Native plants are on the next pages. ' : ''}Often recorded species with a free photo. Photos show the species in general, not this site. Source: Wikimedia Commons.</p>`);
  P.push(...nativePages(R));
  P.push(expectedPage(R, F));
  if (R.blocked) P.push(`<h2>4 · Planting ideas</h2><p>${R.blocked}</p>${beeReport(R, F)}${R.bee ? `<h3>Places for bees to nest</h3>${nestList(c)}<p class="cap">${BEENOTE}</p>` : ''}`);
  else P.push(`<h2>4 · Planting ideas · draft${R.filters ? ' · filtered' : ''}</h2>${R.used.length ? `${F('Height when grown, drawn to one scale. Crown widths are not known, so they are not to scale.', heights(R.used), 'wide')}<div class="shots four">${R.used.map(x => { const t = D.traits[x.n] || {}; return shot(x.s, `<em>${[tall(t), t.s && LIGHT[t.s]].filter(Boolean).join(' · ')}</em>${t.x ? `<em class="o2">${esc(t.x)}</em>` : ''}${x.s.s ? `<em>Feeds ${x.s.s.length} butterfly or moth species</em>` : ''}`); }).join('')}</div><p class="cap">A botanist must review this list. Plant details: Useful Tropical Plants (CC BY-NC-SA 3.0).</p>` : '<p>No shortlisted plant fits the chosen filters.</p>'}${beeReport(R, F)}`);
  P.push(checkReport(R));
  if (chosen.has('sat') && satClose.length) P.push(`<h2>6 · ${plot ? 'The plot' : 'The site'} from above</h2>${F(`Satellite picture. Red: ${plot ? 'plot boundary' : 'site'}. ${satInfo} Things may have changed since. Source: ${esc(SAT.by)}.`, `<img class="closeup" src="${closeUp(1800)}" alt="Satellite picture of the ${plot ? 'plot' : 'site'}">`, 'wide')}`);
  for (let i = 0; i < maps.length; i += 4) P.push(`<h2>6 · Map sheets${maps.length > 4 ? ` (${i / 4 + 1} of ${Math.ceil(maps.length / 4)})` : ''}</h2><div class="maps">${maps.slice(i, i + 4).map(l => { const key = l.key(); return F(`${esc(l.n)}. ${l.vec && !JSON.parse(geojson(l)).features.length ? (l.id === 'links' ? '<b>No links needed or found here.</b> ' : '<b>Nothing mapped here.</b> ') : ''}Source: ${esc(l.src)}.`, `<img src="${sheet(l, 1000).toDataURL('image/png')}" alt="${esc(l.n)} map"><div class="key">${key.map(k => `<span><span class="sw" style="background:${k[0]}"></span>${esc(k[1])}</span>`).join('')}</div>`); }).join('')}</div>`);
  P.push(`<h2>${maps.length ? 7 : 6} · Methods and limits</h2><div class="r-two r-even"><div><h3>How this was made</h3><p>Heights and slope are read from map squares about 30 m wide, and land cover from squares about 1.8 m wide for a drawn plot, 10 m for the circle. In a test on 360 places the land cover was right at about 3 of 4. Bare soil may show as paved. Height, slope and aspect maps are drawn smooth between the squares, which adds no real detail. Slope, streams and watersheds are calculated from the height map. Distances are straight lines from the ${plot ? 'plot edge' : 'site'}.</p><p>Species are those recorded within ${rlabel()}. Plant, insect and other animal records are accurate to 250 m or better. Bird counts come live from GBIF and include less precise records.</p><p>A month counts as in season when it reaches a quarter of the species' busiest month, corrected for how much people recorded.</p><p>Expected birds come from ${D.expected.places.length} surveyed places within 10 km, weighted by how similar their land is to this site. In a test on places it had not seen, birds called likely were recorded there about 9 times in 10. Expected plants follow habitat rules and could not be tested.</p><p>Green corridors join tree and mangrove patches of 5 hectares or more, along the ground forest birds crossed most readily in Shimazaki et al. 2016. Links longer than 1 km are left out.</p></div>
    <div><h3>What it cannot tell you</h3><ul class="r-list"><li>No record does not mean a species is absent. Busy trails are recorded far more than private land.</li><li>No result has been checked on site, or by an ecologist or botanist.</li><li>The ranking of what matters most is a draft judgement.</li>${c.soil && c.lc !== 80 ? `<li>Soil is a rough estimate. ${SOILNOTE(c.lc)}</li>` : ''}<li>Green corridors are draft links. City places near large forest had more forest birds, but the exact routes are not proven.</li><li>Flood risk is not known. Height above a stream did not predict known flooding spots in our test. Ask the municipal corporation for flood history and the official flood line.</li><li>Rain is from the Santacruz station, ${stationText()}. Rain differs across the city.</li><li>Groundwater and breeding months are missing.</li><li>Reserve and eco-sensitive boundaries are not official. Confirm them with the authorities.</li></ul></div></div>
    <h3>Data sources</h3><table class="srcs"><tr><th>Data</th><th>Source</th><th>Terms</th></tr>${[['Species records', 'GBIF.org, with iNaturalist, eBird and others', 'Mostly non-commercial'], ['Height', 'Copernicus DEM GLO-30', 'Free with credit'], ['Parks, people by ward, micro-watersheds', 'BMC and Census of India 2011, through OpenCity', 'Listed there as Public Domain'], ['Land cover', 'BIO·X, from Meta and WRI tree heights, Sentinel-2 (March and November 2026), OpenStreetMap and ESA WorldCover 2021', 'CC BY 4.0, ODbL; contains modified Copernicus Sentinel data 2026'], ['Soil estimate', 'OpenLandMap-soildb, 0 to 30 cm, 2020 to 2022', 'CC BY 4.0'], ['Rain', `India Meteorological Department, ${station.n}, 1991 to 2020, as listed on Wikipedia`, 'Check IMD terms'], ['Runoff shares', 'Rainwater Harvesting Trainers\' Manual, Karnataka (KUIDFC); Raghunath, 1995', 'Cited'], ...(chosen.has('sat') ? [...(HAS_SAT ? [['Satellite picture', 'Esri World Imagery. © Esri and its licensors', 'Esri terms, with credit']] : [])] : []), ['Building outlines', '© OpenStreetMap contributors, Google Open Buildings and Microsoft, combined by VIDA', 'ODbL'], ['Roads, water, reserves', '© OpenStreetMap contributors', 'ODbL'], ...(plot && !DP.off ? [['Planning details and FSI', 'BMC DP 2034 map service, read live; DCPR 2034, Table 12', 'Ask BMC for reuse']] : []), ['Native status', 'Kew WCVP and GRIIS India', 'CC BY'], ['Threat status', 'IUCN Red List through GBIF', 'Check IUCN terms'], ['Butterfly food plants', 'HOSTS, Natural History Museum', 'CC0'], ['Birds feeding on plants', 'GloBI, including Fricke and Svenning 2020; Tadoba palash survey 2025; Guchhait et al. 2023', 'Check each study'], ['Bee plants', 'GloBI; Waykar et al. 2014 and Waykar and Baviskar 2015, Maharashtra', 'Check each study'], ['Plant details', 'Useful Tropical Plants', 'CC BY-NC-SA 3.0'], ['Photos', 'Wikimedia Commons', 'Shown under each photo']].map(r => `<tr>${r.map(t => `<td>${t}</td>`).join('')}</tr>`).join('')}</table>`);
  return P.map((b, i) => `<article class="r-page full"><header class="r-head"><div><b class="r-logo">BIO·X</b><span>Ecological site report</span></div><div class="r-right">${i ? esc(title) : R.date + (R.by ? '<br>Prepared by ' + esc(R.by) : '')}</div></header>${b}<footer class="r-foot r-pg"><span>First look only, not a survey. Not reviewed by an expert.</span><span>${i + 1} / ${P.length}</span></footer></article>`).join('');
}
function summaryReport(R) {
  const {c, top, used, blocked, native, filters, name, by, img, sens} = R, often = (l, n) => l.slice(0, n).map(x => esc(nice(x.s))).join(', ') || 'None recorded';
  const bird = birds.state === 'ok' ? `<b>${birds.list.length} birds.</b> Most often recorded: ${often(birds.list, 6)}.` : birds.state === 'load' ? '<b>Birds:</b> records are still loading.' : '<b>Birds:</b> records could not be loaded.';
  const season = R.seasonal(month).sort((a, b) => b.n - a.n), flower = R.flower(month);
  return '<article class="r-page">' + `
    <header class="r-head"><div><b class="r-logo">BIO·X</b><span>Ecological site report · Mumbai pilot</span></div><div class="r-right">${R.date}${by ? '<br>Prepared by ' + esc(by) : ''}</div></header>
    <h1>${esc(name || 'Untitled site')}</h1>
    <p class="r-sub">${site.lat.toFixed(5)}° N, ${site.lon.toFixed(5)}° E · ${plot ? 'plot of ' + areaText(plot.m2) + ' · ' : ''}surroundings studied within ${rlabel()}</p>
    <div class="r-two"><figure><img src="${img}" alt="Site plan"><figcaption>${plot ? 'Red: plot' : 'Red: site'} · blue: streams and rivers · grey: main roads · green line: reserve · orange dashes: eco-sensitive zone · dotted circle: ${rlabel()}. Background: land cover.</figcaption></figure>
    <div><h2>Site conditions</h2>
      ${row('Height', plot ? `${plot.lo} to ${plot.hi} m` : `${c.h} m`)}${row('Slope', c.lc === 80 ? 'Water' : `About ${c.s}°${c.lc === 50 ? ' (unreliable, buildings)' : ''}`)}
      ${row('Watershed', c.ws ? esc(c.ws.name) : 'Outside the five mapped')}${wardAt(site.lat, site.lon) ? row('BMC ward', wardAt(site.lat, site.lon)) : ''}${row('Nearest stream', cap(far(c.flow)))}${row('Nearest park or garden', cap(far(c.park.d)))}
      ${row('Mangroves', cap(far(c.mang.d)))}${row('Forest reserve', c.res.p ? `${esc(c.res.p.name)}, ${c.res.d === 0 ? (plot ? 'overlaps the plot' : 'site is inside') : far(c.res.d)}` : 'None mapped')}
      ${row('Draft green corridor', cap(far(c.link.d)))}${row('Main road', cap(far(c.main.d)))}${row('Soil, rough estimate', c.soil && c.lc !== 80 ? `${cap(c.soil.t)}, pH ${c.soil.ph}` : 'None')}${row('Rain in a year', rainYear.toLocaleString('en-IN') + ' mm, mostly June to September')}
      ${plot ? `<h3>Land cover in the plot</h3>${lcBar(plot.lc)}` : ''}<h3>Land cover within ${rlabel()}</h3>${lcBar(c.a.lc)}</div></div>
    <h2>What matters most</h2><ol class="r-top">${top.slice(0, 3).map(x => `<li>${x}</li>`).join('') || '<li>Our map layers show no specific feature here. Survey the site.</li>'}</ol>
    <div class="r-two r-even"><div><h2>Species recorded within ${rlabel()}</h2>
      <p><b>${found.Plants.length} plants</b>, ${native.length} native to India. Most often recorded natives: <span>${often(native, 5)}</span>.</p><p>${bird}</p>
      <p><b>${found.Insects.length} insects</b> and <b>${found.Animals.length} other animals.</b></p>
      <p><b>In ${MON[month - 1]}:</b> ${flower.length ? 'in flower, ' + often(flower, 4) + '. ' : ''}${season.length ? 'Seasonal birds, ' + often(season, 4) + '.' : flower.length ? '' : 'no season data.'}</p>
      <p><b>Sensitive species in the wider area:</b> ${sens.map(s => esc(s.e || s.n)).join(', ')}. Ask an ecologist to check the site.</p></div>
    <div><h2>Planting ideas · draft${filters ? ' · filtered' : ''}</h2>${blocked ? `<p>${blocked}</p>` : used.length ? `<table><tr><th>Plant</th><th>Height</th><th>Light</th></tr>${used.map(x => { const t = D.traits[x.n] || {}; return `<tr><td><b>${esc(x.s.e || x.n)}</b> <i>${esc(x.n)}</i>${t.x ? `<br><span class="o2">${esc(t.x)}</span>` : ''}</td><td>${tall(t) || '–'}</td><td>${t.s ? LIGHT[t.s] : '–'}</td></tr>`; }).join('')}</table>` : '<p>No shortlisted plant fits the chosen filters.</p>'}</div></div>
    <footer class="r-foot"><b>First look only, not a survey.</b> Not reviewed by an ecologist or botanist. ${plot ? ROUGH + ' ' : ''}No record does not mean a species is absent. Confirm legal boundaries officially. Plants are native to India by at least one source, not confirmed for Mumbai.<br>Sources: GBIF, Copernicus DEM, ESA WorldCover 2021, Copernicus Sentinel-2 2026, Meta and WRI tree heights, © OpenStreetMap contributors, Kew WCVP, GRIIS, Useful Tropical Plants (CC BY-NC-SA). Most species records are for non-commercial use only.</footer>` + '</article>';
}
function drawReport() {
  const R = reportData();
  $('#rep-pages').innerHTML = mode === 'full' ? fullReport(R) : summaryReport(R);
  document.title = `BIO-X report ${R.name || site.lat.toFixed(4) + ' ' + site.lon.toFixed(4)}`; fitPages();
}
// a page with unusually much on it is made slightly smaller, so that it still prints on one sheet
function fitPages() {
  document.querySelectorAll('.r-page').forEach(p => { const l = [...p.children].filter(e => !e.matches('.r-head, .r-foot')), set = k => l.forEach(e => { e.style.zoom = k; }); set(''); for (let k = .98; p.scrollHeight > 1124 && k > .78; k -= .02) set(k); });
}
const behindReport = on => document.querySelectorAll('header, .main').forEach(e => { e.inert = on; });
function setMode(m) { mode = m; document.querySelectorAll('[data-mode-r]').forEach(b => b.setAttribute('aria-pressed', b.dataset.modeR === m)); if (!$('#report').hidden) drawReport(); }
const picturesReady = () => Promise.race([Promise.all([...$('#rep-pages').querySelectorAll('img')].map(i => i.decode().catch(() => {}))), new Promise(f => setTimeout(f, 20000))]);
// the sharp land cover for the report sheets. Wider circles use the 10 m squares
async function sharpReport(me) { if (radius > 2000) return; const h = VIEW() + 20, dy = h / KY, dx = h / kx(site.lat), w = await sharpWindow(site.lat - dy, site.lon - dx, site.lat + dy, site.lon + dx).catch(() => null); if (w && me === openReport.run) { repWin = w; repPlan = null; } }
async function openReport() {
  repWin = repPlan = repCond = null; sheetCache = new Map(); reliefCache = new Map(); reportFocus = document.activeElement; $('#report').hidden = false; behindReport(true); setMode(mode); layerSide(); $('#rep-close').focus();
  const wait = t => { $('#rep-print').disabled = !!t; $('#rep-wait').textContent = t; }, me = openReport.run = (openReport.run || 0) + 1, stale = () => me !== openReport.run || $('#report').hidden;
  wait('Waiting for bird records, up to a minute.');
  while (birds.state === 'load' && !stale()) await new Promise(f => setTimeout(f, 300));
  if (stale()) return;
  wait('Getting species photos and the satellite picture.'); await Promise.all([loadSatellite(), getBoxes(site.lon - VIEW() / kx(site.lat), site.lat - VIEW() / KY, site.lon + VIEW() / kx(site.lat), site.lat + VIEW() / KY).catch(() => {}), loadRoads().catch(() => {}), plotWater().catch(() => {}), plot && !DP.off ? dpGet().catch(() => {}) : null, sharpReport(me)]); if (stale()) return; sheetCache = new Map();
  const R = reportData(); drawReport();
  await getPhotos([...birds.list.slice(0, 40), ...R.native, ...found.Insects.slice(0, 20), ...found.Animals.slice(0, 15), ...R.used, ...R.exp.bird.slice(0, 12), ...R.exp.plants.slice(0, 12)].map(x => x.s));
  if (stale()) return;
  drawReport(); await picturesReady();
  if (!stale()) { fitPages(); wait(''); }
}
function closeReport() { $('#report').hidden = true; behindReport(false); document.title = 'BIO·X — Mumbai pilot'; reportFocus?.focus?.({preventScroll: true}); }
$('#rep-close').onclick = closeReport;
$('#rep-print').onclick = () => window.print();
$('#rep-name').oninput = $('#rep-by').oninput = drawReport;
document.querySelectorAll('[data-mode-r]').forEach(b => b.onclick = () => setMode(b.dataset.modeR));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#report').hidden) closeReport(); });

/* ---------- header ---------- */
const mark = () => document.querySelectorAll('#radius button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.r === radius));
const zoomTo = () => map.fitBounds(L.latLng(site.lat, site.lon).toBounds(radius * 2.2));
$('#radius').onclick = e => {
  const r = +e.target.dataset.r;
  if (!r) return;
  if (plot && plot.pts.some(q => metres(site.lat, site.lon, q[0], q[1]) > r)) { $('#msg').textContent = 'The plot is larger than that radius.'; return; }
  radius = r; mark();
  if (site) { choose(site.lat, site.lon, true); zoomTo(); } else hud();
};
/* place search: our own OpenStreetMap list first; the online service only when asked */
const fold = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\bstn\b/g, 'station').replace(/\brd\b/g, 'road').replace(/\bst\b/g, 'saint').replace(/\bngr\b/g, 'nagar')
  .replace(/['’.]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').replace(/w/g, 'v').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/([a-z])\1+/g, '$1').replace(/([a-z]{3})s\b/g, '$1').trim();
const RANK = {Station: 9, Area: 8, Park: 7, 'Natural place': 6, Landmark: 5, Water: 5, Road: 4, Hospital: 3, 'School or college': 3, 'Place of worship': 2, 'Building or society': 1};
// reads 19.07, 72.87 and also 19.07° N, 72.87° E, degrees with minutes and seconds, and a Google Maps address
function coordOf(t) {
  const g = t.match(/[@=](-?\d+\.\d+),\s*(-?\d+\.\d+)/); let r = g && [+g[1], +g[2]];
  if (!r) {
    const up = t.toUpperCase(), c = up.replace(/LATITUDE|LONGITUDE|LAT|LONG|LNG|LON|[NE:=()]/g, ' ').replace(/[°º'’′"”″,;]/g, ' '); if (!/^[\s\d.+-]+$/.test(c)) return null;
    const n = (c.match(/[+-]?\d+(?:\.\d+)?/g) || []).map(Number), k = n.length / 2; if (k !== 1 && !((k === 2 || k === 3) && /[°º'’′"”″]/.test(up))) return null;
    r = [0, 1].map(i => n.slice(i * k, i * k + k).reduce((a, v, j) => a + v / 60 ** j, 0));
  }
  return r[0] > 60 && r[1] < 40 ? [r[1], r[0]] : r; // longitude typed first
}
function slip(a, b, max) { // spelling distance, given up once it passes max
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const r = [i];
    for (let j = 1; j <= b.length; j++) r[j] = Math.min(p[j] + 1, r[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...r) > max) return max + 1;
    p = r;
  }
  return p[b.length];
}
function findPlaces(text) {
  const FILL = new Set(['mumbai', 'india', 'maharashtra', 'near', 'the', 'bombay']), T = fold(text).split(' ').filter(t => t && !FILL.has(t) && !/^\d{6}$/.test(t)), q = T.join(' ');
  if (q.length < 2) return [];
  D.placeIndex ??= D.places.map(p => { const names = [p[0], ...p[5].split('|')].filter(Boolean).map(fold), hay = [...names, fold(p[1]), fold(p[4])].join(' '); return {p, names, words: hay.split(' ')}; });
  const run = (loose, spare = 0) => D.placeIndex.map(x => {
    let s = 0, miss = 0;
    for (const t of T) {
      const max = t.length > 7 ? 2 : t.length > 4 ? 1 : 0;
      const w = x.words.some(v => v === t) ? 3 : x.words.some(v => v.startsWith(t)) ? 2 : loose && max && x.words.some(v => slip(t, v, max) <= max) ? 1 : 0;
      if (!w && ++miss > spare) return null;
      s += w * 4;
    }
    const kindless = T.filter(t => !fold(x.p[1]).split(' ').includes(t)).join(' ');
    if (x.names.includes(q)) s += 30; else if (kindless && x.names.includes(kindless)) s += 28; else if (x.names.some(n => n.startsWith(q))) s += 12;
    return {p: x.p, s: s + RANK[x.p[1]] - x.names[0].length / 20};
  }).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 7).map(x => x.p);
  for (const [loose, spare] of [[false, 0], [true, 0], [false, 1], [false, 2]]) { if (spare && T.length < spare + 2) break; const r = run(loose, spare); if (r.length) { r.sure = !spare; return r; } }
  return [];
}
let hits = [], pickAt = -1, typed = 0;
const box = $('#coord'), menu = $('#place-menu');
function showHits(extra) {
  menu.innerHTML = hits.map((p, i) => `<div class="place" role="option" id="pl${i}" data-i="${i}" aria-selected="${i === pickAt}"><b>${esc(p[0])}</b><span>${esc([p[1], p[4]].filter(Boolean).join(' · '))}</span></div>`).join('') + (extra || '');
  menu.hidden = !menu.innerHTML; box.setAttribute('aria-expanded', !menu.hidden);
  if (pickAt >= 0) box.setAttribute('aria-activedescendant', 'pl' + pickAt); else box.removeAttribute('aria-activedescendant');
  if ($('#online')) $('#online').onclick = searchOnline;
}
function hideHits() { hits = []; pickAt = -1; showHits(); }
const onlineRow = () => `<button type="button" class="place online" id="online"><b>Search online for “${esc(box.value.trim())}”</b><span>Sends these words to OpenStreetMap</span></button>`;
function goPlace(p) {
  if (drawing) plotAct('cancel');
  typed++; hideHits();
  if (!choose(p[2], p[3])) return;
  box.value = p[0]; zoomTo();
  $('#place-note').textContent = `Showing ${p[0]}. Click the map or draw your plot for the exact spot.`;
}
async function searchOnline() {
  const q = box.value.trim(), me = ++typed, m = D.meta;
  hits = []; showHits('<div class="place"><span>Searching OpenStreetMap…</span></div>');
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({q, format: 'jsonv2', limit: 6, bounded: 1, viewbox: [m.x0, m.y1, m.x1, m.y0].join(','), 'accept-language': 'en'}), {signal: AbortSignal.timeout(15000)});
    if (!r.ok) throw Error(r.status);
    const j = await r.json();
    if (me !== typed) return;
    hits = j.map(x => [x.name || x.display_name.split(',')[0], 'Online result', +x.lat, +x.lon, x.display_name.split(',').slice(1, 3).join(',').trim(), '']);
    showHits(hits.length ? '' : '<div class="place"><span>Nothing found in the Mumbai study area. Try a nearby road or station, or click the map.</span></div>');
  } catch (e) { if (me === typed) showHits('<div class="place"><span>The online search did not answer. Check your internet connection.</span></div>'); }
}
box.oninput = () => { typed++; pickAt = -1; const t = box.value; hits = D.places && !coordOf(t) ? findPlaces(t) : []; showHits(D.places && !coordOf(t) && t.trim().length > 3 && hits.length < 7 ? onlineRow() : ''); };
box.onmousedown = () => { if (document.activeElement !== box || coordOf(box.value)) box.addEventListener('mouseup', e => { e.preventDefault(); box.select(); }, {once: true}); };
box.onfocus = () => box.select();
box.onkeydown = e => {
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length) { e.preventDefault(); pickAt = (pickAt + (e.key === 'ArrowDown' ? 1 : pickAt < 0 ? 0 : -1) + hits.length) % hits.length; showHits(onlineRow()); }
  if (e.key === 'Escape') hideHits();
};
menu.onmousedown = e => e.preventDefault();
menu.onclick = e => { const o = e.target.closest('[data-i]'); if (o) goPlace(hits[+o.dataset.i]); };
box.onblur = () => setTimeout(() => { if (!$('#goto').contains(document.activeElement)) hideHits(); }, 150);
$('#goto').onsubmit = e => {
  e.preventDefault();
  if (!D.byKey) return;
  const c = coordOf(box.value);
  $('#msg').textContent = ''; $('#place-note').textContent = '';
  if (c) { if (drawing) plotAct('cancel'); hideHits(); if (choose(c[0], c[1])) zoomTo(); return; }
  if (!box.value.trim()) { $('#msg').textContent = 'Type a place, like Borivali station, or coordinates, like 19.2300, 72.8600.'; return; }
  if (!hits.length) hits = findPlaces(box.value);
  if (hits.length && (hits.sure !== false || pickAt >= 0)) return goPlace(hits[Math.max(0, pickAt)]); // some words did not match: let the user choose
  if (hits.length) $('#msg').textContent = 'No exact match. Choose from the list, or search online.';
  showHits(onlineRow());
};
$('#state-btn').onclick = e => { e.stopPropagation(); const w = $('#state-wrap'), o = w.classList.toggle('open'); $('#state-btn').setAttribute('aria-expanded', o); };
document.addEventListener('click', e => { if (!$('#state-wrap').contains(e.target)) { $('#state-wrap').classList.remove('open'); $('#state-btn').setAttribute('aria-expanded', false); } });
let toastTimer;
let view3d = null;
document.querySelectorAll('.view-toggle .view-btn').forEach(b => b.onclick = async () => {
  const to3d = b.dataset.mode === '3d';
  if (to3d && !site) { $('#view-toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#view-toast').classList.remove('show'), 3200); return; }
  document.querySelectorAll('.view-toggle .view-btn').forEach(q => { q.classList.toggle('active', q === b); q.setAttribute('aria-pressed', q === b); });
  $('.map-wrap').classList.toggle('in-3d', to3d);
  if (to3d) { $('#view3d').hidden = false; $('#view3d').classList.add('busy'); $('#msg').textContent = ''; try { view3d ??= await import('./view3d.js?v=6.0'); } catch (e) { console.error(e); document.querySelector('[data-mode="2d"]').click(); $('#msg').textContent = 'The 3D view could not be loaded. Check the internet, then press 3D again.'; return; } if ($('.map-wrap').classList.contains('in-3d')) view3d.show(); }
  else { view3d?.hide(); $('#view3d').hidden = true; map.invalidateSize(); }
});
document.querySelectorAll('[data-nav]').forEach(a => a.onclick = e => {
  e.preventDefault();
  const n = a.dataset.nav;
  if (n === 'about') return about();
  if (n === 'species') {
    if ($('#species')) $('#species').scrollIntoView({behavior: 'smooth', block: 'start'});
    else $('#msg').textContent = 'Click a site on the map first to see its species.';
  }
  document.querySelectorAll('[data-nav]').forEach(x => x.classList.toggle('active', x === a || (n === 'species' && x.dataset.nav === 'species')));
});
const tick = () => { $('#localtime').textContent = 'LOCAL TIME ' + new Date().toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit'}); };
tick(); setInterval(tick, 30000);
mark();

/* ---------- start ---------- */
const ready = Promise.all([json('meta'), json('species'), json('records'), json('streams'), json('watersheds'), json('rivers'), json('water'), json('roads'), json('reserves'), json('seasons'), json('traits'), json('places'), json('calls'), json('expected'), json('links'), json('bees'), json('photos'), json('area'), json('wards'), json('cover'), json('parks'), json('micro'), zbin('cover10', Uint8Array),
  zbin('height', Int16Array), zbin('slope', Uint8Array), zbin('aspect', Uint8Array), zbin('landcover', Uint8Array), zbin('hillshade', Uint8Array), zbin('dem', Int16Array), zbin('soil', Uint8Array), zbin('hand', Uint8Array), zbin('patches', Uint16Array)])
  .then(a => {
    ['meta', 'sp', 'records', 'streams', 'watersheds', 'rivers', 'water', 'roads', 'reserves', 'seasons', 'traits', 'places', 'calls', 'expected', 'links', 'bees', 'photos', 'area', 'wards', 'cover', 'parks', 'micro', 'lc10', 'height', 'slope', 'aspect', 'landcover', 'hillshade', 'dem', 'soil', 'hand', 'patches'].forEach((k, i) => D[k] = a[i]);
    for (const g of [D.height, D.dem]) for (let i = 0; i < g.length; i++) if (g[i] < 0) g[i] = 0; // docks and tidal mud read below the sea
    D.fine = {...D.meta, w: 2880, h: 5760}; D.demMeta = {...D.meta, w: 864, h: 1728}; const shore = D.area; D.area = shore.map(q => [q[1], q[0]]);
    D.species = D.sp.species; D.shortlist = D.sp.shortlist;
    D.species.forEach(s => { if (s.e) s.e = s.e.split(/[,;]/)[0].trim(); if (s.e) s.e = s.e[0].toUpperCase() + s.e.slice(1); });
    D.byName = new Map(D.species.map(s => [s.n, s]));
    D.byKey = new Map(D.species.map(s => [s.k, s]));
    L.polygon(shore, {color: '#46453E', weight: 1.3, dashArray: '4 6', fill: false, interactive: false}).addTo(map);
    map.invalidateSize(); map.fitBounds(shore, {animate: false});
    layerPanel(); hud(); plotTools();
    map.on('click', e => {
      if (drawing) {
        const a = drawing[0] && map.latLngToContainerPoint(drawing[0]);
        if (drawing.length > 2 && a.distanceTo(e.containerPoint) < 12) return plotAct('finish');
        drawing.push([e.latlng.lat, e.latlng.lng]); sketch(); plotTools(); return;
      }
      if (!choose(e.latlng.lat, e.latlng.lng)) return;
      const b = e.latlng.toBounds(radius * 2), px = map.latLngToContainerPoint(b.getNorthEast()).x - map.latLngToContainerPoint(b.getSouthWest()).x;
      if (px < 160) zoomTo();
    });
    const goHash = () => { // the address holds the site, so that a link can be shared
    if (drawing) plotAct('cancel');
    const h = new URLSearchParams(location.hash.slice(1)), nums = t => t.split(',').map(Number), rr = +h.get('r');
    if ([500, 1000, 2000, 5000].includes(rr)) { radius = rr; mark(); }
    const ok = q => q.length === 2 && q.every(isFinite);
    if (h.get('plot')) { const q = h.get('plot').split(';').map(nums); if (q.every(ok) && setPlot(q)) zoomTo(); }
    else if (h.get('at')) { const q = nums(h.get('at')); if (ok(q) && choose(q[0], q[1])) zoomTo(); }
    if (site && h.has('report')) openReport();
    }; goHash(); addEventListener('hashchange', goHash);
    const g = k => D.species.filter(s => s.g === k).length;
    return {plants: g('Plants'), birds: g('Birds'), insects: g('Insects'), animals: D.species.length - g('Plants') - g('Birds') - g('Insects')};
  })
  .catch(e => { const t = typeof DecompressionStream === 'undefined' ? 'This browser is too old for BIO·X. Please update it, or use a recent Chrome, Edge, Firefox or Safari.' : 'The map data could not be loaded. Check the internet, then reload the page.'; $('#msg').textContent = t; $('#layerlist').innerHTML = `<p class="soft">${t}</p>`; console.error(e); });
window.BIOX = {ready, map};
