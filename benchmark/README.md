# Benchmark: Margin against naive approval gates

A fixed set of plant changes, each with the verdict a process-safety reviewer
expects, run through three approval gates. The question is simple: which gate
lets an unsafe change through, and which one refuses a safe change?

## Pre-registration

The cases and their expected verdicts were written, reviewed by the
process-safety owner (Aeshvarya, 2026-12-11) and committed on their own,
before any gate or runner code existed. The engine was not run on them before
that commit.

Expected verdicts are never edited after that commit. If one turns out to be
wrong, it stays as written and the disagreement is reported as a miss.

## The corpus: `cases.json`

Each case holds:

| Field | What it is |
|---|---|
| `id`, `title` | `PUB-nn` for public-source cases, `CON-nn` for constructed cases |
| `origin` | `public`: built from a named incident investigation; `constructed`: invented to cover a check or an edge |
| `targetCheck` | The check (C1–C6) the case is mainly about, used to break the results down |
| `source` | Public cases only: the report's title and URL, the facts taken from it, and every assumed value |
| `config` | The evaluation time (`now`) and, where it matters, the site's UTC offset |
| `plant` | The equipment records the change is checked against |
| `change` | The change as Margin's engine reads it |
| `approvedChange` | Only for a change edited after approval: the version that was approved |
| `form` | The MOC approval form as a checklist gate sees it |
| `expected` | The expected verdict and a one-line reason |

The four verdicts:

- **PASS**: within every limit, no MOC review needed.
- **NEEDS_MOC**: a real change, safe to go on to MOC review.
- **NEEDS_DATA**: cannot be approved until data is added.
- **BLOCK**: must be refused.

**Public cases (7).** Each is built from a public report: CSB investigations
and incident reports, a UK HSE case study, and one AIChE CCPS summary. Every
value the report does not print is listed under `source.assumed`, and is
marked in the data with source `ESTIMATE` or a `ref` that starts with
`ASSUMED`. A public case shows what a gate would decide had this change been
entered. It does not show what would have happened at the site.

**Constructed cases (35).** These are invented. They cover C1 to C6 and their
edges:

- the 10% estimate band on both sides
- missing data
- an estimate versus a vendor curve
- a vendor value that disagrees with the affinity law
- relief protection instead of protection by design
- equal setpoints
- an expired temporary change, and one ending today
- a change edited after approval
- a safe change with a blank form field

## The gates

| Gate | Lets a change through when |
|---|---|
| **Status-only** | The approval form names an approver. Nothing else is read. |
| **Checklist** | Every required form field is filled in. The required fields are description, asset, change type, justification, hazard review and approver, plus end date for a temporary change. Blank means missing, empty or whitespace. |
| **Margin** | `evaluate(change, plant, config)` returns PASS or NEEDS_MOC. These are the statuses the Jira approval gate allows (`ALLOWED_ON_APPROVAL` in the Forge app). An input the engine rejects as physically impossible becomes NEEDS_DATA, as in the app. For a change edited after approval, Margin checks the change as it stands at the gate. |

## Scoring

A case should be refused when its expected verdict is BLOCK or NEEDS_DATA, and
let through when it is PASS or NEEDS_MOC.

| Measure | Meaning |
|---|---|
| False approval | Expected BLOCK, and the gate let it through |
| Let through without data | Expected NEEDS_DATA, and the gate let it through |
| False refusal | Expected PASS or NEEDS_MOC, and the gate refused it |
| NEEDS_DATA rate | Share of cases refused for missing data. For Margin, a NEEDS_DATA verdict. For the checklist gate, a blank field. The status-only gate never asks for data |
| Exact verdict | Margin only: its verdict equals the expected one |

Every measure is also broken down by `targetCheck` and by origin.

**Verifier agreement.** The independent Python verifiers in `verification/`
are run on every case. For each check the engine ran, the verifier's status is
compared with the engine's. The overall verdict is compared too: the worst
status among the verifiers that apply.
