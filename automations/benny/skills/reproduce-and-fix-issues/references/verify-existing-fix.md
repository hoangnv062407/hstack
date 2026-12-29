# Verify an existing fix

Use this verification-only workflow strictly when checking an **unmerged / pre-production** fix (for example, an open PR or local commit not yet deployed to production) using isolated worktrees. Keep the artifact, its branch, and its PR untouched.

> **Not for `[verify]` runs on production:** When running `[verify]` for a fix that is already merged and deployed on production/live, verify directly on the target or live storefront without creating worktrees or reproducing an old pre-fix baseline.

## Select the artifact and revisions

- Require an open or merged PR with relevant changes, or a merged commit whose diff addresses the symptom. A ticket status, branch name, or claim alone is insufficient.
- Prefer a qualifying artifact linked from the ticket. If several qualify, record why the chosen one best matches the report.
- For an open PR, pin the relevant base SHA and exact PR head SHA. For a merged fix, pin a buildable pre-fix revision that represents the old behavior and the exact merged revision containing the fix. Record the PR or commit URL and both SHAs.
- Use isolated worktrees. Record equivalent build settings, relevant feature configuration, fixtures, and services for both runs. If the baseline and patch cannot be compared reliably, report the specific limitation.

## Measure the baseline

1. Start the pinned baseline and confirm its running revision. For storefront issues, use the approved Shopify staging preview, [Chrome DevTools procedure](control-adapter.md), preflight checks, and the relevant feature map entry.
2. Execute the ticket's exact journey and record the state that distinguishes the defect. For a local issue, run the exact test, CLI command, or local runtime interaction that exposes the reported behavior. Record the input and output.
3. Reset to equivalent starting conditions and repeat. For storefront runs, collect the [required baseline evidence](control-adapter.md#evidence-for-help-scout) and a read-only cross-check such as a response field, persisted state, or staging event. For local runs, keep separate runtime outputs for both attempts.
4. Continue to patched verification when the baseline shows the same defect twice. For evidence-only requests, finish after baseline evidence collection. Share only approved, redacted evidence through the coordinator.

## Measure the patched revision

1. Start the pinned patched revision on the same surface and confirm the running SHA. For storefront runs, recheck staging identity and prepare the required evidence capture.
2. Run the baseline journey once from an equivalent reset state. Verify that the defect is absent and that the expected behavior appears. Collect the same screenshot and state cross-check for storefront runs, or the corresponding runtime outputs for local runs.
3. Exercise affected adjacent paths and relevant mobile or theme variants. Inspect console and network health for storefront runs, or run scoped regression checks for local runs. Record any coverage gaps and distinguish a build failure from a measured behavior failure.
4. After the first patched attempt and relevant regression checks pass, reset again and record a separate browser replay. Repeat the same journey and validate its outcome again. Keep separate outputs for a local check without a browser. Use the after clip as fix evidence only if the recorded replay passes.

## Report the outcome

- **Verified**. Both baseline attempts showed the defect and both patched attempts showed the expected state. Include the artifact link, revisions, exact actions, before and after evidence, and adjacent checks.
- **Failed**. The defect persists on the patched build, the expected state is missing, or a regression is observed. Include the precise failed check and link the existing artifact.
- **Blocked or inconclusive**. Identify what could not be measured, such as an unreproduced baseline, unavailable preview, ambiguous running revision, or missing evidence for a downstream effect.

The coordinator maps the result to the receipt-owned Help Scout note. Use done for verified results or completed evidence-only requests, failed for measured failures, and blocked for missing prerequisites or inconclusive runs. Retain approved baseline evidence when adding patched evidence. Apply the parent workflow's evidence levels. Verification of a PR on staging can establish `fix_prepared`. Use `verified_live` only with separate production proof. Verification of an existing artifact ends with this result and creates no competing patch or PR.

## Clean up

Stop processes started for both runs. Reset only synthetic fixtures created for verification. Remove temporary worktrees, profiles, and captures according to workspace retention rules, preserving user changes and approved evidence.
