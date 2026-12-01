// Geometry helpers, travel modes and video layout constants (shared with the Android app).

export const W = 1080;
export const H = 1920;
export const MAIN_TOP = 470;
export const MAIN_BOTTOM = 1430;
export const OUTRO_TOP = 290;
export const OUTRO_BOTTOM = 790;
export const EARTH_KM = 40075.017;

export const MODES = [
  { id: 'WALK', label: 'Walk', color: '#3DFFB0' },
  { id: 'BIKE', label: 'Bike', color: '#C6FF3D' },
  { id: 'CAR', label: 'Road', color: '#36C8FF' },
  { id: 'TRAIN', label: 'Train', color: '#A57CFF' },
  { id: 'FLIGHT', label: 'Flight', color: '#FFB938' },
];
export const WALK = 0, BIKE = 1, CAR = 2, TRAIN = 3, FLIGHT = 4;

/** Google activity type -> mode index, or -1 when unknown. */
export function modeOf(type) {
  if (!type) return -1;
  const s = String(type).toUpperCase();
  if (s.includes('UNKNOWN')) return -1;
  if (s.includes('FLY') || s.includes('PLANE') || s.includes('FLIGHT')) return FLIGHT;
  if (s.includes('MOTOR')) return CAR;
  if (s.includes('WALK') || s.includes('RUN') || s.includes('HIK') || s.includes('FOOT')) return WALK;
  if (s.includes('CYCL') || s.includes('BIK')) return BIKE;
  if (['TRAIN', 'SUBWAY', 'TRAM', 'RAIL', 'METRO'].some((k) => s.includes(k))) return TRAIN;
  return CAR;
}

const RAD = Math.PI / 180;
export const mx = (lng) => (lng + 180) / 360;
export function my(lat) {
  const r = Math.min(85, Math.max(-85, lat)) * RAD;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
}
export const latOf = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;
export const lngOf = (x) => x * 360 - 180;

export function km(lat1, lng1, lat2, lng2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD;
  const dp = p2 - p1, dl = (lng2 - lng1) * RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

/** Point at fraction f along the great circle. */
export function interpolate(lat1, lng1, lat2, lng2, f) {
  const p1 = lat1 * RAD, l1 = lng1 * RAD, p2 = lat2 * RAD, l2 = lng2 * RAD;
  const d = km(lat1, lng1, lat2, lng2) / 6371.0088;
  if (d < 1e-9) return [lat1, lng1];
  const a = Math.sin((1 - f) * d) / Math.sin(d);
  const b = Math.sin(f * d) / Math.sin(d);
  const x = a * Math.cos(p1) * Math.cos(l1) + b * Math.cos(p2) * Math.cos(l2);
  const y = a * Math.cos(p1) * Math.sin(l1) + b * Math.cos(p2) * Math.sin(l2);
  const z = a * Math.sin(p1) + b * Math.sin(p2);
  return [Math.atan2(z, Math.hypot(x, y)) / RAD, Math.atan2(y, x) / RAD];
}
