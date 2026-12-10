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

  if (window.WizzAjaxCart && typeof window.WizzAjaxCart.refreshAjaxCart === "function") {
    window.WizzAjaxCart.refreshAjaxCart();
    return;
  }

  window.location.href = root + "cart";
})();
```

### Verification notes

- Reload the storefront and check `window._wizzCustomCartScript` equals the saved payload.
- `new Function("PAGE", window._wizzCustomCartScript)("product")` must not throw; the drawer quantity/total/items refresh and the drawer opens.
- On `/cart`, the script reloads once.
- The reward progress bar is rendered by BOGO+ into the drawer separately; it should remain in place after `getCart()` rebuilds the items. A missing bar on Palo Alto is a separate selector issue (`.cart-drawer__head` is not in the widget's target list).
- No `MutationObserver` or `setTimeout` is used.

## Section Factory (cart block)

Observed on `homeairpolska.pl` (`arsszi-ai.myshopify.com`), Dawn, `cart_type: "drawer"`, 2026-12-10.

### DOM and controller

- The Dawn `<cart-drawer>` element is present but its `renderContents`/`open` are no-ops on this shop. Do not hook it.
- Live drawer: shadow DOM of `<section-store--cart-block>` (Section Factory cart block).
- API: `window.SectionStoreCart` (v1) with `ready` (Promise), `refresh()`, `open()`, `getCart()`, `getItemCount()`, `isOpen()`.
- Shadow selectors: `.cart-title-items-count`, `.cart-line-item`, `.cart-line-price`, `.cart-subtotal-prices`, `.cart-applied-discount__text`, `.cart-reward-bar`.
- Caution: `window.WizzAjaxCart.refreshAjaxCart()` targets `cart-drawer` / `cart-form`; on this shop it calls a no-op `renderContents` and does not render the shadow drawer.

### Deferred cart-code swap

Campaign `41024` (`gwp`, `offer_behavior: cart-code`) uses bridge `NASZYJNIK` and product code `PREZENT DO ZAMÓWIENIA`. After the gift add, BOGO+ calls the custom script, then applies the product code through Storefront GraphQL `cartDiscountCodesUpdate`. A one-shot refresh leaves the drawer at the bridge code with the gift at full price (`1.043,00 zł`). Hook the mutation and refresh again; on `/cart`, defer the reload while any BOGO gift line still has `final_line_price > 0`.

### Payload

```js
(function () {
  var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
  var api = window.SectionStoreCart;

  function hasUnsettledGift(cart) {
    var items = (cart && cart.items) || [];
    return items.some(function (item) {
      var props = item.properties || {};
      var isGift = false;
      for (var key in props) {
        if (key.indexOf("_BOGO") === 0) {
          isGift = true;
          break;
        }
      }
      return isGift && Number(item.final_line_price) > 0;
    });
  }

  function refreshThen(done) {
    if (!api || typeof api.refresh !== "function") {
      done();
      return;
    }
    Promise.resolve(api.ready)
      .then(function () { return api.refresh(); })
      .then(function () { done(null, api.getCart ? api.getCart() : null); })
      .catch(function (error) {
        console.warn("[BOGO+] cart refresh failed", error);
        done(error);
      });
  }

  if (!window.__wizzBogoCodeRefreshHooked && typeof window.fetch === "function") {
    window.__wizzBogoCodeRefreshHooked = true;
    var nativeFetch = window.fetch;
    window.fetch = function () {
      var args = arguments;
      var body = args[1] && args[1].body;
      var updatesCodes =
        typeof body === "string" && body.indexOf("cartDiscountCodesUpdate") !== -1;
      var response = nativeFetch.apply(this, args);
      if (updatesCodes && response && typeof response.then === "function") {
        response
          .then(function () {
            var current = window.SectionStoreCart;
            if (!current || typeof current.refresh !== "function") return;
            Promise.resolve(current.ready)
              .then(function () { return current.refresh(); })
              .then(function () {
                var cart = current.getCart ? current.getCart() : null;
                if (window.__wizzBogoReloadOnCodeSettled) {
                  if (!hasUnsettledGift(cart)) window.location.reload();
                  return;
                }
                try {
                  if (typeof current.open === "function") current.open();
                } catch (e) {
                  console.warn("[BOGO+] drawer open failed", e);
                }
              })
              .catch(function (e) {
                console.warn("[BOGO+] code-update refresh failed", e);
              });
          })
          .catch(function () {});
      }
      return response;
    };
  }

  if (PAGE === "cart") {
    refreshThen(function (error, cart) {
      if (error || !cart || !hasUnsettledGift(cart)) {
        window.location.reload();
        return;
      }
      window.__wizzBogoReloadOnCodeSettled = true;
    });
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

  function fallback() {
    if (window.WizzAjaxCart && typeof window.WizzAjaxCart.refreshAjaxCart === "function") {
      window.WizzAjaxCart.refreshAjaxCart();
      return;
    }
    window.location.href = root + "cart";
  }

  if (api && typeof api.refresh === "function") {
    Promise.resolve(api.ready)
      .then(function () { return api.refresh(); })
      .then(function () {
        try {
          if (typeof api.open === "function") api.open();
        } catch (e) {
          console.warn("[BOGO+] drawer open failed", e);
        }
        sync();
      })
      .catch(function (e) {
        console.warn("[BOGO+] SectionStoreCart refresh failed, falling back", e);
        fallback();
      });
    return;
  }

  fallback();
})();
```

### Verification notes

- Non-cart: timeline `NASZYJNIK / 104.300` (stale) → `PREZENT DO ZAMÓWIENIA / 89.400`, gift line `149,00 zł → 0,00 zł`, chip shows the product code.
- `/cart`: no immediate reload; exactly one reload after the gift line reaches 0, and the page shows `Razem 894,00 zł`.
- Compare against `GET /cart.js`; do not accept "drawer rebuilt" as proof.
- No `MutationObserver` or `setTimeout` is used.
