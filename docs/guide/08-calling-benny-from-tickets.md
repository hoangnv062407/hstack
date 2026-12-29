# Calling Benny from a Help Scout ticket

> Vietnamese: [Read this page in Vietnamese](../vi/guide/08-goi-benny-tu-ticket.md)

This guide is for support staff who submit requests to Benny through an Internal Note. Use the [watcher operations guide](07-helpscout-intake.md) to install, grant permissions, or troubleshoot the system.

## Sending the first request

1. Open a ticket in the mailbox hstack is watching.
2. Choose **Note** in Help Scout to compose an internal note.
3. Put `[hstack]` at the start of the note. If you know the app, put `[app-id]` immediately after it. Use the IDs in the table below.
4. Write the work to do, the expected result, and the limits on what may change. Add the page, product, reproduction steps, or existing evidence when they are not clear from the ticket.
5. Click **Add Note**. The watcher creates its own internal note to acknowledge the request and update progress. Open the ticket to read the latest update.

The account writing the note must have its **Help Scout User ID** in `HSTACK_HELPSCOUT_OPERATOR_IDS`. The operator manages this list. Submit requests only while the watcher is running and the ticket is in the configured mailbox. The watcher also applies the scan start point and ticket-number filter when the operator enabled that filter.

## Syntax reference

| Element | Required | Usage |
| --- | --- | --- |
| `[hstack]` | Yes | Put it at the start of the Internal Note. The syntax accepts upper or lower case. |
| `[app-id]` | Recommended when the app is known | Put it immediately after `[hstack]` and use the lowercase ID from the routing table. The watcher uses this ID to schedule the run before the runner starts. |
| `[verify]` | Optional mode | Verification-only run for a merged PR or fix already on production/live (skips the queue, creates no worktree, makes no code edits or permanent CS Dashboard changes). |
| Request body | Yes, so Benny knows what to do | State the goal, the action to reproduce, the actual behavior, the expected behavior, and the scope of allowed changes. Benny also reads the ticket history. |
| `[silent]` | Optional | Disables the @mention when this run completes. With `[hstack]`, put it after the app ID. With `[continue]` or `[resume]`, put it after the command. |
| `[status]` | Standalone command | Post an Internal Note containing only this command to see the latest state and phase. |
| `[usage]` | Standalone command | Post an Internal Note containing only this command to see the time and tokens of each runner session on the ticket. |
| `[stop]` | Standalone command | Stop this ticket's running or queued runs. |
| `[pause]` | Standalone command | Pause this ticket's running or queued runs while preserving the runner session and worktree for `[resume]`. |
| `[continue]` | Standalone command | Create a new runner session that resumes the most recent unfinished run on this ticket. |
| `[resume]` | Standalone command | Resume the exact runner session and worktree of the most recent paused run on this ticket. |

```text
[hstack] [cart-drawer] Investigate the add-to-cart error. Reproduce it using the video in the ticket, fix it, and verify the same flow. Use Internal Notes only.
```

Typing `[hstack]` in a customer reply, in a customer message, or in the middle of a note does not trigger the watcher. A new Internal Note with a valid `[hstack]` is a new request. The watcher records the conversation ID and note ID pair, so scanning the same note again does not create another run.

### App IDs

These are the 10 IDs in the watcher's current routing table. Use the value in the **Syntax** column to run against a project.

| App | App ID | Syntax | Help Scout tag | Benny config file |
| --- | --- | --- | --- | --- |
| Snapcart / Cart Drawer | `cart-drawer` | `[hstack] [cart-drawer]` | `snapcart` | `cart-drawer.json` |
| Add to Cart | `add-to-cart` | `[hstack] [add-to-cart]` | `atc` | `add-to-cart.json` |
| BOGO+ | `bogo-plus` | `[hstack] [bogo-plus]` | `bogo` | `bogo-plus.json` |
| Snap Buy Block / Buy Box App | `buy-box-app` | `[hstack] [buy-box-app]` | `snapbuyblock`, `snapbuybox` | `buy-box-app.json` |
| Snap B2B | `snap-b2b` | `[hstack] [snap-b2b]` | `snapb2b` | `snap-b2b.json` |
| Snap COD | `snap-cod` | `[hstack] [snap-cod]` | `snapcod` | `snap-cod.json` |
| Snap Coupon | `snap-coupon` | `[hstack] [snap-coupon]` | `snapcoupon` | `snap-coupon.json` |
| Snapprice | `snap-price` | `[hstack] [snap-price]` | `snapprice` | `snap-price.json` |
| Wi2B B2B Wholesale Pricing | `wi2b` | `[hstack] [wi2b]` | No dedicated tag found yet | `wi2b.json` |
| SnapNoti / Wizz Notification X | `wizz-notification-x` | `[hstack] [wizz-notification-x]` | `snapnoti` | `wizz-notification-x.json` |

The tags in the table were found on Help Scout. Wi2B has its own app ID even though no dedicated tag was found. If a ticket is about Wi2B, use `[wi2b]`. The watcher currently reads the **app ID in the note** to select the project. For example, a ticket tagged `snapcart` still needs `[cart-drawer]` in the note to enter the Snapcart queue. For other installations, get the ID from the JSON file specified by `HSTACK_BENNY_APP_ROUTES`.

If the app is unknown, use `[hstack]` and provide identifying clues such as the feature, page, or widget name. A note without a valid app ID runs on its own so Benny can classify it. If the specified app conflicts with the ticket, Benny stops the app-dependent work at the classification step.

## Queue and states

The watcher usually scans about every **20 seconds**, plus the time needed to process a scan. Acknowledgment and the runner start are separate milestones.

- **Same project or same ticket** runs execute in the order the watcher accepted them. Two app IDs that point at the same Benny config share a queue.
- **Different projects** may run in parallel. For example, a `[cart-drawer]` run and a `[bogo-plus]` run may run side by side when both are routed and neither is waiting behind a standalone run.
- **Unknown project** runs on its own. A note with only `[hstack]` may wait for earlier runs and may also hold later runs.

| State | Meaning |
| --- | --- |
| **Request received** | The watcher recorded the note. Claude may still be waiting for its turn. |
| **Queued** | The note shows the position and the ticket the run is waiting for. Position 1 is the next run in the waiting group. The position and ticket ID update as the queue advances. |
| **Running** | Claude has started. Benny updates the same note when the phase changes or the current work changes. |
| **Blocked** | Benny needs a concrete condition to continue, such as the correct preview link, access, or missing evidence. |
| **Failed** | The run hit an error, or the runner exited without recording a final result. |
| **Stopped** | The operator requested a stop. The runner exited, or the run was stopped while still queued. |
| **Paused** | The operator paused the run with `[pause]`. The runner session and worktree (including uncommitted edits) are preserved so `[resume]` can continue in place. |
| **Completed** | Benny recorded a result within the requested scope. Read the **Verification** section to see what was observed on the draft, staging, or live storefront. |

For example, if #71563 is running and two runs are queued behind it, the last one may show **"Queued. Position 2 in the queue. Waiting for ticket #71563 to finish."** When the next run starts, the note changes to **Position 1** and shows the new running ticket.

A result note may contain the sections **Problem**, **Cause**, **Changes**, **Verification**, **Remaining**, and **Links**. Check **Remaining** to see exactly what still needs to be supplied. Links are labeled things like **Draft preview**, **Before video**, **After video**, or **Pull request**.

Benny records the phase and current work, for example **"Running. Reproduce · Trying to add four books to the cart on the Hyperion page."** When it moves to repair, the same note may change to **"Running. Source fix · Fixing the multi-tier automatic gift flow in GoalOrder.js."** Phases vary by job and include triage, reproduction, cause investigation, source or configuration changes, verification, and handoff.

## Getting pinged when done

Benny saves the result by default, then uses the Help Scout Inbox API to ping the request author when the run reaches **Completed**. Benny looks up the account's `mention` handle and uses `@handle` in an internal note. With `[continue]` or `[resume]`, the recipient is the author of the continuation note. **Blocked**, **Failed**, **Stopped**, or **Paused** runs update the state note. If handle lookup or mention delivery fails, the reason appears in the result note.

To disable the ping for one run, use `[silent]`. Example:

```text
[hstack] [cart-drawer] [silent] Only verify the fix and record the result in an Internal Note.
```

```text
[continue] [silent]
```

```text
[resume] [silent]
```

## Checking status and usage

Post a new Internal Note containing only one of the two commands below. The watcher replies with an Internal Note when it scans the ticket. Both commands use the same operator permission as `[hstack]` and run inside the watcher, so they do not start Claude or wait for a run to finish.

```text
[status]
```

`[status]` prefers the running and queued runs. For a running run, it shows the recorded phase, the current work, and the latest Claude action it can read from the transcript, such as **Latest action: Running the build to check the fix**. When the ticket has no running or queued runs, the command returns the most recent run.

```text
[usage]
```

`[usage]` reports each Claude run on the ticket and sums the numbers in the **Total** row.

| Benny run | State | Claude time | Input | Cache write | Cache read | Output | Total tokens |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Run 1 | Completed | 4 min 10 s | 1,000 | 500 | 2,000 | 300 | 3,800 |
| Run 2 | Running | 2 min 30 s | 600 | 200 | 1,000 | 200 | 2,000 |
| **Total** | | **6 min 40 s** | **1,600** | **700** | **3,000** | **500** | **5,800** |

These numbers are illustrative. Time is measured from the runner start and includes time Claude spends waiting for tools. Queue time is not included. Total tokens sum the four token columns, including subagent usage present in the Claude log. A running run has a provisional count. A dash (**—**) means missing data, and the **Total** row sums only what was recorded.

## Stopping, pausing, and continuing a run

Post a separate Internal Note in the ticket you need to control. These commands use the same operator permission as `[hstack]`.

```text
[stop]
```

The watcher requests a stop for runs accepted before the command on that exact ticket, including the running run and queued runs. The command note confirms that the stop request was sent. A stopped run's note changes to **Stopped** once the runner exits or the queued run is canceled. The watcher then continues other queued tickets. Changes saved before the stop remain.

```text
[pause]
```

The watcher pauses running or queued runs on that ticket without cleaning up the worktree, and saves the runner `sessionId` in the run receipt. The run's note changes to **Paused**, and any uncommitted local edits in the worktree are preserved for resumption.

```text
[continue]
```

The watcher creates a **new** run from the ticket's most recent unfinished run, such as a **Blocked**, **Failed**, or **Stopped** run. Benny receives the original request, the app ID in the request, the ticket history, and the old progress note to check what was done and continue the rest. The new run has its own note and usage numbers. If the most recent run is completed or the ticket already has an active run, the watcher explains why and does not create a new run.

```text
[resume]
```

The watcher finds the ticket's most recent **Paused** run and restarts that exact prior session (`--resume <sessionId>`) on the same worktree under a new request key, so the agent continues from where it stopped with all existing worktree edits intact rather than starting fresh like `[continue]`.

For example, when a run was blocked for a missing theme preview, add the link in a normal Internal Note, then post a separate note containing `[continue]`. When you want to pause mid-run and later continue the exact same session, use `[pause]` and then `[resume]`.

## Example library

### Reproduce and collect evidence

```text
[hstack] [snap-price] Only reproduce the bug and collect evidence. On the product page in the ticket, check the Elf Approved badge in the top-left corner on desktop and mobile. The customer reports the badge appears twice. Record the theme checked, the result on each device, and attach a video when possible. Do not fix or publish.
```

### Investigate, fix, and verify

```text
[hstack] [cart-drawer] Investigate the bug where clicking Add to cart does not open the drawer. Use the exact product and steps in the ticket. If it reproduces, fix it within the necessary scope and check both the main button and the sticky button. Record the cause, the verification environment, and evidence links. Use Internal Notes only.
```

### Prepare a draft for someone else to review

```text
[hstack] [bogo-plus] Investigate why Mix & Match appears in the theme editor but disappears on the product page. If a theme change is needed, use a draft to test. Do not publish. Send the preview link, before and after results, and note whether the preview requires admin access.
```

### Verify an existing fix

```text
[hstack] [snap-cod] Only verify the fix already prepared in the ticket. Re-run the exact steps the customer reported in the environment named in the ticket. Record which steps pass, which still fail, and the evidence. Do not make any additional changes.
```

### Unknown app

```text
[hstack] Identify the relevant app first. The customer sees a popup when adding a variant to the cart, but the ticket does not say which app owns the popup. Use the video and product link in the ticket to classify it. If several possibilities remain, state exactly what information is needed.
```

### Continue after access or a preview link arrives

```text
[hstack] [snap-price] Continue the previous run. The customer supplied the correct theme preview link in the Internal Note immediately above. Use the existing result, re-check the bug on the exact product, and record the result.
```

### Test the ping without investigating

```text
[hstack] TEST completion mention only. Mark this test done and ping the author. Do not investigate or change the storefront or repository. Use internal notes only.
```

Use the ping-test example only on a ticket approved for testing. The test run is still a real request in the queue.

## When the result differs from expectations

| Situation | What to check |
| --- | --- |
| No acknowledgment note appears | Confirm this is an Internal Note, `[hstack]` is at the start, you are in the operator list, and the ticket belongs to the watched inbox. If it still does not appear after a scan cycle, send the ticket number and note time to the operator. |
| The request was received but waits a long time | Check the queue state. If the note shows only **Received**, the operator can match the request ID against the Claude process and logs. Check the app ID if you expected two projects to run in parallel. |
| Benny needs more data | Supply the exact page, product, reproduction steps, theme preview, or permission named in the **Remaining** section. When the old run has ended and you want to retry, write a new Internal Note with `[hstack]` and reference the old result. |
| You want to stop a running run | Post `[stop]` on that ticket and read the confirmation note. Wait for **Stopped** before checking what was saved. |
| You want to continue an interrupted run | Add any missing information, then post `[continue]` on the same ticket. |
| The run completed but no ping arrived | Check whether the trigger note contains `[silent]`, then check the @mention note and Help Scout notifications. If the result note reports a handle-lookup or mention-delivery error, send the request ID to the operator. |

While a run is queued or running, avoid posting the same command again. If you need to add context for people watching the ticket, use an Internal Note that does not start with `[hstack]`. When you want to start a new run, state what changed compared with the previous run.
