// Builds lib/land-dots.json: the dots that draw the globe's land, each tagged
// with the country it falls in, plus a label point per country.
// Run with `npm run generate:dots` after changing STEP or the map resolution.
import { readFile, writeFile } from "node:fs/promises";
import { geoArea, geoBounds, geoCentroid, geoContains } from "d3-geo";
import { feature } from "topojson-client";

const STEP = 1.1; // degrees between dots, along a row and between rows
const MIN_LAT = -58; // leave out Antarctica: it is never shown and adds noise

const topology = JSON.parse(
  await readFile(new URL("../node_modules/world-atlas/countries-50m.json", import.meta.url))
);
const countries = feature(topology, topology.objects.countries).features.filter(
  (f) => f.properties?.name
);

const round = (n) => Math.round(n * 100) / 100;

const indexed = countries.map((f) => {
  const [[w, s], [e, n]] = geoBounds(f);
  return { feature: f, name: f.properties.name, w, s, e, n, wraps: w > e };
});

function countryAt(lng, lat) {
  for (let i = 0; i < indexed.length; i++) {
    const c = indexed[i];
    if (lat < c.s || lat > c.n) continue;
    if (c.wraps ? lng < c.w && lng > c.e : lng < c.w || lng > c.e) continue;
    if (geoContains(c.feature, [lng, lat])) return i;
  }
  return -1;
}

const dots = [];
const used = new Set();
for (let lat = 90 - STEP / 2; lat > MIN_LAT; lat -= STEP) {
  const perRow = Math.max(1, Math.round((360 * Math.cos((lat * Math.PI) / 180)) / STEP));
  // Offset every other row by half a step so the pattern reads as a halftone.
  const offset = (Math.round((90 - lat) / STEP) % 2) * 0.5;
  for (let k = 0; k < perRow; k++) {
    const lng = -180 + ((k + offset) * 360) / perRow;
    const ci = countryAt(lng, lat);
    if (ci === -1) continue;
    used.add(ci);
    dots.push(round(lat), round(lng), ci);
  }
}

// Label point: centroid of the country's largest polygon, so overseas
// territories (the Canaries, French Guiana) don't drag the label into the sea.
function labelPoint(f) {
  const g = f.geometry;
  let poly = g;
  if (g.type === "MultiPolygon") {
    let best = -1;
    for (const coords of g.coordinates) {
      const p = { type: "Polygon", coordinates: coords };
      const a = geoArea(p);
      if (a > best) {
        best = a;
        poly = p;
      }
    }
  }
  const [lng, lat] = geoCentroid(poly);
  return [round(lat), round(lng)];
}

const names = indexed.map((c) => c.name);
const labels = Object.fromEntries(indexed.map((c) => [c.name, labelPoint(c.feature)]));

await writeFile(
  new URL("../lib/land-dots.json", import.meta.url),
  JSON.stringify({ step: STEP, countries: names, labels, dots })
);
console.log(`${dots.length / 3} dots across ${used.size} countries`);
