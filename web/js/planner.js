// Builds everything needed to draw any frame: route, pacing, camera, dots, places.
// Port of Planner.kt from the Android app.
import * as G from './geo.js';

const GAP_MS = 30 * 60000;
/** Towns this close to home are counted but never named (small villages would reveal the address). */
export const HIDE_NAMES_KM = 20;
export const LOD_Z = [0, 2, 4, 6, 8, 10, 12];
export function lodLevel(z) {
  let k = 0;
  for (let i = 0; i < LOD_Z.length; i++) if (LOD_Z[i] <= z) k = i;
  return k;
}

export class NoDataError extends Error {}

const cellKey = (a, b) => `${a}|${b}`;
const log2 = Math.log2;

export function buildPlan(data, o) {
  const from = new Date(o.year, 0, 1).getTime();
  const to = new Date(o.year + 1, 0, 1).getTime();
  const inYear = (t) => t >= from && t < to;

  // ---- 1. gather and clean points -------------------------------------------------
  let list = [];
  for (let i = 0; i < data.pt.length; i++) if (inYear(data.pt[i])) list.push({ t: data.pt[i], lat: data.plat[i], lng: data.plng[i] });
  const acts = data.activities.filter((a) => a.end >= from && a.start < to).sort((a, b) => a.start - b.start);
  for (const a of acts) {
    if (inYear(a.start)) list.push({ t: a.start, lat: a.sLat, lng: a.sLng });
    if (inYear(a.end)) list.push({ t: a.end, lat: a.eLat, lng: a.eLng });
  }
  const visits = data.visits.filter((v) => inYear(v.start)).sort((a, b) => a.start - b.start);
  for (const v of visits) {
    list.push({ t: v.start, lat: v.lat, lng: v.lng });
    if (v.end > v.start && v.end < to) list.push({ t: v.end, lat: v.lat, lng: v.lng });
  }
  if (list.length < 2) throw new NoDataError(`No travel found for ${o.year}.`);
  list.sort((a, b) => a.t - b.t);

  const dedup = [];
  for (const p of list) {
    const l = dedup[dedup.length - 1];
    if (l && p.t - l.t < 60000 && G.km(l.lat, l.lng, p.lat, p.lng) < 0.05) continue;
    dedup.push(p);
  }
  const pts = [];
  for (let i = 0; i < dedup.length; i++) {
    if (i > 0 && i < dedup.length - 1) {
      const a = dedup[i - 1], b = dedup[i], c = dedup[i + 1];
      const ab = G.km(a.lat, a.lng, b.lat, b.lng), bc = G.km(b.lat, b.lng, c.lat, c.lng), ac = G.km(a.lat, a.lng, c.lat, c.lng);
      const vab = ab / Math.max((b.t - a.t) / 3.6e6, 1e-4), vbc = bc / Math.max((c.t - b.t) / 3.6e6, 1e-4);
      if (ab > 2 && bc > 2 && ac < 0.3 * Math.min(ab, bc) && vab > 250 && vbc > 250) continue;
    }
    pts.push(dedup[i]);
  }

  function activityModeAt(t) {
    let lo = 0, hi = acts.length - 1, best = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (acts[m].start <= t) { best = m; lo = m + 1; } else hi = m - 1; }
    for (let k = best; k >= Math.max(0, best - 3); k--) if (t >= acts[k].start && t <= acts[k].end) return acts[k].mode;
    return -1;
  }

  // ---- 2. final track with modes and flight arcs ---------------------------------------
  const tl = [], la = [], lo = [], md = [];
  const add = (t, lat, lng, m) => { tl.push(t); la.push(lat); lo.push(lng); md.push(m); };
  let flights = 0, prev = G.WALK;
  add(pts[0].t, pts[0].lat, pts[0].lng, G.WALK);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const d = G.km(a.lat, a.lng, b.lat, b.lng);
    const dtH = Math.max((b.t - a.t) / 3.6e6, 1e-4);
    const v = d / dtH;
    const am = activityModeAt((a.t + b.t) / 2);
    if ((am === G.FLIGHT && d > 30) || (d > 150 && v > 200)) {
      flights++;
      const steps = Math.min(160, Math.max(16, Math.floor(d / 40)));
      for (let s = 1; s < steps; s++) {
        const f = s / steps;
        const c = G.interpolate(a.lat, a.lng, b.lat, b.lng, f);
        add(a.t + Math.round((b.t - a.t) * f), c[0], c[1], G.FLIGHT);
      }
      add(b.t, b.lat, b.lng, G.FLIGHT);
      prev = G.CAR;
      continue;
    }
    let m = am >= 0 && am !== G.FLIGHT ? am : -1;
    if (m < 0) m = d < 0.05 ? prev : v < 7 ? G.WALK : v < 22 && prev === G.BIKE ? G.BIKE : G.CAR;
    add(b.t, b.lat, b.lng, m);
    prev = m;
  }

  const n = tl.length;
  const t = Float64Array.from(tl);
  const x = Float64Array.from(lo, G.mx);
  const y = Float64Array.from(la, G.my);
  const mode = Int8Array.from(md);
  const segKm = new Float64Array(n);
  for (let k = 1; k < n; k++) segKm[k] = G.km(la[k - 1], lo[k - 1], la[k], lo[k]);
  const gap = (k) => t[k] - t[k - 1] > GAP_MS;
  const drawn = (k) => !gap(k) || segKm[k] > 1;

  const cumKm = new Float64Array(n);
  const kmByMode = new Float64Array(G.MODES.length);
  for (let k = 1; k < n; k++) {
    const d = drawn(k) ? segKm[k] : 0;
    cumKm[k] = cumKm[k - 1] + d;
    kmByMode[mode[k]] += d;
  }

  // ---- 3. strokes with level-of-detail -------------------------------------------------
  const strokes = [];
  const strokeCells = new Set();
  for (let k = 1; k < n;) {
    if (!drawn(k)) { k++; continue; }
    const start = k - 1, m = mode[k];
    let end = k;
    if (!gap(k)) while (end + 1 < n && !gap(end + 1) && mode[end + 1] === m && end + 1 - start < 3000) end++;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = start; i <= end; i++) { x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]); y0 = Math.min(y0, y[i]); y1 = Math.max(y1, y[i]); }
    const lods = LOD_Z.map((z) => simplify(x, y, start, end, 0.25 / (512 * 2 ** z)));
    const cells = new Set();
    for (let i = start; i <= end; i++) cells.add(cellKey(Math.floor(x[i] * 65536), Math.floor(y[i] * 65536)));
    let fresh = 0;
    for (const c of cells) if (!strokeCells.has(c)) fresh++;
    for (const c of cells) strokeCells.add(c);
    strokes.push({ from: start, to: end, mode: m, minX: x0, maxX: x1, minY: y0, maxY: y1, lods, fresh: fresh > 0.15 * cells.size });
    k = end + 1;
  }

  // ---- 4. pacing: novelty-weighted distance + a little idle time ----------------------
  const segW = new Float64Array(n);
  const idleH = new Float64Array(n);
  const visited = new Set();
  const cell = (i) => cellKey(Math.floor(x[i] * 16384), Math.floor(y[i] * 16384));
  for (let k = 1; k < n;) {
    if (gap(k) && segKm[k] <= 1) { idleH[k] = Math.min((t[k] - t[k - 1]) / 3.6e6, 24); k++; continue; }
    const start = k;
    let end = k;
    if (!gap(k)) while (end + 1 < n && !gap(end + 1)) end++;
    let dist = 0;
    for (let s = start; s <= end; s++) dist += segKm[s];
    const cells = new Set();
    for (let i = start - 1; i <= end; i++) cells.add(cell(i));
    let nw = 0;
    for (const c of cells) if (!visited.has(c)) nw++;
    const novelty = nw / cells.size;
    for (const c of cells) visited.add(c);
    const w = Math.sqrt(dist + 0.3) * (0.08 + 0.92 * novelty);
    for (let s = start; s <= end; s++) segW[s] = dist > 0 ? (w * segKm[s]) / dist : w / (end - start + 1);
    k = end + 1;
  }
  const sum = (a) => a.reduce((s, v) => s + v, 0);
  const tripTotal = sum(segW), idleTotal = sum(idleH);
  if (idleTotal > 0) {
    const kIdle = tripTotal > 0 ? (0.12 * tripTotal) / idleTotal : 1;
    for (let k = 1; k < n; k++) segW[k] += idleH[k] * kIdle;
  }
  if (sum(segW) <= 0) for (let k = 1; k < n; k++) segW[k] = 1;
  const cumW = new Float64Array(n);
  for (let k = 1; k < n; k++) cumW[k] = cumW[k - 1] + segW[k];
  const wTotal = cumW[n - 1];

  // ---- 5. frame budget ---------------------------------------------------------------
  const fps = o.fps;
  const introSec = o.totalSec <= 15 ? 1.6 : o.totalSec <= 30 ? 2.4 : 2.8;
  const outroSec = o.totalSec <= 15 ? 3.6 : o.totalSec <= 30 ? 5.0 : 6.0;
  const I = Math.round(introSec * fps), O = Math.round(outroSec * fps);
  const M = Math.max(fps * 4, o.totalSec * fps - I - O);
  const F = I + M + O;

  function headAtW(w) {
    if (w <= 0) return 0;
    if (w >= wTotal) return n - 1;
    let a = 0, b = n - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (cumW[m] <= w) a = m; else b = m; }
    const s = cumW[a + 1] - cumW[a];
    return a + (s > 0 ? (w - cumW[a]) / s : 0);
  }
  function frameOfTime(tt) {
    if (tt <= t[0]) return I;
    if (tt >= t[n - 1]) return I + M - 1;
    let a = 0, b = n - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (t[m] <= tt) a = m; else b = m; }
    const f = t[b] > t[a] ? (tt - t[a]) / (t[b] - t[a]) : 0;
    const w = cumW[a] + f * (cumW[b] - cumW[a]);
    return I + Math.round((w / wTotal) * (M - 1));
  }

  const head = new Float64Array(F);
  for (let f = 0; f < I; f++) head[f] = -1;
  for (let j = 0; j < M; j++) head[I + j] = headAtW((wTotal * j) / (M - 1));
  for (let f = I + M; f < F; f++) head[f] = n - 1;

  const hx = (h) => { const i = Math.min(n - 1, Math.max(0, Math.floor(h))); return i >= n - 1 ? x[n - 1] : x[i] + (h - i) * (x[i + 1] - x[i]); };
  const hy = (h) => { const i = Math.min(n - 1, Math.max(0, Math.floor(h))); return i >= n - 1 ? y[n - 1] : y[i] + (h - i) * (y[i + 1] - y[i]); };

  // ---- 6. home (privacy) ---------------------------------------------------------------
  const isHome = (v) => (v.semantic ?? '').toUpperCase().includes('HOME');
  const bucket = (v) => cellKey(Math.floor(v.lat * 100), Math.floor(v.lng * 100));
  const groupMax = (arr, score) => {
    const g = new Map();
    for (const v of arr) { const k = bucket(v); if (!g.has(k)) g.set(k, []); g.get(k).push(v); }
    let best = null, bs = -1;
    for (const vs of g.values()) { const s = score(vs); if (s > bs) { bs = s; best = vs[0]; } }
    return best;
  };
  const hv = groupMax(visits.filter(isHome), (vs) => vs.length) ?? groupMax(visits, (vs) => vs.reduce((s, v) => s + (v.end - v.start), 0));
  const home = hv ? [hv.lat, hv.lng] : null;

  // ---- 7. camera -----------------------------------------------------------------------
  function fit(x0, x1, y0, y1, top, bottom, maxZ, zCap = 99) {
    const midLat = G.latOf((y0 + y1) / 2);
    const minSpan = 2.5 / G.EARTH_KM / Math.max(Math.cos((midLat * Math.PI) / 180), 0.2);
    const bw = Math.max(x1 - x0, minSpan), bh = Math.max(y1 - y0, minSpan);
    const availW = G.W - 300, availH = bottom - top - 80;
    const z = Math.min(Math.min(maxZ, zCap), Math.max(1, log2(Math.min(availW / (bw * 512), availH / (bh * 512)))));
    const s = 512 * 2 ** z;
    return [(x0 + x1) / 2, (y0 + y1) / 2 + (G.H / 2 - (top + bottom) / 2) / s, z];
  }
  let ax0 = Infinity, ax1 = -Infinity, ay0 = Infinity, ay1 = -Infinity;
  for (let i = 0; i < n; i++) { ax0 = Math.min(ax0, x[i]); ax1 = Math.max(ax1, x[i]); ay0 = Math.min(ay0, y[i]); ay1 = Math.max(ay1, y[i]); }

  const tx = new Float64Array(F), ty = new Float64Array(F), tz = new Float64Array(F);
  const intro = fit(ax0, ax1, ay0, ay1, G.MAIN_TOP, G.MAIN_BOTTOM, 12, 4.2);
  for (let f = 0; f < I; f++) [tx[f], ty[f], tz[f]] = intro;
  const outro = fit(ax0, ax1, ay0, ay1, G.OUTRO_TOP, G.OUTRO_BOTTOM, 12);
  for (let f = I + M; f < F; f++) [tx[f], ty[f], tz[f]] = outro;

  const wb = Math.floor(1.3 * fps), wf = Math.floor(1.1 * fps);
  const sMinX = sliding(x, true), sMaxX = sliding(x, false), sMinY = sliding(y, true), sMaxY = sliding(y, false);
  for (let j = 0; j < M; j++) {
    const loI = Math.min(n - 1, Math.max(0, Math.floor(head[I + Math.max(0, j - wb)])));
    const hiI = Math.max(loI, Math.min(n - 1, Math.max(0, Math.ceil(head[I + Math.min(M - 1, j + wf)]))));
    const x0 = sMinX(loI, hiI), x1 = sMaxX(loI, hiI), y0 = sMinY(loI, hiI), y1 = sMaxY(loI, hiI);
    let maxZ = 13;
    if (o.privacy && home) {
      if (G.km(G.latOf((y0 + y1) / 2), G.lngOf((x0 + x1) / 2), home[0], home[1]) < 6) maxZ = 11;
    }
    [tx[I + j], ty[I + j], tz[I + j]] = fit(x0, x1, y0, y1, G.MAIN_TOP, G.MAIN_BOTTOM, maxZ);
  }

  const sigma = 0.55 * fps;
  const camX = gauss(tx, sigma), camY = gauss(ty, sigma);
  let camZ = gauss(tz, sigma);
  function contain(z) {
    for (let f = I; f < I + M; f++) {
      const h = head[f];
      const dx = Math.abs(hx(h) - camX[f]) * 512;
      const dyUp = (camY[f] - hy(h)) * 512, dyDown = (hy(h) - camY[f]) * 512;
      let zz = z[f];
      if (dx > 0) zz = Math.min(zz, log2(420 / dx));
      if (dyUp > 0) zz = Math.min(zz, log2((G.H / 2 - 450) / dyUp));
      if (dyDown > 0) zz = Math.min(zz, log2((1460 - G.H / 2) / dyDown));
      z[f] = Math.max(1, zz);
    }
  }
  contain(camZ);
  camZ = gauss(camZ, 0.3 * fps);
  contain(camZ);

  // ---- 8. dots and places ----------------------------------------------------------------
  const homeStarts = new Set(visits.filter(isHome).map((v) => v.start));
  const dotMap = new Map();
  for (const v of visits) {
    if (o.privacy && homeStarts.has(v.start)) continue;
    const vx = G.mx(v.lng), vy = G.my(v.lat);
    const key = cellKey(Math.floor(vx * 131072), Math.floor(vy * 131072));
    const e = dotMap.get(key);
    if (!e) dotMap.set(key, { x: vx, y: vy, frame: frameOfTime(v.start), count: 1 });
    else e.count++;
  }
  const dots = [...dotMap.values()].sort((a, b) => a.frame - b.frame);

  const placeSrc = visits.length
    ? visits.map((v) => [v.lat, v.lng, v.start])
    : pts.slice(1).flatMap((p, i) => (p.t - pts[i].t > 45 * 60000 ? [[pts[i].lat, pts[i].lng, pts[i].t]] : []));
  const placeMap = new Map();
  for (const [plat, plng, pt] of placeSrc) {
    const key = cellKey(Math.floor(plat / 0.08), Math.floor(plng / 0.08));
    if (!placeMap.has(key)) placeMap.set(key, { x: G.mx(plng), y: G.my(plat), lat: plat, lng: plng, frame: frameOfTime(pt), locality: null, countryCode: null, country: null });
  }
  const places = [...placeMap.values()].sort((a, b) => a.frame - b.frame);
  let farthest = null, farthestKm = 0;
  if (home) for (const p of places) {
    const d = G.km(home[0], home[1], p.lat, p.lng);
    if (d > farthestKm) { farthestKm = d; farthest = p; }
  }

  return {
    year: o.year, fps, introFrames: I, mainFrames: M, outroFrames: O, totalFrames: F, outroStart: I + M,
    n, x, y, t, mode, cumKm, strokes, head, camX, camY, camZ, dots, places, farthest, farthestKm, kmByMode, flights,
    totalKm: cumKm[n - 1], home, hideHomeNames: o.hideHomeNames !== false,
    modesUsed: G.MODES.map((_, i) => i).filter((i) => kmByMode[i] > 0.5),
    labels: [], citiesAt: new Int32Array(F), countriesAt: new Int32Array(F), hasGeo: false, cities: 0, countries: 0,
    hx, hy,
    timeAt(h) { const i = Math.min(n - 1, Math.max(0, Math.floor(h))); return i >= n - 1 ? t[n - 1] : t[i] + (h - i) * (t[i + 1] - t[i]); },
    kmAt(h) { const i = Math.min(n - 1, Math.max(0, Math.floor(h))); return i >= n - 1 ? cumKm[n - 1] : cumKm[i] + (h - i) * (cumKm[i + 1] - cumKm[i]); },
    modeAt(h) { return mode[Math.max(1, Math.min(n - 1, Math.floor(h) + 1))]; },
  };
}

/** Counters, labels and stats that depend on the place names. */
export function finalizePlaces(plan) {
  const sorted = plan.places.filter((p) => p.countryCode).sort((a, b) => a.frame - b.frame);
  plan.hasGeo = sorted.length > 0;
  const seenCity = new Set(), seenCountry = new Set();
  const labels = [];
  const ev = [];
  let lastLabel = -1e9;
  for (const p of sorted) {
    const loc = p.locality || null, cc = p.countryCode || null;
    const newCity = loc != null && !seenCity.has(`${loc}|${cc}`);
    if (newCity) seenCity.add(`${loc}|${cc}`);
    const newCountry = cc != null && !seenCountry.has(cc);
    if (newCountry) seenCountry.add(cc);
    ev.push([p.frame, seenCity.size, seenCountry.size]);
    const nearHome = plan.hideHomeNames && plan.home && G.km(plan.home[0], plan.home[1], p.lat, p.lng) < HIDE_NAMES_KM;
    if ((newCity || newCountry) && !nearHome && p.frame - lastLabel >= Math.floor(1.3 * plan.fps) && p.frame < plan.outroStart) {
      const title = loc ?? p.country;
      if (!title) continue;
      labels.push({ x: p.x, y: p.y, frame: Math.max(p.frame, plan.introFrames), title, subtitle: newCountry && loc ? p.country : null });
      lastLabel = p.frame;
    }
  }
  let e = 0, c = 0, k = 0;
  for (let f = 0; f < plan.totalFrames; f++) {
    while (e < ev.length && ev[e][0] <= f) { c = ev[e][1]; k = ev[e][2]; e++; }
    plan.citiesAt[f] = c;
    plan.countriesAt[f] = k;
  }
  plan.labels = labels;
  plan.cities = seenCity.size;
  plan.countries = seenCountry.size;
}

function gauss(a, sigma) {
  const r = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigma) ** 2));
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) {
    let s = 0, ws = 0;
    for (let j = -r; j <= r; j++) {
      const v = a[Math.min(a.length - 1, Math.max(0, i + j))];
      s += v * k[j + r]; ws += k[j + r];
    }
    out[i] = s / ws;
  }
  return out;
}

/** Douglas–Peucker; returns kept absolute indices. */
function simplify(x, y, from, to, tol) {
  const cnt = to - from + 1;
  if (cnt <= 2) return Int32Array.of(from, to);
  const keep = new Uint8Array(cnt);
  keep[0] = 1; keep[cnt - 1] = 1;
  const stack = [[0, cnt - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const ax = x[from + a], ay = y[from + a], dx = x[from + b] - ax, dy = y[from + b] - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1, bestD = tol2;
    for (let i = a + 1; i < b; i++) {
      const px = x[from + i] - ax, py = y[from + i] - ay;
      let d2;
      if (len2 === 0) d2 = px * px + py * py;
      else {
        const u = Math.min(1, Math.max(0, (px * dx + py * dy) / len2));
        const qx = px - u * dx, qy = py - u * dy;
        d2 = qx * qx + qy * qy;
      }
      if (d2 > bestD) { bestD = d2; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  const out = [];
  for (let i = 0; i < cnt; i++) if (keep[i]) out.push(from + i);
  return Int32Array.from(out);
}

/** Sliding-window min/max for non-decreasing bounds. */
function sliding(a, isMin) {
  const dq = new Int32Array(a.length);
  let h = 0, tl = 0, added = -1;
  return (lo, hi) => {
    while (added < hi) {
      added++;
      const v = a[added];
      while (tl > h && (isMin ? a[dq[tl - 1]] >= v : a[dq[tl - 1]] <= v)) tl--;
      dq[tl++] = added;
    }
    while (h < tl - 1 && dq[h] < lo) h++;
    return a[dq[h]];
  };
}
