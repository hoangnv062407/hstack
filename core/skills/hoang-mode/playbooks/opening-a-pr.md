### Opening a PR

Use when the operator authorizes PR publication. For Benny, apply its policy (verify via Local Overrides on the merchant storefront, `wizz-support` / `Live - Wizz Support`, or `hoang2nd` local dev; use staging only when theme-independent and merchant prerequisites are missing — never fall back to staging for theme conflicts).

Work from a git worktree off trunk, and keep unrelated work out of it. Rebase into small, landable commits. Run the bundled [deslop](../../deslop/SKILL.md) over the diff before commit. For Benny runs, also run `/no-comments` (Comment Sicko) on the final source diff and keep test files and test-only changes out of the PR.

Use a technical title without customer names, emails, or credentials. When the run originates from a Help Scout ticket, put the Help Scout ticket URL in the PR body (`--body "<helpscout-ticket-url>"`); when there is no ticket URL, leave the PR body empty (`--body ""`). Return verification evidence privately.

Stack follow-ups by base branch. Use `gh pr create --draft --title "<technical summary>" --body "<helpscout-ticket-url>"` (or `--body ""` when there is no ticket URL) with the verified repository, base, and head. Check for an existing draft before creation and verify the resulting PR state. Opening a draft does not start a babysit.
