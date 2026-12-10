# Demo plant

An invented plant for the demo and the tests. Nothing here comes from a real
site.

| File | What |
|---|---|
| `build_plant.py` | Source of the plant. Edit this, then run `python3 demo-plant/build_plant.py`. |
| `plant.json` | Generated: 50 items in six areas (pumps, exchangers, vessels, relief valves, lines, transmitters). The Forge app bundles it. CI fails if it differs from the generator. |
| `changes.json` | 40 invented MOC requests on that plant, with a fixed clock. |
| `measure.ts` | Runs every request through the app's own path and writes [`docs/MEASURED.md`](../docs/MEASURED.md). `--check` fails if the page or the README sentence is stale. |

Area 100 (P-101, P-102, E-101, E-102, PSV-101) is the original slice. Six of
the seven changes seeded on install are pinned against it, the seventh
against L-101 (`apps/forge/test/demo.test.ts`), so neither changes.

The numbers are chosen to be plausible: every pump's present shutoff pressure
is below the design pressure of what it feeds, and the water properties are
IAPWS values at the stated temperature. Some values a real register often lacks
are left out on purpose (a PSV capacity, a high-high trip, whether a line can be
closed in, a liquid's expansion coefficient), so the engine meets missing data
as well as complete data.
