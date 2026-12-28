export function isValidClientCoordinates(lat?: number | null, lng?: number | null): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

export function formatRelativeTime(isoOrMs?: string | number): string {
  if (!isoOrMs) return 'Never';
  const ts = typeof isoOrMs === 'number' ? isoOrMs : new Date(isoOrMs).getTime();
  if (!Number.isFinite(ts)) return 'Unknown';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleString();
}

export async function reverseGeocodeCoords(lat: number, lng: number): Promise<string> {
  const fallback = `Pinned Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  if (!isValidClientCoordinates(lat, lng)) return fallback;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=16&addressdetails=1`
    );
    if (!res.ok) return fallback;
    const data = await res.json();
    if (data?.display_name) {
      const parts = String(data.display_name).split(',');
      return parts.slice(0, 3).join(',').trim() || data.display_name;
    }
  } catch {
    // Graceful fallback when offline or Nominatim throttled
  }
  return fallback;
}

export async function forwardGeocodeAddress(
  query: string
): Promise<{ lat: number; lng: number; displayName: string } | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(trimmed)}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (Array.isArray(data) && data.length > 0) {
      const first = data[0];
      const lat = Number(first.lat);
      const lng = Number(first.lon);
      if (isValidClientCoordinates(lat, lng)) {
        const parts = String(first.display_name || trimmed).split(',');
        return {
          lat,
          lng,
          displayName: parts.slice(0, 3).join(',').trim() || trimmed
        };
      }
    }
  } catch {
    // Graceful fallback when offline
  }
  return null;
}
