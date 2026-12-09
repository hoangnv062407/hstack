---
name: bogo-cart-refresh
description: Ensure a BOGO+ shop has a working per-shop Custom Cart Refresh Script. Use for a BOGO+ shop whose CS Dashboard `cart_refresh_script` is empty, or when the cart drawer does not refresh after BOGO+ adds or removes gifts.
---

# BOGO+ custom cart refresh

Use this skill for a shop running the BOGO+ app (`bogo-plus`). Its trigger condition is: the shop has BOGO+ installed and its CS Dashboard **Custom Cart Refresh Script** (`wizz_custom.cart_refresh_script`) is empty. The skill checks that condition first and no-ops when a script already exists; it never overwrites one.

A skill cannot watch app installs by itself. This skill is the check run by the coordinator (see the [CS Dashboard assessment](../reproduce-and-fix-issues/SKILL.md#cs-dashboard-assessment-before-source-edits)) whenever a BOGO+ ticket is worked. An install-time trigger would need a webhook or cron automation, not a skill.

## Safety rules

- Read-only until the condition and an authorized write are established.
- Never overwrite a non-empty existing script. Preserve the current shop customizations.
- Save to the merchant shop only when the staff request or run policy authorizes that shop. Otherwise return the proposed script and evidence as a candidate.
- Never use `MutationObserver` or `setTimeout` in the payload. Hook the owning theme event or lifecycle method instead.
- Record the previous value privately, verify on the merchant theme, and roll back on failure.
- A loaded global variable is not verification. The refreshed drawer must render.

## 1. Confirm the condition

1. Resolve the exact shop domain from the ticket or config and confirm BOGO+ is installed (CS Dashboard campaign list, or `window._wizz` on the storefront).
2. Reuse the authenticated CS Dashboard tab. When login is required, run
   `node <benny-scripts>/sign-in-cs-dashboard.mjs bogo-plus` and continue on `authenticated`.
3. Read the dashboard data directly and take `customScript`:
   `GET /admin/cs/dashboard?shop=<domain>&_data=routes%2Fadmin.cs.dashboard`
   A non-empty `customScript` ends the skill: report the existing script and stop.

## 2. Detect the theme refresh hook

Open the approved storefront and read `window.Shopify.theme.schema_name`, `window.Shopify.theme.version`, and `window._wizz.cart_type`. Probe the live hooks in order:

- `typeof window.cart?.getCart === "function"` — Palo Alto and similar themes that expose a cart controller. See [references/palo-alto.md](references/palo-alto.md).
- `typeof window.WizzAjaxCart?.refreshAjaxCart === "function"` — the app's generic updater, usable as a fallback.
- Otherwise inspect the theme assets for the cart drawer controller (search for the cart `section_id` fetch, `openCartDrawer`, and the drawer header).

If no reliable refresh path exists, report `feature_gap` or `blocked` with the searched selectors and hooks. Do not write a fragile script from guesses.

## 3. Draft the script

Build the payload from the detected path:

- `PAGE === "cart"` → `window.location.reload()`.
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
3. Observe: no exception, drawer items/total/count rebuild, the drawer opens, and the reward bar or gift widget survives. On `/cart`, confirm the reload branch.
4. Also run the real path where possible (claim or remove a BOGO+ gift) and watch the cart network calls.
5. If the rendered result fails or cannot be observed on the merchant theme, restore the previous value immediately and report `unverified_on_merchant_theme` or `blocked`.

## 6. Record

Record the shop, theme name and version, previous `customScript`, the exact saved payload, the verification observation, and the rollback value in the private run result. Report only the sanitized outcome on the owned note.

## Known themes

| Theme | Hook | Reference |
| --- | --- | --- |
| Palo Alto (`Palo Alto`, `.cart-drawer__head`) | `window.cart.getCart()` | [references/palo-alto.md](references/palo-alto.md) |
