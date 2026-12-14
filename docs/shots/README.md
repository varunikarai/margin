# README images

Every image of the app in the main README is the app's own UI bundle
(`apps/forge/ui`), rendered outside Jira with the engine's real answers on the
demo plant. Nothing is drawn by hand or edited after capture.

| File | What it does |
|---|---|
| `fixtures.ts` | Runs the real engine (`checkRaw`, B7, the register checks) on the demo plant and writes `fixtures.json`: what each resolver would answer for MOC-23 to MOC-33, the plant explorer and the register page |
| `bridge.ts` | Stands in for `@forge/bridge`: `invoke` answers from `fixtures.json`, `?f=` picks the fixture, `?theme=` light or dark |
| `vite.config.ts` | The UI bundle with `@forge/bridge` swapped for `bridge.ts`, on port 5199 |
| `capture.mjs` | Playwright, 2x, light and dark: `docs/img/ui/*.png`, and the verdict animation on MOC-23 frame by frame (every CSS animation paused and seeked) into `docs/img/ui/verdict-*.gif` |
| `svg.mjs` | Writes the animated SVGs in `docs/img/readme/`: the hero, B7, the measured numbers and the red team run. CSS keyframes only, with IBM Plex subset to ASCII in `fonts/` (SIL Open Font License, `fonts/OFL.txt`) |

```bash
(cd apps/forge && npx vite-node ../../docs/shots/fixtures.ts)
npx --prefix apps/forge vite --config docs/shots/vite.config.ts   # leave running
PLAYWRIGHT=/path/to/node_modules/playwright node docs/shots/capture.mjs   # needs ffmpeg
node docs/shots/svg.mjs
```

The numbers in `svg.mjs` are the engine's for the demo plant and the README's
measured lines; if those change, change them here too.
