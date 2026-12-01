// Draws one 1080x1920 frame. Port of Renderer.kt from the Android app.
import { W, H, MODES, EARTH_KM } from './geo.js';
import { lodLevel } from './planner.js';
import { visitTiles, tileKey } from './tiles.js';

export const CREDIT = 'Travel Wrapped by @timdrsx';
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const BRAND = ['#36C8FF', '#A57CFF', '#FFB938'];
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' });

const smooth = (e0, e1, v) => { const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const easeOut = (p) => 1 - (1 - p) ** 3;
const clamp01 = (v) => Math.min(1, Math.max(0, v));

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}
function lighten(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export class Renderer {
  constructor(plan, style, tiles, overlayTiles, title) {
    this.plan = plan; this.style = style; this.tiles = tiles; this.overlay = overlayTiles;
    this.title = title.toUpperCase();
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H;
    this.c = this.canvas.getContext('2d', { alpha: false });
    this.c.imageSmoothingQuality = 'high';
    this.spacing = 'letterSpacing' in this.c;
  }

  sx(x) { return (x - this.cx) * this.scale + W / 2; }
  sy(y) { return (y - this.cy) * this.scale + H / 2; }

  /** Tiles needed for frame f (to decode before drawing). */
  tileKeys(f) {
    const p = this.plan, keys = [];
    visitTiles(p.camX[f], p.camY[f], p.camZ[f], this.style, (l, x, y) => keys.push(tileKey(l, x, y)));
    return keys;
  }

  font(weight, size, spacing = 0) {
    const c = this.c;
    c.font = `${weight} ${size}px ${FONT}`;
    if (this.spacing) c.letterSpacing = `${(spacing * size).toFixed(2)}px`;
  }

  draw(f) {
    const p = this.plan, c = this.c;
    this.cx = p.camX[f]; this.cy = p.camY[f]; this.z = p.camZ[f];
    this.scale = 512 * 2 ** this.z;
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.fillStyle = this.style.bg;
    c.fillRect(0, 0, W, H);
    this.drawTiles(this.tiles, 1);
    if (this.style.dim) { c.fillStyle = `rgba(0,0,0,${this.style.dim / 255})`; c.fillRect(0, 0, W, H); }
    if (this.style.tint) { c.fillStyle = this.style.tint; c.fillRect(0, 0, W, H); }
    if (this.overlay) this.drawTiles(this.overlay, 0.82);

    const h = p.head[f];
    if (h >= 0) {
      this.drawStrokes(h);
      this.drawDots(f);
      if (f < p.outroStart) this.drawTrail(f, h);
    }
    this.drawShades();
    if (h >= 0 && f < p.outroStart) { this.drawLabels(f); this.drawHead(f, h); }
    this.drawHud(f, h);
    if (f < p.introFrames + p.fps) this.drawIntro(f);
    if (f >= p.outroStart) this.drawOutro(f);
    return this.canvas;
  }

  // ------------------------------------------------------------ map

  drawTiles(store, alpha) {
    const c = this.c;
    c.globalAlpha = alpha;
    visitTiles(this.cx, this.cy, this.z, this.style, (l, x, y, left, top, size) => {
      const dx = Math.floor(left), dy = Math.floor(top);
      const dw = Math.ceil(left + size) - dx, dh = Math.ceil(top + size) - dy;
      for (let up = 0; up <= Math.min(l, 6); up++) {
        const img = store.get(l - up, x >> up, y >> up);
        if (!img) continue;
        if (up === 0) c.drawImage(img, dx, dy, dw, dh);
        else {
          const sub = 2 ** up, sz = img.width / sub;
          c.drawImage(img, (x & (sub - 1)) * sz, (y & (sub - 1)) * sz, sz, sz, dx, dy, dw, dh);
        }
        break;
      }
    });
    c.globalAlpha = 1;
  }

  // ------------------------------------------------------------ routes

  lineScale() { return 0.55 + 0.45 * smooth(2, 9, this.z); }

  drawStrokes(h) {
    const p = this.plan, c = this.c;
    const lvl = lodLevel(this.z), ls = this.lineScale();
    const m = 80 / this.scale;
    const vx0 = this.cx - W / 2 / this.scale - m, vx1 = this.cx + W / 2 / this.scale + m;
    const vy0 = this.cy - H / 2 / this.scale - m, vy1 = this.cy + H / 2 / this.scale + m;
    const hi = Math.floor(h);
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (const s of p.strokes) {
      if (s.from >= h) break;
      if (s.maxX < vx0 || s.minX > vx1 || s.maxY < vy0 || s.minY > vy1) continue;
      c.beginPath();
      let first = true;
      for (const idx of s.lods[lvl]) {
        if (idx > hi) break;
        const px = this.sx(p.x[idx]), py = this.sy(p.y[idx]);
        if (first) { c.moveTo(px, py); first = false; } else c.lineTo(px, py);
      }
      if (h < s.to) c.lineTo(this.sx(p.hx(h)), this.sy(p.hy(h)));
      this.neon(MODES[s.mode].color, ls, s.fresh);
    }
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
  }

  neon(color, ls, fresh) {
    const c = this.c;
    c.strokeStyle = color;
    if (fresh) {
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = 30 / 255; c.lineWidth = 26 * ls; c.stroke();
      c.globalAlpha = 70 / 255; c.lineWidth = 10 * ls; c.stroke();
    } else {
      c.globalCompositeOperation = 'lighten';
      c.globalAlpha = 80 / 255; c.lineWidth = 10 * ls; c.stroke();
    }
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.strokeStyle = lighten(color, 0.55); c.lineWidth = 3.4 * ls; c.stroke();
  }

  drawTrail(f, h) {
    const p = this.plan, c = this.c;
    const f0 = Math.max(p.introFrames, f - Math.floor(1.2 * p.fps));
    const h0 = p.head[f0];
    if (h - h0 < 1e-6) return;
    const ls = this.lineScale();
    const alphas = [60, 130, 235];
    c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = '#fff';
    for (let part = 0; part < 3; part++) {
      const a = h0 + ((h - h0) * part) / 3, b = h0 + ((h - h0) * (part + 1)) / 3;
      c.beginPath();
      let lx = this.sx(p.hx(a)), ly = this.sy(p.hy(a));
      c.moveTo(lx, ly);
      const i0 = Math.floor(a) + 1, i1 = Math.floor(b);
      const stride = Math.max(1, Math.floor((i1 - i0) / 1500));
      for (let i = i0; i <= i1; i += stride) {
        const px = this.sx(p.x[i]), py = this.sy(p.y[i]);
        if ((px - lx) ** 2 + (py - ly) ** 2 > 2.5) { c.lineTo(px, py); lx = px; ly = py; }
      }
      c.lineTo(this.sx(p.hx(b)), this.sy(p.hy(b)));
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = alphas[part] / 4 / 255; c.lineWidth = 14 * ls; c.stroke();
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = alphas[part] / 255; c.lineWidth = 4.2 * ls; c.stroke();
    }
    c.globalAlpha = 1;
  }

  drawDots(f) {
    const p = this.plan, c = this.c;
    const life = 0.9 * p.fps;
    for (const d of p.dots) {
      if (d.frame > f) break;
      const px = this.sx(d.x), py = this.sy(d.y);
      if (px < -60 || px > W + 60 || py < -60 || py > H + 60) continue;
      const r = 3.2 + Math.min(3, Math.log2(d.count) * 0.7);
      c.fillStyle = '#fff';
      c.globalCompositeOperation = 'lighter'; c.globalAlpha = 34 / 255;
      c.beginPath(); c.arc(px, py, r * 3, 0, Math.PI * 2); c.fill();
      c.globalCompositeOperation = 'source-over'; c.globalAlpha = 225 / 255;
      c.beginPath(); c.arc(px, py, r, 0, Math.PI * 2); c.fill();
      const age = f - d.frame;
      if (age < life && f < p.outroStart) {
        const q = age / life;
        c.strokeStyle = '#fff'; c.globalAlpha = ((1 - q) * 200) / 255; c.lineWidth = 3;
        c.beginPath(); c.arc(px, py, r + easeOut(q) * 48, 0, Math.PI * 2); c.stroke();
      }
    }
    c.globalAlpha = 1;
  }

  drawHead(f, h) {
    const p = this.plan, c = this.c;
    const px = this.sx(p.hx(h)), py = this.sy(p.hy(h));
    const col = MODES[p.modeAt(h)].color;
    const g = c.createRadialGradient(px, py, 0, px, py, 70);
    g.addColorStop(0, rgba(col, 170 / 255)); g.addColorStop(1, rgba(col, 0));
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = g; c.beginPath(); c.arc(px, py, 70, 0, Math.PI * 2); c.fill();
    c.globalCompositeOperation = 'source-over';
    const q = (f % p.fps) / p.fps;
    c.strokeStyle = col; c.globalAlpha = ((1 - q) * 190) / 255; c.lineWidth = 3;
    c.beginPath(); c.arc(px, py, 11 + easeOut(q) * 34, 0, Math.PI * 2); c.stroke();
    c.globalAlpha = 1;
    c.fillStyle = col; c.beginPath(); c.arc(px, py, 11, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(px, py, 6.5, 0, Math.PI * 2); c.fill();
  }

  drawShades() {
    const c = this.c;
    const v = c.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, H * 0.72);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(0.55, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = v; c.fillRect(0, 0, W, H);
    const t = c.createLinearGradient(0, 0, 0, 620);
    t.addColorStop(0, 'rgba(0,0,0,0.816)'); t.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = t; c.fillRect(0, 0, W, 620);
    const b = c.createLinearGradient(0, 1150, 0, H);
    b.addColorStop(0, 'rgba(0,0,0,0)'); b.addColorStop(1, 'rgba(0,0,0,0.94)');
    c.fillStyle = b; c.fillRect(0, 1150, W, H - 1150);
  }

  drawLabels(f) {
    const p = this.plan, c = this.c;
    const dur = 2.4 * p.fps;
    for (const lb of p.labels) {
      if (lb.frame > f) break;
      const age = f - lb.frame;
      if (age > dur) continue;
      const a = Math.min(1, age / (0.3 * p.fps)) * Math.min(1, (dur - age) / (0.4 * p.fps));
      const px = this.sx(lb.x), py = this.sy(lb.y);
      if (px < 0 || px > W || py < 380 || py > 1480) continue;
      const rise = (1 - easeOut(Math.min(1, age / (0.4 * p.fps)))) * 18;
      this.font(700, 46);
      let w = c.measureText(lb.title).width;
      const sub = lb.subtitle?.toUpperCase();
      if (sub) { this.font(500, 28, 0.18); w = Math.max(w, c.measureText(sub).width); }
      const right = px + 28 + w > W - 50;
      c.textAlign = right ? 'right' : 'left';
      const tx = right ? px - 28 : px + 28;
      c.shadowColor = `rgba(0,0,0,${0.86 * a})`; c.shadowBlur = 14; c.shadowOffsetY = 2;
      c.fillStyle = '#fff';
      this.font(700, 46); c.globalAlpha = a;
      c.fillText(lb.title, tx, py - 14 + rise);
      if (sub) { this.font(500, 28, 0.18); c.globalAlpha = a * 0.78; c.fillText(sub, tx, py + 26 + rise); }
      c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
      c.globalAlpha = 1; c.textAlign = 'center';
    }
  }

  // ------------------------------------------------------------ HUD

  drawHud(f, h) {
    const p = this.plan, c = this.c;
    let a = 1;
    if (f < p.introFrames) a = smooth(p.introFrames - 0.7 * p.fps, p.introFrames, f);
    else if (f >= p.outroStart) a = 1 - smooth(p.outroStart, p.outroStart + 0.45 * p.fps, f);
    if (a <= 0.01) return;
    const hh = h < 0 ? 0 : h;
    c.textAlign = 'center'; c.fillStyle = '#fff';

    this.font(500, 30, 0.3); c.globalAlpha = a * 0.8;
    c.fillText(this.title, W / 2, 300);
    const date = new Date(p.timeAt(hh));
    this.font(900, 100, 0.02); c.globalAlpha = a;
    c.fillText(dateFmt.format(date).toUpperCase(), W / 2, 408);

    const kmv = f >= p.outroStart ? p.totalKm : p.kmAt(hh);
    const start = new Date(date.getFullYear(), 0, 1), end = new Date(date.getFullYear() + 1, 0, 1);
    const cols = p.hasGeo
      ? [[nf.format(kmv), 'KILOMETERS'],
        [String(p.countriesAt[f]), p.countriesAt[f] === 1 ? 'COUNTRY' : 'COUNTRIES'],
        [String(p.citiesAt[f]), p.citiesAt[f] === 1 ? 'CITY' : 'CITIES']]
      : [[nf.format(kmv), 'KILOMETERS'],
        [String(p.dots.filter((d) => d.frame <= f).length), 'PLACES'],
        [`${Math.floor((100 * (date - start)) / (end - start))}%`, 'OF THE YEAR']];
    cols.forEach(([v, label], i) => {
      const x = (W * (1 + 2 * i)) / 6;
      this.font(900, 74); c.globalAlpha = a; c.fillText(v, x, 1512);
      this.font(500, 22, 0.22); c.globalAlpha = a * 0.6; c.fillText(label, x, 1556);
    });

    this.font(500, 24, 0.05);
    const modes = p.modesUsed;
    const widths = modes.map((m) => c.measureText(MODES[m].label).width + 30);
    let x = W / 2 - (widths.reduce((s, v) => s + v, 0) + 26 * (modes.length - 1)) / 2;
    modes.forEach((m, i) => {
      c.globalAlpha = a; c.fillStyle = MODES[m].color;
      c.beginPath(); c.arc(x + 7, 1611, 7, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fff'; c.textAlign = 'left'; c.globalAlpha = a * 0.75;
      c.fillText(MODES[m].label, x + 22, 1619);
      x += widths[i] + 26;
    });
    c.textAlign = 'center';
    this.font(500, 17, 0.05); c.globalAlpha = a * 0.4;
    c.fillText(`${CREDIT}  ·  ${this.style.attribution}`, W / 2, 1668);
    c.globalAlpha = 1;
  }

  gradientText(text, x, y) {
    const c = this.c;
    const w = c.measureText(text).width;
    const g = c.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
    BRAND.forEach((col, i) => g.addColorStop(i / (BRAND.length - 1), col));
    c.fillStyle = g;
    c.fillText(text, x, y);
    c.fillStyle = '#fff';
  }

  drawIntro(f) {
    const p = this.plan, c = this.c, I = p.introFrames;
    const dim = 1 - smooth(I - 0.8 * p.fps, I, f);
    if (dim > 0) { c.fillStyle = `rgba(0,0,0,${(dim * 140) / 255})`; c.fillRect(0, 0, W, H); }
    const a = smooth(0, 0.5 * p.fps, f) * (1 - smooth(I - 0.7 * p.fps, I, f));
    if (a <= 0.01) return;
    const grow = 0.94 + 0.06 * easeOut(clamp01(f / I));
    c.save();
    c.translate(W / 2, 900); c.scale(grow, grow); c.translate(-W / 2, -900);
    c.textAlign = 'center';
    this.font(900, 290, -0.02); c.globalAlpha = a;
    this.gradientText(String(p.year), W / 2, 980);
    this.font(500, 36, 0.32); c.globalAlpha = a * 0.9;
    c.fillText(this.title, W / 2, 1070);
    c.restore();
    c.globalAlpha = 1;
  }

  drawOutro(f) {
    const p = this.plan, c = this.c;
    const t = (f - p.outroStart) / p.fps;
    const appear = (i) => easeOut(clamp01((t - 0.5 - i * 0.22) / 0.5));
    const card = appear(0);
    if (card <= 0) return;
    c.globalAlpha = (card * 205) / 255; c.fillStyle = '#0B0E14';
    c.beginPath(); c.roundRect(60, 820, W - 120, 820, 44); c.fill();
    c.globalAlpha = (card * 38) / 255; c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke();
    c.globalAlpha = 1; c.fillStyle = '#fff'; c.textAlign = 'center';

    const text = (i, s, y, weight, size, spacing, alpha, gradient = false) => {
      const a = appear(i);
      if (a <= 0) return;
      this.font(weight, size, spacing); c.globalAlpha = a * alpha;
      if (gradient) this.gradientText(s, W / 2, y + (1 - a) * 26);
      else c.fillText(s, W / 2, y + (1 - a) * 26);
      c.globalAlpha = 1;
    };

    text(0, String(p.year), 975, 900, 150, 0, 1, true);
    text(1, this.title, 1030, 500, 28, 0.3, 0.75);
    const kmShown = p.totalKm * easeOut(clamp01((t - 0.9) / 1.2));
    text(2, `${nf.format(kmShown)} km`, 1150, 900, 96, 0, 1);
    const tours = p.totalKm / EARTH_KM;
    text(3, tours >= 1 ? `that's ${tours.toFixed(1)} times around the Earth` : `that's ${Math.round(tours * 100)}% of the way around the Earth`, 1203, 500, 32, 0.02, 0.75);
    if (p.farthest && p.farthestKm > 30) {
      const name = [p.farthest.locality, p.farthest.country].filter(Boolean).join(', ');
      if (name) {
        const s = `Farthest: ${name} · ${nf.format(p.farthestKm)} km from home`;
        this.font(500, 27, 0.02);
        const size = Math.min(27, (27 * 860) / c.measureText(s).width);
        text(3, s, 1250, 500, size, 0.02, 0.6);
      }
    }

    const stats = [];
    if (p.hasGeo) {
      stats.push([String(p.countries), p.countries === 1 ? 'COUNTRY' : 'COUNTRIES']);
      stats.push([String(p.cities), p.cities === 1 ? 'CITY' : 'CITIES']);
    } else stats.push([String(p.dots.length), 'PLACES']);
    stats.push([String(p.flights), p.flights === 1 ? 'FLIGHT' : 'FLIGHTS']);
    const sa = appear(4);
    if (sa > 0) stats.forEach(([v, label], i) => {
      const x = (W * (2 * i + 1)) / (2 * stats.length);
      this.font(900, 62); c.globalAlpha = sa; c.fillText(v, x, 1345 + (1 - sa) * 26);
      this.font(500, 21, 0.22); c.globalAlpha = (sa * 150) / 255; c.fillText(label, x, 1383 + (1 - sa) * 26);
    });
    c.globalAlpha = 1;

    const modes = [...p.modesUsed].sort((a, b) => p.kmByMode[b] - p.kmByMode[a]).slice(0, 5);
    const maxKm = Math.max(1, ...modes.map((m) => p.kmByMode[m]));
    const top = 1440, step = modes.length > 4 ? 38 : 44;
    this.font(700, 26, 0.02);
    const kmW = Math.max(0, ...modes.map((m) => c.measureText(`${nf.format(p.kmByMode[m])} km`).width));
    const barX = 270, barMax = W - 120 - kmW - 30 - barX;
    modes.forEach((m, i) => {
      const a = appear(5 + i);
      if (a <= 0) return;
      const y = top + i * step;
      c.textAlign = 'left'; this.font(500, 26, 0.02); c.fillStyle = '#fff'; c.globalAlpha = (a * 220) / 255;
      c.fillText(MODES[m].label, 120, y + 9);
      const bw = Math.max(10, barMax * (p.kmByMode[m] / maxKm) * a);
      c.fillStyle = MODES[m].color; c.globalAlpha = a;
      c.beginPath(); c.roundRect(barX, y - 6, bw, 14, 7); c.fill();
      c.textAlign = 'right'; this.font(700, 26, 0.02); c.fillStyle = '#fff'; c.globalAlpha = (a * 220) / 255;
      c.fillText(`${nf.format(p.kmByMode[m])} km`, W - 120, y + 9);
    });
    c.textAlign = 'center';
    const ca = appear(5 + modes.length);
    if (ca > 0) {
      this.font(500, 22, 0.12); c.fillStyle = '#fff'; c.globalAlpha = (ca * 150) / 255;
      c.fillText(CREDIT.toUpperCase(), W / 2, 1690);
      this.font(500, 16, 0.05); c.globalAlpha = (ca * 90) / 255;
      c.fillText(this.style.attribution, W / 2, 1720);
    }
    c.globalAlpha = 1;
  }
}
