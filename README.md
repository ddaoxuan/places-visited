# Places visited

A dotted globe of the places I've visited, grouped by country. Drag to turn it; pick a country to fly there.

- Next.js 16, React 19, React Three Fiber 9, Tailwind 4.
- The places live in `lib/places.ts`.
- The land dots are generated once from Natural Earth data (`world-atlas`) into `lib/land-dots.json`. Run `npm run generate:dots` after changing the dot spacing in `scripts/generate-land-dots.mjs`.
