/* Reads a building model exported from SketchUp (or Rhino, Revit, Blender) in the browser. Only its shape is used.
   Returns {tri: Float32Array, metre: metres in one unit or 0 if the file does not say, up: 'y' or 'z'}. */
import { ShapeUtils, Vector2 } from 'three';
const LIMIT = 1.5e6; // triangles
const mul = (a, b) => { const o = new Float64Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }; // column first
const ONE = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const put = (out, m, x, y, z) => { out.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]); if (out.length > LIMIT * 9) throw Error('This model is too detailed. Remove furniture, trees and people in SketchUp, then export again.'); };

// split a flat face with many corners into triangles, also when it is L-shaped
function split(f) {
  if (f.length === 3) return [[0, 1, 2]]; const n = [0, 0, 0]; f.forEach((a, i) => { const b = f[(i + 1) % f.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); });
  const big = n.map(Math.abs), k = big.indexOf(Math.max(...big)), [u, v] = [[1, 2], [2, 0], [0, 1]][k], t = ShapeUtils.triangulateShape(f.map(p => new Vector2(p[u], p[v])), []); return t.length ? t : f.slice(2).map((_, i) => [0, i + 1, i + 2]);
}
function obj(text) {
  const v = [], out = []; for (const line of text.replace(/\\\r?\n/g, ' ').split('\n')) {
    if (line.startsWith('v ')) { const q = line.trim().split(/\s+/); v.push([+q[1], +q[2], +q[3]]); }
    else if (line.startsWith('f ')) { const f = line.trim().split(/\s+/).slice(1).map(t => { const i = parseInt(t); return v[i < 0 ? v.length + i : i - 1]; }); if (f.some(p => !p)) continue; if (f.length > 2) for (const t of split(f)) for (const i of t) put(out, ONE, ...f[i]); }
  }
  return {tri: out, metre: 0, up: 'y'};
}
function stl(buf) {
  const d = new DataView(buf), n = buf.byteLength > 84 ? d.getUint32(80, true) : 0, out = [];
  if (n && 84 + n * 50 === buf.byteLength) { if (n > LIMIT) throw Error('This model is too detailed. Remove furniture, trees and people, then export again.'); for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) out.push(d.getFloat32(84 + i * 50 + 12 + k * 4, true)); }
  else for (const m of new TextDecoder().decode(buf).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) put(out, ONE, +m[1], +m[2], +m[3]);
  return {tri: out, metre: 0, up: 'z'};
}
function dae(text) {
  const doc = new DOMParser().parseFromString(text, 'text/xml'), all = (e, t) => [...e.getElementsByTagNameNS('*', t)], kids = (e, t) => [...e.children].filter(c => c.localName === t), nums = e => (e?.textContent || '').trim().split(/\s+/).filter(Boolean).map(Number), out = [], shapes = {}, nodes = {};
  if (doc.querySelector('parsererror')) throw Error('This DAE file is damaged. Export it again.');
  const ref = s => (s || '').replace('#', '');
  for (const g of all(doc, 'geometry')) { // corners of every triangle, in the shape's own space
    const src = {}, l = []; for (const s of all(g, 'source')) src[s.getAttribute('id')] = nums(all(s, 'float_array')[0]);
    for (const v of all(g, 'vertices')) src[v.getAttribute('id')] = src[ref(kids(v, 'input').find(i => i.getAttribute('semantic') === 'POSITION')?.getAttribute('source'))];
    for (const t of [...all(g, 'triangles'), ...all(g, 'polylist'), ...all(g, 'polygons')]) {
      const ins = kids(t, 'input'), step = Math.max(...ins.map(i => +i.getAttribute('offset'))) + 1, at = ins.find(i => i.getAttribute('semantic') === 'VERTEX'), pos = src[ref(at?.getAttribute('source'))]; if (!pos) continue; const off = +at.getAttribute('offset');
      const ps = kids(t, 'p').map(nums), sizes = t.localName === 'polylist' ? nums(kids(t, 'vcount')[0]) : null; for (const p of ps) { let s = 0; const count = p.length / step, runs = sizes || (t.localName === 'triangles' ? Array(count / 3 | 0).fill(3) : [count]); for (const n of runs) { const f = Array.from({length: n}, (_, k) => { const q = p[(s + k) * step + off] * 3; return [pos[q], pos[q + 1], pos[q + 2]]; }); if (n > 2) for (const t of split(f)) for (const i of t) l.push(...f[i]); s += n; } }
    }
    shapes[g.getAttribute('id')] = l;
  }
  for (const n of all(doc, 'node')) if (n.getAttribute('id')) nodes[n.getAttribute('id')] = n;
  const walk = (n, m, deep) => {
    if (deep > 60) return; for (const t of n.children) { const q = nums(t); let k = null;
      if (t.localName === 'matrix') k = Float64Array.from([0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15].map(i => q[i]));
      else if (t.localName === 'translate') k = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...q, 1]);
      else if (t.localName === 'scale') k = Float64Array.from([q[0], 0, 0, 0, 0, q[1], 0, 0, 0, 0, q[2], 0, 0, 0, 0, 1]);
      else if (t.localName === 'rotate') { const a = q[3] * Math.PI / 180; k = turn(q[0] * Math.sin(a / 2), q[1] * Math.sin(a / 2), q[2] * Math.sin(a / 2), Math.cos(a / 2)); }
      if (k) m = mul(m, k); }
    for (const i of kids(n, 'instance_geometry')) { const l = shapes[ref(i.getAttribute('url'))] || []; for (let k = 0; k < l.length; k += 3) put(out, m, l[k], l[k + 1], l[k + 2]); }
    for (const i of kids(n, 'instance_node')) if (nodes[ref(i.getAttribute('url'))]) walk(nodes[ref(i.getAttribute('url'))], m, deep + 1);
    for (const c of kids(n, 'node')) walk(c, m, deep + 1);
  };
  for (const s of all(doc, 'visual_scene')) for (const n of kids(s, 'node')) walk(n, ONE, 0);
  return {tri: out, metre: +all(doc, 'unit')[0]?.getAttribute('meter') || 0, up: /Z/i.test(all(doc, 'up_axis')[0]?.textContent || 'Y') ? 'z' : 'y'};
}
const turn = (x, y, z, w) => Float64Array.from([1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1]);
function gltf(buf) {
  const d = new DataView(buf); let j, bin = null;
  if (d.getUint32(0, true) === 0x46546c67) { let at = 12; while (at + 8 <= buf.byteLength) { const n = d.getUint32(at, true), t = d.getUint32(at + 4, true); if (t === 0x4e4f534a) j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, at + 8, n))); else if (t === 0x004e4942) bin ??= new Uint8Array(buf, at + 8, n); at += 8 + n; } } else j = JSON.parse(new TextDecoder().decode(buf));
  if ((j.extensionsRequired || []).some(e => /draco|meshopt/i.test(e))) throw Error('This GLB file is compressed. Export it again without compression.');
  const data = j.buffers.map(b => { if (!b.uri) return bin; if (!b.uri.startsWith('data:')) throw Error('This GLTF keeps its shape in a second file. Export it as GLB instead.'); return Uint8Array.from(atob(b.uri.split(',')[1]), c => c.charCodeAt(0)); });
  const READ = {5120: ['getInt8', 1], 5121: ['getUint8', 1], 5122: ['getInt16', 2], 5123: ['getUint16', 2], 5125: ['getUint32', 4], 5126: ['getFloat32', 4]};
  const read = (i, w) => { const a = j.accessors[i], v = j.bufferViews[a.bufferView], o = new Float64Array(a.count * w); if (!v) return o; const [f, s] = READ[a.componentType], b = data[v.buffer], q = new DataView(b.buffer, b.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0)), step = v.byteStride || s * w; for (let k = 0; k < a.count; k++) for (let c = 0; c < w; c++) o[k * w + c] = q[f](k * step + c * s, true); return o; };
  const out = [], walk = (i, m, deep) => {
    if (deep > 60) return; const n = j.nodes[i]; if (n.matrix) m = mul(m, n.matrix); else { const [x, y, z] = n.translation || [0, 0, 0], r = turn(...(n.rotation || [0, 0, 0, 1])), s = n.scale || [1, 1, 1]; for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) r[c * 4 + k] *= s[c]; r[12] = x; r[13] = y; r[14] = z; m = mul(m, r); }
    for (const p of j.meshes?.[n.mesh]?.primitives || []) { const mode = p.mode ?? 4; if (mode < 4 || p.attributes?.POSITION == null) continue; const v = read(p.attributes.POSITION, 3), ix = p.indices != null ? read(p.indices, 1) : Float64Array.from({length: v.length / 3}, (_, k) => k), tri = (a, b, c) => { for (const q of [a, b, c]) put(out, m, v[ix[q] * 3], v[ix[q] * 3 + 1], v[ix[q] * 3 + 2]); }; if (mode === 4) for (let k = 0; k + 2 < ix.length; k += 3) tri(k, k + 1, k + 2); else for (let k = 0; k + 2 < ix.length; k++) mode === 5 ? tri(k, k + 1, k + 2) : tri(0, k + 1, k + 2); }
    for (const c of n.children || []) walk(c, m, deep + 1);
  };
  const roots = j.scenes?.[j.scene || 0]?.nodes || j.nodes.map((_, i) => i).filter(i => !j.nodes.some(n => n.children?.includes(i))); roots.forEach(i => walk(i, ONE, 0));
  return {tri: out, metre: 1, up: 'y'};
}
export async function readModel(file) {
  const end = file.name.split('.').pop().toLowerCase(); if (file.size > 80e6) throw Error('This file is over 80 MB. Remove furniture, trees and people, then export again.');
  if (end === 'skp') throw Error('A browser cannot open SKP files. In SketchUp choose File, Export, 3D Model, then pick GLB, DAE, OBJ or STL, and add that file here.');
  const how = {obj: async () => obj(await file.text()), stl: async () => stl(await file.arrayBuffer()), dae: async () => dae(await file.text()), glb: async () => gltf(await file.arrayBuffer()), gltf: async () => gltf(await file.arrayBuffer())}[end];
  if (!how) throw Error('Use a GLB, GLTF, DAE, OBJ or STL file.');
  let r; try { r = await how(); } catch (e) { throw /^[A-Z].*\.$/.test(e.message) ? e : Error('This file could not be read. Export it again, or try another format.'); }
  if (r.tri.length < 9 || r.tri.some(v => !Number.isFinite(v))) throw Error('No faces were found in this file.'); return {...r, tri: Float32Array.from(r.tri)};
}
export const UNITS = {m: 1, cm: .01, mm: .001, ft: .3048, in: .0254};
// put the model on the ground around its own middle, in metres, and measure it
export function settle(raw, unit, up) {
  const t = raw.tri, k = UNITS[unit], n = t.length, p = new Float32Array(n), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < n; i += 3) { p[i] = t[i] * k; p[i + 1] = (up === 'z' ? t[i + 2] : t[i + 1]) * k; p[i + 2] = (up === 'z' ? -t[i + 1] : t[i + 2]) * k; for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p[i + c]); hi[c] = Math.max(hi[c], p[i + c]); } }
  const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]; if (Math.max(size[0], size[2]) > 1000 || Math.max(...size) < .5) return {size};
  // outline: the smallest fence around everything that stands above the ground
  const at = []; for (let i = 0; i < n; i += 3) if (p[i + 1] - lo[1] > Math.min(.5, size[1] / 2)) at.push([p[i], p[i + 2]]); at.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = l => { const h = []; for (const q of l) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (q[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (q[0] - h.at(-2)[0]) <= 1e-6) h.pop(); h.push(q); } h.pop(); return h; };
  let hull = [...half(at), ...half(at.reverse())]; while (hull.length > 40) { let b = 0, s = 1e9; hull.forEach((q, i) => { const u = hull.at(i - 1), v = hull[(i + 1) % hull.length], a = Math.abs((q[0] - u[0]) * (v[1] - u[1]) - (q[1] - u[1]) * (v[0] - u[0])); if (a < s) { s = a; b = i; } }); hull.splice(b, 1); }
  if (hull.length < 3) return {size}; const mx = hull.reduce((s, q) => s + q[0], 0) / hull.length, mz = hull.reduce((s, q) => s + q[1], 0) / hull.length; hull = hull.map(q => [q[0] - mx, q[1] - mz]);
  for (let i = 0; i < n; i += 3) { p[i] -= mx; p[i + 1] -= lo[1]; p[i + 2] -= mz; }
  // height of the highest face over each small square, seen from above
  const step = Math.max(.25, Math.min(1.5, Math.max(size[0], size[2]) / 300)), x0 = lo[0] - mx, z0 = lo[2] - mz, w = Math.ceil(size[0] / step) + 1, d = Math.ceil(size[2] / step) + 1, h = new Float32Array(w * d);
  for (let i = 0; i < n; i += 9) {
    const ax = p[i], az = p[i + 2], bx = p[i + 3], bz = p[i + 5], cx = p[i + 6], cz = p[i + 8], q = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(q) < 1e-9) continue;
    const c0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / step - .5)), c1 = Math.min(w - 1, Math.floor((Math.max(ax, bx, cx) - x0) / step - .5)), r0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - z0) / step - .5)), r1 = Math.min(d - 1, Math.floor((Math.max(az, bz, cz) - z0) / step - .5));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const x = x0 + (c + .5) * step, z = z0 + (r + .5) * step, u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / q, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / q; if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue; const y = u * p[i + 1] + v * p[i + 4] + (1 - u - v) * p[i + 7]; if (y > h[r * w + c]) h[r * w + c] = y; }
  }
  let full = 0; for (const v of h) full += v > 1; const area = full * step * step;
  return {size, tri: p, hull, high: size[1], area, over: (x, z) => { const c = Math.floor((x - x0) / step), r = Math.floor((z - z0) / step); return c < 0 || r < 0 || c >= w || r >= d ? 0 : h[r * w + c]; }};
}
// the model stays on this computer, so the design is still there next time
const store = (mode, f) => new Promise((ok, no) => { const o = indexedDB.open('biox-models', 1); o.onupgradeneeded = () => o.result.createObjectStore('m'); o.onerror = () => no(o.error); o.onsuccess = () => { const t = o.result.transaction('m', mode), q = f(t.objectStore('m')); t.oncomplete = () => { o.result.close(); ok(q.result); }; t.onerror = () => no(t.error); }; });
export const keepModel = (id, v) => store('readwrite', s => s.put(v, id)), getModel = id => store('readonly', s => s.get(id)), dropModel = id => store('readwrite', s => s.delete(id));
