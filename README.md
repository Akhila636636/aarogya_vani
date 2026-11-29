# Aarogya Vani

A voice-first care companion for one hospital. The doctor speaks, the app drafts a structured sheet (symptoms, doctor's suggestions, possible diagnosis, medicines, dosage), the doctor approves it, and the patient hears clear instructions in Telugu, Hindi or English, with spoken medicine reminders, follow-up booking, a "what to carry" list and a daily voice check-in.

## Quick start (no API keys needed)

```bash
npm run install:all
npm run build
npm run seed      # creates demo accounts with random passwords -> server/credentials.local.txt (git-ignored)
npm start         # http://localhost:8080
```

With no `GROQ_API_KEY` the app runs in **offline demo mode**: the doctor can type lines or use "Load demo (Telugu–English)", and the sheet is drafted by built-in rules. Everything else (login, roles, approval gate, readback, reminders, alerts, audit log) works exactly the same.

For live voice, copy `.env.example` to `.env`, add your own `GROQ_API_KEY` (and a `JWT_SECRET` for production), then restart.

## How secrets are handled

| Rule | Where |
|---|---|
| No secret is written in any source file | `.env.example` holds placeholders only |
| Real values live in `.env` or the host's environment settings | `.env` is in `.gitignore` |
| API keys are used only on the server | the browser never receives the Groq key |
| Demo passwords are random at seed time | saved to `server/credentials.local.txt`, git-ignored |
| Login tokens are signed with `JWT_SECRET` | required when `NODE_ENV=production` |
| The database file and audio are never committed | `data/` and `*.db` are ignored; audio is never written to disk |

Before submitting: run `git status` and `git ls-files`; you should see no `.env`, `.db` or `credentials.local.txt`. If a key was ever committed, revoke it at the provider and create a new one (deleting the file is not enough, because git history keeps it).

## Deploying

Set these as environment variables in your host's dashboard (Render, Railway, Fly, a VM), never in the repo: `NODE_ENV=production`, `JWT_SECRET`, `GROQ_API_KEY` (optional), `DB_PATH` (on a persistent disk). Build command: `npm run install:all && npm run build`. Start command: `npm start`. Run `npm run seed` once, or create real users in the `users` table.

## Confidentiality design

- Accounts have roles: doctor, patient, nurse, admin. Every route checks the role.
- A doctor can open only consultations they created for patients assigned to them.
- A patient sees only their own **approved** instructions, never the transcript.
- Consent is required before recording. If the patient declines, only doctor dictation is accepted.
- Audio is held in memory for the single request that transcribes it, then discarded. Only approved text is kept.
- Every sign-in, view, edit, approval, dose update and alert acknowledgement is written to an audit log that only admins can read.
- Rate limiting, security headers and a strict content security policy are on.

## Safety design

- The medicine lines a patient hears are built from fields the doctor confirmed, by template. AI never writes a dose.
- The AI is told to use only what was said. The server then flags any medicine not in the hospital drug list, any dose not found in the transcript, and any missing frequency or days.
- Approval is blocked until every medicine is complete and confirmed with a read-back ("500 mg, twice a day, for 5 days").
- Warning words in a check-in (chest pain, breathless, bleeding and similar, in English, Telugu and Hindi) alert the nurse immediately.

## Noise, accents and mixed languages

- The browser requests noise suppression and echo cancellation.
- Silent chunks are never sent for transcription, because speech models invent words on silence.
- Whisper returns confidence per segment. Low-confidence lines turn amber with "please say it again". Nothing is guessed.
- The speech model gets the hospital drug list as vocabulary and can auto-detect Telugu, Hindi and English, including mixed speech.
- 10 seconds of silence prompts "Shall I continue listening?"

## Tests

`npm test` runs 6 API tests (login, the full consultation flow, confidentiality between doctors and patients, declined consent, red-flag alerts, audit access) against an in-memory database. They need no keys.

## Known limits

- Spoken reminders play only while the patient's page is open. True background reminders need a push or SMS provider, which needs its own keys (add them as environment variables).
- Reading aloud uses the device's voices. If a phone has no Telugu voice, the text still shows.
- Caregiver sharing is not built yet.
- For a real hospital, host the speech and language models inside the hospital network instead of a cloud API, and review the app with your privacy officer before using real patient data.
