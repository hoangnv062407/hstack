---
name: triage-issue-reports
description: Read one Help Scout conversation through Chrome DevTools MCP and produce a sanitized handoff for Benny staging reproduction.
disable-model-invocation: true
---

# Triage a Help Scout report

Read the bundled Benny policy and validate the workspace configuration from the setup skill.

1. Ask Chrome DevTools MCP to list open pages. Select the existing Help Scout page matching the configured origin and requested conversation URL. Read the snapshot and confirm the conversation identifier and mailbox before reading messages. When selection is ambiguous, end with `blocked` and explain the mismatch privately.
2. Extract every distinct symptom, reported environment, exact trigger, expected result, actual result, frequency, and prior attempts. Identify the feature and possible existing fix evidence. Attribute reports and hypotheses separately from observations. Avoid collecting customer contact details or secrets.
3. Apply the Help Scout intake agent's ticket classification. Return product or business questions to support. For fix requests include the proposed CS Dashboard or shared-code route, the scope evidence, and any comparison Benny should run. Return `ready` only if a concrete symptom and a plausible reproduction path on the approved storefront, staging, or local runtime exist. If the app, approved ticket-linked storefront, and at least one feature, product, or page clue are known, return `investigate-storefront` when the exact page URL, steps, or scope are unresolved. Pass the clues to the coordinator for browser discovery. Otherwise return `needs-evidence` and list the missing inputs. The private handoff includes the sanitized symptoms, expected result, discriminating observation, synthetic fixture shape, affected entry points, relevant existing fix reference, and conversation identity for coordinator use. Triage does not assert reproduction.
4. If explicitly asked to add an internal note, perform the Benny policy checks. Summarize only the triage verdict and evidence gap or staging journey. Never submit a public reply.
