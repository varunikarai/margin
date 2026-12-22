# Engineering basis

Every check in the engine is written here first: the physics, every
assumption, every limit, and its source. Code follows this document, never
the other way round. Each section needs both authors' sign-off; the table says
what is written, and [verification](../verification/README.md) which rules are
still waiting for one.

Units: SI internally. Pressures are stored absolute; gauge values use the
standard atmosphere, 101 325 Pa. Display units are bar(g), m, mm, kg/m³.

| Check | Status | Author | Verifier |
|---|---|---|---|
| [C1 Replacement in kind](#c1) | written, engine done (C1-1.1.0), vectors c1-001..013; verifier written, open G1 and G2 for the author ([verification](../verification/README.md)) | Aeshvarya | Varunika |
| [C2 Pump shutoff pressure](#c2) | written, engine done (C2-1.4.1), vectors c2-001..016; verifier done and agrees; the relief rule (C2-1.3.2, C2-1.4.1) and the C2-1.4.0 review band await both sign-offs ([verification](../verification/README.md)) | Varunika | Aeshvarya |
| [C3 Setpoint ordering](#c3) | written, engine done (C3-1.3.0), vectors c3-001..014; verifier written and agrees ([verification](../verification/README.md)) | Varunika | Aeshvarya |
| [C4 Temporary-change clock](#c4) | written, engine done (C4-1.2.0 on top of C4-1.1.0), vectors c4-001..013; verifier written and agrees ([verification](../verification/README.md)); C4-1.2.0 time zone rules await Varunika's sign-off | Aeshvarya | Varunika |
| [C5 Relief basis](#c5) | written, engine done (C5-1.2.1) except the MAWP, 105% and 110% set-pressure rule, vectors c5-001..018; verifier written and agrees on what the engine does ([verification](../verification/README.md)); the sign-off on C5-1.2.0 and C5-1.2.1 is open | Aeshvarya | Varunika |
| [C6 Trapped-liquid thermal expansion](#c6) | written, engine done (C6-1.3.0), vectors c6-001..012; verifier written and agrees ([verification](../verification/README.md)) | Varunika | Aeshvarya |
| [Input guard](#input-guard) (values ten times off the record, on every change) | written (M-1.0.0, 2026-12-12), engine done, vectors m-001..012; verifier written and agrees; not signed off | Varunika | Aeshvarya |
| [B7 Compounding](#b7) (a wrapper over C2, C3, C5, C6) | written (J-1.3.0, 2026-12-12), engine done, vectors j-001..013; mirror written and agrees; runs on Approve; not signed off | Varunika | Aeshvarya |

<a id="coverage"></a>
### What the checks cover, and what they do not
Margin checks the engineering of a change against the limits on record. It is
not a site's MOC procedure. Against the rule and the findings this document
cites, as the engine stands (**full** means every case the item names is
checked; **partial** says what is left out):

| Requirement or finding | What Margin does | Coverage |
|---|---|---|
| 1910.119(l)(2)(i), (ii): the technical basis of a change and its impact on safety and health | C1 to C6 check the limits each one names, on the equipment in the register | Partial: six checks, not a hazard review |
| 1910.119(l)(2)(iv): the time period for the change | C4: a temporary change with no end date is NEEDS_DATA, past it BLOCK; *Close* refuses it until a decision is recorded | Full, for temporary changes |
| 1910.119(l)(2)(v): authorization | *Approve* refuses BLOCK and NEEDS_DATA; *Close* refuses a change its approval no longer covers | Partial: who may approve is Jira's permissions, not Margin |
| 1910.119(l)(2)(iii), (l)(3) to (l)(5): operating procedures, informing and training, updating process safety information | nothing | Not covered |
| 1910.119(i): pre-startup safety review | a workflow status, *Implemented (PSSR)* | A status only: no PSSR checks |
| OSHA 3918 p.25: alarm set points changed with no MOC | C1 sends a changed setpoint to MOC review (NEEDS_MOC, or NEEDS_DATA when the old value is not on record); C3 checks the order on vessels, exchangers, lines and relief valves, and refuses a setpoint written on a transmitter or a pump (NEEDS_DATA) until it is proposed on the item it protects | Partial: the plant model does not say which item a transmitter measures, so C3 asks instead of checking it there |
| OSHA 3918 p.25, p.27: temporary changes past their time limit | C4 | Full |
| OSHA 3918 p.4, p.8: missing relief devices, no relief basis on record | C5, for the blocked outlet of a pump being changed | Partial: a pump's blocked outlet only; no other relief scenario is checked |
| OSHA 3918 p.4: undersized relief valves | C5 compares the pump's flow at relieving pressure with the valve's rated capacity | Partial: a pump's blocked outlet only, and C5 sizes nothing |
| OSHA 3918 p.4: incorrect relief valve set points | C3: a set pressure above the trip and at or below design pressure | Partial: no MAWP rule and no 105% / 110% allowances ([C5](#c5)) |

---

<a id="c2"></a>
## C2: Pump shutoff pressure vs downstream design pressure

**Version:** C2-1.4.1 (relief rule and review band awaiting both sign-offs)

**Changes:** C2-1.4.1 (2026-12-14): takes the [C5-1.2.1](#c5) rule on a flow
given below the record, through the relief rule the two checks share.
C2-1.4.0 (2026-12-13): a firm p_max that a change leaves below the
limit but inside the 10% band is NEEDS_MOC, so the review confirms the shutoff
head ([below](#c2-close)). Before, it was PASS beside a P(exceed) of up to 50%.
It refuses nothing new: only PASS becomes NEEDS_MOC, and Approve allows both.
C2-1.3.2 (2026-12-12): a higher suction pressure or a denser liquid
also makes the flow on record a lower bound, for the reason under
[C5-1.2.0](#c5).
C2-1.3.1 (2026-12-12): relief is credited only on a pump flow
that holds for the changed pump. When the change raises the pump curve (a
larger impeller, a higher speed or a higher vendor shutoff head) and gives no
new flow at relieving pressure, the flow on record is a lower bound: NEEDS_DATA,
or BLOCK if even it exceeds the valve's capacity. Before, the record flow was
used with a note, so a valve sized for the old impeller could be credited for
the new one. CON-10 is refused again for that reason.
C2-1.3.0 (2026-12-12): an item pushed to or past its design
pressure is no longer a BLOCK when the relief valve on record carries this
pump's blocked outlet in full ([below](#c2-relief)). It becomes NEEDS_MOC, or
NEEDS_DATA while p_max is not firm. Before, C2 blocked a change that C5 passed
on the same item, so a properly relieved pump could never be approved
(benchmark case CON-10, whose expected verdict was set before any gate
existed). This loosens the gate for that one case; every other vector keeps
its verdict.
C2-1.2.0 (2026-12-11): a display-only P(exceed) beside the
verdict, from a cited shutoff-head tolerance ([below](#c2-exceed)), and the
10% estimate band now has a derived basis. No verdict changes: every shared
vector keeps its status, estimate flag and numbers.
C2-1.1.1 (2026-12-07): a maximum suction pressure below absolute
zero (a gauge value under −1.01325 barg) is rejected, as the table of
rejected input says. Before, it lowered p_max, and a BLOCK could become a
PASS (found by a probe, PR 77). Output for every physical input is unchanged.

### Question
After a change to a centrifugal pump (impeller, speed, suction conditions),
can the pump push the equipment downstream above its design pressure if the
outlet is blocked?

### Derivation
Steady energy balance across the pump between the suction (s) and discharge
(d) flanges, incompressible liquid:

$$
H = \frac{p_d - p_s}{\rho g} + \frac{v_d^2 - v_s^2}{2g} + (z_d - z_s)
$$

At shutoff the flow is zero, so the velocity terms vanish, and the height
difference between flanges is negligible:

$$
p_d = p_s + \rho g H_0
$$

Units: kg m⁻³ × m s⁻² × m = N m⁻² = Pa. The term ρgH₀ is a pressure
**difference**, so it adds to an absolute or a gauge suction pressure alike.

For a design check every input takes its worst credible value:

| Input | Worst case |
|---|---|
| p_s | maximum suction pressure: upstream vessel at its relief set pressure plus liquid head at maximum level |
| ρ | maximum density: coldest credible liquid, or the heaviest stream the pump can see |
| H₀ | shutoff head of the impeller actually fitted, at maximum speed |

### Shutoff head of a new impeller
Use the vendor's curve for the impeller actually fitted. When it is not
available, the engine estimates it.

Euler's pump equation gives the ideal head H = u₂c_u2/g. At zero flow the
liquid leaves at roughly the tip speed, so H₀ ≈ ψ₀u₂²/g with u₂ = πDN/60 and
ψ₀ a shutoff coefficient fixed by the blade geometry. With ψ₀ unchanged:

$$
H_{0,\text{new}} = H_{0,\text{ref}} \left(\frac{D_\text{new}}{D_\text{ref}}\right)^2 \left(\frac{N_\text{new}}{N_\text{ref}}\right)^2
$$

**Limits of the estimate.** ψ₀ stays constant only for the same impeller
pattern. Trim guidance is written for cutting an impeller down by small
amounts; fitting a larger impeller can change ψ₀. So every result built on
this estimate is flagged `estimate: true`, and the app asks for the vendor
curve. Sensitivity for the reference case below: exponent 1.9 / 2.0 / 2.1
gives 10.72 / 10.80 / 10.87 barg. Published work on correcting the trim law
exists (Šavar et al. 2009; Xu 2026, see [Sources](#c2-sources)); it has not
been read here, and no number in this check comes from it.

**Cross-check of a vendor value (C2-1.1.0, 25% set by the C2 author, 2026-12-03).**
A vendor H₀ is compared with the affinity estimate from the reference impeller
on record. If they differ by more than 25% of the estimate, the vendor value is
treated as unconfirmed: a dropped digit or the wrong curve can turn a BLOCK
into a PASS (found by hand on the demo site: 8 m entered for a 245 mm impeller
on P-101, where the estimate is 99.0 m, gave a firm PASS). The check then cannot
pass; the arithmetic shows both heads and p_max from the vendor value, and a
known limit it already exceeds still blocks. 25% is far wider than the
estimate's own uncertainty above (exponent 1.9 to 2.1 moves H₀ by under 1% for
240 → 260 mm), so a genuine curve is not flagged, and narrow enough to catch a
slipped decimal. The cross-check is skipped only when a new speed has no
reference speed to scale from.

<a id="c2-exceed"></a>
### P(exceed): how likely the true shutoff pressure reaches the limit (C2-1.2.0, display only)
**What the source gives.** Webber, Blaikie and Winslow (Fluor), "Head Off
Centrifugal Pump Problems", *Chemical Processing*, 2018-05-25 (read
2026-12-11, see [Sources](#c2-sources)), write about pumps whose shutoff head
is selected close to the downstream design pressure, and say that once the
API 610 (11th edition, 2010) test tolerances are applied, the actual shutoff
head "could be 5 to 10% higher" than predicted. Their tolerance table is an
image that was not read, and the per-head-band split (secondary summaries say
±10%, ±8% or ±5% by rated head) has not been checked against API 610 itself,
which was not read. So C2 takes the upper end, **±10% of H₀**, for every pump.
This is a shop-test acceptance band for a vendor curve. It says nothing
about how far an affinity-law estimate can be from the truth: for that see
[Checked against real pumps](#c2-real-pumps) (the trim-law papers below are
unread).

**Error model.** The true shutoff head is H₀(1 + e), with e uniform on
[−0.10, +0.10]: the source gives a bound, not a spread, so every value inside
it is taken as equally likely (own choice). Worst-case suction and density
are already worst cases, so only H₀ carries the error. The true pressure
reaches the limit when e ≥ e*, so

  e* = (p_limit − p_max) / (ρgH₀),  P(exceed) = clamp((0.10 − e*) / 0.20, 0, 1)

With several downstream items the lowest design pressure decides, because
one H₀ error moves p_max against all of them at once. With H₀ = 0 the
pressure is exact: P is 1 at or above the limit, 0 below it. With no known
limit there is no P.

**Display only.** P(exceed) is the output `exceedProbability` (a fraction,
unit `1`) with its own arithmetic line, computed after the verdict and never
read by it. Nothing in the table below depends on it.

**The 10% estimate band, derived.** An estimate passes only when gauge p_max
is below 90% of the gauge limit. If H₀ is up to 10% low, gauge p_max is up to
10% × ρgH₀ low, and with suction at or above 0 barg ρgH₀ is at most gauge
p_max, so the true value is at most 1.10 × gauge p_max. That reaches the
limit only from 1/1.10 = 90.9% of it, above the 90% band edge. So a 10% band
covers a ±10% head tolerance with 0.9 points to spare, and every estimate
that passes has P(exceed) = 0 (tested). It covers a tolerance up to 1/0.9 − 1
= 11.1%, and it does not hold for a suction below 0 barg (a vacuum), where
ρgH₀ is larger than gauge p_max. The band does not fully cover the affinity
law's own error: [23 of 746 catalogue increases](#c2-real-pumps) differed by
more than 10%.

<a id="c2-real-pumps"></a>
**Checked against real pumps (2026-12-23).** H₂ = H₁ × (D₂/D₁)² was compared
with the zero-flow heads that pump makers print for one pump, at one speed, with
different impeller diameters. The set is every such pump at about 2,900 rpm in
four catalogues: 120 pumps (Lowara 51, DAB 54, Ebara 15) and 746 increases,
each smaller diameter to each larger one.

| | Impeller increases |
|---|---|
| Within 10% of the maker's figure | 723 of 746 |
| Within 10%, for increases of up to 5% in diameter | 113 of 113 |
| Median difference | 2.5% |

Every maker's figure was also inside the 25% cross-check above, so none of them
would have been questioned as a wrong curve. These are catalogue values, not
shop tests, and tables only: nothing was read off a curve. For Ebara the
diameters come from each size's own page. Sources, by PDF page: Lowara
[e-NSC](https://siurbliai.lt/wp-content/uploads/2023/06/191002951_nsc-50hz_en.pdf)
p.42 to 44 and
[e-SH](https://www.lenntech.com/data-sheets/Lowara-eSH-50Hz-EN-L.pdf) p.29 and 30;
DAB [KDN and NKP-G](https://uk.dabpumps.com/sites/default/files/catalogs/06_60171419_CENTRIFUGAL%20PUMPS_ENG.pdf)
p.74, 75, 139 to 143, 183 and 184;
Ebara [3 Series](https://www.anglianpumping.com/app/uploads/2023/03/3s-2pole.pdf) p.9.
No verdict changes: C2 is as it was.

**On the demo plant** (E-101 at 10.0 barg): the 260 mm swap (estimate,
10.80 barg, BLOCK) shows 92.9%; the 240 mm replacement (the pump on record, 9.42 barg, PASS)
13.5%; the 245 mm swap (estimate, 9.76 barg, NEEDS_DATA) 35.2%; the 260 mm
impeller with the vendor's 100 m (firm, 9.84 barg, NEEDS_MOC) **40.3%**; P-102
against 16 barg 0%.

<a id="c2-close"></a>
### A firm pressure close to the limit (C2-1.4.0)
A vendor's head is firm, not exact: the same ±10% tolerance applies to it. So
a firm p_max below the limit but inside the band is **NEEDS_MOC**, and the
result names the head the review must confirm. Three choices, each the C2
author's (2026-12-13):
- **Review, not refusal.** An estimate in the band is NEEDS_DATA because a
  vendor curve can settle it. Here the curve is already in, so refusing would
  ask for data the user has no better version of. Tried on 2026-12-13,
  refusing also turned away 3 of the 17 safe benchmark changes (CON-01, 02 and
  34), all registered in advance as NEEDS_MOC.
- **A pump left as it is on record passes.** When every pump value the change
  gives (impeller, speed, head, suction, density) equals the record, p_max is
  what it was before the change, and a like-for-like replacement is not the
  change that put it there. P(exceed) is still shown.
- **Up or down.** A change that moves any of those values is reviewed even if
  it lowers p_max: the new head is the one nobody has confirmed yet.

It does not make the pressure safe. A reviewer can still approve a pump whose
true head passes the limit; what changed is that the result asks the question.

### Verdict
| Condition | Status |
|---|---|
| p_max ≥ design pressure of a downstream item, and relief does not carry it ([rule](#c2-relief)) | **BLOCK** |
| p_max ≥ design pressure of a downstream item, relief carries it, and p_max is firm | **NEEDS_MOC**: the review must confirm the relief basis |
| the same, but p_max is an estimate or rests on an unconfirmed vendor head | **NEEDS_DATA**: confirm the vendor curve |
| p_max below, but the result is an estimate (see below) and p_max is within the site band (default 10% of the gauge limit, which covers a ±10% shutoff-head tolerance: [derivation](#c2-exceed)) | **NEEDS_DATA** |
| p_max below and firm, inside the same band, and the change moves a pump value off the record ([rule](#c2-close)) | **NEEDS_MOC**: the review must confirm the shutoff head |
| otherwise | **PASS** |
| missing design data | **NEEDS_DATA** (never a guess) |
| a downstream item has no design pressure on record, or is not in the plant model, and no known limit is exceeded | **NEEDS_DATA**: the item is never skipped |
| a new speed with no reference speed on record, and no vendor head for the new conditions | **NEEDS_DATA** |
| a vendor H₀ differs from the affinity estimate by more than 25%, and no known limit is exceeded | **NEEDS_DATA**: confirm the vendor curve |
| new impeller larger than the casing accepts, or non-physical input (a non-positive diameter, speed or density; a negative head; a maximum suction pressure below absolute zero, i.e. under −1.01325 barg) | rejected |
| a value the change sets is not a finite number with a known unit of the right kind | rejected (never replaced by the old value) |
| site estimate band not strictly between 0 and 1 | rejected |

The worst item decides.

<a id="c2-relief"></a>
**When relief carries an item (C2-1.3.0).** Exactly when [C5](#c5) passes it:
the valve named in the item's relief basis is on record, its set pressure is
at or below the item's design pressure, the basis lists `blocked outlet:
<pump>`, and its rated capacity is at least the pump's flow at relieving
pressure. Anything missing or short of that leaves the BLOCK. The engine has
one copy of the rule, and C2 and C5 both call it. Two limits of it, stated so
the reviewer sees them:
- The pump's flow at relieving pressure must hold for the changed pump
  (C2-1.3.1, C5-1.1.0). The change's own value is used when it gives one.
  Otherwise the value on record is an upper bound only while the change does
  not raise that flow (a trim, a lower speed). A larger impeller, a higher
  speed, a higher vendor head, a higher suction pressure or a denser liquid
  delivers more at the same discharge pressure (C2-1.3.2, C5-1.2.0), so
  the record is then a lower bound: it can show the valve undersized (BLOCK),
  never large enough (NEEDS_DATA until the vendor curve's flow is given).
- Margin compares capacities. It does not size the valve, or check its inlet
  losses and back pressure. So the result is a review, never a PASS.

A worst-case suction pressure or density set by the change replaces the value
on record, and a change to either one alone is checked.

A value within one part in 10⁹ of the limit counts as at the limit.

### When a result is an estimate (agreed 2026-11-30)
- **E1.** Whenever p_max can be computed, the result reports it with every
  arithmetic step, even when the verdict is NEEDS_DATA because no downstream
  design pressure is on record.
- **E2.** `estimate: true` when H₀ comes from the affinity law, or when any
  input the verdict rests on is marked ESTIMATE: worst-case suction, density,
  the H₀ actually used (plus the diameters and speeds when it is scaled), and
  the downstream design pressures it is compared with. A value on record that
  the verdict does not use (the reference H₀ when a vendor value is given)
  does not count.
- **E3.** When p_max cannot be computed because pump data is missing, nothing
  was estimated: `estimate: false` and no outputs.

### What a BLOCK means
It means the pump can now exceed the downstream design pressure on a blocked
outlet. It does **not** mean the equipment will fail: a relief valve sized for
that scenario may protect it, and pressure-vessel codes allow limited
accumulation above the maximum allowable working pressure (MAWP, never lower
than the design pressure) while a relief valve sized for that scenario
discharges. That allowance does not apply to a scenario the valve was never
sized for, which is why 10.8 barg against a 10.0 barg exchanger matters even
though it is under 110% of MAWP. What
changes is the relief basis: blocked outlet becomes a scenario that must be
covered, which C5 checks. Wording in the app follows this. Since C2-1.3.0 an
item whose relief valve is already set and sized for this blocked outlet is
not a BLOCK but a review.

### Reference case (test vectors c2-001 and c2-002)
ρ = 850 kg/m³, g = 9.81 m/s² (the engine default, used on every surface, a constant of the method: "show the maths" marks it "constant", not "entered"), p_s,max = 1.5 barg, H₀ = 95.0 m at 240 mm,
downstream design pressure 10.0 barg.

| | 240 mm | 260 mm |
|---|---|---|
| H₀ | 95.000 m | 95 × (260/240)² = 111.493 m |
| ρgH₀ | 7.9216 bar | 9.2968 bar |
| p_max | 9.4216 barg (PASS) | 10.7968 barg (BLOCK, estimate) |

### Tests
Shared vectors: `test-vectors/c2-shutoff.json`. Properties: monotonic in D, ρ,
H₀ and p_s; ∂p_max/∂p_s = 1; identity for an unchanged impeller;
H(kD) = k²H(D) and steps compose; speed enters squared; exactly-at-limit is
BLOCK; verdict monotonic in the limit; impossible input rejected; missing data
gives NEEDS_DATA. P(exceed) (C2-1.2.0): the P-101 cases by hand; one half
at the limit, 0 and 1 beyond the tolerance; never rises with the limit; an
estimate that passes has P = 0 when suction is at least 0 barg, including at
89.99% of the gauge limit (a tolerance above 11.1% fails this); the tightest
of several limits decides; absent with no known limit; the verdict is the
same with P replaced by a constant. Relief (C2-1.3.0): NEEDS_MOC,
NEEDS_DATA on an estimate and BLOCK on an undersized valve (c2-012..014), and
a differential on 3,000 random relief arrangements, half with a vendor head.
Close to the limit (C2-1.4.0): c2-011 inside the band and c2-016 just under
it; the edge counts as inside; the pump on record passes in any unit; every
pump value that moves counts; a firm change that passes has P = 0.
The vectors carry `exceedProbability`
where it is above 0, and the differential compares it to 1e-9.

<a id="c2-sources"></a>
### Sources
Labels as in [C4's sources](#c4): **READ**, **DOI**, **NOT READ**, **Own
choice**, plus **Own derivation** (worked out in this section from first
principles) and **Constant of the method** (a fixed value every surface uses).

| Rule or value | Source | Label |
|---|---|---|
| p_d = p_s + ρgH₀ at shutoff | steady energy balance across the pump, written out above | Own derivation |
| H₀ ≈ ψ₀u₂²/g and the square law for a new diameter and speed | Euler's pump equation and the affinity laws, standard results | NOT READ (no text quoted; the derivation above is the basis) |
| How well the trim law predicts head after a trim | Šavar, Kozmar and Sutlović (2009), "Improving centrifugal pump efficiency by impeller trimming", *Desalination*, doi:10.1016/j.desal.2008.11.018 | DOI (further reading; no number used) |
| The same, from measured data | Xu (2026), "Data-driven modification of the impeller trimming law for post-trimming head prediction", *Measurement*, doi:10.1016/j.measurement.2026.123999 | DOI (further reading; no number used) |
| A scaled H₀ is always `estimate: true` and the app asks for the vendor curve | none | Own choice (agreed by both authors, 2026-11-30) |
| Shutoff head of a tested pump can be up to 10% above its predicted curve under API 610 tolerances | Webber, Blaikie and Winslow (2018), "Head Off Centrifugal Pump Problems", *Chemical Processing*, 2018-05-25, chemicalprocessing.com/articles/2018/head-off-centrifugal-pump-problems; cites API 610, 11th ed. (2010); their tolerance table (an image) not read | READ 2026-12-11 (the 5 to 10% sentence) |
| API 610 shop-test tolerance on shutoff head | API 610 / ISO 13709, performance tolerance table | NOT READ (no number taken from it directly) |
| P(exceed) error model: true H₀ uniform within ±10% of the H₀ used | the 10% from the row above; uniform because the source gives a bound, not a spread | Own choice (C2-1.2.0, 2026-12-11) |
| Vendor H₀ more than 25% from the estimate is unconfirmed | No source supports 25%. The source above bounds a vendor curve to about 10% of test; 25% leaves at least 15 points for the affinity law's own error, for which no measured figure has been read | Own choice (C2 author, 2026-12-03) |
| A firm p_max inside the band goes to review, unless the pump is as on record | the same ±10% tolerance applies to a vendor curve (the 5 to 10% row above); review rather than refusal, and the exemption, have no source | Own choice (C2 author, 2026-12-13) |
| Estimate band of 10% of the gauge limit | covers a ±10% shutoff-head tolerance (the row above) when suction is at least 0 barg: [derivation](#c2-exceed) | Own derivation (site-configurable) |
| An item past its design pressure whose relief valve carries this blocked outlet goes to review, not refusal | API Standard 521 names relief as protection against a blocked outlet (as in [C5's sources](#c5)) | Own choice (C2 author, 2026-12-12); API 521 NOT READ |
| g = 9.81 m/s² | none | Constant of the method |
| A relief valve sized for a scenario may allow accumulation above MAWP; a scenario it was never sized for gets none | ASME Section VIII Division 1 / Section XIII, as in [C5's sources](#c5) | NOT READ |

No incident in the CSB or OSHA sources read for this project involves a pump
or impeller change pushing shutoff pressure past a downstream rating, so C2
cites none.

---

<a id="c1"></a>
## C1: Replacement in kind

**Version:** C1-1.1.0 (draft, awaiting verifier sign-off)

**Changes:** C1-1.1.0 (2026-12-08): the old value of a field is the plant
record's whenever the record has the field. A change's `oldSpec` only fills a
gap, and is shown as user-given; an `oldSpec` that disagrees with the record
gives NEEDS_DATA. Field names are read as the record's and the change's own
keys, so `constructor`, `toString` or `valueOf` are unknown fields like any
other. Before, `oldSpec` outranked the record, so a stored change whose
`oldSpec` repeated its `newSpec` read as a replacement in kind (a speed change
3500 rpm against 2950 rpm on record gave PASS), and an inherited name read as
a differing field (NEEDS_MOC) instead of a missing one (NEEDS_DATA).

### Question
Is this change a *replacement in kind*, which process safety management lets
a site make without a management-of-change review, or is it a change that
needs one?

### Rule
OSHA 29 CFR 1910.119(b) defines it: "Replacement in kind means a replacement
which satisfies the design specification." Paragraph (l)(1) requires written
procedures to manage changes to process chemicals, technology, equipment and
procedures, and changes to facilities that affect a covered process, with one
exception: "replacements in kind" (osha.gov text, read 2026-11-30).

The requester's label ("like-for-like", "same as before") is **never an
input**. Only the specification decides.

A field is **design-relevant** unless the site has listed it as
administrative (for example supplier name or purchase order number). This is
default-deny on purpose: a field nobody classified is treated as part of the
design specification.

### Verdict
| Condition | Status |
|---|---|
| A design-relevant field in `newSpec` has an old value in `oldSpec` that differs from the plant record's | **NEEDS_DATA**, whatever the other rows say: the change describes equipment the record does not, so neither can stand as the design specification until one is corrected |
| Change type is `temporary` | **NEEDS_MOC** (a temporary change is still a change; C4 tracks its clock) |
| Any design-relevant field in `newSpec` differs from its old value | **NEEDS_MOC**, listing every differing field with old → new |
| A design-relevant field in `newSpec` has no old value (not in `oldSpec`, not in the equipment's design data) | **NEEDS_DATA**: we cannot show it satisfies the design specification |
| Every field in `newSpec` matches its old value, or differs only in administrative fields | **PASS**, reported as "replacement in kind" |

Old values come from the plant record (the equipment's design data) whenever
it has the field. A value in the change's `oldSpec` is used only where the
record has none, and the result shows it as user-given (source `USER`, with a
note), since the person proposing the change wrote it. Only the record's and
the change's own field names count: a name every object inherits
(`constructor`, `toString`, `valueOf`) is not a field on record. Administrative
fields are ignored here too: an `oldSpec` supplier that differs from the
record's is not a disagreement. Numbers compare after conversion to SI, equal within one part in 10⁹; text
compares exactly after trimming whitespace.

### What a NEEDS_MOC means
It does not mean the change is unsafe. It means the change needs the MOC
review the regulation requires, and the other checks (C2, C5, …) say what
that review has to look at.

### Reference cases
| Change | Expected |
|---|---|
| P-101 impeller 240 → 260 mm, logged as "like-for-like" | NEEDS_MOC (impellerDiameter 240 → 260 mm) |
| P-103 mechanical seal, identical part number, same material | PASS, replacement in kind |
| P-103 seal, same part number, new supplier only (administrative) | PASS, replacement in kind |
| P-103 seal, new part number, no old part number on record | NEEDS_DATA |
| V-201 temporary bypass | NEEDS_MOC |
| P-101 seal type "single", no seal type on the record or in the change (c1-008) | NEEDS_DATA |
| Same, with old seal type "single" given in the change (c1-009) | PASS; the old value is shown as user-given |
| P-101 speed 2950 → 3500 rpm (c1-010) | NEEDS_MOC |
| Same, with old speed 3500 rpm in the change, against 2950 rpm on the record (c1-011) | NEEDS_DATA: the change's old value disagrees with the record |
| P-101 field named `constructor`, or `toString` and `valueOf` (c1-012, c1-013) | NEEDS_DATA: no old value on record |

<a id="c3"></a>
## C3: Setpoint ordering

**Version:** C3-1.3.0 (draft, awaiting verifier sign-off)

**Changes:** C3-1.3.0 (2026-12-12): one of the five values set on a
transmitter or a pump is NEEDS_DATA. Before, C3 did not run there, so an alarm
written on PT-201 above V-201's trip was allowed on C1 alone (gap G1, found by
the C3 verifier).
C3-1.2.0 (2026-12-05): a pressure below absolute zero (a gauge
value under −1.01325 barg) is rejected as impossible input. Before, an
operating maximum proposed at −3 barg was compared like any other value and
the check passed (found by the C3 verifier's differential, gap G2).

C3-1.1.0 (2026-12-05): a value proposed on the wrong item (a set
pressure on the vessel, or an alarm on its relief valve) used to be ignored
with a note, and the check passed on the values on record. Through Rovo or MCP
that let a 30 barg set pressure written on a 14 barg vessel reach approval. It
is still not compared, but now gives NEEDS_DATA.

### Question
After a change to an operating limit, an alarm, a trip, a relief valve set
pressure or a design pressure, do the protection layers on that equipment
still act in the right order as pressure rises?

### Why the order matters
Each layer is meant to act before the next one is needed:

1. the process runs at or below its **maximum operating pressure**;
2. a **high-pressure alarm** (PAH) warns the operator;
3. a **high-high trip** (PAHH) shuts the source down automatically;
4. the **relief valve** lifts at its set pressure;
5. the equipment's **design pressure** is the limit the valve protects.

If two layers swap, one of them can no longer do its job. An alarm set at or
above the trip never warns before the shutdown. A trip set at or above the
relief valve set pressure means the valve lifts first and the trip, which is
there to avoid lifting it, does nothing. An operating limit at or above the
alarm gives a standing alarm, which operators learn to ignore. A relief valve
set above design pressure is C5's set-pressure rule, repeated here because a
setpoint change can cause it without any pump being touched.

This is a cited failure, not a hypothetical one: OSHA's refinery emphasis
programme lists changes to an alarm set point among the changes it found made
with no MOC (OSHA 3918, p.25). C3 covers it in part: it checks the values on
vessels, exchangers, lines and relief valves. A setpoint written on a
transmitter or a pump is refused until it is proposed on the item it protects,
since the plant model does not say which item a transmitter measures.

### Rule
Every pair of values on record, compared in absolute pressure, must keep the
order

  operatingPressureMax < alarmHigh < tripHighHigh < setPressure ≤ designPressure

Every pair, not only neighbours: if an item has no trip on record, its alarm
is still compared with the relief valve. Values within one part in 10⁹ of
each other count as equal, so an equal pair breaks a strict `<`.

Where the values come from:
- `designPressure`, `operatingPressureMax`, `alarmHigh`, `tripHighHigh`: the
  protected item's design data (a vessel or exchanger).
- `setPressure`: the design data of the PSV named in the item's
  `reliefBasis.psvTag`.
- A value the change proposes (in `newSpec` or `proposedSetpoints`) replaces
  the value on record for the asset being changed. A set pressure proposed on
  a vessel, or a vessel's value proposed on a PSV, is not compared: the
  result is NEEDS_DATA (unless another pair already gives BLOCK), with a note
  saying where it belongs.
- A value below absolute zero pressure, proposed or on record, is
  impossible: it is rejected as input, so the change gets NEEDS_DATA and the
  approval is refused. A full vacuum (0 bara) is accepted.

When the change is to a PSV, every item whose relief basis names that PSV is
checked, and the worst item decides.

### What counts as missing
Not every item has every layer: many vessels have an alarm but no trip, and
some have no relief valve of their own. So a layer with no value on record is
taken as absent and listed in a note. Two things are required:
- the design pressure (without it nothing above it can be confirmed);
- the set pressure, when the item's relief basis names a PSV (the valve is
  known to exist, so its set pressure must be known).

### Verdict
| Condition | Status |
|---|---|
| The change sets none of the five values | check does not apply |
| No protected item: a PSV that no item's relief basis names | **NEEDS_DATA** |
| One of the five values set on a transmitter or a pump | **NEEDS_DATA**: compared with nothing, propose it on the item it protects |
| Any pair of the values on record out of order | **BLOCK**, listing every pair that is, even if another value is missing |
| Design pressure missing, or the named PSV has no set pressure | **NEEDS_DATA** |
| A value proposed on the wrong item (set pressure on the vessel, a vessel's value on the PSV) | **NEEDS_DATA**: not compared, propose it on the right item |
| A value compared below absolute zero pressure | rejected as input: **NEEDS_DATA** for the change |
| Every pair in order | **PASS**, noting any layer not on record |

**Note only, never a BLOCK:** relief valve makers recommend keeping normal
operating pressure at or below about 90% of the set pressure, so a
spring-loaded valve does not simmer (leak before it opens). When
`operatingPressureMax` is above 90% of `setPressure` (gauge), the result
carries a note to check the valve's certified simmer and reseat data. This is
manufacturer guidance, not a code limit, and the valve's own data wins. No
published source for the 90% figure has been found yet, so it is listed as
uncited in [Sources](#c3-sources).

### What C3 does not do
It does not judge whether an alarm or trip is set at a good value, only that
the layers are in order. It does not size anything. The 105% and 110% set
pressures that codes allow for additional and fire-case valves (see C5) are
not applied: C3 uses the single-valve rule, set ≤ design.

### Reference cases
| Change | On record | Expected |
|---|---|---|
| V-301 alarm 9.0 → 9.6 barg | trip 9.5, set 10.0, design 10.0 | BLOCK: alarm 9.6 ≥ trip 9.5 |
| PSV-301 set 10.0 → 9.0 barg | trip 9.5, design 10.0 | BLOCK: trip 9.5 ≥ set 9.0 |
| V-301 trip 9.5 → 9.8 barg | op 7.5, alarm 9.0, set 10.0, design 10.0 | PASS |
| PSV-301 set 10.0 → 10.5 barg | design 10.0 | BLOCK: set 10.5 > design 10.0 |
| V-301 operating max 7.5 → 9.2 barg | alarm 9.0 | BLOCK: operating 9.2 ≥ alarm 9.0 |
| V-302 alarm → 6.0 barg | no design pressure on record | NEEDS_DATA |
| V-301 operating max → 9.3 barg | alarm 9.5, trip 9.8, set 10.0 | PASS, note: operating above 90% of set |
| V-301 alarm → 900 kPag | trip 9.5 barg, set 10.0 barg | PASS (900 kPag = 9.0 barg) |
| PSV-399 set → 8.0 barg | no item names PSV-399 | NEEDS_DATA |
| PSV-301 set 9.9 → 10.0 barg | design 10.0 barg | PASS (set may equal design) |
| V-303 alarm 4.0 → 5.0 barg | no trip, no relief device, design 6.0 | PASS, notes: no relief device; trip not on record |
| V-304 alarm → 6.0 barg | relief basis names PSV-304, no set pressure on record | NEEDS_DATA |
| V-301 set pressure → 30 barg, proposed on the vessel | set 10.0 barg on PSV-301 | NEEDS_DATA: belongs on PSV-301, not compared |
| PT-301 alarm → 9.8 barg, proposed on the transmitter | V-301 trip 9.5 barg | NEEDS_DATA: belongs on the item PT-301 protects (c3-014) |

<a id="c3-sources"></a>
### Sources
Labels as in [C4's sources](#c4), plus **Uncited** (used with no source found
yet, and said so).

| Rule or value | Source | Label |
|---|---|---|
| A change to an alarm set point needs MOC; refineries were cited for making one without it | OSHA 3918 (2017), *PSM for Petroleum Refineries: Lessons Learned from the Refinery National Emphasis Program*, p.25 | READ 2026-12-05 |
| The order operating < alarm < trip < set pressure, and every pair compared | layers of protection acting in turn, as described above; Dowell (1998), "Layer of protection analysis for determining safety integrity level", *ISA Transactions*, doi:10.1016/s0019-0578(98)00018-4, for the idea of independent layers | Own choice for the rule; Dowell DOI (background only) |
| Set pressure ≤ design pressure for a single valve; 105% and 110% not applied | ASME Section VIII Division 1 / Section XIII, as in [C5's sources](#c5) | NOT READ |
| Operating above 90% of set pressure is a note to check simmer and reseat data | none found | Uncited: manufacturer guidance as commonly stated, to be confirmed by a practitioner; never a BLOCK |
| A missing layer is absent and noted; design pressure, and the set pressure of a named PSV, are required | none | Own choice |
| Equal within one part in 10⁹ breaks a strict `<` | none | Own choice (same tolerance as C2 and C6) |

<a id="c4"></a>
## C4: Temporary-change clock

**Version:** C4-1.2.0 (draft, awaiting verifier sign-off). C4-1.1.0, the day-count
change, merged first (PR 64); 1.2.0 is the time zone change below, built on it.
From 1.2.0 the inputs also list the site UTC offset when one is set.

### Question
Is a temporary change (a bypass, a temporary hose, a jumper on a trip) still
inside the time it was approved for?

### Why it matters
A temporary change is still a change, and it has to end when it was approved
to end.

- **The review.** At Flixborough (1974) reactor 5 was taken out and replaced
  by a 20-inch pipe with a bellows at each end so that production could
  continue. There were no design calculations, and "no drawing of the pipe
  was made, other than in chalk" (Court of Inquiry, para 62). The explosion on
  1 June 1974 killed 28 people on site and injured 36. The Court recommended
  that modifications be designed, built and tested to the same standard as
  the original plant (para 209(i)). That is the review every change needs;
  C1, C2 and C5 check parts of it, whatever the change's duration.
- **The clock.** OSHA 29 CFR 1910.119(l)(2)(iv) lists "necessary time period
  for the change" among the things an MOC procedure must address. In its
  lessons from the refinery inspections (OSHA 3918, 2017), OSHA reports MOC
  procedures that "fail to define or fail to adhere to the time limit" of a
  temporary change (printed p.27) and cites "excessive time limits for
  temporary changes" (p.25). On p.27 it quotes CCPS: the MOC system should
  "confirm the removal of temporary changes" within the approved period.
  C4 is that clock: no end date is NEEDS_DATA, and past the end is BLOCK.

### Rule
A dead-man clock: the change carries an approved end date, and the engine
compares it with the evaluation time.

| Condition | Status |
|---|---|
| `type` is `temporary` and there is no `expiry` | **NEEDS_DATA**: a temporary change must state when it ends |
| Evaluation time is at or after `expiry` | **BLOCK**: overdue. Remove the change, or extend it through a new MOC review. Blocks the start-up transition |
| Expiry is within the site's warning window (default 7 days) | **PASS**, with a note giving the days left |
| Otherwise | **PASS** |
| `type` is `permanent` | check does not apply |

Times are ISO 8601, extended format.

### Time zones (C4-1.2.0, 2026-12-06)
A date names no instant until it is placed in a time zone, and the server's
own zone must never decide a verdict. Three rules, each failing closed:

| Input | Read as |
|---|---|
| Evaluation time with an offset (`Z`, `+05:30`) | that instant |
| Evaluation time with **no** offset (`2026-12-11T03:00`) | **NEEDS_DATA** from C4 called alone; `evaluate()` refuses it as input. It names no instant |
| Expiry as a date only (`2026-12-10`) | the last millisecond of that day at the site's UTC offset |
| Expiry time with no offset (`2026-12-10T10:00`) | that wall-clock time at the site's UTC offset |
| Expiry with an offset | that instant; the site offset is not used |
| No site offset set | the date-only and offset-less expiries above are read at **UTC+14:00**, the earliest a date ends anywhere |
| A site offset C4 cannot read | **NEEDS_DATA** |

The site's offset is `EngineConfig.siteUtcOffset`, written `±HH:MM` between
`-12:00` and `+14:00` (India: `+05:30`). `-00:00` is refused: RFC 3339 uses it
for "offset unknown". A site that changes its clocks for summer gives its
summer offset, the larger one: in winter its days then end up to an hour
early, never late. Zone names (`Asia/Kolkata`) are not accepted, so the
engine and the verifier need no copy of the time zone database to agree.

Why UTC+14:00 with no setting: the end of a day at UTC+14:00 comes before its
end at any other offset, so a change can only block early, never pass late.
The cost is real: a site at UTC ends a date-only expiry 14 hours early, and
one at UTC-05:00 (New York) 19 hours early, until its offset is set.

Two wrong PASSes this closes, both present in C4-1.0.0 and found in review:
- **A clock with no offset.** JavaScript reads `2026-12-11T03:00` in the
  server's time zone. On a server in India that is 21:30Z on Dec 10, so a
  change approved until 2026-12-10 passed with "0 days left" at 03:00 on
  Dec 11. The Forge app passes a `Date` and never hit this; a direct engine
  caller could.
- **A date-only end read in UTC whatever the site.** A change in India
  "approved until 2026-12-10" passed until 05:29 IST on Dec 11.

### What the check reports (C4-1.1.0, 2026-12-05)
The day counts in the wording are whole days: "N days left" is the time left
rounded down, and "N days overdue" is the time past the end rounded up, at
least 1. The check's output is that same count, `daysOverdue` for a BLOCK and
`daysLeft` for a PASS, so the result shown in "show the maths" always equals
the number in the line. C4-1.0.0 output the exact fraction of days left,
which for the 2026-12-01 reference case below (3 days and 1 ms past the end)
showed `daysLeft -3 d` beside "4 days overdue" (review finding F4). Its
inputs are the expiry as entered, with the instant it is read as, and the
evaluation time. No status changed.

### Contract: the evaluation time (agreed by both authors, 2026-12-01)
The check itself does not read a clock.
`EngineConfig` carries `now?: string` (ISO 8601), and `evaluate()` passes its
`now` argument into the config it gives every check, so all checks and the
verdict's `computedAt` share one instant. If a caller sets `config.now` and
passes no `now`, that time is the clock. A check given no time returns
NEEDS_DATA rather than guessing it. `evaluate()` itself falls back to the
current time when its caller passes none (the Forge app passes none), so
through `evaluate()` C4 always has a time.

### Reference cases
| Change | Evaluation time | Expected |
|---|---|---|
| V-201 bypass, expiry 2026-12-01 | 2026-12-05 | BLOCK, 4 days overdue |
| V-201 bypass, expiry 2026-12-10 | 2026-12-05 | PASS, note: 5 days left |
| V-201 bypass, expiry 2026-12-31 | 2026-12-05 | PASS |
| V-201 bypass, no expiry | any | NEEDS_DATA |
| V-201 bypass, expiry exactly now, site +00:00 | 2026-12-10T23:59:59.999Z | BLOCK |
| V-201 bypass, expiry 2026-12-10, site +05:30 | 2026-12-10T18:30Z (00:00 IST, Dec 11) | BLOCK, 1 day overdue (c4-007) |
| same | 2026-12-10T18:29:59.998Z | PASS, 0 days left (c4-008) |
| V-201 bypass, expiry 2026-12-10, no site offset | 2026-12-10T23:00Z (04:30 IST, Dec 11) | BLOCK (c4-009; C4-1.0.0 said PASS) |
| same | 2026-12-10T09:59:59.998Z | PASS, 0 days left (c4-010) |
| V-201 bypass, expiry 2026-12-10, site -05:00 | 2026-12-11T04:59:59.998Z | PASS, 0 days left (c4-011) |
| V-201 bypass, expiry 2026-12-10, site +05:30 | `2026-12-11T03:00` (no offset) | NEEDS_DATA (c4-012) |
| V-201 bypass, site offset `Asia/Kolkata` | any | NEEDS_DATA (c4-013) |

c4-001 to c4-006 were written for a site at UTC and set `siteUtcOffset: "+00:00"`.

### Sources
Labels: **READ**, the primary text was read on the date given. **DOI**, the
DOI, title and venue were checked, the text was not read. **NOT READ**, a
standard or guide named here but not read by us, so this section does not
quote or paraphrase its clauses. **Own choice**, a rule of this check with no
outside source. OSHA 3918 pages are its printed page numbers.

| Rule or value | Source | Label |
|---|---|---|
| A temporary change must carry an approved time period; no `expiry` is NEEDS_DATA | OSHA 29 CFR 1910.119(l)(2)(iv), "necessary time period for the change" (osha.gov; eCFR as of 2025-01-01) | READ 2026-11-30, re-checked 2026-12-03 |
| Not defining the time limit of a temporary change is a cited failure | OSHA 3918 (2017), *PSM for Petroleum Refineries: Lessons Learned from the Refinery National Emphasis Program*, p.27 | READ 2026-12-06 |
| At or after `expiry` is BLOCK, not a reminder: an overdue temporary change is a failure | OSHA 3918 p.27 (not adhering to the time limit) and p.25 (excessive time limits for temporary changes); CCPS as quoted by OSHA on p.27 (confirm the removal of temporary changes) | READ 2026-12-06; the CCPS original NOT READ |
| A deviation or variance needs MOC, and its procedure should state how long it lasts | US CSB Safety Bulletin 2001-04-SB, *Management of Change* (2001), p.1, quoting CCPS | READ 2026-12-03 |
| A modification is designed, built and tested to the original plant's standard, temporary or not | Flixborough Court of Inquiry report (HMSO, 1975), paras 62 and 209(i) | READ 2026-12-03 |
| Management of change guidance for Indian oil and gas sites (listed in the check's citations) | OISD-GDN-178, *Guidelines on Management of Change* | NOT READ |
| Management of change practice, including temporary changes | CCPS (2008), *Guidelines for the Management of Change for Process Safety*, Wiley, doi:10.1002/9780470924969 | DOI |
| Temporary changes appear among MOC causes in accident records: 15 of the 149 MOC cause attributions in 630 cases, 1990 to 2015 | Piong et al. (2017), *Chemical Engineering Transactions* 56, 1363 to 1368. Attributions, not incidents; the authors call it preliminary | READ 2026-12-03 |
| Warning window of 7 days | none | Own choice (site-configurable later) |
| A date-only `expiry` means 23:59:59.999 that day in the site's time zone | none | Own choice (agreed by both authors) |
| The site's time zone is a UTC offset (`siteUtcOffset`); with none set, UTC+14:00; an evaluation time with no offset is NEEDS_DATA | none; UTC+14:00 is the largest offset in use (Line Islands, Kiribati, in the IANA time zone database as `Pacific/Kiritimati`) | Own choice (C4-1.2.0, awaiting Varunika's sign-off) |
| `-00:00` means "offset unknown" | IETF RFC 3339 §4.3 | NOT READ (convention named only) |
| Times are ISO 8601, extended format (the RFC 3339 profile); other date formats are rejected | ISO 8601; IETF RFC 3339 | NOT READ (format named only) |

<a id="c5"></a>
## C5: Relief basis

**Version:** C5-1.2.1 (draft, awaiting verifier sign-off)

**Changes:** C5-1.2.1 (2026-12-14): on a change that only raises the flow, a
flow given above zero but below the one on record is not credited (the row in
the verdict table below; vectors c5-016 and c5-017).
C5-1.2.0 (2026-12-12): a higher suction pressure or a denser liquid
counts as raising the flow too. At the relieving pressure P_r the pump makes up
a head of (P_r − P_s) / (ρ g); raising P_s or ρ lowers that head, so the pump
runs further out on the same curve and delivers more. Before, only the impeller,
the speed and the vendor head were read this way. Example: a curve H = 95 − 0.02 Q²
(m, m³/h) at 850 kg/m³, relieving at 11 barg, delivers 15.9 m³/h from 3.5 barg
suction and 33.9 m³/h from 5 barg; a 25 m³/h valve passed on the recorded 15.9.
C5-1.1.0 (2026-12-12): the pump flow on record counts only as a
bound. While the change does not raise the pump curve it is an upper bound and
is compared as before; when the change raises it (larger impeller, higher
speed, higher vendor shutoff head) and gives no new flow, it is a lower bound:
BLOCK if it already exceeds the rated capacity, NEEDS_DATA otherwise. Before,
the record value was used with a note, so an undersized valve could pass
(found in review: record 38 m³/h, valve 40 m³/h, impeller 240 → 270 mm passed).
C5-1.0.1 (2026-12-08): a negative pump flow at relieving
pressure, or a PSV rated capacity of zero or less, is refused as input where
C5 compares the two, as C2 and C6 refuse a value below absolute zero (PR 77).
Before, a flow of −250 m³/h read as within a 200 m³/h valve, so a sign slip
turned an undersized relief valve into "OK" (found by a probe on P-201A).
Zero flow stays valid: a pump whose shutoff is below the relieving pressure
delivers none. Output for every physical input is unchanged.

### Question
After a change, can every downstream item still be overpressured by a
scenario its relief device was never designed for?

### Background
Every pressure relief valve is sized for a written list of scenarios (fire,
tube rupture, blocked outlet, …): its *relief basis*. API Standard 521
(7th edition, 2020) is the usual guide to the scenarios. A scenario can be
left off the list on purpose when the design makes it impossible. The common
example is **protection by design**: if a pump's shutoff pressure is below the
downstream design pressure, a blocked outlet cannot overpressure the
equipment, so "blocked outlet" is not a credible case and nobody sizes for it.

A change that raises the shutoff pressure above the design pressure silently
removes that protection. The relief valve may still be there, but it was
never checked against this flow. That is the unmanaged change C5 catches.

Codes allow pressure to rise a little above the maximum allowable working
pressure (MAWP) while a relief valve discharges. For an ASME Section VIII
Division 1 vessel the limits are 10 % or 3 psi above MAWP, whichever is
greater, with one valve; 16 % or 4 psi with several; 21 % for fire. Since the
2021 edition the device rules sit in Section XIII. These allowances only hold
for a scenario the valve was sized for. So C5 never says "the exchanger will
burst". It says **the relief basis no longer covers a credible scenario**.

The set-pressure test uses MAWP when it is on record and the design pressure
otherwise; design pressure is never above MAWP, so the fallback is
conservative.

### Inputs
- From C2, for the changed pump: shutoff discharge pressure p_max and whether
  it is an estimate.
- For each downstream item: design pressure, `reliefBasis.psvTag`,
  `reliefBasis.scenariosCovered`.
- For the PSV: set pressure; optionally rated relieving capacity.
- For the pump, optionally: flow at the PSV's relieving pressure (from the
  vendor curve).

A scenario entry matches this pump if it reads `blocked outlet: <pump tag>`
(case and spacing ignored). A bare `blocked outlet` does not match: a valve
sized for one pump's blocked outlet says nothing about a different pump.

### Verdict, per downstream item
| Condition | Status |
|---|---|
| C2 shutoff p_max below the item's design pressure | **PASS** (protection by design still holds) |
| p_max at or above design pressure and the item has no relief device | **BLOCK**: credible overpressure with no relief |
| PSV set pressure above the item's MAWP (one valve, or the first of several); above 105 % of MAWP for an additional valve; above 110 % for a supplementary fire valve | **BLOCK**: set pressure above the code limit. Not applied yet: neither the engine nor the verifier checks this rule |
| p_max at or above design pressure and `blocked outlet: <pump>` is not in the relief basis | **BLOCK**: new relief scenario, relief basis invalidated, relief review required |
| Scenario covered, but the rated capacity or the pump flow at relieving pressure is missing | **NEEDS_DATA** |
| Scenario covered, and the pump flow at relieving pressure is negative or the rated capacity is zero or less | **Refused as input** (NEEDS_DATA on that input for the whole verdict): no pump or valve has such a value. Zero flow is valid |
| Scenario covered and pump flow at relieving pressure > PSV rated capacity | **BLOCK**: relief valve undersized for this scenario |
| Scenario covered, the change raises the pump's flow at the relieving pressure (impeller, speed, vendor head, suction pressure or density), gives no new flow, and the flow on record ≤ rated capacity | **NEEDS_DATA**: the record flow is from before the change, a lower bound; give the flow at relieving pressure with the change in |
| Scenario covered, the change raises the flow and lowers no flow field, and gives a flow above zero but below the flow on record (C5-1.2.1) | The given flow cannot be right: a change that only raises the flow cannot bring it below the record (a 1.5 typed for 15). The record stays the lower bound: **BLOCK** if it already exceeds rated capacity, otherwise **NEEDS_DATA** |
| Scenario covered and capacity sufficient | **PASS** |
| Missing design pressure or missing C2 result | **NEEDS_DATA** |

The worst item decides the check. When p_max is an estimate, the result
carries `estimate: true` and the arithmetic says so.

Capacity is compared in the same volumetric units after SI conversion; C5
does **not** size relief valves. Sizing stays with the relief engineer and
their calculation.

### Reference cases (demo plant)
| Change | Expected |
|---|---|
| P-101 impeller 240 → 260 mm; E-101 design 10.0 barg; PSV-101 set 10.0 barg covers fire and tube rupture only | BLOCK: shutoff 10.80 barg (estimate) ≥ 10.0 barg; blocked outlet from P-101 not in the relief basis |
| P-102 same swap; E-102 design 16.0 barg | PASS: shutoff 10.80 barg < 16.0 barg, protection by design holds |
| P-101 swap, but the basis lists `blocked outlet: P-101`, PSV rated 30 m³/h, pump flow at relieving pressure 22 m³/h for the 260 mm impeller, given in the change | PASS |
| Same, but the 22 m³/h is the record's (240 mm impeller) | NEEDS_DATA: a lower bound under the larger impeller |
| Same, but pump flow 36 m³/h (on record) | BLOCK: undersized even before the larger impeller |
| Same, but no rated capacity on record | NEEDS_DATA |
| P-201A impeller 330 mm, vendor shutoff head 230 m: p_max 22.31 barg ≥ E-201 design 20.0 barg; PSV-202 rated 200 m³/h covers `blocked outlet: P-201A`; flow 180 m³/h on record (c5-010) | NEEDS_DATA: the record flow is the old impeller's |
| P-201A, same impeller, suction raised to 6.5 barg: p_max 20.63 barg; flow 180 m³/h on record (c5-015) | NEEDS_DATA: the record flow is at the old suction pressure |
| P-201A impeller 330 mm again, flow 250 m³/h in the change (c5-011) | BLOCK: undersized |
| Same, flow 0 m³/h in the change (c5-012) | PASS |
| Same, flow −250 m³/h in the change (c5-013) | Refused as input |
| Same, flow on record, PSV-202 rated 0 m³/h (c5-014) | Refused as input |

### Sources
Labels as in [C4's sources](#c4): **READ**, **DOI**, **NOT READ** (named
only, so this section does not quote or paraphrase its clauses) and **Own
choice**. OSHA 3918 pages are its printed page numbers.

| Rule or value | Source | Label |
|---|---|---|
| Before a change, the MOC procedure must address its technical basis and its impact on safety and health | OSHA 29 CFR 1910.119(l)(2)(i) and (ii) | READ 2026-12-03 |
| A relief device is sized for a written list of scenarios, its relief basis; blocked outlet is one of them | API Standard 521, 7th edition (2020), *Pressure-relieving and Depressuring Systems* | NOT READ (named for the list of scenarios only) |
| Protection by design: with p_max below the design pressure, a blocked outlet is not a credible scenario; at or above it, it is | the reasoning in Background above, with p_max from [C2](#c2) | Own choice; no outside source read yet |
| No relief device on record for a credible scenario is BLOCK; the relief basis has to be on record | OSHA 3918 (2017) p.4 (process safety information lacked information on missing relief devices) and p.8 (many refineries did not have relief system design basis documentation) | READ 2026-12-06 |
| A scenario the relief basis does not list is BLOCK, relief review required | OSHA 3918 p.4, p.8 as above; Berwanger, Kreder and Lee (1999), "Pressure-relief systems: your work isn't done yet", AIChE Spring National Meeting (missing protection for credible scenarios, blocked outlet among them) | READ 2026-12-06; Berwanger READ 2026-12-05 (web page) |
| Pump flow at relieving pressure above the rated capacity is BLOCK (undersized) | OSHA 3918 p.4 (undersized safety relief valves) | READ 2026-12-06 |
| C5 compares capacities and does not size relief valves; sizing stays with the relief engineer | API Standard 520 Part I, sizing and selection of pressure-relieving devices | NOT READ |
| Set pressure against MAWP (one valve; 105 % for an additional valve; 110 % for a supplementary fire valve) and the accumulation allowances in Background | ASME Boiler and Pressure Vessel Code, Section VIII Division 1; Section XIII since the 2021 edition | NOT READ: the values are as commonly stated, to be checked against the code text or by a practitioner. The rule is not applied by the engine or the verifier |
| Wrong set pressures and missing relief protection are common findings | OSHA 3918 p.4 (incorrect relief valve set points); Berwanger et al. (1999): about 40 % of equipment items had at least one relief deficiency; the most common installation problem was a set pressure too high | READ as above. Berwanger: 1999, an audit firm, per equipment item and not per valve. Covered in part: C3 checks a set pressure against the trip and the design pressure; the MAWP rule above is not applied |
| A scenario matches only as `blocked outlet: <pump tag>`; the worst item decides; capacities are compared volumetrically after conversion to SI | none | Own choice |
| Relief analysis as part of management of change | Hellemans (2022), "Management of change and pressure relief analysis", in *Overpressure Protection in the Process Industry*, doi:10.1016/b978-0-323-90956-3.00015-0 | DOI (further reading) |

<a id="c6"></a>
## C6: Trapped-liquid thermal expansion

**Version:** C6-1.3.0 (draft, awaiting verifier sign-off)

**Changes:** C6-1.3.0 (2026-12-11): C6 covers a liquid-full `exchanger`
shell as well as a `line`. The incident this section cites, the Williams
reboiler, is an exchanger shell closed in full of liquid propane; entered as
its real kind, C6 used to skip it (F1 of the real-case replay). The physics is
the same closed liquid volume, and ignoring wall elasticity keeps the estimate
on the high side for a shell as for a pipe. Vessels stay out: they usually
hold a vapour space, which this formula does not model. Three gaps the C6
verifier found on 2026-12-05 are settled in the same version (2026-12-12): a
change to the relief basis alone now runs C6, and C6 reads the relief basis
the change sets, so a change that takes `thermal expansion` off the basis is
checked without it (before, C6 did not run); the basis says β = 0 is rejected,
as the engine always did; and °F (`degF`) is a known unit. Every other line
output is unchanged.

C6-1.2.1 (2026-12-07): a blocked-in or design pressure below
absolute zero, or a temperature at or below absolute zero, is rejected, as the
paragraph on rejected input says. Before, a maximum temperature typed as
−300 °C read as a cooling and the line passed (found by a probe, PR 77).
Output for every physical input is unchanged.

C6-1.2.0 (2026-12-05): κ is taken level by level. What the
change sets wins over the record, and compressibility beats bulk modulus only
at the same level. Before, a recorded compressibility beat a bulk modulus the
change set, so a change to a stiffer liquid was checked with the old κ and
could pass (found by the C6 verifier's differential, gap G2).

C6-1.1.0 (2026-12-05): with no warming (T_max ≤ T_blocked) the
check used to pass at once. It now takes Δp = 0, so p_final = p_blocked, and
compares that with the design pressure like any other case: a line closed in at
3 barg whose design pressure is derated to 2 barg is a BLOCK, not a PASS.

### Question
If a liquid-full section can be closed in at both ends and then warms up
(sun, steam tracing, a hot neighbour, a process change), can its pressure
rise past the design pressure?

### Physics
A closed volume of liquid that is heated by ΔT wants to grow by β ΔT of its
volume (β, the volumetric expansion coefficient); a rigid container does not
let it, so the liquid is compressed instead. With κ the liquid's isothermal
compressibility (1/bulk modulus), constant volume means

  0 = dV/V = β dT − κ dp  ⇒  Δp = (β / κ) · ΔT

and the pressure after warming is

  p_final = p_blocked + (β / κ) · (T_max − T_blocked)

For water near 20 °C, β ≈ 2.1 × 10⁻⁴ K⁻¹ and κ ≈ 4.6 × 10⁻¹⁰ Pa⁻¹, so the
rise is about **4.5 bar per kelvin**: a few degrees of sunshine on a closed-in
line is enough to pass a 10 barg design pressure. That is why short closed-in
sections carry small thermal relief valves. API 521 lists hydraulic (thermal)
expansion of blocked-in liquid among the causes of overpressure.

It has happened. At Williams Olefins, Geismar (2013), heat reached a reboiler
shell full of liquid propane while it was isolated from its relief device, and
the CSB describes "a dramatic pressure rise within the vessel due to liquid
thermal expansion" (CSB 2016, p.5). The shell failed at an internal pressure
the CSB estimates at 674 to 1,212 psig (p.14). The CSB quotes CCPS (2012) that
liquid-full equipment under no-flow conditions is subject to hydraulic
expansion as it warms and needs overpressure protection (p.16).

### Why the estimate is conservative
- **Rigid wall.** The pipe swells a little under pressure and grows with
  temperature, which both make room for the liquid. Leaving them out gives a
  higher Δp than the real one.
- **β at the hot end.** For water and most hydrocarbons β rises with
  temperature (water: about 2.1 × 10⁻⁴ K⁻¹ at 20 °C, about 4.6 × 10⁻⁴ K⁻¹ at
  50 °C). The basis asks for β at T_max, which over-predicts the rise over the
  whole range. A β taken at the cold end would under-predict it.
- **κ at its lowest point in the range.** κ changes much less than β, but
  the direction matters: a smaller κ gives a larger Δp. Water's κ falls as it
  warms up to about 46 °C (its minimum, about 4.42 × 10⁻¹⁰ Pa⁻¹) and rises
  above it. The basis asks for κ at whichever end of the range it is lowest:
  T_max when the whole range is below about 46 °C, T_blocked when it is
  above, and the minimum itself when the range spans it. For other liquids,
  use the datasheet value at the end that gives the smaller κ.

So C6 is a screening check: a PASS is a real pass; a BLOCK means "this needs
thermal relief or a reason it cannot be closed in", not "the pipe will fail".

### Inputs (on the `line` or `exchanger`, overridable by the change)
- `canBeBlockedIn`: true if valves can close the section at both ends while
  it is liquid-full. False: the check passes with nothing to trap.
- `blockedInPressure` (gauge): the pressure when it is closed in (typically
  the pump discharge or settle-out pressure).
- `blockedInTemperature`, `maxTemperature`: the liquid temperature when
  closed in, and the highest it can reach afterwards.
- `thermalExpansionCoeff` (1/K) at `maxTemperature`.
- `compressibility` (1/Pa), or `bulkModulus` (Pa) as its inverse, at the
  point in the range where κ is lowest (bulk modulus highest), as above.
  A change that sets either one replaces both on the record; where both
  are given at the same level, compressibility is used.
- `designPressure`.
- `reliefBasis` with a scenario `thermal expansion` (case and spacing
  ignored) and a PSV on record: the section has thermal relief. A relief
  basis the change sets replaces the one on record.

Temperatures may be in K, degC or degF.

### Verdict
| Condition | Status |
|---|---|
| The change sets none of the inputs above on a line or exchanger, or the item is another kind (vessel, pump, PSV) | check does not apply |
| `canBeBlockedIn` is false | **PASS**: nothing can be trapped |
| `canBeBlockedIn` not recorded | **NEEDS_DATA**: say whether the section can be closed in |
| The relief basis lists `thermal expansion` and its PSV is on record | **PASS**, with Δp shown and a note that the thermal relief valve, not this check, carries the case |
| Any of pressure, temperatures, β, κ or design pressure missing | **NEEDS_DATA** |
| T_max ≤ T_blocked | no rise: Δp = 0 and p_final = p_blocked, compared below |
| p_final at or above design pressure (within one part in 10⁹) | **BLOCK**: trapped liquid can exceed design pressure with no thermal relief |
| Otherwise | **PASS**, with the margin |

Zero or negative β (water at or below 4 °C) or non-positive κ are rejected as
input: the formula above is not the right model there. So are values no plant
can have: a blocked-in or design pressure below absolute zero (under
−1.01325 barg) and a temperature at or below absolute zero (−273.15 °C). A
temperature typed below absolute zero would otherwise read as a cooling and
pass the line.

### What C6 does not do
It does not size a thermal relief valve, model the pipe's elasticity or the
temperature dependence of β and κ across the range, or handle two-phase or
gas-filled sections (gas is far more compressible; this formula does not
apply). A vapour space in the section takes up much of the expansion: the CSB's
Appendix E calculation for two natural gas liquid mixtures notes that the rise
would have been larger had the start been all liquid. So C6 applies to
liquid-full sections only, where its estimate is on the high side: lines and
exchanger shells, not vessels. An exchanger is entered by its shell (or tube)
side that can be closed in; the CSB treats a reboiler shell and its piping as
one volume (App. B p.69), and the same can be entered as one `line`.

### Reference cases
| Section | Data | Expected |
|---|---|---|
| L-101 cooling water, blockable, no TRV | 3 barg at 25 °C, sun to 30 °C, β 3.03e-4 /K and κ 4.48e-10 /Pa (water at 30 °C), design 10 barg | BLOCK: Δp ≈ 33.8 bar, p_final ≈ 36.8 barg ≥ 10 |
| Same, relief basis lists `thermal expansion`, TRV-101 on record | | PASS, note: TRV carries the case |
| Same, `canBeBlockedIn` false | | PASS: nothing to trap |
| Same, warms only 0.1 K | Δp ≈ 0.68 bar, p_final ≈ 3.68 barg | PASS |
| Same, no β | | NEEDS_DATA |
| Same, bulk modulus 2232 MPa given instead of κ | | BLOCK (κ = 1 / bulk modulus) |
| Same, warms 0.5 K, record has κ 4.48e-10 /Pa, the change sets bulk modulus 5580 MPa | Δp = 3.03e-4 × 5.58e9 × 0.5 = 8.45 bar, p_final = 11.45 barg | BLOCK (the old κ would give 3.38 bar and a PASS) |
| Same, T_max = T_blocked | | PASS: no warming, 3 barg < 10 |
| Same, T_max = T_blocked, design pressure derated to 2 barg | | BLOCK: closed in at 3 barg ≥ 2, before any warming |
| Same, `canBeBlockedIn` not recorded | | NEEDS_DATA |
| Same, TRV-101 on record for `thermal expansion`, and the change takes that scenario off the relief basis | | BLOCK: C6 runs on the relief left (c6-012) |
| E-101 exchanger shell with the same data as L-101 (C6-1.3.0) | | BLOCK, same Δp and p_final as L-101 (c6-011) |

<a id="c6-sources"></a>
### Sources
Labels as in [C4's sources](#c4), plus **Own derivation** (worked out in this
section) and **Computed** (a value worked out with the method named). CSB
page numbers are the printed ones.

| Rule or value | Source | Label |
|---|---|---|
| Δp = (β/κ)·ΔT for a closed, rigid, liquid-full volume | definitions of β and κ, written out above | Own derivation |
| Trapped liquid that warms can rupture equipment; the Williams reboiler, isolated from its relief device, failed this way | US CSB (2016), *Williams Geismar Olefins Plant Reboiler Rupture and Fire*, case study 2013-03-I-LA, p.5 (dramatic pressure rise due to liquid thermal expansion), p.14 (failure at an estimated 674 to 1,212 psig) | READ 2026-12-08 |
| Liquid-full equipment under no-flow conditions needs overpressure protection against heating | CCPS (2012), *Guidelines for Engineering Design for Process Safety*, 2nd ed., as quoted by the CSB (2016), p.16 | CSB READ 2026-12-08; the CCPS original NOT READ |
| A second case of heat into an exchanger with no open path to its relief device | 2008 Goodyear Tire and Rubber Company explosion, as cited by the CSB (2016), p.15 | READ 2026-12-08 (CSB's account only) |
| A vapour space tempers the rise; C6 is for liquid-full sections only | US CSB, Appendix E, *Thermal Expansion Estimates, Natural Gas Liquids* (ioMosaic for the CSB, 2018), p.1 | READ 2026-12-05. The appendix does not name its investigation, so it is not tied to an incident here |
| Hydraulic (thermal) expansion of blocked-in liquid is a cause of overpressure | API Standard 521, *Pressure-relieving and Depressuring Systems* | NOT READ (named only) |
| Trapped-liquid overpressure, further reading | Ramirez (2010), "Preventing overpressure hazards from trapped liquids", *Process Safety Progress*, doi:10.1002/prs.10413 | DOI |
| Water at 30 °C: β 3.03 × 10⁻⁴ K⁻¹, κ 4.48 × 10⁻¹⁰ Pa⁻¹; κ lowest near 46 °C at 4.42 × 10⁻¹⁰ Pa⁻¹ | IAPWS-95 via the `iapws` package at 1 atm, and Kell (1975) in `verification/test_c6_properties.py` | Computed 2026-12-05 by the C6 verifier (`verification/c6.py`); agrees to 0.2% |
| β at T_max and κ at its lowest point make the estimate conservative | reasoning above | Own choice |
| A thermal relief valve on record with `thermal expansion` in the relief basis passes the line | none | Own choice: C6 does not size the valve |

---

<a id="input-guard"></a>
## Input guard: values ten times off the record

**Version:** M-1.0.0 (2026-12-12), written in one Claude session with the
engine (`packages/engine/src/magnitude.ts`) and the verifier
(`verification/magnitude.py`); not signed off by either author yet.

### Question
Does the change set a value so far from the plant record that its unit is
probably wrong?

### Why it matters
The checks compute on the value as given. A wrong unit can lower the pressure
they compute, and then they pass. Two such changes got past the red team on
2026-12-11, both allowed at approval with a warning only:
- a specific gravity typed as a density (0.85 kg/m³ for 850) takes P-101 at
  260 mm from C2 BLOCK to C2 PASS;
- a design pressure in psi typed as barg (145 for 10) takes L-101 closed in
  from C6 BLOCK to C6 PASS.

### Rule
It runs on every change, for each value the change sets (in `newSpec` or
`proposedSetpoints`) that the asset's record also holds in the same kind of
unit. The value is refused when either holds:
1. in absolute SI it is at least 10 times the record, or at most a tenth.
   Absolute, so 10 barg written as 145.04 psig is no jump, and 4 °C to 45 °C
   is 1.15 times in kelvin;
2. both are gauge pressures, the record is at least 1 barg and the new value
   is above 0 barg, and compared as gauge it is at least 10 times the record;
   or at most a tenth, for the two fields where lower is the risky direction
   (`suctionPressureMax`, `blockedInPressure`). 1.5 barg typed as 0.15 (MPa)
   is only 2.2 times lower in absolute terms.

### Verdict
| Condition | Status |
|---|---|
| any value refused by the rule | **NEEDS_DATA** (shown as `UNITS`), naming the field, both values and how far apart they are. Every check still runs and shows its result, and a BLOCK stays a BLOCK |
| otherwise | nothing is added |

If the value is right, the plant register is wrong: correct the register, then
check the change again. There is no override on the change itself.

### What it does not do
It does not catch a slip smaller than ten times (bar absolute typed as barg,
say), or a wrong value with nothing on record to compare it with. The register import
lists the same jumps before it saves and leaves the decision to the person.

### Sources
| Rule or value | Source | Label |
|---|---|---|
| Ten times as the threshold | None. The common slips are larger: psi for bar 14.5, specific gravity for kg/m³ 1000, MPa for bar 10, kPa for bar 100. A real change of a pump, vessel or line in service by ten times has not been seen in the cases collected here | Own choice |
| The 1 barg floor, and the two fields checked downward as gauge | none | Own choice (as in the form's unit warning) |

---

<a id="b7"></a>
## B7: Compounding (joint evaluation of open changes)

**Version:** J-1.3.0 (2026-12-12; J-1.2.0 and J-1.1.0 the same day, J-1.0.0 2026-12-11).
J-1.3.0 checks a change's proposed setpoints together with the other changes;
before, they were merged but not laid over another item. It also stops crediting
a relief valve on a flow one change gives when another raises that flow. J-1.2.0 lays over
another asset not only its numbers but also a relief basis its change rewrites or
removes, its routing (`downstream`) and true/false facts such as `canBeBlockedIn`;
before, C2 could credit a relief valve whose basis an approved change had removed.
Written and implemented in one Claude
session with the engine (`packages/engine/src/joint.ts`) and the mirror
(`verification/joint.py`); **not signed off** by either author yet.

### Question
Each check judges one change against the plant record. Two temporary changes
on the same pump can each be allowed, and still exceed a limit together: one raises
the suction pressure, the other fits a larger impeller. Approved one at a
time, nothing stops the second. B7 asks: with every open change on this
pressure path in force at once, does any pressure check still pass?

### A wrapper, not a new check
B7 has no formula of its own. The physics of a combined state is exactly the
physics of C2, C3, C5 and C6; only their inputs change. A new check id would
copy those formulas and need its own verifier for each of them, and the two
copies could drift. So B7 builds the combined state and runs the existing
checks on it, unchanged: each run carries the inner check's own id, formula,
version (`C2-1.4.1`, ...) and verdict rules (the 1e-9 limit rule, the
estimate band, NEEDS_DATA for a missing limit, refused input). B7's version,
J-1.3.0, covers only the composition rules below. Every check's single-change
arithmetic and verdict are unchanged; the existing vectors prove it.

C1 (replacement in kind) and C4 (the clock) are not run jointly: each judges
one change on its own record and has no limit two changes can share.

### Rules
1. **Pressure path.** The groups made of one item and the items it can
   pressurise (its `downstream` list) that contain the candidate's asset, or
   an item whose relief basis names the asset (a relief valve belongs where
   the items it protects belong); plus the asset itself; plus the relief valve
   named in the relief basis of every item in those groups. One hop, as the
   plant model records it.
2. **Open changes.** The caller passes the changes to count (the app: every
   change approved and not yet closed). An overdue temporary change is still
   physically in place, so it counts. The candidate may be among them; each
   change counts once. Changes on assets off the path are ignored. If no other
   change is on the path, nothing compounds: the verdict is PASS with no runs,
   and the change's own verdict stands.
3. **Combined state of one asset.** The changes on that asset (the candidate
   included), sorted by id, merged field by field. A change's fields are its
   `newSpec` with its `proposedSetpoints` over it, as C3 reads them, so a
   setpoint counts the same in either place. Two changes that set a field to the same JSON value
   agree (key order does not matter; 245 mm and 0.245 m do not agree). A field
   set to two different values is a **conflict**: one pump cannot have two
   impellers, so the combined state is not defined and the verdict is
   **NEEDS_DATA**, naming the field, both changes and both values. `oldSpec`
   is not merged: no joint check reads it. Two differences are not conflicts
   (J-1.1.0):
   - an **administrative field** (`supplier`, `purchaseOrder`, `workOrder`,
     `requestedBy`, `notes`, `label`, as in C1): no limit depends on it, and
     two changes nearly always carry different notes;
   - a value **equal to the one on the plant record** (same number and unit)
     beside one that differs from it. A like-for-like 240 mm impeller does not
     move the field, so the 245 mm one is the state to check. If the
     replacement goes in last, the plant is back at its record for that field,
     which is the state each other approval was already checked against.
4. **Runs.** For each asset with a combined change, in tag order, every check
   of C2, C3, C5, C6 that applies to the combined change runs on it, against
   the plant record with every *other* asset's combined numbers (a value
   with a finite number and a unit) laid over that asset's design data.
   The asset's own record is not overlaid: its combined change carries its new
   values, and the record stays the reference (C2 scales the shutoff head from
   the impeller on record). So a derate of a downstream vessel, a smaller
   relief valve, or a derate of a booster pump's casing reaches the C2 and C5
   runs of the pump that feeds it.
   A `flowAtRelievingPressure` one change gives holds for that change alone.
   When another change on the pump raises the flow (C5-1.2.0) and gives none
   itself, the value is read as the record is, a lower bound: it can show a
   relief valve undersized, never large enough. To pass, put the two in one
   change with the flow for both.
5. **Alone.** Each run also lists the same check on each change of that asset
   alone, against the plant record, so the arithmetic shows "PASS alone, BLOCK
   together".
6. **Verdict.** The worst run (BLOCK, NEEDS_DATA, NEEDS_MOC, PASS); PASS when
   no check applies to the combined state. Refused input in any run (or in an
   alone run) refuses the joint evaluation, as `evaluate()` does.

| Condition | Status |
|---|---|
| no other open change on the path | PASS (no runs) |
| two changes set one field to different values | NEEDS_DATA |
| otherwise | the worst check run on the combined state |

### At Approve
A change its own checks allow is checked again with the project's other changes
in force (`apps/forge/backend/core/together.ts`), as the app's in-force ledger
holds them (`apps/forge/backend/core/ledger.ts`). The ledger is an app property
per work item that only the app writes: the gate writes it *pending* before it
reads the others, *approved* when it lets the change through (an approval whose
entry cannot be written is refused), and Close marks it *closed*. So it counts
a change being approved at this same moment, an approved or implemented one, a
temporary one extended back into review with its hardware in, and a permanent
one closed before the register is imported again to show it. An entry stops
counting when its work item is deleted, or rejected before it was ever
*Implemented (PSSR)*: an implemented change whose extension is rejected still
has its hardware in, so it counts until it is reopened and closed. A closed
temporary change leaves at once, through Close or through *Close: temporary
change removed* (which runs no check, so the gate reads it from the work item's
status and changelog), and a pending entry left by a gate run that never finished is
ignored after five minutes. Changes approved before the ledger existed still
count by status, *Approved* or *Implemented (PSSR)* matched without case.
Approve refuses it when the joint verdict is BLOCK or
NEEDS_DATA, as it does for the change's own verdict, and shows the joint
arithmetic: the open changes, the combined state of each asset, any value laid
over another asset, "alone" and "together", then the inner check's lines.
Counting only approved changes means the *second* Approve is the one refused;
the first was right on what was approved then. The gate takes each approved
change from its approval record, which only the app can write, so editing an
approved item does not hide it. The panel, the explorer and the tools show the
same joint line, and the verdict record keeps the changes that counted, so a
replay reproduces the refusal. Close does not run it.

### What B7 does not do
- It does not follow a path further than the plant model's one hop (a pump
  that feeds a vessel that feeds a line).
- It does not decide which change should give way: it refuses the one being
  approved, and says which others are in force.
- It does not compute "the others already block without this one": if the
  approved changes alone already exceed a limit, the candidate is refused with
  them, and the runs show it.
- It does not count a change still in review that was never approved. A
  change returned to draft after approval still counts (its hardware may be
  in) until it is closed, rejected or deleted.
- On a workflow without the MOC statuses, approval is the transition into
  Done: the ledger then counts the change until a Close the app validates,
  which such a workflow does not have, so it keeps counting until it is
  rejected or deleted. That refuses more, never less.
- Two approvals at the same moment that together exceed a limit are both
  refused (each sees the other pending); approve one again and it goes
  through.

### Reference cases (test vectors j-001..013, `test-vectors/b7-joint.json`)
P-101 (1.5 barg suction, 850 kg/m³, H₀ 95 m at 240 mm) feeds E-101 (design
10 barg). MOC-201 raises the suction to 1.9 barg: p_max = 1.9 + 7.9216 =
9.8216 barg. MOC-202 fits a 245 mm impeller with a vendor H₀ of 99 m:
p_max = 1.5 + 8.2551 = 9.7551 barg. Each alone is below the limit but inside
the 10% band, so NEEDS_MOC, which Approve allows. Together: 1.9 + 850 × 9.81 × 99 Pa
= 1.9 + 8.2551 = 10.1551 barg ≥ 10 barg, **BLOCK** (C2), and C5 BLOCKs too
(E-101's relief basis does not list a blocked outlet of P-101).

| Vector | Case | Joint status |
|---|---|---|
| j-001 | the two changes above | BLOCK (C2, C5) |
| j-002 | the only other open change is on P-102's path | PASS, no runs |
| j-003 | two changes fit 245 mm and 250 mm impellers | NEEDS_DATA (1 conflict) |
| j-004 | E-101 derated to 9.8 barg (C3 PASS alone) with MOC-201: 9.8216 ≥ 9.8 | BLOCK (C2, C5) |
| j-005 | two changes set the same suction | NEEDS_MOC |
| j-006 | affinity-law 245 mm impeller with MOC-201, E-101 at 11 barg: 10.1551 barg within 10% on an estimate | NEEDS_DATA |
| j-007 | j-001 with the candidate also listed as open | BLOCK, counted once |
| j-008 | the sample pair: a 260 mm impeller on its vendor curve (H₀ 100 m), then suction 1.9 barg: 1.9 + 8.3385 = 10.2385 barg | BLOCK (C2, C5) |
| j-009 | a like-for-like 240 mm impeller beside the 245 mm one | NEEDS_MOC |
| j-010 | two changes with different notes and suppliers | NEEDS_MOC |
| j-011 | proposed setpoints on two items: E-101's high alarm to 9.5 barg, PSV-101's set pressure to 9 barg | BLOCK (C3) |
| j-012 | E-101's high alarm set to 9 barg by one change and proposed at 9.5 barg by another | NEEDS_DATA (1 conflict) |
| j-013 | j-001 with PSV-101 (30 m³/h) covering the blocked outlet and 22 m³/h given for the 245 mm impeller alone | NEEDS_DATA (C2, C5) |

### Tests
`packages/engine/test/b7-joint.test.ts` (the vectors, the arithmetic lines,
order independence, a booster pump in series, the path); and in
`verification/`, `test_joint_vectors.py` and `test_joint_differential.py`
(2,000 seeded random sets of open changes through both, compared on the
verdict, path, contributing changes, conflict count, every run with its
"alone" statuses, and C2's p_max and H₀ to 1e-9).
