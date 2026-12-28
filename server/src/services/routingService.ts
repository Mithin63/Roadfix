import { calculateDistanceKm } from './db';

export interface CoordinateValidationResult {
  valid: boolean;
  lat?: number;
  lng?: number;
  error?: string;
}

export interface RouteCalculationResult {
  straightLineDistanceKm: number;
  roadDistanceKm: number;
  etaMinutes: number;
  distanceSource: 'routing_service' | 'haversine_estimate';
  etaSource: 'routing_service' | 'haversine_estimate';
  routeGeometry?: Array<[number, number]>;
  routingError?: string;
}

const ROAD_CIRCUITY_FACTOR = 1.28; // Typical urban road-to-Euclidean ratio
const AVG_URBAN_SPEED_KMH = 24;

export function validateCoordinates(rawLat: unknown, rawLng: unknown): CoordinateValidationResult {
  if (rawLat === undefined || rawLat === null || rawLat === '' || rawLng === undefined || rawLng === null || rawLng === '') {
    return { valid: false, error: 'Latitude and longitude are required.' };
  }

  const lat = Number(rawLat);
  const lng = Number(rawLng);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { valid: false, error: 'Latitude and longitude must be valid finite numbers.' };
  }

  if (lat < -90 || lat > 90) {
    return { valid: false, error: 'Latitude must be between -90 and 90 degrees.' };
  }

  if (lng < -180 || lng > 180) {
    return { valid: false, error: 'Longitude must be between -180 and 180 degrees.' };
  }

  if (lat === 0 && lng === 0) {
    return { valid: false, error: 'Invalid (0, 0) coordinates. Please enable GPS or select a valid map location.' };
  }

  return { valid: true, lat, lng };
}

export function estimateRoadDistanceAndEta(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  prepMinutes: number = 4
): RouteCalculationResult {
  const straightLineDistanceKm = calculateDistanceKm(fromLat, fromLng, toLat, toLng);
  const roadDistanceKm = Math.round(straightLineDistanceKm * ROAD_CIRCUITY_FACTOR * 10) / 10;
  const travelMinutes = Math.round((roadDistanceKm / AVG_URBAN_SPEED_KMH) * 60);

  return {
    straightLineDistanceKm,
    roadDistanceKm,
    etaMinutes: Math.max(4, travelMinutes + prepMinutes),
    distanceSource: 'haversine_estimate',
    etaSource: 'haversine_estimate'
  };
}

export async function calculateRouteAndEta(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  prepMinutes: number = 4
): Promise<RouteCalculationResult> {
  const fallback = estimateRoadDistanceAndEta(fromLat, fromLng, toLat, toLng, prepMinutes);
  const routingBaseUrl = (process.env.ROUTING_API_URL || process.env.OSRM_BASE_URL)?.trim();

  if (!routingBaseUrl) {
    return fallback;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);

  try {
    const cleanBase = routingBaseUrl.replace(/\/+$/, '');
    // Supports OSRM-compatible endpoint: e.g. https://router.project-osrm.org/route/v1/driving
    const url = `${cleanBase}/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;
    const headers: Record<string, string> = {};
    if (process.env.ROUTING_API_KEY?.trim()) {
      headers['Authorization'] = process.env.ROUTING_API_KEY.trim();
    }

    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) {
      throw new Error(`Routing HTTP ${res.status}`);
    }

    const data: any = await res.json();
    const route = data?.routes?.[0];
    if (!route || typeof route.distance !== 'number' || typeof route.duration !== 'number') {
      throw new Error('Malformed routing response');
    }

    const roadDistanceKm = Math.round((route.distance / 1000) * 10) / 10;
    const travelMinutes = Math.round(route.duration / 60);
    const coords = Array.isArray(route.geometry?.coordinates)
      ? route.geometry.coordinates
          .filter((pt: any) => Array.isArray(pt) && pt.length >= 2)
          .map((pt: [number, number]) => [pt[1], pt[0]] as [number, number])
      : undefined;

    return {
      straightLineDistanceKm: fallback.straightLineDistanceKm,
      roadDistanceKm,
      etaMinutes: Math.max(3, travelMinutes + prepMinutes),
      distanceSource: 'routing_service',
      etaSource: 'routing_service',
      routeGeometry: coords && coords.length >= 2 ? coords : undefined
    };
  } catch (err: any) {
    return {
      ...fallback,
      routingError: err?.message || 'Routing service unavailable; using Haversine road-factor estimate'
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function getGpsFreshnessStatus(
  lastUpdatedAt?: string,
  staleThresholdMs: number = 120000
): 'live' | 'stale' | 'disconnected' {
  if (!lastUpdatedAt) return 'disconnected';
  const ts = new Date(lastUpdatedAt).getTime();
  if (!Number.isFinite(ts)) return 'disconnected';
  const age = Date.now() - ts;
  if (age > staleThresholdMs * 3) return 'disconnected';
  if (age > staleThresholdMs) return 'stale';
  return 'live';
}

export interface AddressCoordinateValidationResult {
  valid: boolean;
  error?: string;
  distanceKm?: number;
}

const KNOWN_CITY_CENTROIDS: Array<{ names: string[]; lat: number; lng: number; maxRadiusKm: number }> = [
  { names: ['mumbai', 'bombay', 'bandra', 'andheri', 'powai', 'dadar', 'worli', 'juhu', 'chembur', 'borivali', 'ghatkopar', 'goregaon', 'bkc'], lat: 19.0760, lng: 72.8777, maxRadiusKm: 60 },
  { names: ['thane', 'navi mumbai', 'vashi', 'kalyan'], lat: 19.15, lng: 73.0, maxRadiusKm: 60 },
  { names: ['new delhi', 'delhi', 'connaught place', 'noida', 'gurugram', 'gurgaon'], lat: 28.6139, lng: 77.2090, maxRadiusKm: 80 },
  { names: ['bengaluru', 'bangalore', 'koramangala', 'indiranagar', 'whitefield'], lat: 12.9716, lng: 77.5946, maxRadiusKm: 70 },
  { names: ['chennai', 'madras', 'adyar', 't. nagar', 't nagar', 'anna nagar'], lat: 13.0827, lng: 80.2707, maxRadiusKm: 70 },
  { names: ['hyderabad', 'secunderabad', 'gachibowli', 'banjara hills'], lat: 17.3850, lng: 78.4867, maxRadiusKm: 70 },
  { names: ['kolkata', 'calcutta', 'salt lake', 'howrah'], lat: 22.5726, lng: 88.3639, maxRadiusKm: 70 },
  { names: ['pune', 'hinjewadi', 'kothrud', 'shivajinagar'], lat: 18.5204, lng: 73.8567, maxRadiusKm: 70 },
  { names: ['ahmedabad', 'gandhinagar'], lat: 23.0225, lng: 72.5714, maxRadiusKm: 70 },
  { names: ['jaipur'], lat: 26.9124, lng: 75.7873, maxRadiusKm: 70 },
  { names: ['vijayawada', 'guntur', 'chebrolu', 'tenali'], lat: 16.40, lng: 80.55, maxRadiusKm: 80 },
  { names: ['visakhapatnam', 'vizag'], lat: 17.6868, lng: 83.2185, maxRadiusKm: 70 }
];

const STREET_SUFFIX_REGEX = '\\s+(?:road|rd|street|st|marg|lane|avenue|ave|nagar|colony|chowk|bridge|highway|hwy|circle|square|flyover)\\b';

export async function validateAddressMatchesCoordinates(
  address: string,
  lat: number,
  lng: number,
  options?: { verifiedLat?: unknown; verifiedLng?: unknown }
): Promise<AddressCoordinateValidationResult> {
  const trimmed = (address || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Address is required to match coordinates.' };
  }

  // 1. Check explicit client-side geocoded/verified coordinate pair if provided
  if (options?.verifiedLat !== undefined && options?.verifiedLng !== undefined) {
    const vCheck = validateCoordinates(options.verifiedLat, options.verifiedLng);
    if (!vCheck.valid) {
      return { valid: false, error: 'Confirmed address coordinates are invalid. Please click "Find on Map" or select a map pin.' };
    }
    const driftKm = calculateDistanceKm(vCheck.lat!, vCheck.lng!, lat, lng);
    if (driftKm > 5) {
      return {
        valid: false,
        distanceKm: driftKm,
        error: `Submitted address was confirmed ${driftKm} km away from the selected GPS coordinates. Please re-confirm the location on the map.`
      };
    }
  }

  // 2. Check embedded coordinate labels e.g. "Pinned Location (19.0596, 72.8295)"
  const embeddedMatch = trimmed.match(/\((-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\)/);
  if (embeddedMatch) {
    const embCheck = validateCoordinates(embeddedMatch[1], embeddedMatch[2]);
    if (embCheck.valid) {
      const driftKm = calculateDistanceKm(embCheck.lat!, embCheck.lng!, lat, lng);
      if (driftKm > 5) {
        return {
          valid: false,
          distanceKm: driftKm,
          error: `Address label coordinates (${embCheck.lat}, ${embCheck.lng}) are ${driftKm} km away from submitted coordinates (${lat.toFixed(4)}, ${lng.toFixed(4)}).`
        };
      }
    }
  }

  // 3. Deterministic offline check against well-known metro/city centroids (ignoring street names like "Mumbai Road")
  const lower = trimmed.toLowerCase();
  for (const city of KNOWN_CITY_CENTROIDS) {
    for (const token of city.names) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const tokenRegex = new RegExp(`(?:^|[,\\s])${escaped}(?=$|[,\\s\\.])(?!${STREET_SUFFIX_REGEX})`, 'i');
      if (tokenRegex.test(lower)) {
        const distKm = calculateDistanceKm(lat, lng, city.lat, city.lng);
        if (distKm > city.maxRadiusKm) {
          return {
            valid: false,
            distanceKm: distKm,
            error: `Address mentions "${token}" (~${distKm} km away), which does not match your GPS coordinates (${lat.toFixed(4)}, ${lng.toFixed(4)}). Click "Find on Map" or pick the right pin.`
          };
        }
      }
    }
  }

  // 4. Optional live geocoding service check when GEOCODING_API_URL is configured
  const geocodingBaseUrl = process.env.GEOCODING_API_URL?.trim();
  if (geocodingBaseUrl) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    try {
      const cleanBase = geocodingBaseUrl.replace(/\/+$/, '');
      const url = `${cleanBase}?format=json&limit=1&q=${encodeURIComponent(trimmed)}`;
      const res = await fetch(url, { signal: controller.signal });
      if (res.ok) {
        const data: any = await res.json();
        const first = Array.isArray(data) ? data[0] : data?.results?.[0];
        if (first && first.lat !== undefined && (first.lon !== undefined || first.lng !== undefined)) {
          const geoCheck = validateCoordinates(first.lat, first.lon ?? first.lng);
          if (geoCheck.valid) {
            const distKm = calculateDistanceKm(lat, lng, geoCheck.lat!, geoCheck.lng!);
            if (distKm > 40) {
              return {
                valid: false,
                distanceKm: distKm,
                error: `Submitted address resolves ${distKm} km away from your GPS coordinates. Please click "Find on Map" or re-pin your breakdown site.`
              };
            }
          }
        }
      }
    } catch {
      // Graceful degradation when geocoder is unreachable
    } finally {
      clearTimeout(timeout);
    }
  }

  return { valid: true };
}
