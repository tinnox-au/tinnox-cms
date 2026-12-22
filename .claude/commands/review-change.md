---
description: Review the current change as this repository's checks and AGENTS.md expect - run the local checks its paths need, apply the matching AGENTS.md sections, and answer the judgements no check makes
argument-hint: '[base ref, default origin/main]'
---

Review the change on this branch against `$ARGUMENTS` (`origin/main` when empty). Server CI stays the source of truth; this review comes before it, not instead of it.

1. Run `npm run review:change -- $ARGUMENTS` and read its plan (rules in `scripts/lib/review-change.ts`). It lists the changed files, the checks to run here, what only CI runs, the sections of `AGENTS.md` to apply, the judgements no check makes, and warnings.
2. Run each command under "Checks to run here", one at a time. Report each as passed or failed, with the lines of output that say why. Do not change a check, a baseline, an allow-list or a register to make it pass: when a check is red, fix the code, not the check, and say what the fix would be. Report the "Checks only CI runs" as left to CI.
3. Read `AGENTS.md`: its "Code Review Rules" preamble and each section the plan names, and the skills of section 6 when the plan names it. Read the diff against the merge-base (`git diff $(git merge-base HEAD origin/main)`, or the base given above) and review it against them, checking the documented residuals first, as the preamble says.
4. Answer each judgement under "Judgements no check makes" for this change: does it apply, and if so, what is the answer and who must decide it (Michael, for an accepted limit, a new allow-list entry or residual, a wider grant, or a loosened check).
5. Act on each warning.

Report in the form the preamble of `AGENTS.md` sets: findings as Critical, High, Medium, Low or Observation, each with `path:line`; what you could not verify by reading alone marked "unverified pending runtime"; a known, documented residual reported as such. End with the checks' results, the judgements and who decides each, and anything the plan listed under "Files no rule names". Change no file unless asked.
