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
| C2 Pump shutoff pressure | Varunika | Aeshvarya | engine done, verifier not started |
| C3 Setpoint ordering | Varunika | Aeshvarya | not started |
| C4 Temporary-change clock | Aeshvarya | Varunika | not started |
| C5 Relief basis | Aeshvarya | Varunika | not started |
| C6 Trapped-liquid thermal expansion | Varunika | Aeshvarya | not started |

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r verification/requirements.txt
pytest verification
```
