#!/usr/bin/env node

import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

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

function workspaceRelative(path, label, cwd = process.cwd()) {
  must(typeof path === "string" && path.trim() && !isAbsolute(path), label + " must be workspace-relative.");
  const workspace = realpathSync(cwd);
  const isInside = file => {
    const local = relative(workspace, file);
    return Boolean(local) && local !== ".." && !local.startsWith(".." + sep) && !isAbsolute(local);
  };
  const requested = resolve(workspace, path);
  must(isInside(requested), label + " must stay inside the workspace.");
  return { workspace, isInside, requested };
}

function workspaceFile(path, label, cwd = process.cwd()) {
  const { isInside, requested } = workspaceRelative(path, label, cwd);
  const actual = realpathSync(requested);
  must(isInside(actual) && statSync(actual).isFile(), label + " must be a file inside the workspace.");
}

export function validateConfig(path, { cwd = process.cwd() } = {}) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  const repo = data?.repository?.github;
  const branch = data?.repository?.baseBranch;
  const staging = httpsUrl(data?.staging?.origin, "Staging origin", true).origin;
  const helpScout = httpsUrl(data?.helpScout?.origin, "Help Scout origin", true).origin;
  must(typeof repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(repo) && repo.toUpperCase() !== "OWNER/REPO",
    "Configure the exact GitHub OWNER/REPO.");
  must(typeof branch === "string" && branch.trim(), "Configure a Git base branch.");
  if (data.repository.localPath !== undefined) {
    workspaceRelative(data.repository.localPath, "Repository localPath", cwd);
  }
  if (data.worktree !== undefined) {
    const wt = data.worktree;
    must(wt && typeof wt === "object" && !Array.isArray(wt), "Worktree configuration must be an object.");
    if (wt.root !== undefined) workspaceRelative(wt.root, "Worktree root", cwd);
    if (wt.packageManager !== undefined) {
      must(["npm", "pnpm", "yarn"].includes(wt.packageManager), "Worktree packageManager must be npm, pnpm, or yarn.");
    }
    if (wt.installCommand !== undefined) {
      must(typeof wt.installCommand === "string" && wt.installCommand.trim(), "Worktree installCommand must be a non-empty string.");
    }
    if (wt.buildCommand !== undefined && wt.buildCommand !== null) {
      must(typeof wt.buildCommand === "string" && wt.buildCommand.trim(), "Worktree buildCommand must be a non-empty string or null.");
    }
    if (wt.overrideAssets !== undefined) {
      must(Array.isArray(wt.overrideAssets), "Worktree overrideAssets must be an array.");
      wt.overrideAssets.forEach((asset, index) => workspaceRelative(asset, `Worktree overrideAssets[${index}]`, cwd));
    }
    if (wt.targets !== undefined) {
      must(wt.targets && typeof wt.targets === "object" && !Array.isArray(wt.targets), "Worktree targets must be an object.");
      for (const [name, target] of Object.entries(wt.targets)) {
        must(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name), `Worktree target name '${name}' must be lowercase kebab-case.`);
        must(target && typeof target === "object" && !Array.isArray(target), `Worktree target '${name}' must be an object.`);
        if (target.cwd !== undefined) workspaceRelative(target.cwd, `Worktree target '${name}' cwd`, cwd);
        if (target.packageManager !== undefined) {
          must(["npm", "pnpm", "yarn"].includes(target.packageManager), `Worktree target '${name}' packageManager must be npm, pnpm, or yarn.`);
        }
        if (target.installCommand !== undefined) {
          must(typeof target.installCommand === "string" && target.installCommand.trim(), `Worktree target '${name}' installCommand must be a non-empty string.`);
        }
        if (target.buildCommand !== undefined && target.buildCommand !== null) {
          must(typeof target.buildCommand === "string" && target.buildCommand.trim(), `Worktree target '${name}' buildCommand must be a non-empty string or null.`);
        }
        if (target.overrideAssets !== undefined) {
          must(Array.isArray(target.overrideAssets), `Worktree target '${name}' overrideAssets must be an array.`);
          target.overrideAssets.forEach((asset, index) => workspaceRelative(asset, `Worktree target '${name}' overrideAssets[${index}]`, cwd));
        }
      }
    }
  }
  must(typeof data.helpScout.mailbox === "string" && data.helpScout.mailbox.trim() && data.helpScout.mailbox !== "TEAM MAILBOX",
    "Configure the Help Scout mailbox.");
  must(staging !== helpScout && staging !== "https://team-dev-store.myshopify.com", "Configure the actual staging origin.");
  const marker = data.staging.marker;
  for (const key of ["selector", "attribute", "value"]) {
    must(typeof marker?.[key] === "string" && marker[key].trim(), "Configure the staging marker " + key + ".");
  }
  workspaceFile(data.staging.featureMap, "Feature map", cwd);
  if (data.verificationSkill !== undefined) workspaceFile(data.verificationSkill, "Verification skill", cwd);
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [path, action, ...args] = process.argv.slice(2);
    const arity = { validate: 0, navigate: 1, observe: 2, "checkout-navigate": 1, "checkout-observe": 2 };
    must(path && Object.hasOwn(arity, action) && (action === "validate" ? args.length === 0 : args.length >= arity[action]),
      "Usage: node preflight.mjs <config> validate | navigate <url> | observe <url> <marker-value> | checkout-navigate <url> | checkout-observe <url> <observed-myshopify-domain>. Append known merchant origins to navigation and observation commands.");
    const settings = validateConfig(path);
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
}
