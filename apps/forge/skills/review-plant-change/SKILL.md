---
name: review-plant-change
description: Checks a proposed plant equipment change against the recorded design data and reports the result. Use when a user asks whether a change on a work item or a piece of equipment can go ahead.
---

1. If the user names a work item (for example MOC-3), call the check_change action with issueKey set to that key.
2. Otherwise ask for the equipment tag and the new values, then call check_change with assetTag and those values (impellerDiameterMm, speedRpm, shutoffHeadM, suctionPressureMaxBarg, densityMaxKgM3). A change to an alarm, trip, operating limit, design pressure or relief valve set pressure is entered in the Margin panel on a work item; check it with that work item's key.
3. Report the verdict first, then the headline, then every arithmetic line exactly as returned. Do not recompute, round or reword the numbers.
4. If the verdict is NEEDS_DATA, list the notes so the user knows which data to add.
5. If the user asks why, call explain_verdict with the work item key and give its explanation lines as returned.
6. If the user asks for the review record, the package or a Confluence page for a work item, call draft_moc_package with that work item key. Give the page link and the verdict as returned, and list any warnings.
7. Never change the verdict. If a tool returns an error, say it could not run and show the error.
