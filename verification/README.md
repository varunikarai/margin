# Independent verification

Every engine check has an author and a verifier, and they are never the same
person. The verifier re-derives the formula on paper and writes a separate
implementation here, in Python, without reading the author's TypeScript.

Both implementations run the shared vectors in `test-vectors/`, and a
property-based differential test feeds them thousands of random inputs. A
verifier signs a check off only when both agree; until then its status below
says what is still open.

| Check | Author (TypeScript) | Verifier (Python) | Status |
|---|---|---|---|
| C1 Replacement in kind | Aeshvarya | Varunika | verifier written (2026-12-04): 7/7 shared vectors; differential agrees on 2,744/2,744 random changes the basis decides. **Open, for the C1 author:** G1, the basis names no list of administrative fields (the engine also treats `workOrder` and `notes` as administrative; the verifier only `supplier` and `purchaseOrder`, the basis's two examples); G2, a permanent change with one field missing its old value and another differing is NEEDS_MOC in the engine (allowed at approval) and NEEDS_DATA in the verifier (refused). A test pins these as the only disagreements. Written with Claude from the basis and vectors; that session had seen a 12-line grep of `c1-rik.ts` (`appliesTo`) on 2026-12-03 and did not open it while writing |
| C2 Pump shutoff pressure | Varunika | Aeshvarya | verifier done: every shared vector and the differential test agree (CI 2026-12-03: 42 Python tests passing, no expected-failure markers). A missing downstream design pressure gives NEEDS_DATA in both. **Open:** E2 (any ESTIMATE input, not only H0) in `c2.py` |
| C3 Setpoint ordering | Varunika | Aeshvarya | verifier written (2026-12-05, C3-1.1.0): 13/13 shared vectors; differential agrees on 3,000/3,000 random setpoint changes on the demo plant (status, every broken pair and its wording, what a PASS notes; every one of the ten pairs broken somewhere, 269 values on the wrong item, 1,434 relief valve changes); 16 property tests on the basis rules (every pair not only neighbours, absent layers noted not failed, design pressure and a named PSV's set pressure required, a broken order blocks despite missing data, the 90% note never blocks, a value on the wrong item never passes, the worst protected item decides), each shown to fail on a deliberately broken verifier (11 mutations). **Open, for the C3 author:** G1, a change to a transmitter or pump that sets one of the five values (PT-201's alarm above V-201's trip) is "does not apply" in the engine, while the basis applies C3 by the values set; G2, a proposed pressure below absolute zero (operating max -3 barg) is accepted and can PASS. A test pins these as the only known disagreements. Written with Claude from the basis and vectors; `c3-setpoints.ts` was opened only after all 13 vectors and the differential agreed |
| C4 Temporary-change clock | Aeshvarya | Varunika | verifier written (2026-12-05): 6/6 shared vectors; differential agrees on 3,000/3,000 random expiries and clocks (status, days left to the millisecond, the "N days" wording, the warning note), including the end-of-day and 7-day edges. **Found and fixed:** the engine accepted non-ISO dates through JavaScript's Date parser (`12/10/2026` was read as 10 December at the start of the day in the server's time zone, so a change meant to end on 12 October passed while 54 days overdue). Since PR 18 the engine rejects them and the test that pinned it passes. Written with Claude from the basis and vectors |
| C5 Relief basis | Aeshvarya | Varunika | verifier written (2026-12-05): 9/9 shared vectors; differential agrees on 3,000/3,000 random pump changes and relief arrangements (every per-item rule reached, p_max from the independent C2 verifier); 12 property tests on the basis rules (a PASS means every item is protected by design or by a covering, large-enough relief valve; the worst item decides; more capacity or a listed scenario never makes it worse), each shown to fail on a deliberately broken verifier. Not yet covering the MAWP and 105% / 110% set-pressure rules in PR 12, which the engine does not apply either. Written with Claude from the basis and vectors; that session had read lines 155 to 215 of `c5-relief.ts` on 2026-12-04 for the panel gauge and did not open it while writing |
| C6 Trapped-liquid thermal expansion | Varunika | Aeshvarya | basis and engine written (C6-1.0.0, 2026-12-05); C6-1.1.0 (2026-12-05): with no warming it now compares p_final = p_blocked against design instead of passing at once (a line closed in at 3 barg with its design pressure derated to 2 barg was a PASS). 9 shared vectors; verifier not started |

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r verification/requirements.txt
pytest verification
```

## Layout

| File | What it is |
|---|---|
| `quantities.py` | The verifiers' own unit system (pint). Pressures in absolute Pa; gauge units offset by 101 325 Pa |
| `vectors.py` | Loads the shared vectors in `test-vectors/` |
| `c1.py` | C1 verifier, written from the engineering basis and vectors without reading the TypeScript check |
| `c4.py` | C4 verifier, written from the engineering basis and vectors without reading the TypeScript check |
| `c5.py` | C5 verifier, written from the engineering basis and vectors; takes p_max from `c2.py` |
| `c2.py` | C2 verifier, written from the engineering basis without reading the TypeScript |
| `test_c2_vectors.py` | Every C2 vector must match the verifier |
| `test_c2_properties.py` | C2 physics and verdict properties on random inputs (Hypothesis) |
| `test_quantities.py` | Unit conversions and gauge offsets |
| `run_engine.mjs` | Runs the TypeScript engine's public `evaluate()` on a batch of cases (Node 22+) |
| `test_c2_differential.py` | 3,000 seeded random changes through both implementations; must agree. Skipped without Node |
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
| `test_c3_differential.py` | 3,000 seeded random setpoint changes on the demo plant through both; must agree, and disagree only on gaps G1 and G2. Skipped without Node |
| `run_engine_full.mjs` | Like `run_engine.mjs`, but also returns the arithmetic and notes, for the C3, C4 and C5 differentials |
