# Test vectors

Shared, language-neutral cases. Each file holds the vectors for one check:
the plant, the change, the engine config and the expected result.

Every implementation (the TypeScript engine in `packages/engine` and the
independent verifiers in `verification/`) must reproduce every vector within
the file's tolerance. A vector is added by the check's author and confirmed by
its verifier before it is merged.

| File | Check | Vectors |
|---|---|---|
| `c1-rik.json` | C1 replacement in kind | 13 |
| `c2-shutoff.json` | C2 pump shutoff pressure | 14 |
| `c3-setpoints.json` | C3 setpoint ordering | 14 |
| `c4-clock.json` | C4 temporary-change clock | 13 |
| `c5-relief.json` | C5 relief basis | 15 |
| `c6-thermal.json` | C6 trapped-liquid thermal expansion | 12 |
| `input-guard.json` | Input guard: a value ten times off the record (lists the fields refused) | 10 |
| `b7-joint.json` | B7 compounding: joint evaluation of the open changes on one pressure path (also carries `openChanges`) | 13 |

A vector whose input the check refuses outright (a negative flow, say)
carries `"rejected": true` with `"status": "NEEDS_DATA"`: the check throws
(the engine's `EngineInputError`, the verifier's `Rejected`), and the whole
verdict shows NEEDS_DATA on that input. Messages are not compared.

Count them again (the table is updated by hand when a vector is added):

```bash
for f in test-vectors/*.json; do node -e "console.log('$f', require('./$f').vectors.length)"; done
```

Both sides run every file: `npx vitest run` in `packages/engine` (the
`*-vectors.test.ts` files) and `pytest -q verification` (the
`test_c*_vectors.py` files, after `test_vector_files.py` checks the shape of
every file).
