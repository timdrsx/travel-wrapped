// Map styles, tile download and a small decoded-image cache.
import { W, H } from './geo.js';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const DARK_ATTR = '© Esri, HERE, Garmin, OpenStreetMap contributors';

const nightLabels = { id: 'night_ref', url: `${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, tilePx: 256, maxZ: 16 };

export const STYLES = [
  { id: 'night', label: 'Night', url: `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, overlay: null,
    tilePx: 256, maxZ: 16, dim: 125, tint: 'rgba(10,42,106,0.133)', bg: '#0B0F17', attribution: DARK_ATTR },
  { id: 'night_labels', label: 'Night + names', url: `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, overlay: nightLabels,
    tilePx: 256, maxZ: 16, dim: 125, tint: 'rgba(10,42,106,0.133)', bg: '#0B0F17', attribution: DARK_ATTR },
  { id: 'sat', label: 'Satellite', url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, overlay: null,
    tilePx: 256, maxZ: 18, dim: 105, tint: 'rgba(0,24,48,0.1)', bg: '#04070C', attribution: '© Esri, Maxar, Earthstar Geographics' },
];

export const tileLevel = (style, z) =>
  Math.min(style.maxZ, Math.max(0, Math.floor(z + Math.log2(512 / style.tilePx) + 0.5)));

/** Calls fn(level, wrappedX, y, left, top, size) for every tile covering the frame. */
export function visitTiles(cx, cy, z, style, fn) {
  const l = tileLevel(style, z);
  const n = 2 ** l;
  const scale = 512 * 2 ** z;
  const size = scale / n;
  const left = cx * scale - W / 2, top = cy * scale - H / 2;
  const x0 = Math.floor(left / size), x1 = Math.floor((left + W) / size);
  const y0 = Math.max(0, Math.floor(top / size)), y1 = Math.min(n - 1, Math.floor((top + H) / size));
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) fn(l, ((tx % n) + n) % n, ty, tx * size - left, ty * size - top, size);
}

export const tileKey = (z, x, y) => `${z}/${x}/${y}`;

export class TileStore {
  constructor(layer) {
    this.layer = layer;
    this.blobs = new Map(); // key -> Blob (compressed, cheap to keep)
    this.images = new Map(); // key -> ImageBitmap (LRU by insertion order)
    this.maxImages = 260;
  }

  url(key) {
    const [z, x, y] = key.split('/');
    return this.layer.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
  }

  /** Downloads missing tiles; progress(done, total). Returns download stats. */
  async download(keys, progress, cancelled) {
    const all = [...keys];
    const total = all.length;
    const todo = all.filter((k) => !this.blobs.has(k));
    const alreadyCached = total - todo.length;
    if (todo.length === 0) {
      progress?.(total, total);
      return { failed: 0, cached: alreadyCached, downloaded: 0, total };
    }
    if (alreadyCached > 0) progress?.(alreadyCached, total);
    let done = 0, failed = 0, next = 0;
    const worker = async () => {
      while (next < todo.length && !cancelled?.()) {
        const k = todo[next++];
        let ok = false;
        for (let attempt = 0; attempt < 3 && !ok; attempt++) {
          try {
            const r = await fetch(this.url(k), { mode: 'cors' });
            if (r.ok) { this.blobs.set(k, await r.blob()); ok = true; }
            else if (r.status === 404) break;
          } catch { /* retry */ }
          if (!ok) await new Promise((res) => setTimeout(res, 500 * (attempt + 1)));
        }
        if (!ok) failed++;
        done++;
        if (done % 8 === 0 || done === todo.length) progress?.(alreadyCached + done, total);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    return { failed, cached: alreadyCached, downloaded: done - failed, total };
  }

  /** Makes sure the given tiles (or a parent fallback) are decoded before a frame is drawn. */
  async prepare(keys) {
    for (const k of keys) {
      let [z, x, y] = k.split('/').map(Number);
      for (let up = 0; up <= Math.min(z, 6); up++) {
        const kk = tileKey(z - up, x >> up, y >> up);
        if (this.images.has(kk)) { this.touch(kk); break; }
        const b = this.blobs.get(kk);
        if (b) {
          try { this.put(kk, await createImageBitmap(b)); } catch { continue; }
          break;
        }
      }
    }
  }

  touch(k) { const v = this.images.get(k); this.images.delete(k); this.images.set(k, v); }

  put(k, img) {
    this.images.set(k, img);
    while (this.images.size > this.maxImages) {
      const old = this.images.keys().next().value;
      this.images.get(old)?.close?.();
      this.images.delete(old);
    }
  }

  get(z, x, y) { return this.images.get(tileKey(z, x, y)) ?? null; }
}

const tileStores = new Map();

/** Returns a session-cached TileStore keyed by layer.id. */
export function getTileStore(layer) {
  let store = tileStores.get(layer.id);
  if (!store) {
    store = new TileStore(layer);
    tileStores.set(layer.id, store);
  }
  return store;
}
