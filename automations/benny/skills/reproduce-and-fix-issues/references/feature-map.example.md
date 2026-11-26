# Example project staging feature map

Map each user-facing feature Benny may need to reproduce. Keep the populated map in the project and point `staging.featureMap` at it in the Benny configuration. Read the relevant entry before driving the app. The ticket supplies the reported symptom and its specific reproduction steps. Discover the current implementation and code paths during diagnosis.

## Staging preview

- Approved staging origin, environment marker, and how to observe it with Chrome DevTools MCP. Reference the Benny configuration.
- Procedure to serve the baseline and patched worktree through the approved preview.
- Observable running revision and how to match it to the expected Git SHA.
- Approved synthetic accounts, data reset procedures, and staging-only downstream integrations.

## Per-feature template

### Feature name

Give the user-visible purpose and name the app involved.

#### User journey

- List the staging URL or navigation path from the starting screen to the control.
- Include alternate entry points, mobile or desktop variants, shortcuts, and relevant theme or widget variants.

#### Browser actions and reset

- List the Chrome DevTools MCP interactions in order, with fixture inputs and the visible outcome of each important action.
- Describe how to return the account, browser session, application data, and captured events to the starting state between attempts.

#### Stable selectors

- Prefer accessible roles and names, associated labels or ARIA relationships, and purpose-named data attributes. Record selectors observed on the staging UI.
- Generated class names, dynamic hashes, child indexes, and DOM position are unsuitable as stable selectors.

#### States to exercise

- Cover relevant interaction states such as default, hover, keyboard focus, active, and disabled.
- Record relevant loading, empty, error, success, selected, open, and expanded states, plus feature-specific variants. Mark inapplicable states.

#### Preconditions and fixtures

- Record authentication state, test role and permissions, synthetic data, feature flags, app and theme configuration, and required services.
- Specify which staging-only integration receives any side effects and how to verify its availability before starting.

#### Evidence and cross-checks

- Identify the screenshot that shows the feature and the state that distinguishes success from failure.
- Identify what baseline and patched recordings must show from entry through final state.
- Identify an independent read-only cross-check, such as the relevant response, persisted state, or staging event receipt. Name the field or value that confirms the result.

#### Known pitfalls

- Record similar-looking entry points that exercise a different behavior, variants that bypass the feature, and environment differences that affect reproduction.
- Document how to translate a reported shop journey to the approved staging equivalent and when a missing fixture or service blocks the check.

## Worked example — B2B registration

### User journey

Map the direct registration URL, account navigation, and merchant-specific registration templates represented in staging. Record the app, theme, and settings for each available entry point.

### Browser actions and reset

Open the chosen entry point, fill the registration form with a disposable synthetic customer email, and submit. Repeat with a fresh fixture for each entry point and attempt. Reset the synthetic account and test event capture between attempts.

### Stable selectors

Record the observed registration form, email and password field labels, and submit button name. Use a stable feature attribute if the page has multiple forms with equivalent labels.

### States to exercise

Cover ready, submitting, success, and validation error. Exercise valid and invalid passwords where the change affects validation. Record any variation in the journey for the relevant registration template.

### Preconditions and fixtures

Use the configured staging preview, a disposable synthetic customer address, valid and invalid password fixtures, and staging-only downstream integration or event capture. Verify the running revision and isolation of side effects before submitting.

### Evidence and cross-checks

Capture the entry point, submission, and resulting UI state. Check the form response and durable customer state in an approved staging view where available. For a deletion-notification report, observe whether temporary customer creation and deletion emit events, then check the staging integration or authorized event receiver for the expected notification. Match the event or delivery receipt to the synthetic customer and attempt. Repeat on the patched revision with equivalent fixtures.

### Known pitfalls

A successful submission confirms the form outcome. Notification verification requires downstream evidence. An unavailable staging integration or missing event capture blocks that verification.

## Completeness checklist

- Each supported user-facing feature has an entry with the user journey, browser actions, and reset procedure.
- Selectors are stable and the relevant interaction states and variants are documented.
- Auth, fixtures, permissions, settings, and required services are explicit.
- Screenshot, recording, and independent state checks identify what proves the outcome.
- Wrong surfaces, staging equivalents, known pitfalls, and blockers are documented.
- Current implementation details remain discoverable at runtime.
