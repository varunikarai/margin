# Independent verification

Every engine check has an author and a verifier, two different people. The
verifier re-derives the formula from the basis and writes a separate
implementation here, in Python. Where the session that wrote a verifier had
read part of the author's TypeScript, its row below says so.

Both implementations run the shared vectors in `test-vectors/`, and a
seeded random differential test feeds them thousands of random inputs. A
verifier signs a check off only when both agree; until then its status below
says what is still open.

| Check | Author (TypeScript) | Verifier (Python) | Status |
|---|---|---|---|
| C1 Replacement in kind | Aeshvarya | Varunika | verifier written (2026-12-04): 7/7 shared vectors; differential agrees on 2,744/2,744 random changes the basis decides. **Open, for the C1 author:** G1, the basis names no list of administrative fields (the engine also treats `workOrder` and `notes` as administrative; the verifier only `supplier` and `purchaseOrder`, the basis's two examples); G2, a permanent change with one field missing its old value and another differing is NEEDS_MOC in the engine (allowed at approval) and NEEDS_DATA in the verifier (refused). A test pins these as the only disagreements. Written with Claude from the basis and vectors; that session had seen a 12-line grep of `c1-rik.ts` (`appliesTo`) on 2026-12-03 and did not open it while writing |
| C2 Pump shutoff pressure | Varunika | Aeshvarya | verifier done: every shared vector and the differential test agree (CI 2026-12-03: 42 Python tests passing, no expected-failure markers). A missing downstream design pressure gives NEEDS_DATA in both. C2-1.1.0 (2026-12-05): the vendor head cross-check is in `c2.py`; 11/11 shared vectors, the differential agrees on 3,000/3,000 (336 vendor heads beyond 25%), and 5 property tests on the rule (exactly 25% is consistent, an exceeded limit still blocks), each shown to fail on a verifier broken in that rule. Written with Claude from the basis; that session had read the engine diff of the cross-check while cherry-picking it. C2-1.1.1 (2026-12-07): a maximum suction pressure below absolute zero (under −1.01325 barg) is rejected, as in the engine since PR 77 (it used to lower p_max, and a BLOCK could become a PASS); written from the PR's diff, mirrored where p_max is computed (a pump with no density or shutoff head is still NEEDS_DATA); 5 property tests, and a differential on 600 random changes with the suction set below absolute zero and just above it (down to exactly 0 Pa), refused by both or computed by both, 600/600, with the 3,000/3,000 unchanged; each of 3 deliberate bugs in the rule caught. **Open:** E2 (any ESTIMATE input, not only H0) in `c2.py`; for the C2 author, the basis does not say what a vendor head with no reference head on record gives (the verifier: unconfirmed, NEEDS_DATA unless a limit is exceeded; the engine: NEEDS_DATA for the missing reference) |
| C3 Setpoint ordering | Varunika | Aeshvarya | verifier written (2026-12-05, C3-1.1.0): 13/13 shared vectors; differential agrees on 3,000/3,000 random setpoint changes on the demo plant (status, every broken pair and its wording, what a PASS notes; every one of the ten pairs broken somewhere, 269 changes with a value on the wrong item (273 values), 1,434 relief valve changes); 16 property tests on the basis rules (every pair not only neighbours, absent layers noted not failed, design pressure and a named PSV's set pressure required, a broken order blocks despite missing data, the 90% note never blocks, a value on the wrong item never passes, the worst protected item decides), each shown to fail on a deliberately broken verifier (11 mutations). **Open, for the C3 author:** G1, a change to a transmitter or pump that sets one of the five values (PT-201's alarm above V-201's trip) is "does not apply" in the engine, while the basis applies C3 by the values set. A test pins this as the only known disagreement. G2 (a proposed pressure below absolute zero, operating max -3 barg, accepted and able to PASS) was fixed in C3-1.2.0: the engine now rejects it, as the verifier does. Written with Claude from the basis and vectors; `c3-setpoints.ts` was opened only after all 13 vectors and the differential agreed |
| C4 Temporary-change clock | Aeshvarya | Varunika | verifier written (2026-12-05): 6/6 shared vectors; differential agrees on 3,000/3,000 random expiries and clocks (status, days left to the millisecond, the "N days" wording, the warning note), including the end-of-day and 7-day edges. **Found and fixed:** the engine accepted non-ISO dates through JavaScript's Date parser (`12/10/2026` was read as 10 December at the start of the day in the server's time zone, so a change meant to end on 12 October passed while 54 days overdue). Since PR 18 the engine rejects them and the test that pinned it passes. Written with Claude from the basis and vectors. **C4-1.1.0 (2026-12-05, review finding F4):** the output is now the whole-day count the wording gives (`daysOverdue` for a BLOCK, `daysLeft` for a PASS) in both, five vectors pin it, and the differential compares it plus the end and evaluation time the engine lists as inputs (to the millisecond, replacing the exact days-left comparison). 6/6 vectors, 3,000/3,000 agree. The engine and verifier changes were made in the same Claude session, so this change is not independently verified: **open until Aeshvarya (C4 author) and Varunika (verifier) both sign it off** |
| C5 Relief basis | Aeshvarya | Varunika | verifier written (2026-12-05): 9/9 shared vectors; differential agrees on 3,000/3,000 random pump changes and relief arrangements (every per-item rule reached, p_max from the independent C2 verifier); 12 property tests on the basis rules (a PASS means every item is protected by design or by a covering, large-enough relief valve; the worst item decides; more capacity or a listed scenario never makes it worse), each shown to fail on a deliberately broken verifier. Not yet covering the MAWP and 105% / 110% set-pressure rules in PR 12, which the engine does not apply either. Written with Claude from the basis and vectors; that session had read lines 155 to 215 of `c5-relief.ts` on 2026-12-04 for the panel gauge and did not open it while writing. C5-1.0.1 (2026-12-08): a negative pump flow at relieving pressure or a rated capacity of zero or less is `Rejected` where flow and capacity are compared (after the volumetric row), as the engine's `EngineInputError`; zero flow stays valid. Mirrored in the same Claude session as the engine change, so it is **not independently verified** until Varunika signs it off. 14/14 shared vectors (two carry `"rejected": true`); 5 property tests; a differential on 600 random arrangements that reach the comparison, with the flow (in the change or on the record) or a compared PSV's capacity set to −250, −1, −1e-6, 0, 1e-6, 1 m³/h or m³/s or a random value, 600/600 (339 refused by both), with the 3,000/3,000 unchanged; each of 4 deliberate bugs in the rule caught |
| C6 Trapped-liquid thermal expansion | Varunika | Aeshvarya | verifier written (2026-12-05): 10/10 shared vectors at C6-1.2.1, pressureRise and finalPressure to 1e-9; differential agrees on 3,000/3,000 random closed-in lines (every rule row, units, change overrides, relief spellings, design pressure on p_final, invalid β and κ); 23 property tests (52 cases) on the basis rules, each of 11 deliberate bugs caught by them. The basis's water data (β 3.03e-4 /K, κ 4.48e-10 /Pa at 30 °C; κ lowest near 46 °C) agree with IAPWS-95 to 0.2%, pinned against Kell (1975). **Open, for the C6 author:** G1, the engine also rejects β = 0 (the basis rejects only negative β); G3, a change that only adds a relief basis does not trigger C6; G4, the engine has no degF. A test pins these as the only disagreements. G2 (a changed `bulkModulus` ignored when the record has `compressibility`, so a stiffer liquid passed on the old κ) was fixed in C6-1.2.0, vector c6-010. C6-1.2.1 (2026-12-07): a blocked-in or design pressure below absolute zero, or a blocked-in or maximum temperature at or below 0 K, is rejected, as in the engine since PR 77 (a maximum temperature typed as −300 °C used to read as a cooling and pass); written from the PR's diff, once the section can be closed in and before the relief and missing-data rows; 25 more property cases, and a differential on 800 random lines with one input set under absolute zero or to a plant value (in the change or on the line, any unit), 800/800 (the design pressure only on the line: set by the change, C3 refuses it first), with the 3,000/3,000 unchanged; each of 8 deliberate bugs in the rule caught. Written with Claude from the basis and vectors, without opening `c6-thermal.ts` until the verifier agreed with them (the 1.2.1 rule excepted, as above) |

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r verification/requirements.txt
pytest -q verification
```

CI runs the same command on Python 3.12. The differential tests call the
TypeScript engine through Node and are skipped without it; run `npm ci` at the
repository root first so they run. On main a49b34c (2026-12-07) this printed
`212 passed`; with the C2-1.1.1 and C6-1.2.1 tests, `252 passed`.

## Layout

| File | What it is |
|---|---|
| `quantities.py` | The verifiers' own unit system (pint). Pressures in absolute Pa; gauge units offset by 101 325 Pa |
| `vectors.py` | Loads the shared vectors in `test-vectors/` |
| `test_vector_files.py` | Every vector file is well formed (check, formula version, tolerance, unique ids, a known status) before any verifier runs on it |
| `conftest.py` | Puts this folder on the import path for the tests |
| `c1.py` | C1 verifier, written from the engineering basis and vectors without reading the TypeScript check |
| `c4.py` | C4 verifier, written from the engineering basis and vectors without reading the TypeScript check |
| `c5.py` | C5 verifier, written from the engineering basis and vectors; takes p_max from `c2.py` |
| `c2.py` | C2 verifier, written from the engineering basis without reading the TypeScript |
| `test_c2_vectors.py` | Every C2 vector must match the verifier |
| `test_c2_properties.py` | C2 physics and verdict properties on random inputs (Hypothesis), the vendor head cross-check, a suction pressure below absolute zero |
| `test_quantities.py` | Unit conversions and gauge offsets |
| `run_engine.mjs` | Runs the TypeScript engine's public `evaluate()` on a batch of cases (Node 22+) |
| `test_c2_differential.py` | 3,000 seeded random changes through both implementations; must agree. Another 600 with the suction pressure below absolute zero and just above it: both refuse, or both compute. Skipped without Node |
| `test_c1_vectors.py` | Every C1 vector must match the verifier |
| `test_c1_properties.py` | C1 rules on random inputs (Hypothesis): units, labels, trimming, administrative fields, precedence |
| `test_c1_differential.py` | 3,000 seeded random changes through both; must agree where the basis decides, and disagree only on gaps G1 and G2 where it is silent. Skipped without Node |
| `test_c4_vectors.py` | Every C4 vector must match the verifier, wording and warning note included |
| `test_c4_properties.py` | C4 rules on random times (Hypothesis): end of day, overdue edge, rounding, offsets, no clock |
| `test_c4_differential.py` | 3,000 seeded random expiries and clocks through both; must agree. Skipped without Node |
| `test_c5_vectors.py` | Every C5 vector must match the verifier |
| `test_c5_properties.py` | C5 rules on random relief arrangements (Hypothesis): what a PASS implies, protection by design, no device, set pressure, capacity, scenario wording, worst item decides |
| `test_c5_differential.py` | 3,000 seeded random pump changes and relief arrangements through both; must agree. Skipped without Node |
| `c3.py` | C3 verifier, written from the engineering basis and vectors without reading the TypeScript check |
| `test_c3_vectors.py` | Every C3 vector must match the verifier, broken-pair wording and note counts included |
| `test_c3_properties.py` | C3 rules on random setpoint arrangements (Hypothesis): every pair, absent layers, required values, the 90% note, the wrong item, the worst item decides, units, the 1e-9 equality |
| `test_c3_differential.py` | 3,000 seeded random setpoint changes on the demo plant through both; must agree, and disagree only on gap G1 (G2 was fixed in C3-1.2.0). Skipped without Node |
| `c6.py` | C6 verifier, written from the engineering basis and vectors without reading the TypeScript check |
| `test_c6_vectors.py` | Every C6 vector must match the verifier, outputs included |
| `test_c6_properties.py` | C6 rules on random lines (Hypothesis): rule order, the 1e-9 design comparison, monotonic in warming, rejected β and κ, a pressure or temperature below absolute zero, units, where it applies; the basis's water data against Kell (1975) |
| `test_c6_differential.py` | 3,000 seeded random closed-in lines through both; must agree, and disagree only on gaps G1 to G4. Another 800 with one input under absolute zero or at a plant value: both refuse, or both compute. Skipped without Node |
| `run_engine_full.mjs` | Like `run_engine.mjs`, but also returns the arithmetic and notes, for the C3, C4, C5 and C6 differentials |
