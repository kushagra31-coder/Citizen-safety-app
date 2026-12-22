# Project Orchestrator Kit — how to use

Three files that make any AI model (Antigravity/Hydrogen or other) work on the project in a disciplined, effective way instead of improvising each session.

| File | Put it where | Purpose |
|---|---|---|
| `ORCHESTRATOR.md` | Repo root | Workflow: roles (Orchestrator/Scout/Builder/Verifier/Reporter), phase discipline, honesty rules, model routing, verification gates, report format, prompt templates. Reusable in any project. |
| `AGENTS.md` | Repo root | Project ground truth: stack, architecture map, hard rules (112 dialer, no silent fallbacks, no fake data, privacy), commands, known-open items. Most AI tools auto-read `AGENTS.md`. |
| This file | Anywhere | Instructions for the human. |

## Setup (one time, 2 minutes)
Tell Antigravity:
> Copy `ORCHESTRATOR.md` and `AGENTS.md` into the repo root, commit them as `docs: add orchestrator and agent rules`, and push. From now on, read both files at the start of every session and follow them.

## Daily use
- Start any task with the phase + acceptance criteria, e.g. "Phase: fix invite flow. Acceptance: real invite code on device or real error shown, typecheck+tests green."
- Use the prompt templates in ORCHESTRATOR.md §8 (Diagnose / Build / Verify / UI).
- After a build session, run the **Verify** template in a fresh chat/model — the builder grading its own homework is how fake "done" happens.
- Keep `AGENTS.md` "known-open items" updated; it's the project's memory between sessions and models.

## Why this works
Models fail on projects mainly by: skipping diagnosis, expanding scope, silent fallbacks, claiming unproven features work, and forgetting context between sessions. These files close each of those holes with a written rule + a verification gate, so quality doesn't depend on which model you picked that day.
