# Command Code adapter

Read the [shared conventions](shared.md).

| Intent | Command Code |
| --- | --- |
| Bundled skill | Invoke `/hstack-…` or read the installed `SKILL.md`. Personal skills live in `~/.commandcode/skills/`; workspace skills live in `.commandcode/skills/`. When `hstack/` is present in the workspace, read `hstack/dist/command-code/.commandcode/hstack/...` (in-workspace) instead of `~/.commandcode/hstack/...` to avoid `outside workspace` read errors. |
| Task / subagent type | Use the `agent` tool with `subagent_type` set to `hstack-hoang-agent`, `hstack-comment-sicko`, or `hstack-helpscout-agent`. The bundled agent files restrict read-only roles with `tools`. Use the read-only `explore` agent for investigation when it fits. |
| Swarm fan-out | Spawn parallel workers in one turn with `agent` and `run_in_background: true` (`subagent_type: "explore"` for read-only; `"hstack-hoang-agent"` in a dedicated worktree from `enter_worktree` or `git worktree add` for writers), and collect results with `agent_output`. Keep Chrome DevTools MCP and live Shopify store verification on the coordinator. |
| Shared-code repair workers | Use the read-only `explore` agent or a read-only reviewer for investigation, and `hstack-hoang-agent` inside the run-owned worktree for implementation. Keep the brief scoped to the worktree and review the returned diff. |
| Cloud / branch | Use the `enter_worktree` tool or `git worktree add -b <branch> <path> <base-sha>`; give each worker the exact worktree and base SHA. |
| Background, resume, attachments | Start background agents with `run_in_background: true` and collect them with `agent_output`. Pass file paths in the brief when an attachment is supplied. |
| Model and reasoning | Use `/model` and `/effort` for the session, or set `model` and `reasoningEffort` in an agent file. Keep optional role overrides in `~/.commandcode/hstack/hstack-models.md` using ids from `cmdc --list-models`. |
| Questions, plans, and workspace rules | Use `ask_user_question` and plan mode (`shift+tab`, `/plan`, or `enter_plan_mode`). Workspace memory lives in `AGENTS.md` or `.commandcode/AGENTS.md`; workspace skills live in `.commandcode/skills/`. |
| History and PRs | Use the current workspace's history, `/review`, and `gh` for GitHub operations. Cursor cloud status, Bugbot triggers, and Cursor Automations require Cursor. |
