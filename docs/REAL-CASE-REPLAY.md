# Real-case replay: published incidents through C1 to C6

The demo plant and `docs/MEASURED.md` use invented equipment. This page runs
the checks on changes that really happened, using only what the public
investigation reports print.

- Fixture: [`replay/real-cases.json`](../replay/real-cases.json) (every input, with its source and page)
- Engine test: [`packages/engine/test/real-case-replay.test.ts`](../packages/engine/test/real-case-replay.test.ts)
- Verifier test: [`verification/test_real_case_replay.py`](../verification/test_real_case_replay.py)

Labels: **MEASURED** = produced by running the engine or verifier on the
fixture (2026-12-10, `main` 60ac48a plus this change: C1-1.1.0, C2-1.1.1, C3-1.2.0, C4-1.2.0, C5-1.0.1, C6-1.2.1). **CALCULATED** =
arithmetic on published numbers, shown in full. **PUBLISHED** = printed in
the report cited.

## Method

1. **Pick cases** where the investigator names a change, or how it was
   managed, as a cause: CSB, HSE or OSHA reports and the Flixborough Court of
   Inquiry.
2. **Read the primary report** and list each value a check needs, with its
   page or paragraph. Page numbers are the printed ones (for both CSB reports
   here they equal the PDF page; for OSHA 3918 printed = PDF − 2).
3. **Enter only what is printed.** Nothing assumed, typical or looked up
   elsewhere. A missing input stays missing and the check says NEEDS_DATA.
   That is a result, and it is counted.
4. **Bounds.** Where the report gives a bound ("at least 124 psig", "34 inches
   outside diameter"), the bound is entered, and a test runs the other values
   the report allows to show the verdict does not change.
5. **Conversions** the engine needs (°F to °C, local time to UTC) are exact and shown.
6. **Run** each case through `evaluate()` and through the independent Python
   verifiers. Both must give the verdicts the fixture records.
7. **No engine change.** Where a case shows something a check does not do,
   it is written down as a finding with a marker test, not fixed here.

## Results (MEASURED)

| Case | Change replayed | Check | Verdict | Why | Source |
|---|---|---|---|---|---|
| R1 Williams Olefins, Geismar (2013) | 2001: block valves added on reboiler EA-425B's shell-side piping | C1 | NEEDS_MOC | `canBeBlockedIn` false → true: not a replacement in kind | CSB 2016 p.9, p.10 (Fig. 4), p.14 |
| | | C6 | **NEEDS_DATA** | The section can now be closed in with liquid in it. Pressure (124 psig), temperatures (77 → 187 °F) and limit (MAWP 300 psig) are published; the liquid's β and κ are not | CSB 2016 p.14 fn 22, p.41, App. B p.67, p.69 |
| | | overall | **NEEDS_DATA** | The approval gate refuses NEEDS_DATA: the change could not be approved until β and κ, or thermal relief, were recorded | |
| R2 BP Texas City (2005) | 1997: F-20 blowdown drum and stack replaced, recorded as "replacement-in-kind" | C1 | **NEEDS_MOC** | Stack inside diameter 36 in → below 34 in: the specification differs, whatever the label says | CSB 2007 p.253, p.332 |
| R3 BP Texas City (2005) | 2004-09-27: temporary trailer sited between ISOM and NDU, removal end of April 2005 | C4 | **PASS** (a miss) | 37 days left at 1:20 p.m. on 2005-03-23 (38 if the site's Central time offset is set; PASS at every hour either way). The failure (occupied before approval, siting analysis not done, nine trailers with no MOC) is outside C1 to C6 | CSB 2007 p.17, p.126 to 127 |
| R4 Flixborough (1974) | Reactor No. 5 removed; Reactors 4 and 6 joined by a 20 inch dog-leg pipe between 28 inch stubs | C1 | **NEEDS_MOC** | Connection diameter 28 in → at most 20 in: not a replacement in kind | Court of Inquiry 1975 paras 41, 61, 62 |

**Counts (MEASURED):**
- Published changes run through the engine: **4**.
  - Overall verdicts: NEEDS_DATA 1 (R1), NEEDS_MOC 2 (R2, R4), PASS 1 (R3).
  - Check results: 5 (C1 × 3 NEEDS_MOC, C6 × 1 NEEDS_DATA, C4 × 1 PASS).
- Design changes flagged as not a replacement in kind: **3 of 3** (R1, R2, R4). In R2 the refinery had recorded it as a replacement in kind.
- Changes the approval gate would refuse: **1 of 4** (R1, NEEDS_DATA).
- Misses: **1 of 4** (R3, the temporary trailer: C4 passes it).
- Python verifiers agree: **4 of 4** cases, **5 of 5** check verdicts.
- Published findings screened but not runnable, for lack of any plant value: **6**, all NEEDS_DATA (below). One more case excluded as not a change.

**Read C1's 3 of 3 for what it is.** C1 returns NEEDS_MOC for any recorded
change to a design value, so a real change entered from the record will
always get it. What it shows is narrower: the label is never an input, so a
change recorded as "replacement in kind" (R2) is still sent to review. It does
not show that Margin would have found the hazard each review missed.

## NEEDS_DATA, and why

| Item | Check | Missing input | Why it is missing |
|---|---|---|---|
| R1 Williams | C6 | β (thermal expansion coefficient) at 187 °F | The CSB prints the liquid's density at 77 °F and 187 °F (30.89 and 20.22 lbm/ft³, App. B p.69), not β. A β from those two densities is an average along the saturation curve, not β at 187 °F, so it is not entered |
| R1 Williams | C6 | κ (compressibility) or bulk modulus | Not printed. The CSB's own calculation (App. B p.71) uses one but does not give it |
| S1 OSHA 3918 p.25 | C3 | Any alarm, trip, relief or design value | OSHA lists "changes to an alarm set point" with no MOC as a kind of citation, not a plant. A setpoint changed on a transmitter is NEEDS_DATA since C3-1.3.0: C3 asks for it on the item it protects |
| S2 OSHA 3918 p.25 | C1 | Old and new material | Kind of citation only |
| S3 OSHA 3918 p.25, p.27 | C4 | A change and its end date | Kind of finding only. C4's rule matches it (no end date → NEEDS_DATA, past it → BLOCK), but that is the rule, not a case |
| S4 OSHA 3918 p.4, p.8 | C3, C5 | Set pressure, design pressure, relief basis | Findings about missing information, not about a change; C5 runs only after a pump change |
| S5 CSB 2001-04-SB, Equilon Anacortes (1998) | none | Any design value | An operating deviation; nothing for a check to read |
| S6 CSB 2001-04-SB, CONDEA Vista Baltimore (1998) | none | Any design value | Nothing for a check to read |
| X1 CSB Goodyear Houston (2008) | (C6 physics) | excluded | A maintenance isolation left closed, not a change or MOC failure |

## R1 in numbers (CALCULATED)

With R1's published values, C6 turns on the one unknown ratio β/κ:

- ΔT = (187 − 77) °F × 5/9 = 61.111 K
- C6 returns BLOCK when (β/κ) · 61.111 K ≥ 300 psig − 124 psig = 176 psi
- so BLOCK when **β/κ ≥ 176 psi / 61.111 K = 0.19857 bar/K**, and PASS below it.

Both test files run the boundary at 0.99× and 1.01× (PASS, then BLOCK). The
ratio is a sweep, not a property of the Williams liquid, which no public
source gives. For comparison only, the CSB's own calculation, which adds the
wall's elasticity to the same physics, reached about 5,000 psig (App. B
p.71). C6's rigid-wall form leaves that term out and so gives a rise at least
as high for the same inputs.

## Findings for the check authors

Each has a marker test (`it.fails`) that fails today. It keeps CI green and
turns red the day the behaviour changes, so the marker can be flipped.

- **F1. C6 did not run on an exchanger (closed by C6-1.3.0, 2026-12-11).**
  C6 used to read its inputs on a `line` only. The Williams reboiler is an
  exchanger, and the incident the basis cites for C6. Entered as its real
  kind with the same data, C6 did not run, and the verdict was C1's
  NEEDS_MOC alone, which the approval gate lets through. C6-1.3.0 covers a
  liquid-full exchanger shell, in the engine and the Python verifier, and the
  exchanger entry now gives the same C6 verdict and numbers as the `line`
  entry. The replay still enters the closed-in shell and piping as one
  `line`, as the CSB treats it as one volume (App. B p.69).
- **F2. C1's label note misses the hyphenated spelling.** C1 notes a
  requester's label it ignored when the summary says "in kind" with a space.
  The CSB's spelling, "replacement-in-kind", is not noted. The verdict is
  unaffected; only the note is missing.

## What this does not show

- **Before the work, not after.** The replay assumes each change was entered
  before it was made. At Williams the MOC was started after the valves were in
  service (CSB p.24, fn 36); a gate on approval cannot help a change that
  skips it.
- **Post-incident values.** R1's pressure and temperatures come from the
  CSB's analysis after the incident, not from the 2001 MOC file.
- **One modelling choice.** R1's section is entered as a `line` (F1); as an
  exchanger it gives the same C6 result since C6-1.3.0.
- **Four cases.** A small set, chosen because the reports print usable
  numbers. It is not a rate and does not say how often Margin would catch a
  real change failure.
- **No C2, C3 or C5 case.** No public report found prints a pump change that
  raised shutoff pressure above a downstream design pressure, or a setpoint
  change with all the values C3 needs.

## Sources

| Key | Report | URL |
|---|---|---|
| CSB 2016 | US CSB, *Williams Geismar Olefins Plant Reboiler Rupture and Fire*, Case Study 2013-03-I-LA (Oct 2016) | https://www.csb.gov/assets/1/6/Williams_Case_Study_2016-10-19.pdf |
| CSB 2007 | US CSB, *Refinery Explosion and Fire, BP Texas City*, Report 2005-04-I-TX (Mar 2007) | https://www.csb.gov/assets/1/20/csbfinalreportbp.pdf |
| Court of Inquiry 1975 | *The Flixborough Disaster: Report of the Court of Inquiry*, HMSO (1975) | https://www.icheme.org/media/17752/the-flixborough-disaster-report-of-the-court-of-inquiry.pdf |
| OSHA 3918 | OSHA 3918-08, *PSM for Petroleum Refineries: Lessons Learned from the Refinery NEP* (2017) | https://www.osha.gov/sites/default/files/publications/OSHA3918.pdf |
| CSB 2001-04-SB | US CSB, Safety Bulletin, *Management of Change* (Aug 2001) | https://www.csb.gov/assets/1/20/moc082801.pdf |
| CSB Goodyear | US CSB, Case Study, *Goodyear Heat Exchanger Rupture* (2008 incident) | https://www.csb.gov/assets/1/20/Case_Study.pdf |

All six read on 2026-12-10 from the PDF text.
