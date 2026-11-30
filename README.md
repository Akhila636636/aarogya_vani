# DischargeVoice

A voice-first hospital discharge companion built with **Node.js (`node:sqlite`)**, **Express**, and **React + Vite**. Doctors and patients speak into dedicated hold-to-talk bars, the server structures and safety-checks the plan with source-sentence provenance, and—after a single doctor approval—patients receive localized instructions in **Telugu, Hindi, Urdu, or English**, with spoken medicine reminders they can answer by voice.

## Architecture & Honest Limits

- **Database**: Uses local **SQLite** via Node's built-in `node:sqlite` (not Supabase or a managed cloud database), with ordered idempotent migrations in `server/src/migrations.js` and a `schema_version` table.
- **Speech-to-Text (STT)**:
  - **Without `GROQ_API_KEY`** (offline/keyless mode): Uses the browser's built-in **Web Speech API (`SpeechRecognition`)**, which is **lower accuracy than Groq Whisper**, works only in supporting browsers (e.g., Chrome/Edge), and marks segments as `"confidence unknown"`.
  - **With `GROQ_API_KEY`**: Uses Groq Whisper (`whisper-large-v3`) on the server with a 15-second timeout. Segments below `0.70` confidence turn amber with `"I couldn't hear that clearly. Please say it again."`
- **Clinical Structuring & Translation**:
  - **Without `GROQ_API_KEY`**: Uses deterministic rule-based extraction (`ruleExtract` in `server/src/clinical.js`) and skips LLM advice/segment translation.
  - **With `GROQ_API_KEY`**: Uses Groq Llama (`llama-3.3-70b-versatile`) with a 15-second timeout and falls back to `ruleExtract` on timeout without losing the transcript.
- **Text-to-Speech (TTS)**: Uses **browser `speechSynthesis`** — available voices vary by device and OS (Microsoft Edge on Windows and Chrome on Android include Telugu, Hindi and Urdu voices). If a device lacks a voice for the patient's language, the reminder or instructions are read in English instead and a banner says so; the text stays on screen in the patient's language (with `dir="rtl"` for Urdu).
- **Reception Alerts**: Uses **15-second HTTP polling** (`GET /api/reception/alerts`), not realtime WebSockets or push notifications.
- **Clinical Reference Data**: All 30 seeded formulary drugs, dose ranges, 10 interaction pairs, and the demo patient's allergy are **DEMO DATA, needs clinician review** before any real clinical use.

## Features Built & Tested

- **Consent-first recording**: Spoken consent prompt in the patient's language (`en`, `te`, `hi`, `ur`) evaluated server-side via closed per-language word lists with negation override (`"not okay"`, `"nahi"`, `"kaadu"` fail). Voice consent issues a short-lived signed `consent_token` bound to doctor and patient; ambiguous replies re-ask once, then show Yes / No buttons.
- **Hold-to-talk speaker bars**: Explicit **Doctor** and **Patient** hold-to-talk bars (no keyword guessing), per-row **Swap** button (audited), and side-by-side original + English transcript.
- **Traceable extraction**: Every filled field (`symptoms`, `suggestions`, `preliminary_diagnosis`, `medications`, `follow_up_days`, `tests`) is verified against the normalized transcript; ungrounded fields are set to `null` and flagged `"not found in transcript"`. Misspelled drugs below `0.85` normalized Levenshtein similarity highlight amber with a closest-match picker.
- **Plain-code medication safety engine (`server/src/safety.js`)**: Checks `unknown_drug`, `dose_out_of_range`, `daily_dose_exceeded` (`mg`/`g`/`mcg` conversion), `duration_unusual`, `allergy_conflict` (drug and class level), pairwise `interaction`, `missing_field`, and whole-token transcript matching.
- **Exception-only review & voice corrections (`server/src/commands.js`)**: After recording, the doctor sees a one-screen summary. Only incomplete medicines and warn/high safety flags need action (fix or acknowledge); everything else is approved with one tap, which the server records per medicine as `confirm_method: "approve"`. Edits re-run the safety checks automatically. Deterministic voice correction grammar (`change dosage`, `change duration`, `remove`, `add follow-up`, `approve`), targeted by the medicine name spoken.
- **Patient companion (reminders only)**: One screen in the patient's language (`en`, `te`, `hi`, `ur`): today's doses with Done and Hear, a spoken alarm when a dose comes due (answer "done" or "later" by voice), one button to hear the doctor's instructions, and the next visit date. Alarms ring at the due time and once more 15 minutes later if unanswered, then the server marks the dose `missed` and alerts reception; doses older than an hour are listed, not rung (`client/src/alarms.js`, tested). The server still has follow-up booking, carry list and red-flag check-in endpoints, but the patient screen no longer shows them.
- **Reception & Admin**: Unified `alerts` table (`red_flag`, `missed_dose`) sorted by severity then time, `"Called"` + note resolution, Teach-back form on approved patients, Admin metrics (`approved_unchanged`, `median_time_to_approve_s`, reminder ack, follow-up confirm, teach-back pass rate, sampled audit), and full audit log.
- **Failure states & accessibility**: Unknown language / 3x low-confidence switch to manual entry (when `!understands_english`), IndexedDB offline queue (`client/src/offlineQueue.js`) with `"Saved offline"` banner, 10s silence prompt, 15s provider timeouts, forced `color-scheme: light`, `18px` minimum font, `48px` minimum tap targets, `aria-live` spoken banner, and a dev-only Debug Panel.

## Role Views & Inline SVG Visuals

- **Login & `/ui` showcase**: Split layout (stacked at `375px`) with inline SVG `Logo` (speech bubble + sound wave) and `LoginIllustration` (doctor + patient + animated sound wave).
- **Doctor (4-step guided flow)**: `Consent` -> `Record` (live `<canvas>` `Waveform`, Doctor/Patient chat bubbles) -> `Review` (summary card, only exceptions to act on; source sentence shown when an item is edited) -> `Approve` (inline SVG self-drawing checkmark).
- **Patient / Caregiver**: vertical dose timeline with large Done buttons, collapsed instruction text, and a read-only Caregiver view.
- **Reception & Admin**: Severity-edged alert cards with calm inline SVG empty state (`CalmEmptySvg`), sticky-header zebra audit log with action filter chips, and HTML bar charts (`PairedAuditChart`, `TimeDistributionChart`) so labels stay at 18px on phones. No external image or chart libraries.

## Quick Start

**Docker (one command, no keys needed):**

```bash
docker compose up --build   # http://localhost:8080
```

The login page shows one-click **Try the demo** buttons (Doctor, Reception, Admin, and a Telugu-speaking patient). Demo accounts are seeded automatically on first start. To use Groq, put `GROQ_API_KEY=...` in a `.env` next to `docker-compose.yml`.

**Without Docker** (Node >= 22):

```bash
npm run install:all
npm run seed      # creates demo accounts -> server/credentials.local.txt (git-ignored)
```

Start in dev mode (two terminals):

```bash
npm run dev:server   # backend on http://localhost:8080
npm run dev:client   # frontend on http://localhost:5173
```

Or build and serve everything from Express:

```bash
npm run build
npm start            # http://localhost:8080
```

For Groq STT/LLM features, copy `.env.example` to `.env`, set `GROQ_API_KEY` (and `JWT_SECRET` in production), and restart.

## Confidentiality, Data Retention & Security

- **Roles**: `doctor`, `reception`, `patient`, `admin` enforced on every `/api/*` route.
- **Doctor & patient isolation**: Doctors access only their own consultations/patients; patients access only their own **approved** instructions (never the raw transcript).
- **Audio & logs**: Uploaded audio is held in memory (`multer.memoryStorage()`, 8 MB max) for a single request and discarded—never written to disk or logs. Server error logs record only error messages, never audio, transcript text, or secrets.
- **Declined consent**: `consultations.transcript` is never stored (`'[]'` in SQLite) when consent is `declined`.
- **Retention**: Approved consultation sheets, localized instructions, dose schedules/logs, check-ins, alerts, teach-back records, and audit logs are retained in the SQLite database file (`DB_PATH`) indefinitely until deleted or rotated by the hospital administrator.

## Tests

`npm test` runs **113 tests** across 13 files against an in-memory SQLite database (no API keys required):
- `server/test/alarms.test.js` (2 tests)
- `server/test/api.test.js` (7 tests)
- `server/test/commands.test.js` (27 tests)
- `server/test/consent.test.js` (3 tests)
- `server/test/demo.test.js` (1 test)
- `server/test/e2e.test.js` (2 tests)
- `server/test/patient-text.test.js` (1 test)
- `server/test/extraction.test.js` (5 tests)
- `server/test/failures.test.js` (3 tests)
- `server/test/followthrough.test.js` (27 tests)
- `server/test/invites.test.js` (1 test)
- `server/test/metrics.test.js` (2 tests)
- `server/test/safety.test.js` (32 tests)
