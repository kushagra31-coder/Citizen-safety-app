# ORCHESTRATOR.md — How AI agents work on this project

> Put this file in the repo root. Any AI model (Antigravity/Hydrogen, Gemini, Claude, GPT, local models) must read this file + `AGENTS.md` before touching code. It exists so every session works the same disciplined way instead of improvising.

## 1. Roles (one agent can play several, but never skip a role)

| Role | Job | Output |
|---|---|---|
| **Orchestrator** | Break the request into phases, order them by risk, assign each phase, track state | Phase list with acceptance criteria |
| **Scout** | Read-only exploration: find relevant files, current behavior, root cause | File:line evidence, no edits |
| **Builder** | Implement one phase at a time, smallest change that satisfies it | Diff + tests |
| **Verifier** | Independently check the Builder's claims against the repo/device | Pass/fail with evidence, not opinion |
| **Reporter** | Final summary: what was wrong, what changed, proof, what's left | Report in §7 format |

Rule: **the Builder never verifies its own work by reading its own code.** Verification = running tests, grep proofs, build logs, or device behavior.

## 2. Session start checklist (every session, no exceptions)

1. `git status` + `git log --oneline -5` — know HEAD, branch, dirty files. Never overwrite uncommitted work you didn't create; report it.
2. Read: `AGENTS.md`, this file, and only the docs relevant to the task (`design.md` for UI, `architecture.md` for backend/data, `docs/mobile-testing.md` for device tests). Do not dump the whole repo into context.
3. Restate the task in one line + list acceptance criteria before editing. If the request is ambiguous in a way that changes the result, ask ONE question; otherwise proceed with the sensible reading and state the assumption.
4. Check for 0-byte files and interrupted writes before committing anything: `find mobile/src mobile/app -size 0`.

## 3. Phase discipline

- Split work into phases ordered by **risk first** (core correctness → data honesty → backend → UI polish). Never start UI polish while a core claim is unproven.
- One phase = one logical commit group. Finish, verify, commit, then next phase.
- Each phase has written acceptance criteria BEFORE code. "Looks better" is not a criterion; "grep for X returns 0", "test suite passes", "SMS lands with no composer on device" are.
- If a phase reveals the root cause is elsewhere, stop, report, re-plan. Do not silently expand scope.

## 4. Honesty rules (non-negotiable)

1. **No silent fallbacks** in user-facing or emergency paths. Every fallback surfaces its reason in UI state or logs. Empty `catch {}` is a bug.
2. **Never present fake/default/demo data as real** — no hard-coded coordinates, seeded hazards, dead domains, simulated success states. Label demo data or gate it behind a dev/diagnostics toggle.
3. **Never claim a feature works from code reading alone** when it needs a device, network, or third-party service. Say "implemented, not yet device-verified" and give the exact test.
4. **State what was NOT done** and why, in every report. Partial work reported as complete is the worst failure mode.
5. Numbers in reports (counts, sizes, test totals) must come from a command you ran this session, quoted exactly.

## 5. Model routing (use the right model for the role)

| Work | Model class | Why |
|---|---|---|
| Orchestration, root-cause diagnosis, architecture calls | Strongest reasoning model available | Wrong plan = wasted phases |
| Scout/exploration, grep, file summaries | Fast/cheap model | Read-only, low risk |
| Builder implementation | Strong coding model | Correctness over speed |
| Verifier | A *different* model than the Builder when possible | Same model repeats its own blind spots |
| UI/visual iteration | Model with vision + screenshot loop | Text-only guessing wastes cycles |
| Docs, commit messages, changelogs | Fast model | Low risk, review quickly |

If only one model is available (e.g. Hydrogen in Antigravity), simulate separation: finish building, then start a fresh pass with the explicit instruction "You are the Verifier. Assume the previous work is wrong. Prove or disprove each claim with commands."

## 6. Verification gates (all must pass before push)

1. Typecheck: `cd mobile && npm run typecheck` → exit 0.
2. Tests: `cd mobile && npm test` → all pass; new behavior gets a new test.
3. Grep proofs for anything claimed removed/fixed (show the command + count 0).
4. `git diff --stat` reviewed; no unrelated files, no 0-byte files, no secrets, no `.exe`/`.winmd`/build junk staged.
5. Native code changed (`android/`, `ios/`, `app.json` plugins/permissions) → a new EAS build is required; OTA update is NOT sufficient. Say so explicitly.
6. Push, then confirm `origin/main` HEAD matches local HEAD. Report commit SHAs.

## 7. Report format (every task ends with this)

```
## Result: <one line>
Commits: <sha> <message> (files, +/-)
Per phase: what was wrong (root cause, file:line) → what changed
Verification: commands run + exact results (typecheck, tests x/y, grep counts)
Not done / not proven: <explicit list>
Next step for the human: <exact clicks/commands, if any>
```

## 8. Prompt templates

**Diagnose first:**
> Scout only, no edits. Find the root cause of <symptom>. Show file:line evidence for each claim, list what you ruled out, and propose the smallest fix with acceptance criteria.

**Build one phase:**
> Implement Phase <N> only: <scope>. Acceptance: <criteria>. Follow ORCHESTRATOR.md honesty rules. Commit when gates pass; do not start the next phase.

**Verify:**
> You are the Verifier. Assume the last report is wrong. Re-run its verification commands, check its grep claims, inspect the diff for unrelated changes, and list every claim you cannot confirm.

**UI work:**
> Follow design.md tokens only — no hard-coded colors, no emoji icons. Screenshot before/after at 360dp width. 48dp touch targets, accessibility labels on every interactive element.
