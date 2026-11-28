# Test vectors

Shared, language-neutral cases. Each file holds the vectors for one check:
the plant, the change, the engine config and the expected result.

Every implementation (the TypeScript engine in `packages/engine` and the
independent verifiers in `verification/`) must reproduce every vector within
the file's tolerance. A vector is added by the check's author and confirmed by
its verifier before it is merged.

| File | Check | Vectors |
|---|---|---|
| `c2-shutoff.json` | C2 pump shutoff pressure | 6 |
