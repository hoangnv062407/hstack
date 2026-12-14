---
name: sharpen
description: "Make a task deeper, not bigger, then rewrite the prompt. Use for /sharpen."
disable-model-invocation: true
---

Sharpen the task in the user's message. Do not do the task.

1. Restate the task in one sentence: the outcome, who uses it, and the check that decides success. List non-goals.
2. Ground before judging. Read the files, docs, and data the request points at. Name the field you are reasoning about, and mark anything you are extrapolating. If a missing fact changes the rewrite, ask for it; otherwise state the assumption.
3. Answer four questions, each tied to this task rather than the domain in general:
   - What would a top practitioner do here that the request does not ask for?
   - What raw material would they start from instead of the digested version?
   - Which specific methods, tools, and commands would they use?
   - What, outside you and the user, would show the result is right?
4. Rewrite the prompt under hard limits:
   - Same task and non-goals. If the rewrite changes what "done" means, stop and ask.
   - Deeper, not bigger: every added line must buy an observable check, a raw input, or a removed risk. No new features and no prescribed solution.
   - Turn every experiment-settleable choice into: choice, experiment, decision rule. Leave product and preference choices to the user.
   - Include the context to read, allowed scope, success and failure predicates, and the evidence to return.
5. Self-check before returning: does the prompt name the inputs, the check, the scope, the experiment ledger, and the non-goals? Remove anything that does not.

Return the rewritten prompt first, then a short list of what changed, what you left out, and any question the user must answer.
