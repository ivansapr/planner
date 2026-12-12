/**
 * Free OpenStreetMap-based services used by the map, place search and routing.
 *
 * - Place search / autocomplete: Photon (https://photon.komoot.io), built for
 *   search-as-you-type on OSM data. Callers must debounce input.
 * - Driving routes: the public OSRM demo server (https://router.project-osrm.org).
 * - Train routes: the public BRouter server (https://brouter.de) with its `rail`
 *   profile, which follows OSM railway tracks.
 * - Map tiles: the OpenStreetMap standard tile layer, with attribution.
 *
 * The public servers are free but rate-limited and meant for light use. Results
 * are cached in memory so the same query or route is never requested twice in a
 * session. A 429 response raises a `map-rate-limited` window event that the app
 * shows as a banner.
 */

export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

const PHOTON_URL = 'https://photon.komoot.io/api/';
const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving/';
const BROUTER_URL = 'https://brouter.de/brouter';

export const RATE_LIMIT_EVENT = 'map-rate-limited';

export class RateLimitError extends Error {
  constructor(service: string) {
    super(`${service} rate limit reached`);
    this.name = 'RateLimitError';
  }
}

function notifyRateLimited() {
  window.dispatchEvent(new CustomEvent(RATE_LIMIT_EVENT));
}

export interface PlaceResult {
  /** Stable OSM reference such as "osm:N123456" (node), "osm:W…" (way) or "osm:R…" (relation). */
  placeId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    postcode?: string;
    city?: string;
    district?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

function formatPhotonFeature(f: PhotonFeature): PlaceResult | null {
  const coords = f.geometry?.coordinates;
  const p = f.properties ?? {};
  if (!coords || coords.length < 2) return null;
  const [lng, lat] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const streetLine = [p.street, p.housenumber].filter(Boolean).join(' ');
  const locality = p.city || p.district || p.county;
  const parts = [streetLine, [p.postcode, locality].filter(Boolean).join(' '), p.state, p.country]
    .map((s) => (s || '').trim())
    .filter(Boolean);
  // Drop parts that just repeat the name (e.g. a city's own name).
  const deduped = parts.filter((part, i) => parts.indexOf(part) === i && part !== p.name);

  const name = p.name || streetLine || locality || p.country || 'Unnamed place';
  const address = [name, ...deduped].join(', ');

  return {
    placeId: p.osm_type && p.osm_id != null ? `osm:${p.osm_type}${p.osm_id}` : '',
    name,
    address,
    lat,
    lng,
  };
}

const searchCache = new Map<string, PlaceResult[]>();

/** Search OSM places by free text. Results are cached per query for the session. */
export async function searchPlaces(
  query: string,
  { limit = 5, signal }: { limit?: number; signal?: AbortSignal } = {}
): Promise<PlaceResult[]> {
  const q = query.trim();
  if (!q) return [];
  const cacheKey = `${limit}::${q.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  const url = new URL(PHOTON_URL);
  url.searchParams.set('q', q);
  url.searchParams.set('limit', String(limit));
  const lang = (navigator.language || 'en').slice(0, 2).toLowerCase();
  // Photon supports default, en, de and fr.
  if (['en', 'de', 'fr'].includes(lang)) url.searchParams.set('lang', lang);

  const res = await fetch(url.toString(), { signal });
  if (res.status === 429) {
    notifyRateLimited();
    throw new RateLimitError('Place search');
  }
  if (!res.ok) throw new Error(`Place search failed (${res.status})`);
  const data = (await res.json()) as { features?: PhotonFeature[] };
  const results = (data.features ?? [])
    .map(formatPhotonFeature)
    .filter((r): r is PlaceResult => r !== null);
  searchCache.set(cacheKey, results);
  return results;
}

export interface LatLng {
  lat: number;
  lng: number;
}

const routeCache = new Map<string, LatLng[] | null>();

/**
 * Driving route between two points from OSRM. Returns the path, or null when
 * OSRM finds no route (e.g. across an ocean). Throws on network errors.
 */
export async function fetchDrivingRoute(origin: LatLng, dest: LatLng): Promise<LatLng[] | null> {
  const key = `${origin.lng.toFixed(5)},${origin.lat.toFixed(5)};${dest.lng.toFixed(5)},${dest.lat.toFixed(5)}`;
  if (routeCache.has(key)) return routeCache.get(key) ?? null;

  const res = await fetch(`${OSRM_URL}${key}?overview=full&geometries=geojson`);
  if (res.status === 429) {
    notifyRateLimited();
    throw new RateLimitError('Routing');
  }
  const data = (await res.json().catch(() => null)) as {
    code?: string;
    routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
  } | null;
  if (!data) throw new Error(`Routing failed (${res.status})`);
  if (data.code !== 'Ok' || !data.routes?.[0]?.geometry?.coordinates?.length) {
    routeCache.set(key, null);
    return null;
  }
  const path = data.routes[0].geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
  routeCache.set(key, path);
  return path;
}

const railCache = new Map<string, LatLng[] | null>();

/**
 * Train route between two stations along OSM railway tracks, from BRouter's
 * `rail` profile. Returns null when no rail path is found (e.g. a station too far
 * from any track, or a route the public server gives up on). Throws on network
 * errors and rate limits.
 */
export async function fetchRailRoute(origin: LatLng, dest: LatLng): Promise<LatLng[] | null> {
  const key = `${origin.lng.toFixed(5)},${origin.lat.toFixed(5)}|${dest.lng.toFixed(5)},${dest.lat.toFixed(5)}`;
  if (railCache.has(key)) return railCache.get(key) ?? null;

  const url = `${BROUTER_URL}?lonlats=${key}&profile=rail&alternativeidx=0&format=geojson`;
  const res = await fetch(url);
  if (res.status === 429 || res.status === 503) {
    notifyRateLimited();
    throw new RateLimitError('Rail routing');
  }
  if (!res.ok) {
    // BRouter answers plain-text errors such as "from-position not mapped".
    railCache.set(key, null);
    return null;
  }
  const data = (await res.json().catch(() => null)) as {
    features?: Array<{ geometry?: { coordinates?: number[][] } }>;
  } | null;
  const coords = data?.features?.[0]?.geometry?.coordinates;
  if (!coords || coords.length < 2) {
    railCache.set(key, null);
    return null;
  }
  // BRouter snaps to the nearest track; join the exact station points on so the
  // line meets the markers.
  const path = [origin, ...coords.map(([lng, lat]) => ({ lat, lng })), dest];
  railCache.set(key, path);
  return path;
}

/**
 * A visibly curved arc for flights. It follows the great circle (so long-haul
 * routes bend the true way) and adds a sideways bow so even short hops, which are
 * nearly straight on a flat map, read as flight arcs.
 */
export function flightArcPath(a: LatLng, b: LatLng, segments = 64): LatLng[] {
  const base = greatCirclePath(a, b, segments);
  if (base.length < 3) return base;
  const first = base[0];
  const last = base[base.length - 1];
  const dLat = last.lat - first.lat;
  const dLng = last.lng - first.lng;
  const len = Math.hypot(dLat, dLng);
  if (len < 1e-6) return base;
  // Unit normal to the chord, pointing to the left of the direction of travel.
  const nLat = dLng / len;
  const nLng = -dLat / len;
  const bow = len * 0.18;
  return base.map((p, i) => {
    const t = i / (base.length - 1);
    const k = Math.sin(Math.PI * t) * bow;
    return { lat: p.lat + nLat * k, lng: p.lng + nLng * k };
  });
}

/**
 * Points along the great-circle arc between two coordinates, so flights draw as
 * curved geodesic lines like they did on Google Maps. Longitudes are unwrapped so
 * the line takes the short way across the antimeridian.
 */
export function greatCirclePath(a: LatLng, b: LatLng, segments = 64): LatLng[] {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const lat1 = toRad(a.lat);
  const lng1 = toRad(a.lng);
  const lat2 = toRad(b.lat);
  const lng2 = toRad(b.lng);

  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((lat2 - lat1) / 2) ** 2 +
          Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2
      )
    );
  if (!Number.isFinite(d) || d < 1e-6) return [a, b];

  const points: LatLng[] = [];
  let prevLng: number | null = null;
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lng1) + B * Math.cos(lat2) * Math.cos(lng2);
    const y = A * Math.cos(lat1) * Math.sin(lng1) + B * Math.cos(lat2) * Math.sin(lng2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
    let lng = toDeg(Math.atan2(y, x));
    if (prevLng !== null) {
      while (lng - prevLng > 180) lng -= 360;
      while (lng - prevLng < -180) lng += 360;
    }
    prevLng = lng;
    points.push({ lat, lng });
  }
  return points;
}
