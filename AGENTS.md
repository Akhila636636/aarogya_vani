# AGENTS.md

Follow these rules for the entire project:

## Stack (keep)
- Node >= 22 with `node:sqlite`, Express, React + Vite (plain JS), `node:test`.
- No new heavy dependencies without asking.

## Safety
- Unspoken fields stay `null`.
- Every filled clinical field must trace to a source sentence.
- Dose, allergy, interaction, and range checks run in plain code, never in an LLM.
- Nothing reaches a patient or caregiver before doctor approval.
- Audio is never written to disk or logs.
- Every read or write of patient data is audited.

## Database
- Schema changes go through a new ordered migrations list in `server/src/migrations.js` with a `schema_version` table, never by editing `CREATE TABLE IF NOT EXISTS` in place.
- Migrations must be idempotent and keep existing data.

## UI
- Minimal white design, force `color-scheme: light`.
- `18px` minimum font everywhere (no inline sizes below `1rem`).
- `48px` minimum tap targets.
- Every spoken line is also shown as large text in an `aria-live` region.
- Mobile-first at `375px`.

## Honesty
- `README.md` may only claim what is tested.
- Any provider that is mocked or browser-only must say so.

## Process
- Do not rebuild or restructure the existing repository; extend it.
- Write tests alongside code.
- After each milestone, run `npm test` and `npm run build`, fix failures, append to `CHANGELOG.md`, then stop for review.
- If a requirement is ambiguous, ask.
