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
| C3 Setpoint ordering | Varunika | Aeshvarya | waiting for the C3 basis |
| C4 Temporary-change clock | Aeshvarya | Varunika | not started (C4 is in the engine, vectors c4-001..006) |
| C5 Relief basis | Aeshvarya | Varunika | not started (C5 is in the engine, vectors c5-001..009) |
| C6 Trapped-liquid thermal expansion | Varunika | Aeshvarya | not started |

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
| `c2.py` | C2 verifier, written from the engineering basis without reading the TypeScript |
| `test_c2_vectors.py` | Every C2 vector must match the verifier |
| `test_c2_properties.py` | C2 physics and verdict properties on random inputs (Hypothesis) |
| `test_quantities.py` | Unit conversions and gauge offsets |
| `run_engine.mjs` | Runs the TypeScript engine's public `evaluate()` on a batch of cases (Node 22+) |
| `test_c2_differential.py` | 3,000 seeded random changes through both implementations; must agree. Skipped without Node |
| `test_c1_vectors.py` | Every C1 vector must match the verifier |
| `test_c1_properties.py` | C1 rules on random inputs (Hypothesis): units, labels, trimming, administrative fields, precedence |
| `test_c1_differential.py` | 3,000 seeded random changes through both; must agree where the basis decides, and disagree only on gaps G1 and G2 where it is silent. Skipped without Node |
