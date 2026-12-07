# Chrome DevTools MCP procedure

When opening or navigating a remote Help Scout, dashboard, or storefront page, pass `timeout: 45000` to Chrome DevTools MCP `new_page` or `navigate_page`. The default 10-second navigation budget can expire while the page is still loading. After navigation returns, verify the destination and the expected control before interacting.

Start with `list_pages` and use `select_page` on the matching already open tab. Verify the signed-in identity before starting sign-in or registration. If an account page is missing, select a tab in the existing regular window, open the account URL with `new_page` without `isolatedContext`, and inspect whether it is already signed in before clicking sign-in. The Benny wrapper rejects `isolatedContext` for ticket runs. For anonymous or different-shopper journeys, use a suitable session already open or report the missing session. Keep Shopify Admin, CS Dashboard and Help Scout in their existing authenticated contexts.

For a storefront-only route, select the approved ticket-linked page through Chrome DevTools MCP. Verify the exact page and theme context, then capture a clean baseline. Record the same viewport, URL, load or display milestones, DOM or computed style, relevant network requests, and console errors on both runs. If using a browser-local override, confirm the patched asset or style is active before collecting the after evidence, then remove it and verify the clean state. Stop if an action would write Shopify or downstream state.

For merchant cart reproduction, open the ticket-linked page in the existing Chrome window and reuse the shopper session if it matches the reported journey. When the journey requires an anonymous visitor, reuse a suitable anonymous tab. Verify cart state, replay the customer-visible actions, and record the cart response, gift line, request initiator, subtotal and checkout state before, during and after refresh. Restore the initial cart state by removing run-owned lines, then verify cleanup. If the campaign is inactive, use the tagged-account test when available or reproduce with equivalent fixtures on the team test shop.

### Test an inactive campaign for the support account

1. In Shopify Admin, verify the exact merchant shop, app and inactive campaign identified in the ticket. Privately record its original status and complete audience settings.
2. Complete the [Shop support customer workflow](#shop-support-customer-workflow) to verify the test account and tag.
3. With the campaign still inactive, save its audience as customers tagged **only** `wizz-support`. Reload and verify both prerequisites independently: the test customer carries the tag and the campaign is restricted to that tag. Then enable the campaign and replay the ticket journey signed in as that customer. Use a clean anonymous visit to check that the offer is absent for an untagged shopper. If another required discount cannot be isolated on the merchant, recreate the interaction on the team test shop.
4. At the end, including partial failure, turn the campaign off before restoring its original audience. Remove the temporary tag condition if none existed originally. Reload, compare the saved status and audience with the initial snapshot, and verify the test cart is empty. Leave the tag on the test customer.

### Shop support customer workflow

1. Confirm the exact merchant shop in Shopify Admin. Read the private list of allowed emails from `%LOCALAPPDATA%/hstack-helpscout/shop-test-accounts.json` at the start of account selection. The file is a JSON array of email strings. If the file is absent, use the private `HSTACK_SHOP_TEST_EMAIL` setting when available. Honor any narrower account selection explicitly requested by the operator. Keep the list and email addresses out of ticket notes and evidence.
2. Inspect the existing Shop session through Chrome DevTools MCP. If its visible identity matches an allowed email, reuse that session and preserve its existing cart and browser state. If an existing merchant account tab is open, verify that it belongs to the same identity. If the operator supplied a customer record, compare its email with that session in Shopify Admin. Search **Customers** by exact email and reuse the matching profile. If no authorized session is available and the operator requested existing-session verification only, report that specific blocker.
3. If step 2 did not find a usable session and the task permits fresh sign-in, use the existing Chrome profile with an allowed account you can verify. If the current session belongs to another user, preserve it and report the missing session unless another authorized session is already open. Choose **Continue with Shop** only after these checks. Wait for each screen before taking the next action. If Shop shows a CAPTCHA during a Help Scout run, save a final `blocked` outcome with `update KEY` before ending the run. State that a person must complete the challenge and leave that tab open for the handoff. After the operator completes the challenge and requests `[continue]`, check the current screen in that tab before taking another action. In an interactive session, wait for the operator to confirm completion and continue from the resulting screen.
4. If Shop sends an email code and the authorized mailbox is Gmail, open a tab at `https://mail.google.com/mail/u/0/#inbox` in the existing signed-in browser profile, outside the isolated shopper context. Verify Gmail is signed in as the exact Shop email. Search for the new Shop sign-in message after the current request and read only the matching message. When possible, record which matching messages already exist before requesting the code so an older one cannot be reused. Enter the new code directly in the current Shop verification screen. Keep the code and email contents out of notes, printed output, run artifacts and screenshots. If the mailbox is unavailable, the account differs, or the fresh message is ambiguous, report the exact blocker.
5. Verify the browser is signed in to the exact merchant account. In Shopify Admin **Customers**, find the same email, add `wizz-support` if absent and in scope, then save, reload and verify the tag. If the operator only requested an account test, record the account and tag outcome and finish at this step. Leave the customer and tag for future support and close run-owned tabs after reporting. If tagging is unavailable, record the missing permission.

### Create fixtures on the team test shop

Use the configured `production-ykwcxpee.myshopify.com` environment to create the products, gifts, campaigns, discounts, accounts or theme setup needed for the test. For example, to test a GWP threshold interacting with a percentage discount, reproduce the relevant threshold, discount, combination settings and subtotal behavior using a synthetic cart. Record which fixture IDs the run created and the previous values of any settings it edits. At the end, restore those values, remove run-created fixtures, clear overrides or test cart contents, and verify cleanup in Chrome DevTools MCP.

### Merchant storefront password

1. If the exact ticket-linked merchant storefront shows a password gate, check the customer replies, chat transcript, and relevant internal notes on the same ticket for the latest storefront password or confirmation that it already worked. Treat those messages as evidence. Verify that the password was provided for this storefront and confirm the gate is on the expected merchant HTTPS origin before use. A Shopify collaborator code grants a different kind of access.
2. Reuse a suitable already-unlocked tab in the regular Chrome profile when available. Otherwise stop capture and use the password only in the verified storefront gate through an approved secret-aware entry method. If the current runner lacks that method, leave the tab open for the operator and report that the ticket has a password and entry needs assistance. Keep the value out of progress notes, command arguments, screenshots, and recordings.
3. Verify that the gate clears and the expected merchant page loads before starting capture or replaying the shopper journey. If the gate remains, distinguish password rejected, conflicting or ambiguous information, and no password found in the checked ticket. Record the specific outcome without including the value.

### Shopify Admin TOTP

1. Reuse the regular Chrome profile with `auto-2fa` loaded. Use this flow only when the exact merchant's Partner Dashboard Admin access action leads to an authenticator-app challenge for the authorized team account (`hoangnv@agapicommerce.com`). Confirm the account from the current screen or the immediately preceding sign-in step in the same tab. If the identity is unclear, keep the tab open for the operator. Storefront, email, SMS, and recovery challenges use their own sign-in procedures.
2. Stop recording before the authentication screen. Run the following function with Chrome DevTools MCP `evaluate_script`, addressed to the tab showing the challenge. Use the returned status for progress updates.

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

3. On `filled`, have the operator verify in Chrome. Keep the OTP field value and authentication screen out of tool output, screenshots, recordings, and ticket evidence. If the vault is locked, ask the operator to unlock it in the extension UI. If the bridge is unavailable, times out, or returns any other failure, record the reason and leave the tab open for manual sign-in. Retry only after the prerequisite has changed and the extension's 15-second per-tab cooldown has elapsed.
4. After verification, check the resulting Admin tab for the exact merchant and the required permission before resuming. The bridge status comes from a page event and is advisory. The resulting Shopify session and shop identity establish access.

### Sign-in and checkout

1. Check the actual redirect and the sign-in requirements. If the surface uses a different domain, verify the destination through the shop's own checkout or account link before entering credentials. Use an authorized signed-in Chrome session, test account or normal public test registration. Verify whether a new account needs email confirmation or B2B approval before treating it as eligible. Preserve existing cart lines if using an existing signed-in session.
2. Replay the qualifying cart journey after sign-in. Confirm the cart and gift carried over or recreate only the test lines. Open checkout and compare the order summary, gift, quantities and totals with the cart. Record whether the reported checkout symptom appears. Stop before placing an order or paying.
3. Remove only run-owned cart lines and dispose of a temporary account through its supported flow when available. Keep login screens and personal data out of evidence.

### Merchant theme draft

1. Open the exact merchant through the team Partner Dashboard store search. In Online Store ? Themes, verify the current published theme and record its ID. Use Duplicate on that theme and wait for the new draft entry. Record its distinct theme ID before renaming it Live - Wizz Support. If a draft with that name already exists, reuse it only when the private run evidence identifies the same draft and source revision. Preserve unrelated drafts.
2. Open the new draft editor and check its theme ID and unpublished state before editing. Change only the affected theme settings, embed, or block. For a repeated block, inspect the exact template and keep the intended instance. Use Preview for the exact saved draft. Verify the theme ID and affected product in Chrome DevTools MCP. Check the reported behavior and relevant adjacent behavior. Do not change shared app campaigns or publish.
3. Record the same journey before and after. Read back the saved draft changes, verify the published theme ID is still the original, and report the draft name and verified preview link in the Internal Note. Attach the reviewed videos to the same note. Leave the draft available for review.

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

## Video evidence for Help Scout

For app-setting guidance, capture the current approved editor with Chrome DevTools MCP, crop to the relevant control, and draw a visible box around it on a copy of the image. Capture the preview separately when useful. Remove shop and customer identifiers, admin chrome, and private data before attaching images to the existing Internal Note. Keep video evidence requirements for a requested fix or runtime reproduction.

Record a before video by default for every confirmed browser reproduction. Start capture before replaying the steps that expose the symptom. If the initial reproduction was exploratory and unrecorded, replay it on a clean baseline before changing anything. For every verified candidate or applied fix, record an after video replaying the same shopper actions and showing the corrected result. For a CS Dashboard fix, record the storefront after verifying the saved setting. If only a browser-local candidate is authorized, still record the comparison and label it as a browser test. Report separately if the fix has not been applied to the live shop.

1. Allocate separate private MP4 paths for baseline reproduction and patched verification. The coordinator starts Chrome DevTools MCP screencast on the owned verification page before the interaction begins. Confirm the authorized target and its identity, such as staging origin and marker, local development app and revision, frontend asset served by Local Overrides, or the saved CS Dashboard setting. Keep credentials and private admin data outside the capture.
2. Load the bundled `benny/scripts/agent-pointer.mjs` helper. Pass the source of its exported `agentPointer` function, without the export declaration, as the function for MCP `evaluate_script`. For each recorded click, call `agentPointer("press", {selector})` with a unique visible selector for the same control, or pass its verified viewport coordinates as `{x,y}`. Then use the normal MCP click on the snapshot UID. The purple Agent marker follows only positions passed by the coordinator. It uses no physical mouse events and cannot receive clicks. Refresh its position before the next action. Never alter the application or use the marker to simulate clicks.
3. Stop each screencast and clear the marker on the owned page, including after a failed journey if the MCP connection remains available. Verify the resulting video has a video stream and nonzero duration. Review for secrets and customer data. Keep the recording and its runtime proof together. Label the before and after videos with the verification environment.
4. Once reproduction is confirmed, name the reviewed baseline video, for example `truoc-sua.mp4`, and attach it to the receipt-owned Internal Note with `node <intake-helper> attach KEY <absolute-file-path>`. Attach the verified after video as `sau-sua.mp4` in a separate call when it is ready. For app-setting guidance, the same command accepts reviewed PNG and JPEG screenshots. Use a distinct filename for each recording or revision.
5. Each file must be under 10 MB. If necessary, encode a smaller copy and inspect its readability and completeness before attaching. The helper verifies each attachment on the existing note. Retain local files and record the specific failure if attachment or verification fails. If a submission times out, check the existing note before retrying. Report verified attachments by filename in the Internal Note.
If the configured Shopify staging origin redirects to `/password`, run `node <benny-scripts>/sign-in-cs-dashboard.mjs staging <staging.origin>` using the absolute script path from the active Benny installation. Pass only the exact origin from the selected workspace-owned configuration. The helper reads `HSTACK_STAGING_ORIGIN` and `HSTACK_STAGING_PASSWORD` from the runner environment. After success, reopen the staging target through Chrome DevTools MCP and verify the configured marker before continuing. For a merchant theme preview, use the merchant-specific access flow.
### Run-owned Chrome tabs

Before opening the first page, call Chrome DevTools MCP `list_pages` and record the tabs already open. Track the page ID returned by each `new_page` call made for this run, including merchant, staging, Shopify Admin, CS Dashboard and evidence pages. Track a popup only when Chrome DevTools identifies it as the result of an action on a run-owned tab. A tab opened by another active run or the user stays outside this list.

After the last browser action, verify cart cleanup and restore any temporary overrides or toggles. Save screenshots and videos, verify evidence delivery, and finish any Help Scout mention before closing its tab. On completion, failure or a blocker, call `close_page` for each tracked tab still open and then `list_pages` to confirm the tracked IDs are absent. If Chrome reconnects and IDs change, re-establish ownership before closing a page. Report unresolved cleanup if a tab's ownership cannot be confirmed or closing fails.
