# Independent verification

Every engine check has an author and a verifier, and they are never the same
person. The verifier re-derives the formula on paper and writes a separate
implementation here, in Python, without reading the author's TypeScript.

Both implementations run the shared vectors in `test-vectors/`, and a
property-based differential test feeds them thousands of random inputs. A
check is merged only when both agree.

| Check | Author (TypeScript) | Verifier (Python) | Status |
|---|---|---|---|
| C1 Replacement in kind | Aeshvarya | Varunika | not started |
| C2 Pump shutoff pressure | Varunika | Aeshvarya | verifier done: 6/6 shared vectors; differential test agrees on 2,855/2,855 random changes with complete data. Engine fixed 2026-11-30: a missing downstream design pressure now gives NEEDS_DATA, never PASS (vectors c2-007, c2-008). **Open:** when the only downstream limit is missing, the estimate flag still differs (49 cases); the convention is to be agreed |
| C3 Setpoint ordering | Varunika | Aeshvarya | waiting for the C3 basis |
| C4 Temporary-change clock | Aeshvarya | Varunika | not started |
| C5 Relief basis | Aeshvarya | Varunika | not started |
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
| `c2.py` | C2 verifier, written from the engineering basis without reading the TypeScript |
| `test_c2_vectors.py` | Every C2 vector must match the verifier |
| `test_c2_properties.py` | C2 physics and verdict properties on random inputs (Hypothesis) |
| `test_quantities.py` | Unit conversions and gauge offsets |
| `run_engine.mjs` | Runs the TypeScript engine's public `evaluate()` on a batch of cases (Node 22+) |
| `test_c2_differential.py` | 3,000 seeded random changes through both implementations; must agree. Skipped without Node |
