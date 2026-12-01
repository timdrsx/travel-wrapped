// Offline reverse geocoding from a bundled GeoNames city list (cities with 5,000+ people).
// Nothing leaves the browser.
import { km } from './geo.js';

let index = null;

async function load() {
  if (index) return index;
  const text = await (await fetch(new URL('../data/cities.tsv', import.meta.url))).text();
  const grid = new Map();
  for (const line of text.split('\n')) {
    if (!line) continue;
    const [name, lat, lng, cc, pop] = line.split('\t');
    const c = { name, lat: +lat, lng: +lng, cc, pop: +pop };
    const k = `${Math.floor(c.lat)}|${Math.floor(c.lng)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(c);
  }
  index = grid;
  return grid;
}

/** Nearest meaningful city: big cities win over tiny neighbours within a few km. */
function nearest(grid, lat, lng) {
  let best = null, bestScore = -1, closest = null, closestD = Infinity;
  const la = Math.floor(lat), lo = Math.floor(lng);
  for (let a = la - 1; a <= la + 1; a++) for (let b = lo - 1; b <= lo + 1; b++) {
    for (const c of grid.get(`${a}|${((b + 180) % 360 + 360) % 360 - 180}`) ?? []) {
      const d = km(lat, lng, c.lat, c.lng);
      if (d < closestD) { closestD = d; closest = c; }
      if (d > 25) continue;
      const s = Math.max(c.pop, 1) / (d + 2) ** 2;
      if (s > bestScore) { bestScore = s; best = c; }
    }
  }
  return best ?? (closestD < 60 ? closest : null);
}

let regionNames = null;
function countryName(cc) {
  try {
    regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(cc) ?? cc;
  } catch { return cc; }
}

/** Fills locality / countryCode / country on each place. */
export async function resolvePlaces(places) {
  const grid = await load();
  for (const p of places) {
    const c = nearest(grid, p.lat, p.lng);
    if (!c) continue;
    p.locality = c.name;
    p.countryCode = c.cc;
    p.country = countryName(c.cc);
  }
}
