# Test vectors

Shared, language-neutral cases. Each file holds the vectors for one check:
the plant, the change, the engine config and the expected result.

Every implementation (the TypeScript engine in `packages/engine` and the
independent verifiers in `verification/`) must reproduce every vector within
the file's tolerance. A vector is added by the check's author and confirmed by
its verifier before it is merged.

| File | Check | Vectors |
|---|---|---|
| `c1-rik.json` | C1 replacement in kind | 7 |
| `c2-shutoff.json` | C2 pump shutoff pressure | 11 |
| `c4-clock.json` | C4 temporary-change clock | 13 |
| `c5-relief.json` | C5 relief basis | 9 |
