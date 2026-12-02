// Self-contained 60fps looping animated vertical phone-frame preview of Travel Wrapped.
// Zero external network requests; matches renderer.js aesthetic and respects reduced motion.

const VW = 540;
const VH = 960;
const LOOP_SEC = 10.0;
const STATIC_T = 0.78;

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const BG = '#0B0F17';
const NIGHT_TINT = 'rgba(10,42,106,0.133)';

const COLORS = {
  WALK: '#3DFFB0',
  CAR: '#36C8FF',
  TRAIN: '#A57CFF',
  FLIGHT: '#FFB938',
};

const LEGEND = [
  { label: 'Road', color: COLORS.CAR },
  { label: 'Train', color: COLORS.TRAIN },
  { label: 'Flight', color: COLORS.FLIGHT },
  { label: 'Walk', color: COLORS.WALK },
];

const RAD = Math.PI / 180;
const mx = (lng) => (lng + 180) / 360;
function my(lat) {
  const r = Math.min(85, Math.max(-85, lat)) * RAD;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, v) => {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const easeOut = (p) => 1 - (1 - p) ** 3;

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

function lighten(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round((n >> 16) + (255 - (n >> 16)) * f);
  const g = Math.round(((n >> 8) & 255) + (255 - ((n >> 8) & 255)) * f);
  const b = Math.round((n & 255) + (255 - (n & 255)) * f);
  return `rgb(${r},${g},${b})`;
}

// Stylized continent & coastline silhouettes in [lng, lat] for authentic dark-map context.
const LANDMASSES = [
  // Western & Central Europe + Iberia + Italy
  [
    [-9.5, 37.0], [-9.2, 41.8], [-8.8, 43.4], [-1.8, 43.4], [-1.4, 46.2],
    [-4.8, 48.4], [-1.6, 49.7], [1.6, 51.0], [4.8, 53.0], [8.5, 54.0],
    [10.2, 57.5], [14.0, 54.0], [20.5, 55.0], [24.0, 48.0], [22.0, 39.0],
    [16.0, 40.5], [13.5, 45.5], [12.5, 41.8], [9.0, 44.4], [5.2, 43.3],
    [3.2, 42.4], [0.5, 40.5], [-2.0, 36.7], [-5.6, 36.0], [-8.8, 37.0],
  ],
  // Great Britain
  [
    [-5.5, 50.1], [-3.0, 51.5], [-4.8, 55.0], [-5.2, 58.5], [-2.0, 57.6],
    [-1.4, 54.5], [1.7, 52.5], [1.4, 51.1], [-2.5, 50.5],
  ],
  // Ireland
  [[-10.2, 51.8], [-9.8, 54.3], [-6.1, 55.2], [-6.0, 52.3], [-8.5, 51.6]],
  // Scandinavia (southern tip)
  [[5.0, 59.0], [10.8, 59.8], [18.5, 60.0], [16.5, 56.2], [11.5, 57.5], [8.0, 58.1]],
  // North Africa
  [
    [-10.0, 30.0], [-9.6, 33.5], [-5.8, 35.8], [-1.5, 35.2], [3.0, 36.8],
    [10.5, 37.0], [11.5, 33.0], [16.0, 31.0], [16.0, 26.0], [-11.0, 26.0],
  ],
  // Eastern North America
  [
    [-92.0, 29.0], [-83.0, 29.5], [-80.2, 25.8], [-80.5, 31.5], [-75.5, 35.5],
    [-74.0, 40.5], [-70.0, 41.8], [-66.5, 44.5], [-60.0, 46.5], [-64.0, 48.5],
    [-55.5, 52.0], [-62.0, 58.5], [-78.0, 62.0], [-92.0, 55.0],
  ],
  // Newfoundland
  [[-59.2, 47.6], [-55.5, 51.4], [-52.7, 47.5], [-55.5, 46.7]],
  // Iceland
  [[-24.0, 64.0], [-22.0, 66.2], [-14.0, 65.5], [-15.5, 63.8]],
  // Greenland (southern tip)
  [[-52.0, 64.0], [-44.0, 59.8], [-38.0, 65.0], [-52.0, 68.0]],
].map((poly) => poly.map(([lng, lat]) => [mx(lng), my(lat)]));

// Helper to sample a quadratic Bezier between two [lng, lat] points (with optional mid offset).
function sampleCurve(p0, p1, ctrl, steps) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const lng = u * u * p0[0] + 2 * u * t * ctrl[0] + t * t * p1[0];
    const lat = u * u * p0[1] + 2 * u * t * ctrl[1] + t * t * p1[1];
    out.push([mx(lng), my(lat)]);
  }
  return out;
}

// Build the synthetic year-long journey across Europe & the Atlantic.
const CITIES = {
  paris: { name: 'PARIS', sub: 'FRANCE', lng: 2.35, lat: 48.86 },
  lyon: { name: 'LYON', sub: 'FRANCE', lng: 4.83, lat: 45.76 },
  barcelona: { name: 'BARCELONA', sub: 'SPAIN', lng: 2.17, lat: 41.39 },
  lisbon: { name: 'LISBON', sub: 'PORTUGAL', lng: -9.14, lat: 38.72 },
  ny: { name: 'NEW YORK', sub: 'USA', lng: -74.01, lat: 40.71 },
};

const SEGMENTS_DEF = [
  // 0: Local walk around Paris
  {
    mode: 'WALK',
    t0: 0.03,
    t1: 0.11,
    km: 140,
    pts: sampleCurve([2.18, 48.80], [2.35, 48.86], [2.46, 48.94], 16),
  },
  // 1: Train Paris -> Lyon
  {
    mode: 'TRAIN',
    t0: 0.11,
    t1: 0.25,
    km: 465,
    pts: sampleCurve([2.35, 48.86], [4.83, 45.76], [4.55, 47.55], 32),
  },
  // 2: Road Lyon -> Barcelona
  {
    mode: 'CAR',
    t0: 0.25,
    t1: 0.39,
    km: 645,
    pts: sampleCurve([4.83, 45.76], [2.17, 41.39], [4.45, 43.35], 36),
  },
  // 3: Road Barcelona -> Lisbon
  {
    mode: 'CAR',
    t0: 0.39,
    t1: 0.56,
    km: 1260,
    pts: sampleCurve([2.17, 41.39], [-9.14, 38.72], [-3.65, 40.45], 44),
  },
  // 4: Flight Lisbon -> New York (graceful northward great-circle arc)
  {
    mode: 'FLIGHT',
    t0: 0.56,
    t1: 0.80,
    km: 5420,
    pts: sampleCurve([-9.14, 38.72], [-74.01, 40.71], [-41.5, 50.8], 64),
  },
  // 5: Local walk around New York
  {
    mode: 'WALK',
    t0: 0.80,
    t1: 0.88,
    km: 190,
    pts: sampleCurve([-74.01, 40.71], [-73.85, 40.82], [-74.12, 40.90], 18),
  },
];

// Arrival milestones for city dots, floating labels, and counters.
const STOPS = [
  { ...CITIES.paris, x: mx(CITIES.paris.lng), y: my(CITIES.paris.lat), t: 0.03, cities: 1, countries: 1, size: 1.0 },
  { ...CITIES.lyon, x: mx(CITIES.lyon.lng), y: my(CITIES.lyon.lat), t: 0.25, cities: 2, countries: 1, size: 0.85 },
  { ...CITIES.barcelona, x: mx(CITIES.barcelona.lng), y: my(CITIES.barcelona.lat), t: 0.39, cities: 3, countries: 2, size: 0.9 },
  { ...CITIES.lisbon, x: mx(CITIES.lisbon.lng), y: my(CITIES.lisbon.lat), t: 0.56, cities: 4, countries: 3, size: 1.0 },
  { ...CITIES.ny, x: mx(CITIES.ny.lng), y: my(CITIES.ny.lat), t: 0.80, cities: 5, countries: 4, size: 1.15 },
];

// Camera keyframes [t, centerLng, centerLat, zoom]
const CAM_KEYS = [
  [0.00, 2.8, 48.2, 5.1],
  [0.24, 4.1, 46.1, 4.9],
  [0.40, 1.5, 42.3, 4.5],
  [0.56, -6.0, 39.5, 4.3],
  [0.70, -39.0, 44.5, 2.85],
  [0.82, -52.0, 42.8, 2.8],
  [1.00, -34.0, 43.2, 2.55],
];

const MONTHS = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
];
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

function dateLabel(progress) {
  const dayOfYear = Math.min(364, Math.max(0, Math.floor(progress * 364)));
  let d = dayOfYear;
  for (let m = 0; m < 12; m++) {
    if (d < DAYS_IN_MONTH[m]) return `${MONTHS[m]} ${d + 1}`;
    d -= DAYS_IN_MONTH[m];
  }
  return 'DECEMBER 31';
}

function sampleCamera(t) {
  for (let i = 0; i < CAM_KEYS.length - 1; i++) {
    const a = CAM_KEYS[i];
    const b = CAM_KEYS[i + 1];
    if (t <= b[0]) {
      const k = smooth(a[0], b[0], t);
      return {
        cx: lerp(mx(a[1]), mx(b[1]), k),
        cy: lerp(my(a[2]), my(b[2]), k),
        z: lerp(a[3], b[3], k),
      };
    }
  }
  const last = CAM_KEYS[CAM_KEYS.length - 1];
  return { cx: mx(last[1]), cy: my(last[2]), z: last[3] };
}

function sampleHead(t) {
  let km = 0;
  for (let i = 0; i < SEGMENTS_DEF.length; i++) {
    const s = SEGMENTS_DEF[i];
    if (t < s.t0) {
      return { x: s.pts[0][0], y: s.pts[0][1], mode: s.mode, km, segIdx: i, segFrac: 0 };
    }
    if (t <= s.t1) {
      const f = clamp01((t - s.t0) / (s.t1 - s.t0));
      const pos = f * (s.pts.length - 1);
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const p0 = s.pts[idx];
      const p1 = s.pts[Math.min(s.pts.length - 1, idx + 1)];
      return {
        x: lerp(p0[0], p1[0], frac),
        y: lerp(p0[1], p1[1], frac),
        mode: s.mode,
        km: km + s.km * f,
        segIdx: i,
        segFrac: f,
      };
    }
    km += s.km;
  }
  const lastSeg = SEGMENTS_DEF[SEGMENTS_DEF.length - 1];
  const lastPt = lastSeg.pts[lastSeg.pts.length - 1];
  return { x: lastPt[0], y: lastPt[1], mode: lastSeg.mode, km, segIdx: SEGMENTS_DEF.length, segFrac: 1 };
}

function drawFrame(ctx, t) {
  const cam = sampleCamera(t);
  const scale = 256 * 2 ** cam.z;
  const sx = (x) => (x - cam.cx) * scale + VW / 2;
  const sy = (y) => (y - cam.cy) * scale + VH / 2;
  const ls = 0.55 + 0.45 * smooth(2, 6, cam.z);

  const setFont = (weight, size, spacing = 0) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(spacing * size).toFixed(2)}px`;
  };

  // 1. Base dark navy background
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, VW, VH);

  // 2. Subtle graticule grid (lat/lng lines)
  ctx.strokeStyle = 'rgba(138, 150, 170, 0.06)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let lng = -90; lng <= 30; lng += 10) {
    const gx = sx(mx(lng));
    if (gx >= -20 && gx <= VW + 20) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, VH);
    }
  }
  for (let lat = 25; lat <= 65; lat += 5) {
    const gy = sy(my(lat));
    if (gy >= -20 && gy <= VH + 20) {
      ctx.moveTo(0, gy);
      ctx.lineTo(VW, gy);
    }
  }
  ctx.stroke();

  // 3. Stylized dark-gray continents & coastlines
  ctx.fillStyle = '#141B27';
  ctx.strokeStyle = 'rgba(138, 150, 170, 0.14)';
  ctx.lineWidth = 1.2;
  for (const poly of LANDMASSES) {
    ctx.beginPath();
    poly.forEach(([px, py], i) => {
      const x = sx(px);
      const y = sy(py);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Night map atmospheric blue tint (matches tiles.js night style)
  ctx.fillStyle = NIGHT_TINT;
  ctx.fillRect(0, 0, VW, VH);

  // 4. Glowing neon route strokes
  const head = sampleHead(t);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < SEGMENTS_DEF.length; i++) {
    const seg = SEGMENTS_DEF[i];
    if (t <= seg.t0) break;
    const f = t >= seg.t1 ? 1 : clamp01((t - seg.t0) / (seg.t1 - seg.t0));
    const maxPos = f * (seg.pts.length - 1);
    const maxIdx = Math.floor(maxPos);
    const frac = maxPos - maxIdx;

    ctx.beginPath();
    for (let j = 0; j <= maxIdx; j++) {
      const x = sx(seg.pts[j][0]);
      const y = sy(seg.pts[j][1]);
      if (j === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (maxIdx < seg.pts.length - 1 && frac > 0) {
      const p0 = seg.pts[maxIdx];
      const p1 = seg.pts[maxIdx + 1];
      ctx.lineTo(sx(lerp(p0[0], p1[0], frac)), sy(lerp(p0[1], p1[1], frac)));
    }

    const col = COLORS[seg.mode];
    ctx.strokeStyle = col;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 34 / 255;
    ctx.lineWidth = 14 * ls;
    ctx.stroke();
    ctx.globalAlpha = 78 / 255;
    ctx.lineWidth = 5.5 * ls;
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.strokeStyle = lighten(col, 0.55);
    ctx.lineWidth = 2.0 * ls;
    ctx.stroke();
  }

  // 5. White comet trail behind head
  if (t >= 0.03 && t < 0.90) {
    const trailDur = 0.065;
    const alphas = [60, 130, 235];
    ctx.strokeStyle = '#fff';
    for (let part = 0; part < 3; part++) {
      const ta = Math.max(0.03, t - trailDur * (1 - part / 3));
      const tb = Math.max(0.03, t - trailDur * (1 - (part + 1) / 3));
      if (tb <= ta + 1e-5) continue;
      ctx.beginPath();
      const steps = 10;
      for (let k = 0; k <= steps; k++) {
        const pt = sampleHead(lerp(ta, tb, k / steps));
        const px = sx(pt.x);
        const py = sy(pt.y);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alphas[part] / 4 / 255;
      ctx.lineWidth = 7.5 * ls;
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = alphas[part] / 255;
      ctx.lineWidth = 2.3 * ls;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 6. Pulsing city dots
  for (const stop of STOPS) {
    if (t < stop.t) continue;
    const px = sx(stop.x);
    const py = sy(stop.y);
    if (px < -40 || px > VW + 40 || py < -40 || py > VH + 40) continue;
    const r = 3.0 * stop.size;

    ctx.fillStyle = '#fff';
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 40 / 255;
    ctx.beginPath();
    ctx.arc(px, py, r * 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 230 / 255;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();

    const age = t - stop.t;
    if (age < 0.11) {
      const q = age / 0.11;
      ctx.strokeStyle = '#fff';
      ctx.globalAlpha = ((1 - q) * 200) / 255;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(px, py, r + easeOut(q) * 24, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // 7. Top, bottom, and radial vignette shades (matches renderer.js)
  const vig = ctx.createRadialGradient(VW / 2, VH / 2, 0, VW / 2, VH / 2, VH * 0.72);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(0.55, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, VW, VH);

  const topShade = ctx.createLinearGradient(0, 0, 0, 300);
  topShade.addColorStop(0, 'rgba(0,0,0,0.82)');
  topShade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = topShade;
  ctx.fillRect(0, 0, VW, 300);

  const botShade = ctx.createLinearGradient(0, 580, 0, VH);
  botShade.addColorStop(0, 'rgba(0,0,0,0)');
  botShade.addColorStop(1, 'rgba(0,0,0,0.94)');
  ctx.fillStyle = botShade;
  ctx.fillRect(0, 580, VW, VH - 580);

  // 8. Floating city labels
  const labelDur = 0.24;
  for (const stop of STOPS) {
    if (t < stop.t) continue;
    const age = t - stop.t;
    if (age > labelDur) continue;
    const alpha = Math.min(1, age / 0.03) * Math.min(1, (labelDur - age) / 0.045);
    const px = sx(stop.x);
    const py = sy(stop.y);
    if (px < 10 || px > VW - 10 || py < 210 || py > 720) continue;

    const rise = (1 - easeOut(Math.min(1, age / 0.04))) * 10;
    setFont(700, 22);
    let w = ctx.measureText(stop.name).width;
    setFont(500, 12, 0.18);
    w = Math.max(w, ctx.measureText(stop.sub).width);

    const alignRight = px + 16 + w > VW - 24;
    ctx.textAlign = alignRight ? 'right' : 'left';
    const tx = alignRight ? px - 16 : px + 16;

    ctx.shadowColor = `rgba(0,0,0,${0.86 * alpha})`;
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = '#fff';

    setFont(700, 22);
    ctx.globalAlpha = alpha;
    ctx.fillText(stop.name, tx, py - 6 + rise);

    setFont(500, 12, 0.18);
    ctx.globalAlpha = alpha * 0.78;
    ctx.fillText(stop.sub, tx, py + 12 + rise);

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.globalAlpha = 1;
  }

  // 9. Glowing head dot
  if (t >= 0.03 && t < 0.92) {
    const px = sx(head.x);
    const py = sy(head.y);
    const col = COLORS[head.mode];

    const g = ctx.createRadialGradient(px, py, 0, px, py, 36);
    g.addColorStop(0, rgba(col, 175 / 255));
    g.addColorStop(1, rgba(col, 0));
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, 36, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalCompositeOperation = 'source-over';
    const pulse = (t * LOOP_SEC) % 1;
    ctx.strokeStyle = col;
    ctx.globalAlpha = ((1 - pulse) * 190) / 255;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(px, py, 6 + easeOut(pulse) * 18, 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(px, py, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // 10. Top & bottom HUD (matches renderer.js layout & typography)
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';

  setFont(500, 15, 0.28);
  ctx.globalAlpha = 0.78;
  ctx.fillText('MY TRAVEL YEAR', VW / 2, 138);

  const dateProg = clamp01((t - 0.02) / 0.86);
  setFont(900, 44, 0.02);
  ctx.globalAlpha = 1;
  ctx.fillText(dateLabel(dateProg), VW / 2, 188);

  let citiesCount = 1;
  let countriesCount = 1;
  for (const stop of STOPS) {
    if (t >= stop.t) {
      citiesCount = stop.cities;
      countriesCount = stop.countries;
    }
  }

  const cols = [
    [nf.format(head.km), 'KILOMETERS'],
    [String(countriesCount), countriesCount === 1 ? 'COUNTRY' : 'COUNTRIES'],
    [String(citiesCount), citiesCount === 1 ? 'CITY' : 'CITIES'],
  ];

  cols.forEach(([val, lbl], i) => {
    const x = (VW * (1 + 2 * i)) / 6;
    setFont(900, 36);
    ctx.globalAlpha = 1;
    ctx.fillText(val, x, 762);
    setFont(500, 11, 0.22);
    ctx.globalAlpha = 0.6;
    ctx.fillText(lbl, x, 784);
  });

  // Mode legend row
  setFont(500, 12, 0.05);
  const gap = 14;
  const itemWidths = LEGEND.map((m) => ctx.measureText(m.label).width + 16);
  let lx = VW / 2 - (itemWidths.reduce((s, w) => s + w, 0) + gap * (LEGEND.length - 1)) / 2;
  LEGEND.forEach((m, i) => {
    ctx.globalAlpha = 1;
    ctx.fillStyle = m.color;
    ctx.beginPath();
    ctx.arc(lx + 4, 816, 3.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.globalAlpha = 0.75;
    ctx.fillText(m.label, lx + 12, 820);
    lx += itemWidths[i] + gap;
  });

  ctx.textAlign = 'center';
  setFont(500, 9.5, 0.08);
  ctx.globalAlpha = 0.36;
  ctx.fillText('TRAVEL WRAPPED  ·  100% ON YOUR DEVICE', VW / 2, 854);

  // 11. Subtle seamless loop crossfade at edges
  const edgeFade = Math.max(1 - smooth(0.0, 0.055, t), smooth(0.935, 1.0, t));
  if (edgeFade > 0.005) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = edgeFade * 0.75;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, VW, VH);
  }

  ctx.globalAlpha = 1;
}

/**
 * Mounts an animated 9:16 Travel Wrapped preview canvas inside `container`
 * (or draws directly onto `container` if it is already a <canvas>).
 * Returns a cleanup function.
 */
export function mountHeroPreview(container) {
  if (!container) return () => {};

  const isCanvas = container.tagName === 'CANVAS';
  const canvas = isCanvas ? container : document.createElement('canvas');
  if (!isCanvas) {
    canvas.style.width = '100%';
    canvas.style.height = 'auto';
    canvas.style.aspectRatio = '9 / 16';
    canvas.style.display = 'block';
    canvas.setAttribute('aria-label', 'Animated preview of a Travel Wrapped video');
    canvas.setAttribute('role', 'img');
    container.replaceChildren(canvas);
  }

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return () => {};

  let cssW = 0;
  let cssH = 0;
  let dpr = 1;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(120, Math.round(rect.width || container.clientWidth || 240));
    const h = Math.round((w * 16) / 9);
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (w === cssW && h === cssH && nextDpr === dpr) return;
    cssW = w;
    cssH = h;
    dpr = nextDpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  function renderAt(t) {
    resize();
    ctx.save();
    ctx.setTransform(canvas.width / VW, 0, 0, canvas.height / VH, 0, 0);
    drawFrame(ctx, t);
    ctx.restore();
  }

  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let reducedMotion = Boolean(reducedMotionQuery?.matches);
  let inView = true;
  let rafId = 0;
  let lastNow = 0;
  let elapsed = STATIC_T * LOOP_SEC;

  function tick(now) {
    rafId = 0;
    if (reducedMotion || !inView || document.hidden) return;
    if (lastNow) {
      const dt = Math.min(0.1, (now - lastNow) / 1000);
      elapsed = (elapsed + dt) % LOOP_SEC;
    }
    lastNow = now;
    renderAt(elapsed / LOOP_SEC);
    rafId = requestAnimationFrame(tick);
  }

  function syncPlayback() {
    if (reducedMotion) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      renderAt(STATIC_T);
      return;
    }
    if (inView && !document.hidden) {
      if (!rafId) {
        lastNow = 0;
        rafId = requestAnimationFrame(tick);
      }
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  const onVisibility = () => syncPlayback();
  document.addEventListener('visibilitychange', onVisibility);

  const onMotionChange = (e) => {
    reducedMotion = Boolean(e.matches);
    syncPlayback();
  };
  reducedMotionQuery?.addEventListener?.('change', onMotionChange);

  let io = null;
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver(
      (entries) => {
        inView = entries.some((e) => e.isIntersecting);
        syncPlayback();
      },
      { threshold: 0.05 },
    );
    io.observe(canvas);
  }

  let ro = null;
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(() => {
      if (reducedMotion || !rafId) renderAt(reducedMotion ? STATIC_T : elapsed / LOOP_SEC);
    });
    ro.observe(canvas);
  }

  // Initial paint immediately so there is no blank flash.
  renderAt(reducedMotion ? STATIC_T : 0.08);
  elapsed = 0.08 * LOOP_SEC;
  syncPlayback();

  return function destroy() {
    if (rafId) cancelAnimationFrame(rafId);
    document.removeEventListener('visibilitychange', onVisibility);
    reducedMotionQuery?.removeEventListener?.('change', onMotionChange);
    io?.disconnect();
    ro?.disconnect();
  };
}
