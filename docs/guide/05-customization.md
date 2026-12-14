# Customizing hstack

> Vietnamese: [Read this page in Vietnamese](../vi/guide/05-tuy-chinh.md)

| What you want to change | Source to edit |
| --- | --- |
| Shared behavior of a skill or playbook | `core/skills/` |
| Agent roles | `core/agents/` |
| How a host invokes tools, models, worktrees, or skills | `adapters/` |
| Benny triage, preflight, or publication rules | `automations/benny/` |
| Package names, versions, or metadata | `manifests/` |
| User documentation | `docs/` |

When adding a skill, put `SKILL.md` in a directory whose name matches the frontmatter `name` field. Use lowercase words joined by hyphens. A good description states when the skill applies. Put examples and further reading next to the skill and link them with relative paths so the files travel with the bundle.

To tune models per role, run the setup skill on the target harness (`/hstack:hstack-setup`, `/hstack-setup`, or `$hstack-setup`; see the [syntax table](01-installation.md#3-invocation-syntax-per-harness)). Roles that are not configured keep the harness's sensible default. When a group of reviewers shares a repository, share only model overrides that both hosts understand.

After editing the source, rebuild and run `--check`. Confirm the skill appears in the intended harness. If you changed a tool-invocation step or an app journey, run that step in its real environment. The `dist/` directory is owned by the generator and is recreated from the source.
