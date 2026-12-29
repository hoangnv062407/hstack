---
name: setup-benny
description: Install, configure, and verify the Benny watcher, Help Scout intake, and shared support-to-fix workflow in a target workspace.
disable-model-invocation: true
---

# Set up Benny

Read the bundled Benny policy and the [Help Scout intake guide](../../../../docs/guide/07-helpscout-intake.md). Benny's watcher claims authorized requests and launches the configured runner. In the runner, Help Scout intake prepares the handoff and Benny uses the shared Bug fix playbook for repro, diagnosis, repair, and verification.

## 1. Prepare the target workspace

- Identify the workspace, host, GitHub repository, and base branch where the runner will actually operate. Determine whether this is a new install or an update.
- Install or refresh the hstack package for that host using its adapter. Preserve unrelated workspace settings and reconcile local edits to managed files. Keep the team's configuration, feature map, and private environment file outside the generated package.
- From a fresh session launched with the configured runner and workspace, verify resolution of the installed Help Scout intake skill, Help Scout agent or its inline role fallback, Benny reproduction skill, bundled policy, and shared Bug fix playbook. Confirm the installed package includes the intake and preflight scripts, and the control and feature-map references. Resolve references from the installed workspace rather than depending on paths from the setup session.

## 2. Configure the project and watcher

- Create or update the workspace-owned JSON using the bundled `templates/configuration.example.json`. Confirm the repository in `OWNER/REPO` form, base branch, exact Help Scout HTTPS origin, and intended mailbox. For Shopify staging, confirm a team-owned exact HTTPS origin, an observable staging marker with selector, attribute and value, and a project-relative feature map. Replace sample values with validated project values.
- Fill the user-facing [feature map](../reproduce-and-fix-issues/references/feature-map.example.md). Record how to start a baseline or patched preview from a worktree, identify its running revision, isolate side effects, and reset fixtures. For each supported staging feature, record entry points, browser actions, selectors, states, prerequisites, and evidence. Confirm the repository's approved local commands for symptoms that can be reproduced locally.
- Configure `HSTACK_HELPSCOUT_MAILBOX_ID`, `HSTACK_HELPSCOUT_OPERATOR_IDS`, the scan start and persistent state directory, and the supported Help Scout credentials per the intake guide. Verify the numeric mailbox ID corresponds to the mailbox in the project configuration. Keep the state directory private and preserve it across updates and restarts.
- Set `HSTACK_BENNY_RUNNER` and `HSTACK_BENNY_WORKSPACE` to absolute paths. For multiple apps, set `HSTACK_BENNY_APP_ROUTES` to an absolute path to a JSON object mapping app IDs to absolute Benny configuration paths. Use `HSTACK_BENNY_CONFIGURATION` for a single-app watcher. Set `HSTACK_BENNY_RUNNER_ARGS` to a JSON string array of host arguments before the prompt. Confirm the runner accepts the acknowledgement key through the generated prompt, inherits the intended environment, and can use the workspace's tools under its normal permissions.
- Keep credentials in the private environment file or secret management. Use stable installed workspace paths for the runner and configuration. On Windows standardize on the repo `.env` file (matching `watch-helpscout.ps1`) and keep the original watcher state when refreshing configuration.

## 3. Verify capabilities

- Run the bundled preflight helper from the target workspace with the actual config path and the `validate` subcommand. Run `git check-ref-format --branch` for the configured base and verify that the runner can read that ref and use an isolated worktree.
- Check that Help Scout credentials can read the intended mailbox and conversations. Confirm the authorized operator list and the ability to acknowledge a trigger with an internal note and update that same receipt-owned note. For manual triage, verify the selected Help Scout URL and conversation ID in the authenticated Chrome session.
- Within the runner, verify direct Chrome DevTools MCP attachment and read the active page. For storefront checks follow the [control procedure](../reproduce-and-fix-issues/references/control-adapter.md). Run preflight before navigating and verify the observed origin and environment marker before interaction. Confirm the preview revision, UI actions, reset, and staging-only integration behavior using a harmless fixture.
- Confirm screenshot and recording capture, cleanup, and access to the configured evidence destination for Help Scout staging requests. Verify draft PR capability for workspaces that handle repository fixes. Report concrete capability failures for the affected workflow step.

## 4. Verify dispatch and enablement

- For a new installation or configuration change, inspect the existing watcher status and use one watcher for the mailbox and state directory. Start or restart live processing only when authorized. Use the intake guide's start, status, stop, and log locations on Windows.
- With authorization, use a test mailbox or a harmless evidence-only `[hstack]` note from an allowlisted operator. Confirm the watcher creates one acknowledgement, passes its key to the runner, and the runner resumes that exact conversation and note. Verify a rescan does not dispatch the same trigger again.
- Confirm intake supplies a ready handoff or a specific missing-input report. For a ready handoff, observe Benny run the appropriate repro and update only the owned note with the observed outcome and approved evidence. For an evidence-only test, verify the run ends after evidence collection.
- Verify that an unauthorized trigger or a failed target preflight cannot start repro. Check watcher errors, the runner outcome, and the final owned note. Record the exact test outcome and any blockers before enabling normal ticket traffic.
