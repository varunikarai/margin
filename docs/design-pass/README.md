# Design pass, 2026-12-06: before and after

Margin used by hand on the dev site as each kind of user (proposer, approver, auditor, admin, someone seeing it cold), on every demo verdict. Screenshots are from Jira in Chrome; `before/` is dev 8.9.0, `after/` is dev 8.10.0 and 8.11.0.

| What was wrong | Before | After | PR |
|---|---|---|---|
| A NEEDS_DATA item (approval refused) showed a green "WITHIN" gauge, the same as an item that may be approved | [before/04](before/04-moc18-needs-data-green-gauge.jpg), [before/14](before/14-plant6-needs-moc-same-gauge.jpg) | [after/04](after/04-moc18-not-confirmed-add-data.jpg): NOT CONFIRMED, "headroom on an estimate" | #88 |
| Gauge titles led with check codes ("C2 · E-101 design pressure") | [before/02](before/02-moc13-block-panel.jpg) | [after/02](after/02-moc13-block-plain-gauge.jpg): "Pump shutoff pressure vs E-101 design pressure (C2)" | #88 |
| In the narrow panel the gauge lozenge was cut off ("WITHIN · ESTIM...") | [before/16](before/16-moc14-lozenge-truncated.jpg) | [after/16](after/16-moc14-lozenge-full.jpg) | #91 |
| On the overdue bypass, two red notices came before the verdict | [before/06](before/06-moc17-notices-above-verdict.jpg) | [after/06](after/06-moc17-verdict-first.jpg): verdict and Next first | #87 |
| From NEEDS_DATA nothing pointed at the missing value; the form invited copying the head on record; a save changed the verdict without a word | [before/11](before/11-plant6-needs-data.jpg), [before/12](before/12-plant6-form-no-hint.jpg), [before/13](before/13-plant6-after-save-scrolled.jpg) | [after/04](after/04-moc18-not-confirmed-add-data.jpg) "Add the missing data", [after/12](after/12-moc18-form-field-waiting.jpg) "The check is waiting for this…", [after/14](after/14-plant6-needs-moc-saved-note.jpg) "NEEDS_DATA → NEEDS_MOC, may be approved" | #89 |
| Typing a CSV into the register page dropped characters | [before/10](before/10-register-typed-csv-dropped.jpg) | [after/10](after/10-register-typed-csv-kept.jpg): every line kept, the real problem reported | #84 |

Seen and left for a later pass: the refusal flag in Jira is a block of arithmetic ([before/07](before/07-moc13-refusal-flag.jpg)); the panel takes 6 to 10 seconds to load ([before/01](before/01-moc13-first-load-spinner.jpg)); the verdict history repeats identical rows; an exceeded bar is black rather than red; the register page tells a Jira admin to redeploy ([before/09](before/09-register-page.jpg)).

The NEEDS_DATA → vendor head → re-check run was done on PLANT-6, a copy of the 245 mm change, so the demo items stayed as seeded.
