// Reads Google location exports: Android on-device Timeline, iOS Timeline,
// legacy Takeout Records.json and Semantic Location History.
import { modeOf, km, FLIGHT } from './geo.js';

const NUM = /-?\d+(?:\.\d+)?/g;

const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(+v) ? +v : null);
const valid = (lat, lng) => lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);

export function coord(v) {
  if (typeof v === 'string') {
    const m = v.match(NUM);
    if (m && m.length >= 2) {
      const lat = +m[0], lng = +m[1];
      return valid(lat, lng) ? [lat, lng] : null;
    }
    return null;
  }
  if (v && typeof v === 'object') {
    const inner = v.latLng ?? v.LatLng ?? v.point ?? v.placeLocation;
    if (inner != null) {
      const c = coord(inner);
      if (c) return c;
    }
    const la = num(v.latitudeE7 ?? v.latE7), lo = num(v.longitudeE7 ?? v.lngE7);
    if (la != null && lo != null && valid(la / 1e7, lo / 1e7)) return [la / 1e7, lo / 1e7];
  }
  return null;
}

export function time(v) {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || !v) return null;
  if (/^\d+$/.test(v)) return +v;
  const t = Date.parse(v);
  return isNaN(t) ? null : t;
}

/** @returns {{pt:number[], plat:number[], plng:number[], activities:object[], visits:object[]}} */
export function parseTimeline(json) {
  const pt = [], plat = [], plng = [];
  const activities = [], visits = [];
  const point = (t, c) => { pt.push(t); plat.push(c[0]); plng.push(c[1]); };

  function segment(m) {
    if (!m || typeof m !== 'object') return;
    const st = time(m.startTime);
    const et = time(m.endTime) ?? st;
    if (Array.isArray(m.timelinePath)) {
      for (const p of m.timelinePath) {
        const c = coord(p?.point);
        if (!c) continue;
        let t = time(p.time);
        if (t == null && st != null) t = st + (num(p.durationMinutesOffsetFromStartTime) ?? 0) * 60000;
        if (t != null) point(t, c);
      }
    }
    if (m.visit && st != null) {
      const tc = m.visit.topCandidate;
      const c = coord(tc?.placeLocation);
      if (c) visits.push({ start: st, end: et ?? st, lat: c[0], lng: c[1], semantic: tc?.semanticType ?? null });
    }
    if (m.activity && st != null) {
      const s = coord(m.activity.start), e = coord(m.activity.end);
      if (s && e) {
        activities.push({
          start: st, end: et ?? st, sLat: s[0], sLng: s[1], eLat: e[0], eLng: e[1],
          mode: modeOf(m.activity.topCandidate?.type), distM: num(m.activity.distanceMeters) ?? 0,
        });
      }
    }
  }

  function rawSignal(v) {
    const pos = v?.position;
    if (!pos) return;
    if ((num(pos.accuracyMeters) ?? 0) > 60) return;
    const c = coord(pos.LatLng ?? pos.latLng);
    const t = time(pos.timestamp);
    if (c && t != null) point(t, c);
  }

  function record(m) {
    if (!m || (num(m.accuracy) ?? 0) > 100) return;
    const c = coord(m);
    const t = time(m.timestamp ?? m.timestampMs);
    if (c && t != null) point(t, c);
  }

  function legacy(m) {
    const pv = m?.placeVisit;
    if (pv) {
      const c = coord(pv.location);
      const s = time(pv.duration?.startTimestamp ?? pv.duration?.startTimestampMs);
      const e = time(pv.duration?.endTimestamp ?? pv.duration?.endTimestampMs) ?? s;
      if (c && s != null) visits.push({ start: s, end: e, lat: c[0], lng: c[1], semantic: pv.location?.semanticType ?? null });
    }
    const a = m?.activitySegment;
    if (a) {
      const s = coord(a.startLocation), e = coord(a.endLocation);
      const st = time(a.duration?.startTimestamp ?? a.duration?.startTimestampMs);
      const et = time(a.duration?.endTimestamp ?? a.duration?.endTimestampMs) ?? st;
      if (!s || !e || st == null) return;
      activities.push({ start: st, end: et, sLat: s[0], sLng: s[1], eLat: e[0], eLng: e[1], mode: modeOf(a.activityType), distM: num(a.distance) ?? 0 });
      const raw = a.simplifiedRawPath?.points ?? [];
      for (const p of raw) {
        const c = coord(p), t = time(p.timestamp ?? p.timestampMs);
        if (c && t != null) point(t, c);
      }
      if (!raw.length) {
        const wps = a.waypointPath?.waypoints ?? [];
        wps.forEach((p, i) => { const c = coord(p); if (c) point(st + ((et - st) * (i + 1)) / (wps.length + 1), c); });
      }
    }
  }

  if (Array.isArray(json)) json.forEach(segment);
  else if (json && typeof json === 'object') {
    (json.semanticSegments ?? []).forEach(segment);
    (json.rawSignals ?? []).forEach(rawSignal);
    (json.locations ?? []).forEach(record);
    (json.timelineObjects ?? []).forEach(legacy);
  }
  return { pt, plat, plng, activities, visits };
}

/** [[year, count], ...] newest first, in the browser's local time zone. */
export function yearCounts(d) {
  const m = new Map();
  const add = (t) => { const y = new Date(t).getFullYear(); m.set(y, (m.get(y) ?? 0) + 1); };
  d.pt.forEach(add);
  d.activities.forEach((a) => add(a.start));
  d.visits.forEach((v) => add(v.start));
  return [...m.entries()].sort((a, b) => b[0] - a[0]);
}

/** Merges an array of parsed timeline objects into one combined timeline. */
export function mergeTimelines(list) {
  const pt = [], plat = [], plng = [], activities = [], visits = [];
  if (!Array.isArray(list)) return { pt, plat, plng, activities, visits };
  for (const d of list) {
    if (!d) continue;
    const n = d.pt?.length ?? 0;
    for (let i = 0; i < n; i++) {
      pt.push(d.pt[i]);
      plat.push(d.plat[i]);
      plng.push(d.plng[i]);
    }
    if (d.activities) for (let i = 0; i < d.activities.length; i++) activities.push(d.activities[i]);
    if (d.visits) for (let i = 0; i < d.visits.length; i++) visits.push(d.visits[i]);
  }
  return { pt, plat, plng, activities, visits };
}

/** Fast approximate summary of a single year without running the camera planner. */
export function yearSummary(data, year) {
  if (!data) return { year, points: 0, trips: 0, visits: 0, flights: 0, km: 0, months: 0 };
  const yStart = new Date(year, 0, 1).getTime();
  const yEnd = new Date(year + 1, 0, 1).getTime();
  let monthMask = 0;
  const markMonth = (t) => { if (monthMask !== 0xfff) monthMask |= 1 << new Date(t).getMonth(); };

  let trips = 0, flights = 0, actKm = 0;
  for (let i = 0; i < data.activities.length; i++) {
    const a = data.activities[i];
    if (a.start < yStart || a.start >= yEnd) continue;
    trips++;
    markMonth(a.start);
    const dKm = a.distM > 0 ? a.distM / 1000 : km(a.sLat, a.sLng, a.eLat, a.eLng);
    actKm += dKm;
    const dtH = (a.end - a.start) / 3600000;
    if (a.mode === FLIGHT || (dKm > 150 && dtH > 0 && dKm / dtH > 200)) flights++;
  }

  let visits = 0;
  for (let i = 0; i < data.visits.length; i++) {
    const v = data.visits[i];
    if (v.start < yStart || v.start >= yEnd) continue;
    visits++;
    markMonth(v.start);
  }

  let points = 0;
  const needPtFallback = trips === 0 || actKm === 0;
  const ptIdx = needPtFallback ? [] : null;
  let sorted = true, prevT = -Infinity;
  for (let i = 0; i < data.pt.length; i++) {
    const t = data.pt[i];
    if (t < yStart || t >= yEnd) continue;
    points++;
    markMonth(t);
    if (ptIdx) {
      if (t < prevT) sorted = false;
      prevT = t;
      ptIdx.push(i);
    }
  }

  let totalKm = actKm;
  if (ptIdx && ptIdx.length > 1) {
    if (!sorted) ptIdx.sort((a, b) => data.pt[a] - data.pt[b]);
    let ptKm = 0;
    for (let i = 1; i < ptIdx.length; i++) {
      const p = ptIdx[i - 1], c = ptIdx[i];
      const dtH = (data.pt[c] - data.pt[p]) / 3600000;
      if (dtH <= 0) continue;
      const dKm = km(data.plat[p], data.plng[p], data.plat[c], data.plng[c]);
      const speed = dKm / dtH;
      if (trips === 0 && dKm > 150 && speed > 200) flights++;
      if (dKm > 0.02 && speed <= 1200) ptKm += dKm;
    }
    totalKm = ptKm;
  }

  let months = 0;
  for (let m = monthMask; m; m &= m - 1) months++;

  return { year, points, trips, visits, flights, km: Math.round(totalKm), months };
}
