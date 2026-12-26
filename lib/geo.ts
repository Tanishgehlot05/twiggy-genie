import { lookup } from "./policy";

export const CITIES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871 }, Chennai: { lat: 13.0689, lng: 80.2747 }, Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 }, Mumbai: { lat: 19.059, lng: 72.8782 }, Pune: { lat: 18.5116, lng: 73.8745 },
};
const ALIASES: Record<string, string> = { bangalore: "Bengaluru", blr: "Bengaluru", bombay: "Mumbai", madras: "Chennai", "new delhi": "Delhi" };

export function parseCity(value: string): string | undefined {
  const v = value.trim().toLowerCase();
  return lookup(ALIASES, v) ?? Object.keys(CITIES).find((c) => c.toLowerCase() === v);
}

type Point = { lat: number; lng: number };
export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const RIDER_KMPH = 25;
export const travelMinutes = (a: Point, b: Point) => Math.ceil((distanceKm(a, b) * ROAD_FACTOR * 60) / RIDER_KMPH);
