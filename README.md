# Aarogya Vani

A voice-first care companion for one hospital. The doctor and patient speak naturally with **no manual speaker switches** and **no API keys required**. The app automatically detects whether the doctor or patient is speaking, drafts a structured consultation sheet (symptoms, doctor's suggestions, possible diagnosis, medicines, dosage, tests, follow-up), and—once approved—lets the patient hear clear instructions in Telugu, Hindi, or English, complete with spoken medicine reminders, follow-up booking, a "what to carry" list, and a daily check-in.

## Features built

- **Keyless / Offline-first mode**: Works out of the box with no `GROQ_API_KEY`. Automatically falls back to the browser's built-in Web Speech API (`SpeechRecognition`) for live voice transcription, paired with built-in rule-based clinical extraction (`ruleExtract`), typed input, and a one-click Telugu–English demo transcript.
- **Automatic speaker detection (no manual toggles)**: Continuously listens and automatically classifies each spoken or typed line as **Doctor** (prescriptions, diagnoses, tests, clinical directions) or **Patient** (symptoms and complaints), displaying a live detected-speaker badge.
- **Optional AI upgrade**: Add `GROQ_API_KEY` in `.env` to enable Groq Whisper (`whisper-large-v3`) for multilingual/mixed Telugu–Hindi–English speech-to-text and Llama (`llama-3.3-70b-versatile`) for clinical structuring and advice translation.
- **Consent-first recording**: Prompts the patient for consent aloud in their preferred language (Telugu, Hindi, or English) before recording. Supports voice consent, manual agreement, or declined consent (doctor dictation only).
- **Clinical safety gate & formulary checks**: Flags medications not in the hospital formulary, missing doses/frequencies/durations, or doses not found in the transcript. Approval is blocked until every medication is complete and confirmed.
- **Patient companion**:
  - Localized instructions in **Telugu, Hindi, and English** with Play, Repeat, and Slower voice readback.
  - Daily medicine schedule with spoken reminders and Done / Later / Missed dose tracking.
  - Follow-up appointment confirmation or date change, plus a "Bring with you" checklist.
  - Daily "How are you feeling today?" voice/text check-in with automatic red-flag detection (English, Telugu, Hindi).
- **Nurse & Admin dashboards**:
  - **Nurse**: Live red-flag patient alerts (with acknowledgement) and missed-dose tracking for the day.
  - **Admin**: Full audit log of logins, consultation views, sheet edits, approvals, dose updates, and alert acknowledgements.
- **Zero native build dependencies**: Uses Node.js built-in `node:sqlite` (Node 24+), so installation works cleanly on Windows without C++ build tools.

## Quick start (no API keys needed)

```bash
npm run install:all
npm run seed      # creates demo accounts with random passwords -> server/credentials.local.txt (git-ignored)
```

Start the server and client in two terminals (dev mode):

```bash
npm run dev:server   # backend on http://localhost:8080
npm run dev:client   # frontend on http://localhost:5173
```

Or build and serve everything from the backend:

```bash
npm run build
npm start            # http://localhost:8080
```

With no `GROQ_API_KEY`, the app runs in **offline/keyless mode**: it uses your browser's built-in speech recognition (Chrome/Edge recommended), or you can type lines / click "Load demo (Telugu–English)", and the sheet is drafted by built-in rules. Everything else (login, roles, auto speaker detection, approval gate, readback, reminders, alerts, audit log) works the same.

For Groq AI transcription and translation, copy `.env.example` to `.env`, add your `GROQ_API_KEY` (and a `JWT_SECRET` for production), then restart.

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
