# Using hstack-mode

> Vietnamese: [Read this page in Vietnamese](../vi/guide/02-dung-hstack-mode.md)

`hstack-mode` reads the goal, picks a playbook, and calls the skills each step needs. Use the [per-harness syntax table](01-installation.md#3-invocation-syntax-per-harness) in the installation guide and replace `hstack-help` with `hstack-mode`.

A good request states the behavior that is wrong or missing, a completion condition that can pass or fail, and the limits on what may change. For example, in Codex:

```text
$hstack-mode Investigate why the filter loses its selection after a page reload.
Reproduce with test data, then fix it in a separate worktree.
Done when the filter keeps its selection after reload and the clear-filter flow still works.
```

| Task | Playbook usually used |
| --- | --- |
| Explain behavior or find the cause | Investigation |
| Reproduce and fix a bug with a concrete symptom | Bug fix |
| Add new behavior | [Feature](#developing-a-new-feature) |
| Change structure while keeping current behavior | Refactoring |
| Diagnose slowness with a concrete measurement | Perf issue |
| Estimate or split a change into phases | Multi-phase plan |

Read the [router and playbook list](../../core/skills/hoang-mode/SKILL.md) for the conditions that select each branch. When the topic changes mid-session, say explicitly that this is new work and state the new goal so the router can re-select a playbook.

Invoke a skill directly when you already know which operation you need. `hstack-architect` sketches data structures and module boundaries. `hstack-tdd` drives a change with behavior tests. `hstack-deslop` reviews the diff before a commit. The principles in the router help the agent decide which step needs a prototype, a measurement, or an independent cross-check.

## Developing a new feature

Use the Feature playbook when the request adds behavior that does not exist yet. It treats design as the main risk: trace the subsystem, settle the shape with `architect`, split the work into verifiable units, delegate implementation, then verify on the surface users actually use.

Write the request with:

- **The new behavior** and who uses it.
- **An acceptance check** that can pass or fail, not just a description.
- **What must stay byte-identical** in existing flows.
- **The allowed scope**: files, app, and environment.

Example (Codex syntax; use the [per-harness prefix](01-installation.md#3-invocation-syntax-per-harness) elsewhere):

```text
$hstack-mode Add per-shop delivery-date hints to the cart drawer.
Read the existing cart-render path first. Keep current totals and gift logic byte-identical.
Done when the hint shows the next available date for the shop's timezone, the empty-cart flow still renders, and the mobile drawer keeps its current layout.
```

What happens next:

1. `hstack-mode` traces the affected subsystem and runs the `architect` skill for the data shape and module boundary.
2. It writes a throughput checkpoint: blocking steps first, independent workstreams, shared mutable state, and the smallest safe split.
3. It delegates the implementation to a feature-model subagent with a concrete scope, or to `arena` when several designs are plausible.
4. It verifies on the real surface: UI through Chrome DevTools MCP, CLI through the runtime, backend through its API or event log.
5. It builds and runs the adversarial matrix below, fanning the scenarios out to workers and fixing what they prove.
6. It rebases into small ordered commits and runs the PR playbook.

### Adversarial feature testing

A new feature is not done when the happy path works. Build a scenario matrix, fan it out, and run it on the real surface before calling the feature done.

| Area | Cases to cover |
| --- | --- |
| UI/UX | desktop and mobile, empty/loading/error/success states, long text, locale and timezone, keyboard and accessibility, FOUC/z-index/scroll-lock, rapid clicks and races, CLS/LCP/INP |
| Core behavior | happy path, boundary values, invalid input, permissions, refresh and persistence, defaults and feature flags |
| Cross-feature | interactions with discounts, gifts, cart, checkout, other apps or blocks; shared `localStorage`, metafields, and cart properties; precedence and duplicate payloads |
| Regression | existing flows that must stay byte-identical, plus adjacent flows named in the ticket |

**Fan out the scenario writers.** Use `hstack-swarm` (or direct `hstack-hoang-agent` delegates) to give each worker one slice: UI/UX, functional boundaries, cross-feature integration, and failure injection. Every brief names the scope, how to drive the app, the evidence to return, and requires a `PASS`, `ISSUES`, or `BLOCKED` result. A worker that can prove a defect reports every issue it can prove, with reproduction steps and evidence.

**Run, don't read.** Workers exercise their scoped local/CLI/source runtime checks (keep Chrome DevTools MCP and live Shopify store verification on the coordinator). When a case will be re-run, write it as a durable scenario or script. A gap is reported as a gap; the case is never weakened to make it pass.

**Gate and keep.** Fix what the matrix finds, re-run it, and keep the cases that proved real bugs. Turn them into a project-local verification skill with `hstack-create-verification-skill`; its feature map and `cross-feature-interactions.md` / `perf-and-ui-ux.md` files are where those scenarios live for the next change. The feature is done only when the matrix passes on the named surfaces, cross-feature cases pass, and the regression set is unchanged.

Example request that asks for the matrix (Codex syntax):

```text
$hstack-mode Add per-shop delivery-date hints to the cart drawer.
Read the existing cart-render path first. Keep current totals and gift logic byte-identical.
Then build and run an adversarial test matrix:
UI/UX states, functional boundaries, cross-feature interactions with discounts, gifts, cart, and checkout, and failure injection.
Spawn a worker per slice. Each worker drives the real storefront and returns PASS, ISSUES, or BLOCKED with evidence and reproducible edge cases.
Done when the matrix passes on desktop and mobile, the regression set is unchanged, and the durable cases are saved in verify-<app>.
```

Verification is part of the feature, not a follow-up. Read [03 · Verification and draft PR](03-verification.md) for the evidence bar. If the design is contested, ask `hstack-mode` to run `interrogate` before shipping.

For Help Scout tickets, start with [Benny](04-benny-workflow.md) so the run uses the right tab, the right staging environment, and the right publication permissions.
