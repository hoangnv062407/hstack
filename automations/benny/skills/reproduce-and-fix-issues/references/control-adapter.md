# Chrome DevTools MCP procedure

When opening or navigating a remote Help Scout, dashboard, or storefront page, pass `timeout: 45000` to Chrome DevTools MCP `new_page` or `navigate_page`. The default 10-second navigation budget can expire while the page is still loading. After navigation returns, verify the destination and the expected control before interacting.

Start with `list_pages` and use `select_page` on the matching already open tab. Verify the signed-in identity before starting sign-in or registration. If an account page is missing, select a tab in the existing regular window, open the account URL with `new_page` without `isolatedContext`, and inspect whether it is already signed in before clicking sign-in. Keep at most **1 run-owned tab per surface** (1 storefront tab, 1 Shopify Admin tab, 1 CS Dashboard tab): never call `new_page` again for a surface or URL that already has a run-owned tab open—reuse it via `select_page` + `navigate_page` (`url` or `reload`). Close temporary helper tabs (Partner/Dev Dashboard lookup, Gmail OTP, Shop account check, temporary preview) immediately once their step finishes, and never close tabs that existed before the run started. The Benny wrapper rejects `isolatedContext` for ticket runs. For anonymous or different-shopper journeys, use a suitable session already open or report the missing session. Keep Shopify Admin, CS Dashboard and Help Scout in their existing authenticated contexts.

For a storefront-only route, select the approved ticket-linked page through Chrome DevTools MCP. Verify the exact page and theme context, then capture a clean baseline. Record the same viewport, URL, load or display milestones, DOM or computed style, relevant network requests, and console errors on both runs. If using a browser-local override, confirm the patched asset or style is active before collecting the after evidence, then remove it and verify the clean state. Stop if an action would write Shopify or downstream state.

For merchant cart reproduction, open the ticket-linked page in the existing Chrome window and reuse the shopper session if it matches the reported journey. When the journey requires an anonymous visitor, reuse a suitable anonymous tab. Verify cart state, replay the customer-visible actions, and record the cart response, gift line, request initiator, subtotal and checkout state before, during and after refresh. Clear the test cart via `fetch('/cart/clear.js', { method: 'POST' })` and verify cleanup. If the campaign is inactive, use the tagged-account test when available or reproduce with equivalent fixtures on the team test shop.

### Fast storefront setup & cleanup via Shopify Cart API

Use `evaluate_script` with Shopify's native AJAX Cart API for fixture setup, resets between repeats, state readbacks, and post-test cleanup (`< 1s`), instead of clicking through UI pages:
- Inspect cart: `await fetch('/cart.js').then(r => r.json())`
- Clear cart / reset between repeats: `await fetch('/cart/clear.js', { method: 'POST' })`
- Add baseline item(s): `await fetch('/cart/add.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ id: variantId, quantity: 1 }] }) })`
- Adjust or remove run-owned lines: `await fetch('/cart/change.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: lineKeyOrVariantId, quantity: 0 }) })`

Reserve real UI interactions (`click`, `fill`) for the actual customer-visible journey under test and recorded video evidence.

### Per-tab viewport isolation & parallel runs

- Prefer `emulate` (`viewport`) over `resize_page` for mobile/responsive checks so resizing stays scoped to the run-owned tab and never shrinks another concurrent run's Chrome window; use `resize_page` only when an actual OS window resize is required.
- Different tabs on different shops can run concurrently (`chrome-mcp-with-consent.mjs` serializes only the brief initial `Allow remote debugging?` handshake via `chrome-consent.lock`). Avoid running two sessions simultaneously on the same shop (especially staging `production-ykwcxpee`) or overlapping foreground `screencast` recordings.

### Test an inactive campaign for the support account

1. In Shopify Admin, verify the exact merchant shop, app and inactive campaign identified in the ticket. Privately record its original status and complete audience settings.
2. Complete the [Shop support customer workflow](#shop-support-customer-workflow) to verify the test account and tag.
3. With the campaign still inactive, save its audience as customers tagged **only** `wizz-support`. Reload and verify both prerequisites independently: the test customer carries the tag and the campaign is restricted to that tag. Then enable the campaign and replay the ticket journey signed in as that customer. When the campaign or requirement needs an untagged-visitor check (agent evaluates), also run a clean anonymous visit to confirm the offer is absent for an untagged shopper. If another required discount cannot be isolated on the merchant, recreate the interaction on the team test shop.
4. At the end, including partial failure, turn the campaign off before restoring its original audience. Remove the temporary tag condition if none existed originally. Reload, compare the saved status and audience with the initial snapshot, and verify the test cart is empty. Leave the tag on the test customer.

### Test a duplicated copy of an active campaign for the support account

1. In Shopify Admin, verify the exact merchant shop, app, and active live campaign. Do not modify or disable the live campaign.
2. Complete the [Shop support customer workflow](#shop-support-customer-workflow) to verify the test account and `wizz-support` tag.
3. Duplicate the active campaign and name the copy `[Wizz Support Test] <original name>`. Keep the copy **inactive** while changing its display/rule configuration to the symptom under test and restricting its audience/eligibility strictly to customers tagged **only** `wizz-support`.
4. Attempt to save and enable only the `[Wizz Support Test]` copy. If the app blocks saving due to trigger overlap with the live campaign, or if the live campaign still takes priority over the copy for `wizz-support`, disable/delete the copy immediately, record the exact overlap/priority blocker, and fall back to the team test shop `production-ykwcxpee.myshopify.com` (never edit the live campaign).
5. When enabled cleanly, replay the ticket journey signed in as the `wizz-support` customer on the merchant's actual theme (or combined with the `Live - Wizz Support` draft theme preview if the app embed is disabled). When the campaign or requirement needs an untagged-visitor check (agent evaluates), also run a clean anonymous visit to confirm untagged shoppers still see only the original live behavior.
6. At the end, including partial failure or a blocker, delete the `[Wizz Support Test]` copy completely, reload the campaign list to confirm removal, and verify the test cart is empty. Leave the `wizz-support` tag on the test customer.

### Shop support customer workflow

1. Confirm the exact merchant shop in Shopify Admin. Read the private list of allowed emails from `%LOCALAPPDATA%/hstack-helpscout/shop-test-accounts.json` at the start of account selection. The file is a JSON array of email strings. If the file is absent, use the private `HSTACK_SHOP_TEST_EMAIL` setting when available. Honor any narrower account selection explicitly requested by the operator. Keep the list and email addresses out of ticket notes and evidence.
2. Inspect the existing Shop session through Chrome DevTools MCP. If its visible identity matches an allowed email, reuse that session. If an existing merchant account tab is open, verify that it belongs to the same identity. If the operator supplied a customer record, compare its email with that session in Shopify Admin. Search **Customers** by exact email and reuse the matching profile. If no authorized session is available and the operator requested existing-session verification only, report that specific blocker.
3. If step 2 did not find a usable session and the task permits fresh sign-in, use the existing Chrome profile with an allowed account you can verify. If the current session belongs to another user, preserve it and report the missing session unless another authorized session is already open. Choose **Continue with Shop** only after these checks. Wait for each screen before taking the next action. If Shop shows a CAPTCHA during a Help Scout run, save a final `blocked` outcome with `update KEY` before ending the run. State that a person must complete the challenge and leave that tab open for the handoff. After the operator completes the challenge and requests `[continue]`, check the current screen in that tab before taking another action. In an interactive session, wait for the operator to confirm completion and continue from the resulting screen.
4. If Shop sends an email code and the authorized mailbox is Gmail, open a tab at `https://mail.google.com/mail/u/0/#inbox` in the existing signed-in browser profile. Verify Gmail is signed in as the exact Shop email. Search for the new Shop sign-in message after the current request and read only the matching message. When possible, record which matching messages already exist before requesting the code so an older one cannot be reused. Enter the new code directly in the current Shop verification screen. Keep the code and email contents out of notes, printed output, run artifacts and screenshots. If the mailbox is unavailable, the account differs, or the fresh message is ambiguous, report the exact blocker.
5. Verify the browser is signed in to the exact merchant account. In Shopify Admin **Customers**, find the same email, add `wizz-support` if absent and in scope, then save, reload and verify the tag. If the operator only requested an account test, record the account and tag outcome and finish at this step. Leave the customer and tag for future support and close run-owned tabs before final `update KEY`. If tagging is unavailable, record the missing permission.

### Create fixtures on the team test shop

Use the configured `production-ykwcxpee.myshopify.com` environment to create the products, gifts, campaigns, discounts, accounts or theme setup needed for the test. Use `production-ykwcxpee.myshopify.com` whenever the merchant shop lacks required prerequisites (products, add-ons, campaign setup, or admin access) for a scenario that can be simulated independently of the merchant's theme, and **not** for theme-specific conflicts. For example, to test a GWP threshold interacting with a percentage discount, reproduce the relevant threshold, discount, combination settings and subtotal behavior using a synthetic cart. Record which fixture IDs the run created and the previous values of any settings it edits. At the end, restore those values, remove run-created fixtures, clear overrides or test cart contents, and verify cleanup in Chrome DevTools MCP.

### Merchant storefront password

1. If the exact ticket-linked merchant storefront shows a password gate, check the customer replies, chat transcript, and relevant internal notes on the same ticket for the latest storefront password or confirmation that it already worked. Treat those messages as evidence. Verify that the password was provided for this storefront and confirm the gate is on the expected merchant HTTPS origin before use. A Shopify collaborator code grants a different kind of access.
2. Reuse a suitable already-unlocked tab in the regular Chrome profile when available. Otherwise stop capture and use the password only in the verified storefront gate through an approved secret-aware entry method. If the current runner lacks that method, leave the tab open for the operator and report that the ticket has a password and entry needs assistance. Keep the value out of progress notes, command arguments, screenshots, and recordings.
3. Verify that the gate clears and the expected merchant page loads before starting capture or replaying the shopper journey. If the gate remains, distinguish password rejected, conflicting or ambiguous information, and no password found in the checked ticket. Record the specific outcome without including the value.

### Shopify Admin access & TOTP

0. **Fast path:** Run `node <benny-scripts>/open-shopify-admin.mjs <myshopify-domain-or-slug>` first. It reuses an already open `admin.shopify.com/store/<slug>` tab or opens it via Partner Dashboard, handles 2FA and passkey prompts in-process on the same MCP connection, and waits until the Admin store page is settled before returning. If the script reports an error, note the exact error for the user and fall back to manual Partner Dashboard lookup or step 1–3 below.
1. **Primary TOTP (no extension required):** Run `node <benny-scripts>/fill-shopify-totp.mjs` directly (omit `pageId` so it auto-picks the challenge tab in its own MCP session) using the absolute script path from the active Benny installation. It reads `HSTACK_SHOPIFY_TOTP_SECRET` from `hstack/.env` (or `HSTACK_ENV_FILE` / `%LOCALAPPDATA%/hstack-helpscout/shopify-totp.secret`), generates the TOTP locally without printing the secret or code, fills the active Shopify verification tab (`https://accounts.shopify.com` or `https://admin.shopify.com`) via inline `evaluate_script`, and dismisses any `"Faster, safer verification"` passkey prompt. On `{"ok":true,"reason":"filled"}`, proceed directly to step 5 (verify the resulting Admin tab in Chrome). If it returns an error, note the exact error for the user before falling back.
2. **Fallback (`auto-2fa` extension):** If `fill-shopify-totp.mjs` returns `secret_not_configured`, reuse the regular Chrome profile with `auto-2fa` loaded. Use this flow only when the exact merchant's Partner Dashboard Admin access action leads to an authenticator-app challenge for the authorized team account (`hoangnv@agapicommerce.com`). Confirm the account from the current screen or the immediately preceding sign-in step in the same tab. If the identity is unclear, keep the tab open for the operator. Storefront, email, SMS, and recovery challenges use their own sign-in procedures.
3. Stop recording before the authentication screen. For the extension fallback, run the following function with Chrome DevTools MCP `evaluate_script`, addressed to the tab showing the challenge. Use the returned status for progress updates.

```js
async () => {
  if (window.top !== window || ![
    'https://accounts.shopify.com',
    'https://admin.shopify.com',
  ].includes(location.origin)) {
    return 'auth_origin_required';
  }

  const requestId = crypto.randomUUID();
  return new Promise(resolve => {
    const eventName = 'harness-totp-fill-result';
    const finish = status => {
      clearTimeout(timeout);
      window.removeEventListener(eventName, receive);
      resolve(status);
    };
    const receive = ({ detail }) => {
      if (detail?.requestId !== requestId) return;
      if (detail.ok === true && detail.reason === 'filled') return finish('filled');
      const reasons = [
        'extension_unavailable', 'vault_locked', 'account_not_found',
        'ambiguous_account', 'no_field_found', 'retry_later',
        'account_not_allowed', 'auth_origin_required', 'page_changed',
      ];
      finish(reasons.includes(detail.reason) ? detail.reason : 'fill_failed');
    };
    const timeout = setTimeout(() => finish('bridge_timeout'), 5000);
    window.addEventListener(eventName, receive);
    window.dispatchEvent(new CustomEvent('harness-totp-fill-request', {
      detail: { requestId, account: 'hoangnv@agapicommerce.com' },
    }));
  });
```

4. On `filled` from the extension fallback, check the resulting screen in Chrome (keep the OTP field value and authentication screen out of tool output, screenshots, recordings, and ticket evidence). If the vault is locked, ask the operator to unlock it in the extension UI. If the bridge is unavailable, times out, or returns any other failure, record the exact reason and leave the tab open for manual sign-in. Retry only after the prerequisite has changed and the extension's 15-second per-tab cooldown has elapsed.
5. After verification, check the resulting Admin tab for the exact merchant and the required permission before resuming. The bridge status comes from a page event and is advisory. The resulting Shopify session and shop identity establish access.

### Sign-in and checkout

1. Check the actual redirect and the sign-in requirements. If the surface uses a different domain, verify the destination through the shop's own checkout or account link before entering credentials. Use an authorized signed-in Chrome session, test account or normal public test registration. Verify whether a new account needs email confirmation or B2B approval before treating it as eligible.
2. Replay the qualifying cart journey after sign-in. Confirm the cart and gift carried over or recreate the test lines. Open checkout and compare the order summary, gift, quantities and totals with the cart. Record whether the reported checkout symptom appears. Stop before placing an order or paying.
3. Clear the test cart via `fetch('/cart/clear.js', { method: 'POST' })` and dispose of a temporary account through its supported flow when available. Keep login screens and personal data out of evidence.

### Merchant theme draft

1. Run `node <benny-scripts>/open-shopify-admin.mjs <myshopify-domain>` first (if it errors, note the error for the user and open the exact merchant via Partner Dashboard store search). In Online Store ? Themes, verify the current published theme and record its ID. Use Duplicate on that theme and wait for the new draft entry. Record its distinct theme ID before renaming it Live - Wizz Support. If a draft with that name already exists, reuse it only when the private run evidence identifies the same draft and source revision. Preserve unrelated drafts.
2. Open the new draft editor and check its theme ID and unpublished state before editing. Change only the affected theme settings, embed, or block. For a repeated block, inspect the exact template and keep the intended instance. Use Preview for the exact saved draft. Verify the theme ID and affected product in Chrome DevTools MCP. Check the reported behavior and relevant adjacent behavior. Do not change shared app campaigns or publish.
3. Collect the required before and after evidence using the rules below. Read back the saved draft changes, verify the published theme ID is still the original, and report the draft name and verified preview link in the Internal Note. Leave the draft available for review.

For the staging route, use the configured primary origin or an exact entry in staging.storefrontOrigins.

### Prepare and restore a staging app embed

1. If the mapped journey needs an app embed and staging.themeEditor is configured, open the exact configured Shopify Admin store and theme through Chrome DevTools MCP. Verify the editor URL identifies the configured store and theme ID. Open App embeds and match the control to the routed installed app. Use the storefront theme ID to verify the preview uses the same theme.
2. Record store, theme ID, app label, and original toggle state in the private run directory before changing anything. If there are unsaved or concurrent changes, or the app identity is ambiguous, stop the edit. If already on, continue without saving. If off, turn on only that control, save, and reload to verify it persisted. Check that the preview actually loads the app.
3. After the journey, including when it is blocked or fails, restore only a toggle changed by the run. Save, reload, and confirm the toggle is back to its original state. If restoration cannot be verified, record the pending cleanup in the owned Internal Note. Complete this cleanup before publishing a terminal result.

For a checkout journey, verify the preceding staging cart first. Run checkout-navigate for a known checkout URL before directly navigating to it. When clicking Checkout generates the URL, verify the destination immediately after the click. Through Chrome DevTools MCP, read location.href and JSON.parse(document.querySelector('meta[name="serialized-shop"]').content).myshopifyDomain. Run checkout-observe with the observed URL and domain, and append every known merchant origin to both preflight commands. Read only the shop identity from that metadata. Omit session paths and query strings from notes and evidence. Repeat observation after a redirect or reload. Checkout uses its own approved origins and shop identity. Stop before placing an order or paying.

For the staging route:

1. List pages, select the configured staging tab, and inspect its current URL. If it needs navigation, verify the destination against the configured exact staging origin before navigating. Verify the resulting page URL and marker before each interaction sequence.
2. Use a snapshot to locate the user-visible controls. Use the direct MCP click, fill, and viewport tools to perform the journey. Use evaluation to inspect state and computed style. For video captures, the agent-pointer helper below may draw and clear the visual cursor overlay. Do not inject workarounds or modify application state outside normal actions.
3. Record the route and viewport, UI selectors or labels, before and after DOM or computed style, relevant network method, path, status and redacted request or response shape, and new console errors. Check that the request and response belong to the interaction. Use the team's staging logs if the reported symptom originates in a downstream app.
4. Reset synthetic fixtures between runs. Record the staging marker and observed running revisions for both baseline and the patched preview. Stop if the tool connection fails or the target leaves staging.

## Evidence for Help Scout

Use the Benny cursor and Vietnamese on-screen captions for every browser evidence clip by default. Reuse a clip only if it shows the cursor, captions, and verification result. When older footage lacks these elements, replay the verified journey and capture it with the current overlay. Earlier evidence can still guide the reproduction.

Choose evidence from what the issue requires the viewer to verify. For static CSS, layout, appearance, and editor settings, annotated screenshots are sufficient. Show the before and after appearance for a visual fix, or the exact control and value for setting guidance. If the issue concerns a user action, a sequence, timing, motion, a state change, or behavior tracking, video is required even when the repair is CSS-only. For mixed cases, record the behavior and use annotated screenshots for static details when helpful. Show the triggering action and the observed result in the same clip. For tracking, cross-check the actual event or request and show the verified event name, relevant result, or event count alongside the action. Keep private payload data out of the clip. If a required video could not be captured or attached, keep any verified annotated screenshots, record the precise blocker in `remaining`, and mark the evidence incomplete.

Never trust `take_snapshot` alone for visual visibility: hidden or off-screen DOM nodes (such as a closed cart drawer or modal) still appear in the accessibility tree. Trigger the real UI action to open the control and confirm visibility in the actual image.

Save raw `take_screenshot` outputs, raw recordings, and network dumps to `HSTACK_BENNY_RAW_DIR` (`<runDir>/raw/`), never directly into `HSTACK_BENNY_EVIDENCE_DIR` or inside an app repository. Immediately after `take_screenshot`, open and visually inspect the saved file with `Read` to confirm the intended UI state (for example, drawer open, target text, locale, or setting) is clearly visible in the frame and not hidden or cropped out. If the target state is not visible, fix the page state and retake the screenshot before proceeding.

Annotate a copy of every screenshot attached as evidence using the bundled helper `python <benny-scripts>/annotate-evidence.py image <input> <output> [--crop x1,y1,x2,y2] [--box x1,y1,x2,y2] [--badge TEXT] [--title TEXT] [--caption LINE]...` (and `trim <input.mp4> <output.mp4> [--start SEC] [--end SEC]` for video clips) instead of writing one-off Python scripts per ticket. Crop to the relevant control or result while keeping essential context visible (such as the language selector, URL/header, or setting title). Draw a visible box or arrow and add a short Vietnamese on-image caption naming the action and the expected or observed value. Label before and after shots and use matching crops for comparisons. Keep original values legible and remove credentials, private customer data, and unrelated admin chrome. Open and visually inspect the final annotated image with `Read` before delivery to confirm the box/arrow points to the right element, the caption is readable, and key context is not covered. Copy only visually verified, annotated screenshots (or reviewed MP4s) into `HSTACK_BENNY_EVIDENCE_DIR`—never raw, uninspected, or unannotated captures.

When video is required, start the before capture before replaying the steps that expose the symptom. If the initial reproduction was exploratory and unrecorded, replay it on a clean baseline before changing anything. For a verified candidate or applied fix, record the after clip using the same shopper actions and showing the corrected result. For a CS Dashboard fix, capture the required evidence on the storefront after verifying the saved setting. Label any browser-local evidence with its environment and state whether the fix has been applied to the live shop.

1. Allocate separate private MP4 paths for baseline reproduction and patched verification. Confirm the authorized page and its environment, complete all setup, navigate to the exact starting screen, and verify you know how to interact with every target control (including custom/hidden checkboxes or embedded iframe controls) **before** calling `screencast_start`. Never read repo files, grep source code, or debug click failures while a screencast is running. Keep credentials and private admin data outside the capture.
2. Attach the overlay **before** calling `screencast_start` by running `node <benny-scripts>/run-agent-pointer.mjs attach --phase "Mục tiêu" --text "<short Vietnamese goal>" [--placement top|bottom] [--url <substr>]` (use the absolute script path from the active Benny installation) and confirming it returns `{"ok":true,...}`. Never manually copy, minify, or rewrite `agent-pointer.mjs` into `evaluate_script`.
   - On normal pages, `attach` automatically glides the Benny cursor, pulses on clicks, and highlights target elements during normal MCP `click`, `hover`, and `fill` calls with no extra `move`/`press` calls required. Call `node <benny-scripts>/run-agent-pointer.mjs caption --phase "Quan sát được" --text "<short Vietnamese observation>" [--placement top|bottom] [--url <substr>]` when switching phase or reporting an observed result, and re-run `attach` after any full-page navigation.
   - **Cross-origin iframes (Shopify Embedded Apps such as `admin.shopify.com/store/.../apps/...`):** Parent-frame DOM listeners cannot see clicks inside a cross-origin app iframe, even though the parent overlay renders above the iframe. Still run `run-agent-pointer.mjs attach` before `screencast_start` for the caption bar, and call `node <benny-scripts>/run-agent-pointer.mjs press --x <x> --y <y> [--box x,y,w,h] [--phase "..." --text "..."]` (or `move`) right before key iframe actions and final observations so the purple Benny cursor, click pulse, and highlight box appear over the iframe control.
3. Keep captions readable and finish with the expected and observed states. If you hit a click error, timeout, or need to inspect code or DOM for more than ~15 seconds mid-recording, immediately call `screencast_stop`, solve the issue off-camera, reset to the starting state, and record a fresh clean clip. Stop the screencast promptly after the final observation, then clear the overlay with `node <benny-scripts>/run-agent-pointer.mjs clear [--url <substr>]` (including after a failed journey if the MCP connection remains available). Before calling `annotate-evidence.py trim`, verify the exact second the first real UI action occurs (do not blindly pass `--start 0` from a coarse 30s contact sheet), and trim setup, long idle gaps, and any frozen tail so action starts within 1–2 seconds. Retain waits that demonstrate the symptom and caption their duration. Review the exported MP4 from start to finish. Confirm the cursor, action captions, and visible result all survived export, and review for secrets and customer data. Re-record missing steps before attaching the clip. Keep the recording and runtime proof together, and label the before and after clips with their verification environment.
4. Use distinct filenames for each stage or revision, for example `truoc-sua.mp4` and `sau-sua.mp4` for video or `truoc-sua.png` and `sau-sua.png` for annotated screenshots. Each file must be under 10 MB. If necessary, encode a smaller copy and review it before publishing. Keep raw or unreviewed captures in `HSTACK_BENNY_RAW_DIR`.
5. For a watched run, save or copy only visually inspected, annotated PNG/JPEG files and reviewed MP4 files into `HSTACK_BENNY_EVIDENCE_DIR` (never raw captures). Name the prepared files in the Internal Note and leave the copies in place for the watcher. The watcher uploads and verifies them on the receipt-owned note when the runner exits. For a standalone run with no watcher, use `node <intake-helper> attach KEY <absolute-file-path>` for each reviewed file.
If the configured Shopify staging origin redirects to `/password`, run `node <benny-scripts>/sign-in-cs-dashboard.mjs staging <staging.origin>` using the absolute script path from the active Benny installation. Pass only the exact origin from the selected workspace-owned configuration. The helper reads `HSTACK_STAGING_ORIGIN` and `HSTACK_STAGING_PASSWORD` from the runner environment. After success, reopen the staging target through Chrome DevTools MCP and verify the configured marker before continuing. For a merchant theme preview, use the merchant-specific access flow.
### Run-owned Chrome tabs

Before opening the first page, call Chrome DevTools MCP `list_pages` and record the tabs already open. Track the page ID returned by each `new_page` call made for this run, including merchant, staging, Shopify Admin, CS Dashboard and evidence pages. Track a popup only when Chrome DevTools identifies it as the result of an action on a run-owned tab. A tab opened by another active run or the user stays outside this list.

After the last browser action, verify cart cleanup, restore any temporary overrides or toggles, and save screenshots and videos to `HSTACK_BENNY_EVIDENCE_DIR`. On completion, failure or a blocker, call `close_page` for each tracked run-owned tab still open (no need to keep Help Scout open since progress notes and `@mention` are posted via the Inbox API) and then `list_pages` to confirm the tracked IDs are absent, **before** calling the final `update KEY`. If Chrome reconnects and IDs change, re-establish ownership before closing a page. Report unresolved cleanup if a tab's ownership cannot be confirmed or closing fails.
