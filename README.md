# Margin

**The engineering check every plant change has to pass before Jira lets it through.**

Ravi logs a bigger impeller on pump P-101 as like-for-like. Margin does the
arithmetic: at shutoff the pump can now reach **10.8 barg**, above the
**10.0 barg** design pressure of exchanger E-101, a case its relief study
never covered. Jira refuses the change. The same swap on P-102, whose
exchanger is rated 16 barg, goes through.

> Built for Atlassian Codegeist 2026, Specialized Industries.
> **Status: in development.** The engine and its first check run today; the
> Forge app is being built.

## What works today
- **Engine core:** typed physical units (adding a pressure to a length is an
  error), pure `evaluate(change, plant)`.
- **C2, pump shutoff pressure:** worst-case shutoff discharge pressure against
  every downstream design pressure, vendor curve first, affinity-law estimate
  flagged when the curve is missing, every arithmetic step recorded.
- **Shared test vectors** and property tests: 27 tests passing.

```bash
npm ci
npm test
```

## The checks
| | Check | Question it answers |
|---|---|---|
| C1 | Replacement in kind | Is this really like-for-like, or does it need change management? |
| C2 | Pump shutoff pressure | Can the pump now push downstream equipment past its design pressure? |
| C3 | Setpoint ordering | Do operating, alarm, trip, relief set and design pressure still sit in the right order? |
| C4 | Temporary-change clock | Has a temporary change outlived its expiry? |
| C5 | Relief basis | Does the change create an overpressure case the relief study never covered? |
| C6 | Trapped-liquid thermal expansion | Can heated, blocked-in liquid overpressure a line? |

The physics behind each check, with derivations, assumptions and limits:
[docs/ENGINEERING-BASIS.md](docs/ENGINEERING-BASIS.md).

## Verified twice
Every check has an author and an independent verifier. The verifier re-derives
the formula and writes a separate implementation in Python. Both run the same
vectors in [`test-vectors/`](test-vectors/), and a check is merged only when
they agree. See [verification/](verification/).

## Repository
| Path | What |
|---|---|
| [`packages/engine`](packages/engine) | Engine: contracts, units, checks |
| [`apps/forge`](apps/forge) | Atlassian Forge app |
| [`verification`](verification) | Independent Python verifiers |
| [`test-vectors`](test-vectors) | Shared test vectors |
| [`demo-plant`](demo-plant) | Demo plant seed data |
| [`docs`](docs) | Engineering basis, architecture |

## Team
Aeshvarya Awasthi (Chemical Engineering) and Varunika Rai (Engineering
Physics), IIT Jodhpur.
