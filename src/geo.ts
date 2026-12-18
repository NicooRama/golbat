export interface LatLon {
  lat: number;
  lon: number;
}

const KM_PER_DEG_LAT = 111.32;
const EARTH_RADIUS_KM = 6371;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** true si `point` cae dentro del cuadrado de `sideKm` de lado centrado en `center`. */
export function inSquare(center: LatLon, point: LatLon, sideKm: number): boolean {
  const halfLat = sideKm / 2 / KM_PER_DEG_LAT;
  // Un grado de longitud mide menos a medida que nos alejamos del ecuador
  const halfLon = halfLat / Math.max(Math.cos(toRad(center.lat)), 1e-6);
  return Math.abs(point.lat - center.lat) <= halfLat && Math.abs(point.lon - center.lon) <= halfLon;
}

/** Distancia en metros (haversine). */
export function distanceMeters(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * 1000 * Math.asin(Math.sqrt(h));
}

const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"] as const;

/** Dirección cardinal aproximada de `from` hacia `to` (N, NE, E, ...). */
export function direction(from: LatLon, to: LatLon): string {
  const y = Math.sin(toRad(to.lon - from.lon)) * Math.cos(toRad(to.lat));
  const x =
    Math.cos(toRad(from.lat)) * Math.sin(toRad(to.lat)) -
    Math.sin(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.cos(toRad(to.lon - from.lon));
  const bearing = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return DIRECTIONS[Math.round(bearing / 45) % 8]!;
}

/** true si `point` cae dentro del área: cuadrado de `sizeKm` de lado o círculo de `sizeKm` de diámetro. */
export function inArea(center: LatLon, point: LatLon, sizeKm: number, shape: "square" | "circle" = "square"): boolean {
  return shape === "circle" ? distanceMeters(center, point) <= (sizeKm / 2) * 1000 : inSquare(center, point, sizeKm);
}
