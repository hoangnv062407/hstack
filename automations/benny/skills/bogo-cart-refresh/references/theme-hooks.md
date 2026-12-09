# Theme cart refresh hooks

Verified per-theme cart refresh hooks for the BOGO+ Custom Cart Refresh Script. Add a section per theme after it is observed on the merchant storefront.

## Palo Alto

Observed on `refinednaturals.co.za` (Refined Naturals), Palo Alto `5.6.0`, `cart_type: "drawer"`, 2026-12-09.

### DOM and controller

- Cart drawer: `#cart-drawer` (`div.cart-drawer`, open state `is-open`), lazy-mounted on open.
- Drawer header: `.cart-drawer__head` (there is no `.cart-drawer__header`).
- Items: `.cart-drawer__items`; count: `[data-cart-items-qty]`; empty block: `.cart-drawer__empty-message` (kept `hidden` when the cart has items).
- Caution: `.drawer__header` belongs to the off-canvas navigation drawer `.drawer--nav`, not the cart drawer.
- Controller: `window.cart` with `getCart`, `updateCart`, `openCartDrawer`, `closeCartDrawer`.
  `getCart()` fetches `<root>cart_url?section_id=api-cart-items`, then `build()` replaces the items, price, totals and count and calls `openCartDrawer()`.
- App fallback: `window.WizzAjaxCart.refreshAjaxCart()`.

### Payload

Saved to `wizz_custom.cart_refresh_script`; injected as `window._wizzCustomCartScript` and executed with `new Function("PAGE", script)`.

```js
// BOGO+ custom cart refresh — Palo Alto theme.
// Rebuilds the drawer through the theme's cart controller after BOGO+ cart changes.
(function () {
  var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";

  if (PAGE === "cart") {
    window.location.reload();
    return;
  }

  function notify(cart) {
    try {
      var detail = { cart: cart, source: "bogo-plus", open: true };
      window.dispatchEvent(new CustomEvent("cart:updated", { detail: detail }));
      document.dispatchEvent(new CustomEvent("cart:updated", { detail: detail, bubbles: true }));
    } catch (e) {
      console.warn("[BOGO+] cart event dispatch failed", e);
    }
  }

  function sync() {
    fetch(root + "cart.js?wizz")
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (cart) {
        if (!cart) return;
        try {
          if (window.WizzAjaxCart && typeof window.WizzAjaxCart.updateCartBubbleCount === "function") {
            window.WizzAjaxCart.updateCartBubbleCount(cart);
          }
        } catch (e) {
          console.warn("[BOGO+] bubble update failed", e);
        }
        notify(cart);
      })
      .catch(function (e) { console.warn("[BOGO+] cart sync failed", e); });
  }

  // Preferred: Palo Alto's own controller fetches api-cart-items, rebuilds the
  // drawer (items, totals, count) and opens it.
  var theme = window.cart;
  if (theme && typeof theme.getCart === "function") {
    try {
      theme.getCart();
      sync();
      return;
    } catch (e) {
      console.warn("[BOGO+] Palo Alto getCart failed, falling back", e);
    }
  }

  // Fallback: BOGO+ generic ajax cart updater.
  if (window.WizzAjaxCart && typeof window.WizzAjaxCart.refreshAjaxCart === "function") {
    window.WizzAjaxCart.refreshAjaxCart();
    return;
  }

  // Last resort.
  window.location.href = root + "cart";
})();
```

### Verification notes

- Reload the storefront and check `window._wizzCustomCartScript` equals the saved payload.
- `new Function("PAGE", window._wizzCustomCartScript)("product")` must not throw; the drawer quantity/total/items refresh and the drawer opens.
- On `/cart`, the script reloads once.
- The reward progress bar is rendered by BOGO+ into the drawer separately; it should remain in place after `getCart()` rebuilds the items. A missing bar on Palo Alto is a separate selector issue (`.cart-drawer__head` is not in the widget's target list).
- No `MutationObserver` or `setTimeout` is used.
