#!/usr/bin/env node

import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

function must(condition, message) {
  if (!condition) throw new Error(message);
}

function httpsUrl(input, label, originOnly = false) {
  must(typeof input === "string" && input === input.trim() && /^https:\/\/[^\\/\s]/.test(input)
    && !/[\s\\]/.test(input), label + " must be an HTTPS URL.");
  const url = new URL(input);
  must(!url.hostname.includes("*"), label + " must not contain wildcards.");
  must(!url.username && !url.password, label + " must not contain credentials.");
  if (originOnly) must(input === url.origin, label + " must be an exact normalized HTTPS origin.");
  return url;
}

function workspaceFile(path, label) {
  must(typeof path === "string" && path.trim() && !isAbsolute(path), label + " must be workspace-relative.");
  const workspace = realpathSync(process.cwd());
  const isInside = file => {
    const local = relative(workspace, file);
    return local && local !== ".." && !local.startsWith(".." + sep) && !isAbsolute(local);
  };
  const requested = resolve(workspace, path);
  must(isInside(requested), label + " must stay inside the workspace.");
  const actual = realpathSync(requested);
  must(isInside(actual) && statSync(actual).isFile(), label + " must be a file inside the workspace.");
}

function config(path) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  const repo = data?.repository?.github;
  const branch = data?.repository?.baseBranch;
  const staging = httpsUrl(data?.staging?.origin, "Staging origin", true).origin;
  const helpScout = httpsUrl(data?.helpScout?.origin, "Help Scout origin", true).origin;
  must(typeof repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(repo) && repo.toUpperCase() !== "OWNER/REPO",
    "Configure the exact GitHub OWNER/REPO.");
  must(typeof branch === "string" && branch.trim(), "Configure a Git base branch.");
  must(typeof data.helpScout.mailbox === "string" && data.helpScout.mailbox.trim() && data.helpScout.mailbox !== "TEAM MAILBOX",
    "Configure the Help Scout mailbox.");
  must(staging !== helpScout && staging !== "https://team-dev-store.myshopify.com", "Configure the actual staging origin.");
  const marker = data.staging.marker;
  for (const key of ["selector", "attribute", "value"]) {
    must(typeof marker?.[key] === "string" && marker[key].trim(), "Configure the staging marker " + key + ".");
  }
  workspaceFile(data.staging.featureMap, "Feature map");
  if (data.verificationSkill !== undefined) workspaceFile(data.verificationSkill, "Verification skill");
  const storefrontOrigins = new Set([staging, ...origins(data.staging.storefrontOrigins, "Additional storefront origins")]);
  const checkout = data.staging.checkout;
  let checkoutOrigins = new Set();
  let shop;
  if (checkout !== undefined) {
    checkoutOrigins = new Set(origins(checkout?.origins, "Checkout origins"));
    must(checkoutOrigins.size > 0, "Configure at least one checkout origin.");
    shop = checkout.myshopifyDomain;
    must(typeof shop === "string" && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.myshopify\.com$/.test(shop),
      "Configure the exact checkout myshopifyDomain.");
  }
  for (const origin of [...storefrontOrigins, ...checkoutOrigins]) {
    must(origin !== helpScout && origin !== "https://team-dev-store.myshopify.com", "Configure actual staging origins.");
  }
  return { storefrontOrigins, checkoutOrigins, marker, shop };
}

function origins(values = [], label) {
  must(Array.isArray(values), label + " must be an array of exact HTTPS origins.");
  return values.map(value => httpsUrl(value, label, true).origin);
}

function checkStaging(config, candidate, merchantOrigins, checkout) {
  const url = httpsUrl(candidate, "Candidate staging URL");
  for (const merchant of origins(merchantOrigins, "Merchant origin")) {
    must(!config.storefrontOrigins.has(merchant) && !config.checkoutOrigins.has(merchant),
      "Configured staging matches a merchant origin.");
  }
  const pathname = decodeURIComponent(url.pathname);
  if (checkout) {
    must(config.checkoutOrigins.has(url.origin), "Candidate origin is not configured for staging checkout.");
    must(/^\/checkouts\/[^/]/.test(pathname), "Candidate URL is not a staging checkout session.");
    return;
  }
  must(config.storefrontOrigins.has(url.origin), "Candidate origin is not configured for the staging storefront.");
  must(!/^\/(?:[^/]+\/)?checkouts?(?:\/|$)/i.test(pathname), "Use checkout preflight for checkout URLs.");
}

try {
  const [path, action, ...args] = process.argv.slice(2);
  const arity = { validate: 0, navigate: 1, observe: 2, "checkout-navigate": 1, "checkout-observe": 2 };
  must(path && Object.hasOwn(arity, action) && (action === "validate" ? args.length === 0 : args.length >= arity[action]),
    "Usage: node preflight.mjs <config> validate | navigate <url> | observe <url> <marker-value> | checkout-navigate <url> | checkout-observe <url> <observed-myshopify-domain>. Append known merchant origins to navigation and observation commands.");
  const settings = config(path);
  if (action !== "validate") {
    checkStaging(settings, args[0], args.slice(arity[action]), action.startsWith("checkout-"));
  }
  if (action === "observe") {
    must(args[1] === settings.marker.value, "Observed staging marker does not equal the configured value.");
  }
  if (action === "checkout-observe") {
    must(args[1] === settings.shop, "Observed checkout myshopifyDomain does not match the staging shop.");
  }
  console.log("Benny " + action + " preflight passed.");
} catch (error) {
  console.error("Benny preflight blocked: " + error.message);
  process.exitCode = 1;
}
