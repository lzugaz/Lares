# Lares website

Marketing site for Lares: Vite, vanilla TypeScript, three.js (plaster relief wall), GSAP ScrollTrigger and Lenis.
It is a standalone package and is not part of the root pnpm workspace (`.npmrc` sets `workspaces=false`).

## Local development

```bash
cd site
npm install
npm run dev        # http://localhost:5173
npm run build      # type-checks, then writes static files to site/dist
npm run preview    # serves dist on http://localhost:4173
```

Node 22 or newer.

## Docs and Updates

`/docs/`, `/updates/` and `/privacy/` (from `../docs/privacy.md`) are plain HTML, rendered by `tools/docs.mjs` from `../docs` and
`../CHANGELOG.md`, so edit the Markdown there. `/updates/` hides versions newer than the latest GitHub release;
`public/updates.js` shows them once they are out, without a new build. A guide is published only when
it is listed in `GUIDES` in that file; links to anything else go to GitHub. A broken link or anchor in a
published guide fails the build. The build needs the whole repository checked out, not only `site/`.

## Deploy to Cloudflare Pages

Dashboard route:

1. Cloudflare Dashboard, Workers & Pages, Create, Pages, Connect to Git.
2. Pick the repository `lzugaz/Lares`.
3. Framework preset: **None**.
4. Build command: `npm install && npm run build`
5. Build output directory: `dist`
6. Root directory: `site`
7. Environment variable: `NODE_VERSION` = `22` (24 also works).
8. Save and Deploy.

Command line route:

```bash
cd site
npm install && npm run build
npx wrangler pages deploy dist --project-name lares
```

`public/_headers` sets security and cache headers. The canonical and Open Graph URLs in `index.html`,
`public/robots.txt` and `tools/docs.mjs` (which writes `sitemap.xml`) assume `https://uselares.dev`; change them if you use another domain.

## Notes

- `src/motifs.ts` draws the laurel, olive, lararium, flame, serpent and wreath motifs into a height map;
  `src/relief.ts` lights it in a fragment shader (the light follows the pointer, scroll moves across the wall).
- WebGL unavailable: the page falls back to a CSS plaster background. `prefers-reduced-motion`: static relief, no smooth scroll or text animation.
- The wine spill is a recording of a real 2D fluid simulation, played back in the browser. `npm run bake:spill` runs
  `tools/bake-spill.mjs` (a small position-based fluid solver, no dependencies, deterministic) and rewrites
  `src/assets/spillRecording.ts` (gzipped glass pose and particle positions as base64, about 185 KB). `src/spillLiquid.ts` replays it and
  draws the particles with a small WebGL2 pass; the browser never runs the fluid. Without WebGL2 (or if the recording fails
  to load) the older SVG toy in `src/spillGlass.ts` plays instead. Solver parameters are constants and `BAKE_*` environment
  variables at the top of the baker. Keep the scene constants there in step with the hero glass SVG in `index.html`.
- Regenerate the social image: build nothing, just run a Playwright screenshot of `tools/og.html` at 1200x630 into `public/og.png`.
