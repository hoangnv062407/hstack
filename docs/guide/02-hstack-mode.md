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
| Add new behavior | Feature |
| Change structure while keeping current behavior | Refactoring |
| Diagnose slowness with a concrete measurement | Perf issue |
| Estimate or split a change into phases | Multi-phase plan |

Read the [router and playbook list](../../core/skills/hoang-mode/SKILL.md) for the conditions that select each branch. When the topic changes mid-session, say explicitly that this is new work and state the new goal so the router can re-select a playbook.

Invoke a skill directly when you already know which operation you need. `hstack-architect` sketches data structures and module boundaries. `hstack-tdd` drives a change with behavior tests. `hstack-deslop` reviews the diff before a commit. The principles in the router help the agent decide which step needs a prototype, a measurement, or an independent cross-check.

For Help Scout tickets, start with [Benny](04-benny-workflow.md) so the run uses the right tab, the right staging environment, and the right publication permissions.
