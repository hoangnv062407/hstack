---
name: swarm
description: "Fan out N parallel workers, drain them, and return one report. Use for /swarm, 'swarm this', or parallel coverage, races, gauntlets, and exploration."
disable-model-invocation: true
---

# Swarm

## Start

Open a todolist with one entry per phase before launching anything.

1. Frame
2. Fan out
3. Aggregate
4. Report

## Phase A: Frame

1. State the done predicate and the artifact or report the swarm must return.
2. Choose the shape. Partition into slices, race N workers on identical briefs, or mix both. For a race or mixed shape, declare `first pass`, `rank all`, or `best-of` before spawning.
3. Pick the worker model from the `swarm workers` line in `~/.cursor/rules/hstack-models.mdc`. If the rule or that line is missing, or set to `auto` or `inherit-parent`, omit `model` (or use the host's inherit setting) so workers inherit the parent model. If the active harness rejects an override slug, fall back to the parent/default model and say so. For a model race, name each arm's host-valid model up front. Pick each subagent's reasoning level for the job, per the Subagents section of the **hoang-mode** skill.
4. Separate read-only workers from writer workers:
   - Give each writer worker its own isolated worktree or branch at the exact base SHA, plus its own writable output path.
   - Keep shared single-tenant resources serialized: do not run parallel workers against the same Shopify dev store, Shopify CLI dev server/ports, store metafields/app config, local database, Chrome DevTools MCP session, or extension deploy. Fan out offline/pure work (review, research, source edits in isolated worktrees, builds, unit tests); run live storefront, browser, and deploy verification sequentially at the coordinator (or grant exclusive ownership to one worker).
   - For Shopify Theme App Extensions or projects with committed minified assets (e.g. `extensions/*/assets/`), keep parallel writer edits scoped to source files (`frontend/`, `app/`, `blocks/*.liquid`, tests) and let the coordinator run the final bundle build once after integrating diffs.
   - When workers verify or measure commits, each brief names the exact SHAs. A measurement brief also names the method (sample count, what one sample is, order). For Shopify storefront or extension tasks, briefs also name the scope to record (V1/V2, theme/market/locale, test-mode state, and build/test status). Workers record all required metadata in their result.

## Phase B: Fan out

Spawn all N workers in parallel in one turn using the `Swarm fan-out` mapping in the active harness adapter (read-only role for discovery/review; isolated writer role in its own worktree/branch for edits; background execution when supported).

Every brief stands alone. Include the goal, scope, exact slice or race arm, how to verify, and what to report. Reports use `PASS`, `ISSUES`, or `BLOCKED` with evidence. A worker that can prove a defect reports `ISSUES` and lists every issue it can prove, not only the first.

If a worker drops out, proceed with N-1 and note it.

## Phase C: Aggregate

Read the terminal results. Drop a result that does not record the SHAs, method, or required scope its brief names, and respawn that worker once. After a second miss, record a gap. A gap does not count as a pass. For coverage, every required slice needs a result. For a race, apply the selection rule declared up front. Use first pass, rank all, or best-of. Do not paste raw worker dumps.

When writers edited source files, integrate accepted diffs in the coordinator workspace before running shared-resource verification or final extension builds.

## Phase D: Report

Return one consolidated in-chat report with a result table, issue one-liners, gaps or dropouts, and the race rule when used.
