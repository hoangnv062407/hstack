---
name: bogo-cart-refresh
description: Ensure a BOGO+ shop has a working per-shop Custom Cart Refresh Script. Use for a BOGO+ shop whose CS Dashboard `cart_refresh_script` is empty, or when the cart drawer does not refresh after BOGO+ adds or removes gifts.
---

# BOGO+ custom cart refresh

Use this skill for a shop running the BOGO+ app (`bogo-plus`). Its trigger condition is: the shop has BOGO+ installed and its CS Dashboard **Custom Cart Refresh Script** (`wizz_custom.cart_refresh_script`) is empty, or the existing script has a cart refresh defect. On any non-`[verify]` authorized `[hstack] [bogo-plus]` run, Benny has standing authorization to run this skill and save `wizz_custom.cart_refresh_script` directly when empty — do not skip it just because the ticket's primary issue is a code, metafield, or campaign PR. On `[verify]` runs, do NOT leave permanent CS Dashboard changes (read-only check only). When a script already exists on a non-`[verify]` run: leave it alone if it works and is unrelated; if updating or overwriting it fixes a cart refresh issue (including the `cart-code` bridge deferred swap gap, missing drawer refresh, or reload loop), back up the previous value privately, overwrite it on CS Dashboard, and verify on the merchant theme (roll back immediately if verification fails).

A skill cannot watch app installs by itself. This skill is the check run by the coordinator (see the [CS Dashboard assessment](../reproduce-and-fix-issues/SKILL.md#cs-dashboard-assessment-before-source-edits)) whenever a BOGO+ ticket is worked. An install-time trigger would need a webhook or cron automation, not a skill.

## Safety rules

- Read-only until the condition and an authorized write are established.
- Standing authorization applies to every non-`[verify]` authorized `[hstack] [bogo-plus]` run: save directly to CS Dashboard when `wizz_custom.cart_refresh_script` is empty (unless the ticket or staff explicitly prohibits store config changes). `[verify]` runs must NOT persist changes to CS Dashboard.
- When a non-empty script already exists, leave it intact if it works and is unrelated; if overwriting or updating it fixes a confirmed cart refresh defect, save the previous value privately for rollback, overwrite it on CS Dashboard, preserve any still-needed shop customizations, and verify on the merchant theme (roll back immediately on failure).
- Never use `MutationObserver` or `setTimeout` in the payload. Hook the owning theme event or lifecycle method instead.
- A single refresh is not enough for `cart-code` campaigns with a checkout bridge: the app applies the final product code after this script runs. Hook the app's `cartDiscountCodesUpdate` request or defer the `/cart` reload until the swap settles.
- Record the previous value privately, verify on the merchant theme, and roll back on failure.
- A loaded global variable is not verification. The refreshed drawer must render.

## 1. Confirm the condition

1. Resolve the exact shop domain from the ticket or config and confirm BOGO+ is installed (CS Dashboard campaign list, or `window._wizz` on the storefront).
2. Reuse the authenticated CS Dashboard tab. When login is required, run
   `node <benny-scripts>/sign-in-cs-dashboard.mjs bogo-plus` and continue on `authenticated`.
3. Read the dashboard data directly and take `customScript`:
   `GET /admin/cs/dashboard?shop=<domain>&_data=routes%2Fadmin.cs.dashboard`
   If `customScript` is non-empty and working with no cart-refresh defect, report the existing script and stop. If it is empty, missing, broken, or updating it fixes a confirmed cart refresh defect, proceed to draft, back up the old script privately, overwrite, and verify.

## 2. Detect the theme refresh hook

Open the approved storefront and read `window.Shopify.theme.schema_name`, `window.Shopify.theme.version`, and `window._wizz.cart_type`. Probe the live drawer first, including an app/theme cart block mounted in shadow DOM:

- `window.SectionStoreCart` with `refresh`, `open`, and `ready` — Section Factory cart block (`<section-store--cart-block>` shadow-DOM drawer). See [references/theme-hooks.md](references/theme-hooks.md).
- `typeof window.cart?.getCart === "function"` — Palo Alto and similar themes that expose a cart controller.
- Otherwise inspect the live drawer's owning custom element or theme asset (search for the cart `section_id` fetch, `openCartDrawer`, and the drawer header).

Treat `WizzAjaxCart.refreshAjaxCart()` as a last resort only. On some themes it targets a `cart-drawer` or `cart-form` whose `renderContents`/`refresh` is a no-op, so it does not render the real drawer. Verify it before relying on it.

If no reliable refresh path exists, report `feature_gap` or `blocked` with the searched selectors and hooks. Do not write a fragile script from guesses.

## 3. Draft the script

Build the payload from the detected path:

- `PAGE === "cart"` → reload only after the cart settles: refresh first, and while any BOGO gift line still has `final_line_price > 0`, defer the reload until the app's code update finishes (see the bridge hook below).
- For `offer_behavior: cart-code` with `checkout_bridge_code`, the app calls this script after the gift add and then swaps the bridge code to the campaign product code through Storefront GraphQL `cartDiscountCodesUpdate`. A one-shot refresh captures the pre-discount cart. Install a one-time `fetch` hook for that mutation and refresh again when it resolves.
- Non-cart pages → call the theme hook; then fetch `cart.js`, update the BOGO basket bubble, and dispatch `cart:updated` so BOGO widgets re-render.
- Keep `WizzAjaxCart.refreshAjaxCart()` as a fallback and a final redirect to `/cart`.
- Add console warnings for each failure branch.
- Reject the draft if it contains `MutationObserver` or `setTimeout`.

## 4. Save

1. Find the **Custom Cart Refresh Scripts** textarea in the CS Dashboard.
2. It is React-controlled: set the value with `Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set`, then dispatch `input` and `change` events. A plain DOM assignment is dropped.
3. Click **Save Script** and wait for the saved confirmation.
4. Read back `customScript` from the `_data` endpoint and compare it to the exact payload.

## 5. Verify on the merchant theme

1. Reload the storefront and confirm `window._wizzCustomCartScript` equals the saved payload.
2. Invoke it as the app does: `new Function("PAGE", window._wizzCustomCartScript)("product")`.
3. Observe: no exception, drawer items/total/count rebuild, and the reward bar or gift widget survives. Confirm the drawer opens only when expected; for an unwanted drawer auto-open report, verify the automatic refresh updates items and totals **without** re-opening the drawer.
4. Verify settled values against a fresh `GET /cart.js`: the applied code must be the campaign product code (not the bridge), every BOGO gift line must have `final_line_price` 0, and the rendered total must match the backend total.
5. Run the real path for a `cart-code` campaign: enter the bridge code and confirm the drawer settles to the discounted total, not the pre-discount snapshot.
6. On `/cart`, confirm exactly one reload, and only after settlement; the reloaded page must show the discounted total.
7. If the rendered result fails or cannot be observed on the merchant theme, restore the previous value immediately and report `unverified_on_merchant_theme` or `blocked`.

## 6. Record

Record the shop, theme name and version, previous `customScript`, the exact saved payload, the verification observation, and the rollback value in the private run result. Report only the sanitized outcome on the owned note.

## Known theme hooks

| Theme | Hook | Reference |
| --- | --- | --- |
| Palo Alto | `window.cart.getCart()` | [references/theme-hooks.md](references/theme-hooks.md) |
| Section Factory (Dawn and others) | `window.SectionStoreCart.refresh()` / `open()` | [references/theme-hooks.md](references/theme-hooks.md) |
