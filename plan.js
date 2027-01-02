/* Planning details of a drawn plot: read live from the map service of BMC's own DP 2034 page.
   The sheet itself is shown from a saved copy, see dpSaved below. Uses the globals of app.js (plot, inRing, segDist, esc, row, folded…). */
const DP = {url: 'https://agsmaps.mcgm.gov.in/server/rest/services/Development_Plan_2034/MapServer/identify', page: 'https://dpremarks.mcgm.gov.in/dp2034/', off: document.documentElement.dataset.plan === 'off', road: 0};
const ZONES = {R: 'Residential (R)', C: 'Commercial (C)', I: 'Industrial (I)', SDZ: 'Special Development Zone (SDZ)', NDZ: 'No Development Zone (NDZ)', 'NDZ/SDZ (Slum)': 'NDZ or SDZ, slum area', 'G-Z': 'Green Zone (GZ)', NA: 'Natural Area (NA), environmentally sensitive'};
// things that matter if the plot is in or touches them: [layer, words, what to do]
const FLAGS = [[1504, 'Eco-sensitive zone', 'Ask the monitoring committee of the national park.'], [2259, 'Railway 30 m strip', 'A railway no-objection is likely to be needed.'], [1550, 'Metro strip', 'Ask the metro authority.'], [77, 'Heritage site', 'Ask the Heritage Conservation Committee.'], [78, 'Heritage precinct', 'Ask the Heritage Conservation Committee.'], [79, 'Heritage buffer', 'Ask the Heritage Conservation Committee.'], [29, 'Within 100 m of a protected monument', 'Building is prohibited or restricted. Ask the Archaeological Survey of India.'], [30, 'Within 200 m of a protected monument', 'Permission from the National Monuments Authority may be needed.'], [16, 'High-voltage line strip', 'Keep the clear distance the power company asks for.'], [19, 'Highway 45 m strip', 'Check the highway building line.'], [1211, 'Gaothan', 'Separate rules apply to gaothans.'], [1210, 'Koliwada', 'Separate rules apply to koliwadas.'], [52, 'Special planning area', 'Another authority decides here, not BMC alone.'], [25, 'Military transmission strip', 'Ask the defence authority.'], [70, 'Cone of vision', 'Building height is limited.'], [81, 'Road realignment', 'A road line has been changed here.'], [2000, 'Change under section 37', 'Read the notification.'], [192, 'Correction notified', 'Read the notification.'], [83, 'Later sanctioned change', 'Read the notification.']];
// DCPR 2034, Regulation 30, Table 12, Residential and Commercial zones: [road from, basic, on premium, TDR, total]
const FSI = {city: [[0, 1.33, 0, 0, 1.33], [9, 1.33, .5, .17, 2], [12, 1.33, .62, .45, 2.4], [18, 1.33, .73, .64, 2.7], [27, 1.33, .84, .83, 3]], suburbs: [[0, 1, 0, 0, 1], [9, 1, .5, .5, 2], [12, 1, .5, .7, 2.2], [18, 1, .5, .9, 2.4], [27, 1, .5, 1, 2.5]]};
const ROADS = ['Less than 9 m', '9 m to under 12 m', '12 m to under 18 m', '18 m to under 27 m', '27 m or more'], CITY = ['A', 'B', 'C', 'D', 'E', 'F/N', 'F/S', 'G/N', 'G/S'];

async function dpAsk(layers, geometry, type, shapes) {
  const ys = plot.pts.map(q => q[0]), xs = plot.pts.map(q => q[1]), body = new URLSearchParams({geometry: JSON.stringify({...geometry, spatialReference: {wkid: 4326}}), geometryType: type, sr: 4326, layers: 'all:' + layers.join(), tolerance: 0, mapExtent: [Math.min(...xs) - .001, Math.min(...ys) - .001, Math.max(...xs) + .001, Math.max(...ys) + .001].join(), imageDisplay: '800,800,96', returnGeometry: shapes, maxAllowableOffset: 0.000003, f: 'json'});
  const ask = async ms => { const r = await fetch(DP.url, {method: 'POST', body, signal: AbortSignal.timeout(ms)}); if (!r.ok) throw Error(r.status); const j = await r.json(); if (j.error || !j.results) throw Error('no answer'); return j; }, j = await ask(15000).catch(() => ask(40000)); // its server sometimes hangs, so ask twice
  return j.results.map(x => ({id: x.layerId, g: x.geometry, a: Object.fromEntries(Object.entries(x.attributes).map(([k, v]) => [k.toLowerCase(), /^(null|<null>|\s*)$/i.test(v ?? '') ? '' : String(v).trim()]))}));
}
const inRings = (y, x, g) => (g?.rings || []).reduce((s, r) => s !== inRing(y, x, r), false);
const uniq = (l, key) => [...new Map([...l].reverse().map(x => [key(x), x])).values()].reverse(); // the first of each kind stays
async function dpRead() { // one plot, three questions
  const p = plot, ys = p.pts.map(q => q[0]), xs = p.pts.map(q => q[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), x0 = Math.min(...xs), x1 = Math.max(...xs), shape = {rings: [p.ring]}, dy = 20 / KY, dx = 20 / kx(y0);
  const [a, b, c] = await Promise.all([dpAsk([13, 0, 46, 47, 45, 44, 2250], shape, 'esriGeometryPolygon', true), dpAsk([10, 11, 12, ...FLAGS.map(f => f[0])], shape, 'esriGeometryPolygon', false), dpAsk([3, 45, 193, 194], {xmin: x0 - dx, ymin: y0 - dy, xmax: x1 + dx, ymax: y1 + dy}, 'esriGeometryEnvelope', true)]);
  const spots = [], N = 70; for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const y = y0 + (i + .5) / N * (y1 - y0), x = x0 + (j + .5) / N * (x1 - x0); if (inRing(y, x, p.ring)) spots.push([y, x]); }
  // area of the plot inside each shape; slivers from lines that do not match exactly are left out
  const least = Math.max(3, p.m2 * .01), part = (id, name) => { const m = new Map(); for (const x of a.filter(q => q.id === id)) { const k = name(x.a), n = m.get(k) || {k, a: x.a, hit: new Set()}; spots.forEach((s, i) => { if (!n.hit.has(i) && inRings(s[0], s[1], x.g)) n.hit.add(i); }); m.set(k, n); } return [...m.values()].map(q => ({k: q.k, a: q.a, m2: q.hit.size / spots.length * p.m2})).filter(q => q.m2 >= least).sort((s, t) => t.m2 - s.m2); };
  const away = g => g.paths ? Math.min(...g.paths.flatMap(l => [...p.pts.map(q => segDist(q[0], q[1], l)), ...l.map(q => inRing(q[1], q[0], p.ring) ? 0 : segDist(q[1], q[0], p.ring))])) : g.rings ? Math.min(...g.rings.flatMap(l => [...p.pts.map(q => inRings(q[0], q[1], g) ? 0 : segDist(q[0], q[1], l)), ...l.map(q => inRing(q[1], q[0], p.ring) ? 0 : segDist(q[1], q[0], p.ring))])) : segDist(g.y, g.x, p.ring);
  const first = id => b.find(x => x.id === id)?.a || {}, wide = v => parseFloat(v) || 0;
  const lines = uniq(c.filter(x => x.id === 193 || x.id === 194).map(x => ({n: x.a.road_name || 'Road without a name', w: wide(x.a.width_rl), sheet: x.a.rl_sheet, by: x.id === 193 ? 'traffic' : 'survey', d: away(x.g)})).sort((s, t) => s.d - t.d), x => x.n.toLowerCase().replace(/[^a-z]/g, '') + x.w + x.by);
  const planned = uniq(c.filter(x => x.id === 45).map(x => ({w: wide(x.a.width), widening: x.a.final_road_type2 === 'PRW', d: away(x.g)})).sort((s, t) => s.d - t.d), x => x.w + '|' + x.widening);
  const ward = first(10).name || '';
  return {ward, city: CITY.includes(ward), village: first(11).village_name || '', tps: first(12).tps_name || '', at: new Date(),
    plots: part(13, q => `${q.type || 'CTS'} ${q.cts_cs_no || q.lable || 'no number'}, ${q.village_division || q.village || ''}`), zones: part(0, q => q.zone_code2 || '?'), res: part(46, q => `${q.final_label || q.final_res_code} ${q.discription}`.trim()), des: part(47, q => `${q.final_code_label || q.final_des_code} ${q.discription}`.trim()),
    take: part(45, q => q.width || '?'), road: part(44, () => 'road').reduce((s, q) => s + q.m2, 0), crz: part(2250, q => q.sub_catgory || q.category), lines, planned, labels: [...new Set(c.filter(x => x.id === 3).map(x => wide(x.a.textstring)).filter(Boolean))],
    flags: uniq(b.filter(x => FLAGS.some(f => f[0] === x.id)).map(x => ({id: x.id, t: x.a.name || x.a.precinct_name || '', no: x.a.notification_no || x.a['notification no'] || '', d: x.a.gazette_date || '', say: x.a.ep_no || ''})), x => x.id + x.t + x.no).sort((s, t) => FLAGS.findIndex(f => f[0] === s.id) - FLAGS.findIndex(f => f[0] === t.id))};
}
// asked once for each plot; the answer stays with the plot
const dpGet = () => { const p = plot; return p.dp ? Promise.resolve(p.dp) : p.dpWait ??= dpRead().then(r => p.dp = r).finally(() => { p.dpWait = null; }); };

const dpArea = v => `${Math.round(v).toLocaleString('en-IN')} sq m`, dpShare = l => l.map(q => `${esc(q.n ?? q.k)} <span class="soft">· ${dpArea(q.m2)}</span>`).join('<br>');
// the widest road line or planned road at the plot edge is only a first guess for the road that serves it
const dpGuess = r => Math.max(0, ...r.lines.filter(q => q.d < 8).map(q => q.w), ...r.planned.filter(q => q.d < 8).map(q => q.w));
const dpBand = w => w >= 27 ? 4 : w >= 18 ? 3 : w >= 12 ? 2 : w >= 9 ? 1 : w > 0 ? 0 : -1, dpNet = r => Math.max(0, plot.m2 - r.take.reduce((s, q) => s + q.m2, 0)), dpZone = r => r.zones[0]?.k || '?';
function dpRows(r) {
  const near = r.lines.filter(q => q.d < 20).slice(0, 5), plan = r.planned.filter(q => q.d < 20).slice(0, 4);
  return row('Plot number', r.plots.length ? dpShare(r.plots.slice(0, 6)) + (r.plots.length > 6 ? `<br>and ${r.plots.length - 6} more` : '') : 'None on the DP map') + row('Ward and village', `${esc(r.ward || 'Not given')}, ${esc(r.village || 'not given')}${r.tps ? `<br>Town planning scheme: ${esc(r.tps)}` : ''}`)
    + row('DP zone', r.zones.length ? dpShare(r.zones.map(q => ({...q, n: ZONES[q.k] || q.k}))) : 'None shown. It may be a road, water or special planning area.')
    + row('Reserved for', r.res.length ? dpShare(r.res) : 'No reservation shown') + row('Existing public use', r.des.length ? dpShare(r.des) : 'None shown')
    + row('Plot land in DP roads', r.take.length ? dpShare(r.take.map(q => ({...q, n: `Planned road, ${q.k} m wide`}))) : 'No planned road crosses the plot') + (r.road > Math.max(3, plot.m2 * .01) ? row('Existing road in the outline', `about ${dpArea(r.road)}. Check your outline.`) : '')
    + row('Planned roads within 20 m', plan.length ? plan.map(q => `${q.w || '?'} m wide${q.widening ? ', road widening' : ''}, ${Math.round(q.d)} m away`).join('<br>') : 'None shown') + row('Road lines within 20 m', near.length ? near.map(q => `${esc(cap(q.n.toLowerCase()))}, ${q.w || '?'} m<br><span class="soft">${q.by} line, sheet ${esc(q.sheet || 'not given')}</span>`).join('<br>') : 'None shown')
    + row('Coastal zone, 2019 plan', r.crz.length ? dpShare(r.crz) + '<br>Coastal rules also apply.' : 'Outside, on the DP map');
}
const dpFlags = r => r.flags.length ? `<ul class="protect">${r.flags.slice(0, 8).map(f => { const k = FLAGS.find(q => q[0] === f.id); return `<li><b>${k[1]}${f.t ? ': ' + esc(f.t) : ''}.</b> ${k[2]}${f.no ? ` ${esc(f.no)}${f.d ? ', gazette ' + esc(f.d) : ''}.` : ''}</li>`; }).filter((t, i, l) => l.indexOf(t) === i).join('')}</ul>` : '<p>No railway, metro, heritage, monument, power line or gaothan flag on the DP map here.</p>';
function dpFsi(r, w) {
  const l = FSI[r.city ? 'city' : 'suburbs'], z = dpZone(r), pick = dpBand(w), net = dpNet(r);
  if (z === 'I') return `<p><b>Industrial zone: FSI 1.00, about ${dpArea(net)} of floor area.</b> Up to 35% more fungible area on payment.</p>`;
  if (z !== 'R' && z !== 'C') return `<p>${ZONERULE[z] || 'This plot is mostly outside a mapped zone, so the usual FSI table does not apply.'}</p>`;
  return `<table class="water fsi"><tr><th>Road serving the plot</th><th>Basic</th><th>Paid</th><th>TDR</th><th>Total</th></tr>${l.map((q, i) => `<tr${i === pick ? ' class="on"' : ''}><td>${ROADS[i]}</td>${q.slice(1).map(v => `<td>${v ? v.toFixed(2) : '0'}</td>`).join('')}</tr>`).join('')}</table>${pick >= 0 ? `<p><b>Floor area limit: about ${dpArea(l[pick][4] * net)}</b>, of which ${dpArea(l[pick][1] * net)} is basic. ${r.take.length ? 'Land in planned roads is left out.' : 'This uses the whole outline you drew.'}${r.res.length ? ' Reserved land that goes to BMC must also be left out.' : ''}${r.crz.length ? ' <b>The plot is in the coastal zone, where the coastal rules may allow less or nothing.</b>' : ''}</p>` : ''}`;
}
const DPFSI = 'FSI: DCPR 2034, Regulation 30, Table 12, Residential and Commercial zones. Paid means on payment of premium. TDR is transferred development rights. Fungible area, up to 35% on payment, is extra. A road of 6 to 9 m that is planned to be 9 m or wider counts as 9 m. Redevelopment, slum, MHADA and other schemes have their own limits. BARC land in M ward, Akse, Marve and part of Erangal have lower ones.';
const ZONERULE = {NA: '<b>Natural Area: an environmentally sensitive zone.</b> Only uses such as mangrove boardwalks and trekking facilities are listed, with approval. Ask BMC and the environment ministry before any design.', 'G-Z': '<b>Green Zone: land under green cover.</b> Only a zoo with FSI 0.025, uses cleared by the environment ministry, and rehousing of forest people are listed.', SDZ: '<b>Special Development Zone:</b> meant for affordable housing, open space and social facilities under Regulation 33(8). Other listed uses have FSI 0.025 to 0.50, many with 500 trees a hectare.', NDZ: '<b>No Development Zone on the map.</b> The rulebook text we read has no rules for it, so ask BMC.', 'NDZ/SDZ (Slum)': '<b>NDZ or SDZ with slum housing.</b> Slum schemes follow Regulation 33(10). Ask BMC.'};
// the rules in numbers. z zone, city, net sq m after planned roads, w road width, h building height, thin: under 20 m across on average
function dcpr({z, city, net, w, h, thin}) {
  const o = {}, home = z === 'R', small = net <= 1000 || thin, n1 = v => String(Math.round(v * 10) / 10);
  if (z === 'R' || z === 'C') {
    o.front = w > 52 ? 6 : home && city ? 3 : 4.5;
    o.side = h <= 32 ? Math.max(home ? 3.6 : 4.5, h / (small ? 5 : 4)) : h <= 70 ? Math.min(12, h / (small ? 5 : 4)) : small ? null : h <= 120 ? Math.min(16, h / 4) : 20;
    o.dead = h <= 32 ? 3.6 : h <= 70 ? 6 : small ? null : 9; o.top = w ? 3 * (w + o.front) : null;
    o.los = net > 10000 ? 25 : net > 2500 ? 20 : net > 1000 ? 15 : 0;
  } else if (z === 'I') { o.front = null; o.side = 6 + Math.max(0, Math.ceil(h - 16)) * .25; o.los = net >= 1000 ? 15 : 0; } else return null;
  o.road = h > 120 ? 18 : h > 70 ? 12 : h > 32 ? 9 : 0; o.fire = h > 70 ? 2 : h > 32 ? 1 : 0; o.losM2 = o.los ? Math.max(z === 'I' ? 0 : 125, net * o.los / 100) : 0;
  o.trees = o.los ? Math.ceil(o.losM2 / 100) * 5 : Math.ceil(net / (z === 'I' ? 100 : 80)); o.rain = net >= 500; o.n1 = n1; return o;
}
const dpThin = () => { const p = plot.pts.map(q => [q[1] * kx(plot.pts[0][0]), q[0] * KY]); let long = 0; for (let a = 0; a < 180; a += 5) { const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180), v = p.map(q => q[0] * c + q[1] * s); long = Math.max(long, Math.max(...v) - Math.min(...v)); } return plot.m2 / long < 20; };
function dpRules(r, w, h) {
  const z = dpZone(r), net = dpNet(r), o = dcpr({z, city: r.city, net, w, h, thin: dpThin()}), c = conditions(), wet = c.flow, tree = plot.lc.find(q => q[0] === 10)?.[1] || 0;
  // water and trees apply in every zone, and come first
  const green = row('Water course', `${wet < 50 ? `<b>A stream or river is mapped ${wet < 1 ? 'on the plot' : `about ${Math.round(wet)} m away`}.</b><br>` : ''}Keep 6 m from the water mark of a minor one, 15 m from a major one, 6 m from a trained nalla`) + row('Existing trees', `${tree * plot.m2 >= 20 ? `<b>Tree cover here: about ${dpArea(tree * plot.m2)}.</b><br>` : ''}Keep them as far as practicable. Plant two for each one felled, with BMC’s tree permission.`);
  if (!o) return `<p>The usual setback, height and open space rules are not worked out for this zone. These two still matter:</p>${green}`;
  const m = v => o.n1(v) + ' m';
  return green + row('New trees, at least', `${o.trees}<br><span class="soft">${o.los ? '5 for each 100 sq m of recreation space' : `1 for each ${z === 'I' ? 100 : 80} sq m of plot`}</span>`)
    + row('Recreation open space', o.los ? `${o.los}% of the plot, about ${dpArea(o.losM2)}<br><span class="soft">usually at least ${dpArea(o.losM2 * .3)} of it on natural, unpaved ground</span>` : 'Not required at this size') + row('Rainwater harvesting', o.rain ? 'Required, from 500 sq m' : 'Not required below 500 sq m')
    + (o.front ? row('Front open space', `${m(o.front)}${h > 32 ? '<br><span class="soft">more may be needed for a high-rise</span>' : ''}`) : row('Open space all round', m(o.side))) + (o.front ? row('Side and rear open space', o.side == null ? 'No value in the table for a plot this small or narrow' : `${m(o.side)} with windows, ${m(o.dead)} beside a blank wall`) : '')
    + (o.top ? row('Height by road width', `up to ${m(o.top)}${h > o.top ? '. <b>Your height is over this.</b>' : ''}<br><span class="soft">3 × (road + front space). Not applied if 9 to 12 m is left in front</span>`) : '')
    + (o.road ? row('Road needed for this height', `${o.road} m${w && w < o.road ? '. <b>This road is narrower.</b>' : ''}`) : '') + (o.fire ? row('Fire engine access', o.fire === 2 ? '9 m clear on two sides' : '9 m clear on one side') : '')
    + (z === 'R' ? row('Car parking, homes', '1 for 4 flats up to 45 sq m<br>1 for 2 flats of 45 to 60 sq m<br>1 for each of 60 to 90 sq m<br>2 for each over 90 sq m<br>plus 25% for visitors') : z === 'C' ? row('Car parking', 'Offices: 1 for 37.5 sq m, up to 1,500 sq m<br>Shops over 20 sq m: 1 for 50 sq m') : row('Car parking', '1 for 150 sq m, at least 2'));
}
const DPRULE = 'Rules: DCPR 2034, Regulations 18, 19, 27, 41, 43, 44, 47, 62 and 67, from the text on the SRA website. That text stops at 2018, so later amendments are missing. These are the general rules. Gaothans, narrow plots, special buildings, heritage and redevelopment schemes have their own. A licensed architect must check them.';
const DPNOTE = 'Areas are the parts inside your outline. This is not a DP remark and has no legal standing. It is read from the map service behind BMC’s DP 2034 page and may be out of date or incomplete. The plot is matched by your drawn outline. Get the official DP remark, road line remark and survey records before you design.';
const DPLINKS = `<p class="dp-links"><a href="${DP.page}" target="_blank" rel="noopener">Official DP remark, BMC ↗</a><a href="https://bhulekh.mahabhumi.gov.in/NewBhulekh.aspx" target="_blank" rel="noopener">Land record, Mahabhulekh ↗</a></p><p class="soft">Mahabhulekh asks for a mobile number and a code from a picture, so look up the plot number there yourself.</p>`;
function planSection() {
  return DP.off ? '' : `<section>${folded('plan', 'Planning: DP 2034 and rules', plot ? 'plot number, zone, reservation, roads, FSI' : 'draw your plot to see it', '<div id="plan"></div>')}</section>`;
}
function drawPlan() {
  const el = $('#plan'); if (!el) return;
  if (!plot) { el.innerHTML = `<p>Draw your plot boundary. BIO·X then reads its plot number, zone, reservation, road widening and FSI from BMC’s DP 2034 map.</p>${DPLINKS}`; return; }
  const p = plot, r = p.dp;
  if (!r) { el.innerHTML = '<p class="soft" role="status">Asking BMC’s DP 2034 map about this outline…</p>'; dpGet().then(() => { if (plot === p) drawPlan(); }).catch(() => { const e = $('#plan'); if (e && plot === p) { e.innerHTML = `<p>BMC’s map service did not answer. <button id="dp-again" class="linky">Try again</button></p>${DPLINKS}`; $('#dp-again').onclick = drawPlan; } }); return; }
  const w = p.road ?? dpGuess(r), show = () => { const v = p.road ?? dpGuess(r); $('#dp-fsi').innerHTML = dpFsi(r, v); $('#dp-rules').innerHTML = dpRules(r, v, p.tall ?? 15); };
  el.innerHTML = `${dpRows(r)}<h3>Check before you design</h3>${dpFlags(r)}<h3>How much can be built</h3><label class="roof-in">Road width <input type="number" id="dp-road" min="0" max="120" step="0.1" value="${w || ''}"> m</label>${p.road == null && w ? '<p class="soft">Our first guess, from the widest road line at the plot edge. Change it to the road that gives access.</p>' : ''}<div id="dp-fsi"></div><p class="soft">${DPFSI}</p><h3>Main building rules</h3><label class="roof-in">Building height <input type="number" id="dp-high" min="3" max="300" step="0.5" value="${p.tall ?? 15}"> m</label><div id="dp-rules"></div><p class="soft">${DPRULE}</p>${DPLINKS}<p class="soft">${DPNOTE} Read ${r.at.toLocaleDateString('en-IN', {day: 'numeric', month: 'long', year: 'numeric'})}. Your outline is sent to BMC’s server for this.</p>`;
  show(); $('#dp-road').oninput = e => { p.road = Math.max(0, Math.min(120, +e.target.value || 0)); show(); }; $('#dp-high').oninput = e => { p.tall = Math.max(3, Math.min(300, +e.target.value || 15)); show(); };
}
// one page of the report
const planPage = () => { if (DP.off || !plot) return ''; const r = plot.dp, w = r ? plot.road ?? dpGuess(r) : 0, h = plot.tall ?? 15; return `<h2>Planning · DP 2034</h2>${r ? `<div class="r-two r-even"><div>${dpRows(r)}</div><div><h3>Check before you design</h3>${dpFlags(r)}<h3>How much can be built</h3>${dpFsi(r, w)}<p class="cap">Road width ${w || 'not known'}${w ? ' m' : ''}${plot.road == null && w ? ', a first guess from the widest road line at the plot edge' : ''}. ${DPFSI}</p></div></div><p class="cap"><b>${DPNOTE}</b> Read ${r.at.toLocaleDateString('en-IN', {day: 'numeric', month: 'long', year: 'numeric'})} from the map service of dpremarks.mcgm.gov.in.</p>${planMap()}` : '<p>BMC’s DP 2034 map service did not answer. Get the DP remark from dpremarks.mcgm.gov.in.</p>'}`; };
const rulePage = () => { const r = !DP.off && plot?.dp; if (!r) return ''; const h = plot.tall ?? 15; return `<h2>Main building rules · DCPR 2034</h2><p>Worked out for a building ${h} m high${plot.road ?? dpGuess(r) ? ` on a road ${plot.road ?? dpGuess(r)} m wide` : ''}, on about ${dpArea(dpNet(r))} of land.</p>${dpRules(r, plot.road ?? dpGuess(r), h)}<p class="cap"><b>${DPRULE}</b></p>`; };
/* ---------- the DP sheet as a map layer: BMC draws it, in small squares sent together ---------- */
// Only the parts of the DP that show at a scale are asked for. Asking for BMC's whole group gives the same picture and takes three times as long
const DPM = L.CRS.EPSG3857, dpMain = '0,46,47,44,45,48,49,3,4', dpNear = dpMain + ',1,2,5,6,13,1504,81,192,92,83,61,60,57,85,1503,41,2259,64,1149,19,39,42,43,2260';
// places with their own plan, drawn on top: Gorai and Manori; Bandra-Kurla Complex; Oshiwara. [west, south, east, north, layer]
const DPOWN = [[72.775, 19.192, 72.826, 19.268, 1103], [72.816, 19.040, 72.840, 19.056, 1553], [72.863, 19.049, 72.877, 19.077, 1553], [72.834, 19.143, 72.845, 19.154, 1553]];
const dpOwn = (a, b) => [...new Set(DPOWN.filter(q => q[0] < b.lng && q[2] > a.lng && q[1] < b.lat && q[3] > a.lat).map(q => q[4]))].join();
// BMC draws zones only when close. A smaller dpi tells its server that the map is closer than it is
function dpPicture(a, b, w, h, z, layers) { // a south-west, b north-east
  const p = DPM.project(a), q = DPM.project(b), near = z >= 16;
  return DP.url.replace('/identify', '/export?') + new URLSearchParams({bbox: [p.x, p.y, q.x, q.y].join(), bboxSR: 3857, imageSR: 3857, size: `${w},${h}`, dpi: near ? 96 : z >= 15 ? 78 : 39, format: 'png8', transparent: true, layers: 'show:' + (layers || (near ? [dpNear, dpOwn(a, b)].filter(Boolean).join() : dpMain)), f: 'image'});
}
// BMC's server sometimes hangs. Give up after a while and ask again, up to three times
function dpFetch(img, url, done) {
  let n = 0, t; const end = e => { clearTimeout(t); img.onload = img.onerror = null; done(e); };
  const again = () => { clearTimeout(t); if (img.gone) return; if (n > 2) return end(Error('BMC did not answer')); img.onload = () => end(); img.onerror = () => { clearTimeout(t); t = setTimeout(again, 700 * n); }; t = setTimeout(again, [10000, 15000, 25000][n]); img.src = url + (n ? '&try=' + n : ''); n++; };
  again();
}
let dpFade = .85;
// A saved copy of the sheet, zoom 14 to 17, packed in dpmap/. Delete dpmap/index.json to switch it off: everything then comes live from BMC
const dpSaved = {set: null, missed: null, day: '', ready: null, urls: new Map(), whole: new Map()};
const dpCopy = () => dpSaved.ready ??= fetch('dpmap/index.json').then(r => r.ok ? r.json() : null).then(d => { if (d) { dpSaved.set = new Map(Object.entries(d.squares)); dpSaved.missed = new Set(d.missed); dpSaved.day = new Date(d.date + 'T12:00').toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'}); } }).catch(() => { dpSaved.ready = null; });
// one picture out of its pack. A server that sends only whole files is fine too
async function dpPiece(f) {
  const [n, at, len] = dpSaved.set.get(f), url = `dpmap/dp_${String(n).padStart(2, '0')}.zip`; let b = dpSaved.whole.get(n)?.slice(at, at + len);
  if (!b) {
    const r = await fetch(url, {headers: {Range: `bytes=${at}-${at + len - 1}`}, signal: AbortSignal.timeout(20000)}); if (!r.ok) throw Error(r.status);
    b = await r.arrayBuffer(); if (r.status === 200) { dpSaved.whole.set(n, b); b = b.slice(at, at + len); }
  }
  const h = new Uint8Array(b, 0, 4); if (b.byteLength !== len || h[0] !== 0x89 || h[1] !== 0x50) throw Error('not a picture');
  return URL.createObjectURL(new Blob([b], {type: 'image/png'}));
}
const dpSquare = f => { if (!dpSaved.urls.has(f)) { const job = dpPiece(f); dpSaved.urls.set(f, job); job.catch(() => dpSaved.urls.delete(f)); } return dpSaved.urls.get(f); };
const dpKept = new Map(); // squares already drawn, so that moving back costs nothing
const DpSheet = L.GridLayer.extend({
  options: {tileSize: 512, minZoom: 14, maxZoom: 19, pane: 'dp', opacity: 1, updateWhenIdle: true, updateWhenZooming: false, keepBuffer: 2, attribution: 'DP 2034: BMC (MCGM), not an official copy'},
  initialize() { this.lost = 0; this.on('loading', () => { this.busy = true; this.tell(); }).on('load', () => { this.busy = false; this.tell(); }).on('tileunload', e => e.tile.querySelectorAll('img').forEach(i => { i.gone = true; })); },
  onAdd(m) {
    if (!m.getPane('dp')) { m.createPane('dp').style.zIndex = 300; m.getPane('dp').style.pointerEvents = 'none'; } this.options.opacity = dpFade; this.lost = 0; this.busy = false;
    this.say = L.control({position: 'topright'}); this.say.onAdd = () => { const d = L.DomUtil.create('div', 'dp-say'); d.setAttribute('role', 'status'); L.DomEvent.disableClickPropagation(d); return d; }; this.say.addTo(m); m.on('zoomend', this.zoomed, this);
    L.GridLayer.prototype.onAdd.call(this, m); this.tell();
  },
  onRemove(m) { m.off('zoomend', this.zoomed, this); L.GridLayer.prototype.onRemove.call(this, m); this.say.remove(); },
  zoomed() { this.lost = 0; this.tell(); },
  tell() {
    const e = this.say?.getContainer(); if (!e || !this._map) return; const z = this._map.getZoom();
    const t = z < 14 ? 'Zoom in to see the DP 2034 sheet' : this.busy ? (dpSaved.set && z > 17 ? `Saved copy of ${dpSaved.day}, enlarged. BMC’s live map is loading…` : dpSaved.set ? 'Loading the DP 2034 sheet…' : 'Loading the DP 2034 sheet from BMC…') : this.lost ? (dpSaved.set && z > 17 ? `BMC’s live map did not answer. This is the saved copy of ${dpSaved.day}, enlarged.` : 'BMC’s map did not answer for part of this view.') + ' <button class="linky">Try again</button>' : z < 16 ? (dpSaved.set ? `BMC’s map, copy saved on ${dpSaved.day}. Zoom in more for codes and plot lines` : 'Zoom in more for reservation codes and plot lines') : dpSaved.set ? (z < 18 ? `BMC’s map, copy saved on ${dpSaved.day}. Not official. Zoom in closer for the live map` : 'BMC’s live map') : '';
    e.innerHTML = t; e.hidden = !t; e.querySelector('button')?.addEventListener('click', () => { this.lost = 0; this.redraw(); });
  },
  createTile(at, done) {
    const box = document.createElement('div'), S = 512, m = this._map, a = m.unproject([at.x * S, (at.y + 1) * S], at.z), b = m.unproject([(at.x + 1) * S, at.y * S], at.z), own = at.z > 15 && dpOwn(a, b);
    const put = (layers, end) => {
      const k = [at.z, at.x, at.y, layers].join('/'), old = dpKept.get(k), i = old && !old.parentNode ? old : new Image(); i.gone = false; i.alt = ''; i.style.cssText = `position:absolute;inset:0;width:${S}px;height:${S}px`; box.append(i); if (i === old) return setTimeout(end);
      const keep = e => { if (e) { this.lost++; i.remove(); } else { dpKept.set(k, i); if (dpKept.size > 150) dpKept.delete(dpKept.keys().next().value); } end(e); }, live = () => dpFetch(i, dpPicture(a, b, S, S, at.z, layers), keep);
      dpCopy().then(() => {
        const f = [at.z, at.x + '_' + at.y + (layers === own ? '_' + own : '')].join('/'); if (!dpSaved.set?.has(f)) { if (!dpSaved.set || at.z > 17 || dpSaved.missed.has(f)) return live(); i.remove(); return end(); } // outside Mumbai there is nothing to draw
        i.onload = () => { i.onload = i.onerror = null; keep(); }; i.onerror = () => { i.onload = i.onerror = null; live(); }; dpSquare(f).then(u => { i.src = u; }, () => { i.onload = i.onerror = null; live(); });
      });
    };
    // closer than the copy goes: show the copy enlarged until BMC answers, or if it does not
    let under = null; if (at.z > 17) dpCopy().then(() => { const n = 2 ** (at.z - 17), x = Math.floor(at.x / n), y = Math.floor(at.y / n), f = `17/${x}_${y}`; if (under === false || !dpSaved.set?.has(f)) return; under = new Image(); under.alt = ''; dpSquare(f).then(u => { if (under) under.src = u; }, () => {}); under.style.cssText = `position:absolute;left:${-(at.x - x * n) * S}px;top:${-(at.y - y * n) * S}px;width:${S * n}px;height:${S * n}px`; box.style.overflow = 'hidden'; box.prepend(under); box.style.opacity = 1; box.style.visibility = 'visible'; });
    put(at.z > 15 ? dpNear : dpMain, e => { if (!e) { under?.remove(); under = false; } done(null, box); if (own) put(own, () => this.tell()); }); return box;
  }
});
// colours as BMC's own map service gives them
const DPKEY = [['#fffaf2', 'Residential zone, R'], ['#f2d9b3', 'Commercial zone, C'], ['#e6d9ff', 'Industrial zone, I'], ['#8cd9bd', 'No development or special development zone'], ['#8cd980', 'Natural area, NA'], ['#4ce600', 'Green zone, G-Z, with pink lines'], ['#80cc00', 'Open space'], ['#e60000', 'Education'], ['#ff3300', 'Health'], ['#ffcc00', 'Housing'], ['#ff9999', 'Social amenity'], ['#cc6633', 'Public utility'], ['#999999', 'Transport'], ['#e69800', 'Planned road or widening, width in m'], ['transparent', 'Codes from R: reserved. From E: existing use, hatched'], ['transparent', 'Map by BMC (MCGM). Not an official copy of the DP sheet']];
// the sheet around the plot, for the report
function planMap() {
  const ys = plot.pts.map(q => q[0]), xs = plot.pts.map(q => q[1]), cy = (Math.min(...ys) + Math.max(...ys)) / 2, cx = (Math.min(...xs) + Math.max(...xs)) / 2, high = Math.max(110, (Math.max(...ys) - Math.min(...ys)) * KY * .8, (Math.max(...xs) - Math.min(...xs)) * kx(cy) * .45), wide = high * 2, W = 1360, H = 680;
  const a = L.latLng(cy - high / KY, cx - wide / kx(cy)), b = L.latLng(cy + high / KY, cx + wide / kx(cy)), z = high > 700 ? 15 : 16, P = q => `${((q[1] - a.lng) / (b.lng - a.lng) * W).toFixed(1)},${((b.lat - q[0]) / (b.lat - a.lat) * H).toFixed(1)}`;
  return `<div class="dp-map"><img src="${dpPicture(a, b, W, H, z)}" alt="DP 2034 sheet around the plot"><svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><polygon points="${plot.pts.map(P).join(' ')}" fill="none" stroke="#fff" stroke-width="9"/><polygon points="${plot.pts.map(P).join(' ')}" fill="none" stroke="#A5321C" stroke-width="5"/></svg></div><p class="cap">DP 2034 sheet around the plot, about ${Math.round(wide * 2 / 10) * 10} m across, north up. Drawn by BMC’s map service. Red: the plot. Codes from R are reservations, codes from E are existing uses. Orange: planned roads. Not an official copy.</p>`;
}
