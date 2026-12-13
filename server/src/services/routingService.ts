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
  const routingBaseUrl = process.env.ROUTING_API_URL?.trim();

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
