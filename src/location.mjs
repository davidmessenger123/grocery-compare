/**
 * Locating the user and finding their nearest stores.
 *
 * The Foodstuffs sites (New World, PAK'nSAVE) only pick a store once a visitor
 * chooses one, so the tool works out the nearest store itself from each
 * store's coordinates and an approximate location:
 *
 *  - from the internet connection (IP geolocation; city-level at best), or
 *  - from a place the user types, looked up with OpenStreetMap Nominatim.
 */

const UA = 'grocery-compare (+https://github.com/davidmessenger123/grocery-compare)';
const TIMEOUT_MS = 6000;

/** Great-circle distance in kilometres. */
export function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Normalise a store from the Foodstuffs store list. */
export function storeSummary(s) {
  const lat = Number(s.latitude);
  const lon = Number(s.longitude);
  return {
    id: s.id,
    name: s.name,
    address: s.address || '',
    lat: Number.isFinite(lat) ? lat : null,
    lon: Number.isFinite(lon) ? lon : null,
    online: s.onlineActive !== false,
  };
}

/** The store in `stores` (storeSummary shape) closest to `point`, or null. */
export function nearestStore(stores, point) {
  let best = null;
  for (const s of stores) {
    if (s.lat == null || s.lon == null || s.online === false) continue;
    const d = distanceKm(point, s);
    if (!best || d < best.distanceKm) best = { ...s, distanceKm: d };
  }
  return best;
}

async function getJson(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
  return res.json();
}

const inNz = (p) => p.lat < -33 && p.lat > -48 && p.lon > 165 && p.lon < 179;

/**
 * Approximate location from the internet connection.
 *
 * @returns {Promise<{lat:number, lon:number, label:string, source:'ip'}>}
 */
export async function locateByIp() {
  const providers = [
    async () => {
      const j = await getJson('https://ipwho.is/');
      if (j.success === false) throw new Error(j.message || 'lookup failed');
      return { lat: j.latitude, lon: j.longitude, label: j.city || j.region };
    },
    async () => {
      const j = await getJson('https://ipapi.co/json/');
      if (j.error) throw new Error(j.reason || 'lookup failed');
      return { lat: j.latitude, lon: j.longitude, label: j.city || j.region };
    },
  ];
  const errors = [];
  for (const provider of providers) {
    try {
      const p = await provider();
      if (typeof p.lat === 'number' && typeof p.lon === 'number') {
        if (!inNz(p)) throw new Error('your connection does not appear to be in New Zealand');
        return { ...p, label: p.label || 'your area', source: 'ip' };
      }
    } catch (e) {
      errors.push(e.message);
    }
  }
  throw new Error(`Could not estimate your location (${errors.join('; ')}).`);
}

/**
 * Look up a New Zealand place: suburb, town, street address or postcode.
 *
 * @returns {Promise<Array<{lat:number, lon:number, label:string, source:'place'}>>}
 */
export async function geocodePlace(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({ q, countrycodes: 'nz', format: 'jsonv2', limit: '6', addressdetails: '1' });
  const results = await getJson(url.href);
  return results.map((r) => {
    const a = r.address || {};
    const place = a.suburb || a.town || a.city_district || a.village || a.city || r.name;
    const area = a.city && a.city !== place ? a.city : a.state || a.region;
    return {
      lat: Number(r.lat),
      lon: Number(r.lon),
      label: [place, area].filter(Boolean).join(', ') || r.display_name,
      detail: r.display_name,
      source: 'place',
    };
  });
}
