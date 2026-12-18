import landDots from "./land-dots.json";
import type { Place } from "./places";

export type Country = {
  /** Name as written in the places list, shown in the UI. */
  name: string;
  /** Index into the land-dot country table, or -1 if the map has no dots for it. */
  atlasIndex: number;
  /** Where the pin and label sit. */
  lat: number;
  lng: number;
  places: Place[];
};

type LandDots = {
  step: number;
  countries: string[];
  labels: Record<string, number[]>;
  dots: number[];
};

export const land = landDots as LandDots;

/** Places-list names that the map spells differently. */
const ATLAS_NAMES: Record<string, string> = {
  "Czech Republic": "Czechia",
  "Türkiye": "Turkey",
  UK: "United Kingdom",
  USA: "United States of America",
  "United States": "United States of America",
};

/** Groups places by country, most visited first. */
export function groupByCountry(places: Place[]): Country[] {
  const byName = new Map<string, Place[]>();
  for (const place of places) {
    const list = byName.get(place.country) ?? [];
    list.push(place);
    byName.set(place.country, list);
  }

  return [...byName.entries()]
    .map(([name, list]) => {
      const atlasName = ATLAS_NAMES[name] ?? name;
      const label = land.labels[atlasName];
      const lat = label?.[0] ?? list.reduce((s, p) => s + p.lat, 0) / list.length;
      const lng = label?.[1] ?? list.reduce((s, p) => s + p.lng, 0) / list.length;
      return {
        name,
        atlasIndex: land.countries.indexOf(atlasName),
        lat,
        lng,
        places: list,
      };
    })
    .sort((a, b) => b.places.length - a.places.length || a.name.localeCompare(b.name));
}

const DEG = Math.PI / 180;

/**
 * Unit-sphere position for a latitude and longitude. (0, 0) faces +z, the
 * camera, so turning the globe by -lng about y and +lat about x brings a
 * point to the front.
 */
export function toXYZ(lat: number, lng: number, radius = 1): [number, number, number] {
  const phi = lat * DEG;
  const lambda = lng * DEG;
  return [
    radius * Math.cos(phi) * Math.sin(lambda),
    radius * Math.sin(phi),
    radius * Math.cos(phi) * Math.cos(lambda),
  ];
}
