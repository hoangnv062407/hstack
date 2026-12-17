# Cursor adapter

Read the [shared conventions](shared.md).

- Invoke `/hstack-…` or read the installed skill. Use the available subagent tool and the bundled `hstack-hoang-agent` or `hstack-comment-sicko` roles. Use read-only tool permissions for discovery when available.
- Swarm fan-out: spawn parallel workers with `subagent_type: generalPurpose` (or a read-only role) and `run_in_background: true`; use `environment: "cloud"` with `cloud_base_branch` when authorized, or `environment: "local"` with Git worktrees.
- Isolate parallel writers with Git worktrees. Use cloud delegation only when authorized. Run Benny in the local authenticated session.
- Use Cursor's planning and question tools if available. Keep optional role settings in `~/.cursor/rules/hstack-models.mdc`. Workspace skills and rules live in `.cursor/skills/` and `.cursor/rules/`.
- Use the current workspace's exposed transcript path.
