# Harness adapters

> Vietnamese: [Read this page in Vietnamese](../vi/harness/README.md)

Playbooks share the same goals and completion conditions. An adapter only tells the agent how to perform those actions with the tools of the current session, such as invoking another skill, delegating to a subagent, or splitting a worktree.

| File | Contents |
| --- | --- |
| [Shared conventions](../../adapters/shared.md) | Opening bundled skills, scoped delegation, verification through Chrome DevTools MCP, and applying the Benny policy. |
| [Cursor](../../adapters/cursor.md) | Cursor slash commands, subagents, model rules, and workspace paths. |
| [Claude Code](../../adapters/claude-code.md) | The plugin namespace, the `Agent` tool, worktree isolation, and Claude Code model rules. |
| [Codex CLI](../../adapters/codex.md) | Calling skills with `$`, TOML agents, `AGENTS.md`, worktrees, and running a read-only worker through `codex exec`. |
| [Antigravity](../../adapters/antigravity.md) | Markdown agents, the `.agents/` directory, worktrees, and running a separate `agy` session when authorized. |
| [Command Code](../../adapters/command-code.md) | `/hstack-…` skills, `.commandcode/` paths, the `agent` tool, worktrees, model and effort settings, and `AGENTS.md`. |

The generator inserts a link to `harness.md` into every built `SKILL.md`. The Cursor, Claude Code, and Command Code bundles point directly at their own adapter. The Codex and Antigravity workspace bundles share one page that selects Codex or Antigravity, so the skill and documentation tree can be installed once.

Adapters are guidance for the agent. Real permissions come from the harness, the sandbox, and the session's MCP configuration. When a tool or model field is unavailable on the host, read the shared conventions to choose the matching behavior or record the missing evidence.
