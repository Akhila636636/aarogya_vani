# DischargeVoice

A voice-first hospital discharge companion built with **Node.js (`node:sqlite`)**, **Express**, and **React + Vite**. Doctors and patients speak into dedicated hold-to-talk bars, the server structures and safety-checks the plan with source-sentence provenance, and—after spoken readback and doctor approval—patients receive localized instructions in **Telugu, Hindi, Urdu, or English**, with medicine reminders, follow-up booking, a "what to carry" list, and daily check-ins.

## Architecture & Honest Limits

- **Database**: Uses local **SQLite** via Node's built-in `node:sqlite` (not Supabase or a managed cloud database), with ordered idempotent migrations in `server/src/migrations.js` and a `schema_version` table.
- **Speech-to-Text (STT)**:
  - **Without `GROQ_API_KEY`** (offline/keyless mode): Uses the browser's built-in **Web Speech API (`SpeechRecognition`)**, which is **lower accuracy than Groq Whisper**, works only in supporting browsers (e.g., Chrome/Edge), and marks segments as `"confidence unknown"`.
  - **With `GROQ_API_KEY`**: Uses Groq Whisper (`whisper-large-v3`) on the server with a 15-second timeout. Segments below `0.70` confidence turn amber with `"I couldn't hear that clearly. Please say it again."`
- **Clinical Structuring & Translation**:
  - **Without `GROQ_API_KEY`**: Uses deterministic rule-based extraction (`ruleExtract` in `server/src/clinical.js`) and skips LLM advice/segment translation.
  - **With `GROQ_API_KEY`**: Uses Groq Llama (`llama-3.3-70b-versatile`) with a 15-second timeout and falls back to `ruleExtract` on timeout without losing the transcript.
- **Text-to-Speech (TTS)**: Uses **browser `speechSynthesis`** — available voices vary by device and OS. If a device lacks a voice for Telugu, Hindi, or Urdu, a banner is shown and the full text remains visible on screen (with `dir="rtl"` for Urdu).
- **Reception Alerts**: Uses **15-second HTTP polling** (`GET /api/reception/alerts`), not realtime WebSockets or push notifications.
- **Clinical Reference Data**: All 30 seeded formulary drugs, dose ranges, 10 interaction pairs, and 3 demo patient allergies are **DEMO DATA, needs clinician review** before any real clinical use.

## Features Built & Tested

- **Consent-first recording**: Spoken consent prompt in the patient's language (`en`, `te`, `hi`, `ur`) evaluated server-side via closed per-language word lists with negation override (`"not okay"`, `"nahi"`, `"kaadu"` fail). Voice consent issues a short-lived signed `consent_token` bound to doctor and patient; ambiguous replies re-ask once, then show Yes / No buttons.
- **Hold-to-talk speaker bars**: Explicit **Doctor** and **Patient** hold-to-talk bars (no keyword guessing), per-row **Swap** button (audited), and side-by-side original + English transcript.
- **Traceable extraction**: Every filled field (`symptoms`, `suggestions`, `preliminary_diagnosis`, `medications`, `follow_up_days`, `tests`) is verified against the normalized transcript; ungrounded fields are set to `null` and flagged `"not found in transcript"`. Misspelled drugs below `0.85` normalized Levenshtein similarity highlight amber with a closest-match picker.
- **Plain-code medication safety engine (`server/src/safety.js`)**: Checks `unknown_drug`, `dose_out_of_range`, `daily_dose_exceeded` (`mg`/`g`/`mcg` conversion), `duration_unusual`, `allergy_conflict` (drug and class level), pairwise `interaction`, `missing_field`, and whole-token transcript matching.
- **Spoken readback & voice commands (`server/src/commands.js`)**: Spoken per-medicine readback (`"Did you say 500 milligrams, twice a day, for 5 days?"`), deterministic voice command grammar (`change dosage`, `change duration`, `remove`, `add follow-up`, `approve`), server-side per-medicine confirmation (`voice` or `touch`), edit-resets-confirmation, and mandatory flag acknowledgement.
- **Patient companion**: Localized templates (`en`, `te`, `hi`, `ur`), `dose_schedule` created at approval, `?demoClock=60` 60x demo speed, 2-unanswered-alarm server-side `missed` + alert creation, voice follow-up booking, localized "Bring with you" checklist (with `"Trigger now"`), and negation-aware red-flag check-ins with 30-minute deduplication.
- **Reception & Admin**: Unified `alerts` table (`red_flag`, `missed_dose`) sorted by severity then time, `"Called"` + note resolution, Teach-back form on approved patients, Admin metrics (`approved_unchanged`, `median_time_to_approve_s`, reminder ack, follow-up confirm, teach-back pass rate, sampled audit), and full audit log.
- **Failure states & accessibility**: Unknown language / 3x low-confidence switch to manual entry (when `!understands_english`), IndexedDB offline queue (`client/src/offlineQueue.js`) with `"Saved offline"` banner, 10s silence prompt, 15s provider timeouts, forced `color-scheme: light`, `18px` minimum font, `48px` minimum tap targets, `aria-live` spoken banner, and a dev-only Debug Panel.

## Role Views & Inline SVG Visuals

- **Login & `/ui` showcase**: Split layout (stacked at `375px`) with inline SVG `Logo` (speech bubble + sound wave) and `LoginIllustration` (doctor + patient + animated sound wave).
- **Doctor (4-step guided flow)**: `Consent` -> `Record` (live `<canvas>` `Waveform`, Doctor/Patient chat bubbles) -> `Review` (source-sentence chips, expandable safety flag cards) -> `Approve` (inline SVG self-drawing checkmark).
- **Patient / Caregiver**: `104px` Play button with speech-driven pulse, inline SVG `PillIcon`, `TimeIcon`, and `FoodIcon` medicine cards, vertical dose timeline, interactive `"Bring with you"` checklist, and read-only Caregiver view.
- **Reception & Admin**: Severity-edged alert cards with calm inline SVG empty state (`CalmEmptySvg`), sticky-header zebra audit log with action filter chips, and HTML bar charts (`PairedAuditChart`, `TimeDistributionChart`) so labels stay at 18px on phones. No external image or chart libraries.

## Quick Start

**Docker (one command, no keys needed):**

```bash
docker compose up --build   # http://localhost:8080
```

The login page shows one-click **Try the demo** buttons (Doctor, Reception, Admin, three patients). Demo accounts are seeded automatically on first start. To use Groq, put `GROQ_API_KEY=...` in a `.env` next to `docker-compose.yml`.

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

`npm test` runs **111 tests** across 12 files against an in-memory SQLite database (no API keys required):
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
