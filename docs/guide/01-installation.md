# Installing hstack

This guide walks through installing the complete `hstack` bundle (engineering skills, playbooks, and the Benny workflow) from scratch on a local machine.

> Vietnamese: [Read this page in Vietnamese](../vi/guide/01-cai-dat.md)

## 1. System requirements

Prepare the following tools before building and installing:

| Component | Requirement | Used for |
| --- | --- | --- |
| Node.js | Version 22 or later | The `build-harnesses.mjs` generator, the Help Scout watcher, and every Benny script. |
| Git & GitHub CLI (`gh`) | Installed, with `gh auth login` completed | Creating linked worktrees and opening draft PRs after a fix. |
| Package managers | `npm` (default) and `pnpm` (when working with repos such as `buy-box-app`) | Installing dependencies and building inside a worktree. |
| Python 3 + Pillow | `pip install pillow` | The `annotate-evidence.py` script for cropping and annotating screenshots. |
| `ffmpeg` | Available on `PATH` | Trimming and compressing MP4 evidence files below 10 MB. |
| Google Chrome (Windows) | English UI, with a profile already signed in to Help Scout, the Shopify Partner/Dev Dashboard, the staging store, and a Shop test account | Chrome DevTools MCP and the helper that accepts the `Allow remote debugging?` dialog. |
| Harness / Runner CLI | Claude Code (`claude.exe`), Codex CLI, Cursor, Antigravity, or Command Code (`cmdc`), signed in | Running skills and the background Benny agent. |

Check the Node.js version with `node -v`. If it is below 22, install a newer release before continuing.

## 2. One-command installation

From the `hstack` source directory, run:

```sh
npm run setup
```

Or call the script directly, without npm:

```sh
node scripts/setup.mjs
```

`setup.mjs` performs these steps in order:

1. Checks for Node.js 22 or later.
2. Creates `.env` from `.env.example` when `.env` is missing. An existing file is never overwritten.
3. Builds `dist/` from `core/`, `adapters/`, `automations/benny/`, `manifests/`, and `docs/`.
4. Installs or syncs into every harness detected on the machine:
   - **Claude Code**: registers the `hstack-local` marketplace pointing at `dist/claude-code` and installs `hstack@hstack-local` at user scope. Later builds update it when content changes.
   - **Cursor**: syncs into `~/.cursor/plugins/local/hstack/`.
   - **Codex CLI**: syncs `hstack-*` skills and agents into `~/.agents/` and `~/.codex/agents/`.
   - **Antigravity**: syncs into `~/.gemini/config/`.
   - **Command Code**: syncs `hstack-*` skills and agents into `~/.commandcode/skills/` and `~/.commandcode/agents/`, with docs in `~/.commandcode/hstack/`.

Useful flags:

| Flag | Effect |
| --- | --- |
| `--check` | Verify that `dist/` matches the source; do not build or install. |
| `--skip-build` | Skip the build and only print the environment summary and invocation syntax. |
| `--no-env` | Do not create `.env` from `.env.example`. |
| `--help` | Show usage. |

To build manually instead, use the generator directly:

```sh
node scripts/build-harnesses.mjs --build-only   # write dist/ only, no installation
node scripts/build-harnesses.mjs                # build, then install/sync every detected harness
node scripts/build-harnesses.mjs --check        # confirm dist/ matches the source
```

### Updating after editing hstack

After changing the source, run:

```sh
npm run build
```

This rebuilds `dist/`, updates the Claude Code plugin when content changes, syncs Cursor/Codex/Antigravity/Command Code, and schedules a Help Scout watcher update when the watcher is running. Open a new session to use the new build (Benny opens a fresh session for every ticket).

## 3. Invocation syntax per harness

Skill names in the source and documentation always use the `hstack-<name>` form. Only the invocation prefix changes per harness:

| Harness | Syntax | Help example | Model setup example |
| --- | --- | --- | --- |
| Claude Code | `/hstack:<skill-name>` | `/hstack:hstack-help` | `/hstack:hstack-setup` |
| Cursor | `/hstack-<skill-name>` | `/hstack-help` | `/hstack-setup` |
| Codex CLI | `$hstack-<skill-name>` | `$hstack-help` | `$hstack-setup` |
| Antigravity | `/hstack-<skill-name>` | `/hstack-help` | `/hstack-setup` |
| Command Code | `/hstack-<skill-name>` | `/hstack-help` | `/hstack-setup` |

The generator writes the matching syntax into every bundled `SKILL.md`, agent, and Benny document. When adding documentation, write skill names as `hstack-<name>` in prose and consult the table above for a concrete command, so the `/hstack-mode`-on-the-wrong-harness problem does not return.

### Manual installation per harness (fallback)

Use this section when `setup.mjs` does not detect a harness or when you need to install on a machine that cannot run the script.

| Harness | Installation | Help skill |
| --- | --- | --- |
| Cursor | Copy the contents of `dist/cursor/` into `~/.cursor/plugins/local/hstack/`, then enable hstack in Customize. | `/hstack-help` |
| Claude Code | From the hstack source, run `claude --plugin-dir ./dist/claude-code` to try it; or add the local marketplace and install as shown below. | `/hstack:hstack-help` |
| Codex CLI | From `dist/codex/`, copy `.agents/skills/hstack-*`, `.agents/hstack/`, and `.codex/agents/hstack-*.toml` into the target workspace. Merge the generated `AGENTS.md` guidance into the existing file. | `$hstack-help` or select it via `/skills` |
| Antigravity | From `dist/antigravity/`, copy `.agents/skills/hstack-*`, `.agents/hstack/`, and `.agents/agents/hstack-*.md` into the target workspace. Merge the generated `.agents/AGENTS.md` guidance into the existing file. | `/hstack-help` |
| Command Code | From `dist/command-code/`, copy `.commandcode/skills/hstack-*`, `.commandcode/hstack/`, and `.commandcode/agents/hstack-*.md` into the target workspace, or copy them into `~/.commandcode/` for every project. Merge `.commandcode/AGENTS.md` when installing in a workspace. | `/hstack-help` |

For Claude Code, if you prefer a local marketplace, run these two commands from the `hstack` source directory:

```sh
claude plugin marketplace add ./dist/claude-code
claude plugin install hstack@hstack-local --scope user
```

If one repository uses both Codex and Antigravity, install the shared skill and documentation tree once and keep both agent directories. The `hstack-*` names let hstack coexist with pstack.

## 4. Configuring Chrome DevTools MCP (for Benny and browser verification)

Prefer the official `chrome-devtools-mcp@latest` package (from v1.16+ it provides `mock_network` and `remove_network_mock` for verifying local assets instead of `override_file`). Install it globally for fast startup, or run it through `npx`:

```sh
npm install -g chrome-devtools-mcp@latest
```

On Windows, Benny must attach Chrome DevTools MCP to the Chrome window that is already signed in (do not use `isolatedContext` for a ticket run). To accept Chrome's `Allow remote debugging?` confirmation automatically and enable the local file override tools:

- Point the `chrome-devtools` MCP server command at the `benny/scripts/chrome-mcp-with-consent.mjs` wrapper in the installed bundle (or `automations/benny/scripts/chrome-mcp-with-consent.mjs`).
- Pass `--autoConnect`, `--category-network-mocks`, and `--filesystem-root <workspace>` (so `mock_network` can read build files under `.benny-worktrees/`).
- Set `MCP_TIMEOUT=60000` in `.env` to avoid timeouts when Shopify or Admin pages load slowly.

Example MCP configuration (replace absolute paths with your machine's):

```json
{
  "mcpServers": {
    "chrome-devtools": {
      "command": "node",
      "args": [
        "C:/Users/<user>/.claude/plugins/cache/hstack-local/hstack/<version>/hstack/benny/scripts/chrome-mcp-with-consent.mjs",
        "chrome-devtools-mcp",
        "--autoConnect",
        "--category-network-mocks",
        "--filesystem-root",
        "D:/Code/Agapi",
        "--no-usage-statistics"
      ]
    }
  }
}
```

## 5. Quick check after installation

Run these commands to confirm the environment is ready:

```sh
node -v
python -c "import PIL; print(PIL.__version__)"
ffmpeg -version
gh auth status
```

Then open a new harness session and invoke the help skill using the [syntax table](#3-invocation-syntax-per-harness) to confirm the skills loaded. Call `list_pages` through Chrome DevTools MCP to confirm the browser connection works. To change the default model per role, invoke the setup skill (`/hstack:hstack-setup`, `/hstack-setup`, or `$hstack-setup`, depending on the harness).

- [Next · Using hstack-mode](02-hstack-mode.md)
- [Benny setup and per-app configuration](04-benny-workflow.md)
