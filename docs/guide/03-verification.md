# Verification and opening a draft PR

> Vietnamese: [Read this page in Vietnamese](../vi/guide/03-kiem-chung.md)

Record a behavior that distinguishes the broken build from the correct one before you start. For UI bugs, record the path, viewport, exact action, observed state, and any related network requests. For a CLI or backend, run the command or journey through the real runtime and keep enough output to compare.

1. Run the original build and record the symptom. For Benny, reproduce on the merchant's actual storefront (using `mock_network`, `wizz-support` tagged-account test, or `Live - Wizz Support` draft theme), on `hoang2nd` local dev for Admin/backend changes, or on Shopify staging (`production-ykwcxpee`) when the scenario is theme-independent and merchant prerequisites are missing (never fall back to staging for theme conflicts).
2. Apply the fix in the isolated worktree (pre-created by the watcher). Run the relevant project checks, keep test files local (never commit test files to a Benny PR), and run `/no-comments` (Comment Sicko) on the final source diff before publishing. Confirm the preview is serving the right revision.
3. Repeat the journey under equivalent conditions. Check adjacent flows that may be affected, such as the success path, input errors, or the mobile layout when the ticket mentions them.
4. Record before and after results, the revision, the check commands, and the limits of the evidence. Store logs, raw captures, reviewed evidence, and temp files under `HSTACK_BENNY_RUN_DIR` (`logs/`, `raw/`, `evidence/`, `tmp/`). For bugs that involve a downstream integration, observe that staging integration or test event sink directly.

You can create a `verify-<app>` skill with `hstack-create-verification-skill` to capture how to run the app, the fixtures, and the main journeys. When a property must be proven within a model, use `hstack-create-formal-verification-skill`.

When the user has asked for publication, the [PR-opening playbook](../../core/skills/hoang-mode/playbooks/opening-a-pr.md) requires a draft, a technical title, and the Help Scout ticket URL in the body (or empty when there is no ticket URL). Keep support evidence in its own channel and confirm the draft state after opening it. The policy for Help Scout tickets is in the [Benny policy](../../automations/benny/policy.md).
