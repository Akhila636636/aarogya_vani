# Changelog

## Milestone 1 — Medication Safety Checks
- Added ordered, idempotent SQLite migrations in `server/src/migrations.js` with `schema_version` (`001_init_schema_version`, `002_patient_allergies`, `003_formulary_and_interactions`), seeding 30 formulary drugs, 10 interaction pairs, and demo patient allergies (`DEMO DATA, needs clinician review`).
- Added pure plain-code safety engine in `server/src/safety.js` (`checkMedication`, `parseDoseMg`, `normalizeDrugName`, `normalizeAllergy`, `doseAppearsInTranscript`) covering `unknown_drug`, `dose_out_of_range`, `daily_dose_exceeded`, `duration_unusual`, `allergy_conflict`, `interaction`, and `missing_field`.
- Replaced `flagSheet` checks in `server/src/clinical.js` with `safety.js` and fixed whole-number token transcript matching.
- Updated `POST /api/consultations/:id/approve` in `server/src/app.js` to require `acked_flags` for every `warn` or `high` flag.
- Updated `client/src/Doctor.jsx` and `client/src/styles.css` to display safety flags with Acknowledge checkboxes and red styling for `unknown_drug` and `allergy_conflict`.
- Added 32 unit tests in `server/test/safety.test.js` and approval-gate API tests in `server/test/api.test.js`. Verified with `npm test` (39/39 passing) and `npm run build`.

## Milestone 2 — Approval-Gate Risk Metrics & Teach-Back
- Added migration `004_approval_metrics_and_teachback` in `server/src/migrations.js`: `consultations.draft_sheet`, `ended_at`, `approved_unchanged`, `time_to_approve_s`, `edit_counts`, plus `teachback` and `audit_samples` tables.
- Added `diffSheet(draft, final)` in `server/src/clinical.js` comparing medications (`name`, `dose`, `frequency_per_day`, `duration_days`, `food`, `timing`), `possible_diagnosis`, `follow_up_days`, and `tests`.
- Updated `/structure` and `/approve` in `server/src/app.js` to preserve `draft_sheet` and `ended_at` and record `approved_unchanged`, `time_to_approve_s`, and `edit_counts`.
- Added `GET /api/admin/metrics`, `POST /api/admin/audit-samples`, `GET /api/staff/approved-patients`, and `POST /api/staff/teachback` in `server/src/app.js`.
- Added live review timer in `client/src/Doctor.jsx`, Teach-back form in `client/src/Staff.jsx` (`Nurse`), and Metrics + Sampled Audit table in `client/src/Staff.jsx` (`Admin`).
- Added `server/test/metrics.test.js` and verified with `npm test` (41/41 passing) and `npm run build`.

## Milestone 3 — Trustworthy Consent & Speaker Labels
- Added migration `005_consent_language` in `server/src/migrations.js` (`consultations.consent_language`).
- Replaced `YES` regex in `server/src/clinical.js` with `evaluateConsent(text, lang)` using closed per-language word lists (`en`, `te`, `hi`, `ur`), script normalization, and negation override (`not okay`, `nahi`, `kaadu`, etc.).
- Added `signConsent` / `verifyConsent` in `server/src/auth.js`; `/api/consent/transcribe` now returns a short-lived signed `consent_token` bound to doctor and patient, and `POST /api/consultations` with `consent: "voice"` enforces it.
- Removed `detectSpeaker` from `server/src/ai.js` and `client/src/voice.js`; `/segments` and `/transcribe` reject `speaker: "auto"`.
- Added `translateSegmentToEnglish` in `server/src/ai.js` and `PATCH /api/consultations/:id/segments/:idx/swap` (audited) in `server/src/app.js`.
- Updated `client/src/voice.js` and `client/src/Doctor.jsx` with language-aware offline consent listening (`te-IN`, `hi-IN`, `ur-IN`, `en-IN`), 1 spoken re-ask on ambiguous consent, Doctor/Patient hold-to-talk bars (Groq + browser fallback), per-row Swap button, and side-by-side original + English transcript.
- Added `server/test/consent.test.js` and verified with `npm test` (44/44 passing) and `npm run build`.

## Milestone 4 — Traceable Extraction & Confidence
- Added migration `006_rename_preliminary_diagnosis` in `server/src/migrations.js` to rewrite `possible_diagnosis` to `preliminary_diagnosis` in existing `sheet` / `draft_sheet` JSON.
- Updated `ruleExtract` in `server/src/clinical.js` and the LLM prompt in `server/src/ai.js` so every filled field returns `{value, source_sentence}`; added `verifyExtraction` in `server/src/clinical.js` to null ungrounded fields and flag `"not found in transcript"`.
- Added normalized Levenshtein `drugSimilarity` in `server/src/safety.js` flagging drugs below `0.85` similarity (`low_drug_similarity`) and highlighting them amber in `client/src/Doctor.jsx` with a one-tap closest-match picker.
- Updated `server/src/app.js` and `server/src/ai.js` so segments below `0.70` confidence are marked low-confidence and browser-STT segments report `confidence: null` (`confidence_unknown: true`) instead of `0.6`.
- Updated `client/src/Doctor.jsx` with `"Preliminary diagnosis"`, clickable `Source` buttons highlighting matching sentences in the transcript reference, and `"confidence unknown"` amber badges.
- Added golden tests in `server/test/extraction.test.js` and verified with `npm test` (49/49 passing) and `npm run build`.

## Milestone 5 — Spoken Readback & Voice Commands
- Created pure voice-command parser and readback prompt builder in `server/src/commands.js` (`parseCommand`, `buildReadbackPrompt`) supporting confirm, change dosage, change duration, remove medicine, add/set follow-up, and approve without an LLM.
- Added `POST /api/consultations/:id/medications/:idx/confirm` in `server/src/app.js` and `preserveConfirmations` in `server/src/clinical.js` to store per-medicine `confirmed`, `confirm_method` (`voice` | `touch`), and `confirmed_at` server-side, resetting confirmation on any medicine edit.
- Updated `client/src/Doctor.jsx` to replace confirm checkboxes with spoken readback (`Did you say ...?`), voice-command listening with 1 spoken re-ask on unrecognized commands, and Yes / Fix fallback buttons.
- Added `server/test/commands.test.js` (25 grammar cases, readback prompt test, and server-side edit-resets-confirmation / approval-gate test) and verified with `npm test` (76/76 passing) and `npm run build`.

## Milestone 6 — Follow-Through, Demo Clock, Red-Flag Negation & Dedupe
- Added migration `007_dose_schedule_and_alerts` in `server/src/migrations.js` creating `dose_schedule`, `reception_alerts`, and `checkins.deduped`.
- Added negation-aware `detectRedFlag` and `buildCarryLines` (`en`, `te`, `hi`, `ur`) in `server/src/clinical.js`.
- Updated `server/src/app.js` to populate `dose_schedule` at approval, support `?demoClock=60` virtual time, mark doses `missed` and create `reception_alerts` after 2 unanswered alarms (`POST /api/patient/doses/alarm`), and deduplicate repeat red-flag alerts within 30 minutes.
- Updated `client/src/Patient.jsx` and `client/src/Staff.jsx` for the alarm cycle, voice booking prompt, day-before / "Trigger now" carry list, removal of manual Missed button, and reception alerts display.
- Added `server/test/followthrough.test.js` (25 negation/positive red-flag cases, carry templates, demoClock, 2-alarm miss, and 30-minute dedupe) and verified with `npm test` (103/103 passing) and `npm run build`.

## Milestone 7 — DischargeVoice Rename, Reception Role, Unified Alerts & Urdu
- Renamed product to `DischargeVoice` in `package.json`, `server/package.json`, `client/package.json`, `client/index.html`, `server/src/index.js`, `client/src/App.jsx`, and `README.md`.
- Added migration `008_reception_role_alerts_and_urdu` in `server/src/migrations.js` rebuilding `users` (`nurse` -> `reception`) and `patients` (allowing `ur`) while preserving rows, and creating unified `alerts` table (`type`, `patient_id`, `consultation_id`, `reason`, `severity`, `created_at`, `called_at`, `note`, `called_by`).
- Updated `server/src/seed.js` to seed `reception@demo.local` and Telugu, Hindi, and Urdu patients.
- Replaced `/api/nurse/alerts*` with `/api/reception/alerts` and `/api/reception/alerts/:id/call` in `server/src/app.js`; updated `client/src/Staff.jsx` (`Reception` with severity-then-time sorting, Called + note, resolved list, and 15-second polling).
- Added Urdu (`ur`) readback templates in `server/src/clinical.js`, `ur-IN` in `client/src/voice.js`, and `dir="rtl"` rendering in `client/src/Patient.jsx`.
- Updated tests and verified with `npm test` (103/103 passing) and `npm run build`.

## Milestone 9 — Failure States & UI Rules
- Added migration `009_understands_english` in `server/src/migrations.js` (`patients.understands_english`).
- Added 15-second `fetchWithTimeout` in `server/src/ai.js` so Groq STT timeouts return `{ timed_out: true, unavailable: true }` and Groq LLM timeouts fall back to `rules_timeout_fallback` without losing the transcript.
- Added `client/src/offlineQueue.js` (IndexedDB FIFO queue with reconnect flush) and `client/src/SpokenBanner.jsx` (`aria-live="polite"` display for every spoken line).
- Updated `client/src/Doctor.jsx` to switch to manual sheet entry on unsupported language or 3 consecutive low-confidence segments when `!patient.understands_english`, queue clips/lines offline with a `"Saved offline"` banner, prompt `"Shall I continue listening?"` after 10s silence in the patient's language, and include a dev-only Debug Panel (`import.meta.env.DEV`) to trigger each failure state.
- Updated `client/src/styles.css` to force `color-scheme: light` (removed dark-mode block), minimal white design, `18px` (`1rem`) minimum font everywhere, `48px` minimum tap targets, and `375px` mobile responsiveness.
- Added `server/test/failures.test.js` and verified with `npm test` (106/106 passing), `npm run build`, and font-size grep check.

## Milestone 10 — Final Security, E2E & Honesty Pass
- Hardened error logging in `server/src/app.js` to log only `e.message` (never full request/error objects) and ensured `consultations.transcript` is never stored (`'[]'`) when consent is `declined`.
- Added full end-to-end API test and declined-consent transcript test in `server/test/e2e.test.js`.
- Rewrote `README.md` to state plainly: SQLite (`node:sqlite`, not Supabase), browser `speechSynthesis` (device-dependent voices), browser `SpeechRecognition` (lower accuracy than Groq), 15-second polling on Reception alerts, demo clinical data, `GROQ_API_KEY` scope, data retention, and exact test counts.
- Verified all `.js` files with `node --check`, `npm test` (108/108 passing), and `npm run build`.

## Account Creation Without Open Signup
- Added migration `010_account_creation_and_invites` in `server/src/migrations.js`: rebuilt `users` with `must_change_password` and `'caregiver'` role, and created `invites` and `caregiver_links` tables.
- Added `POST /api/admin/users` (`auth("admin")`) in `server/src/app.js` to create `doctor`/`reception`/`admin` accounts with a one-time temporary password and `must_change_password = 1`.
- Added `GET /api/reception/patients` and `POST /api/reception/invites` (`auth("reception", "admin")`) generating an 8-character, 48-hour, SHA-256-hashed one-time invite code for `patient` or `caregiver`.
- Added rate-limited `POST /api/invites/accept` (min 10-char password, generic error on wrong/expired/used codes) and `POST /api/auth/change-password` in `server/src/auth.js` and `server/src/app.js`, plus `GET /api/demo-accounts` gated by `DEMO_MODE=true` and `!PROD`.
- Updated `client/src/App.jsx` (invite redemption form, forced password change screen, and `import.meta.env.DEV`-only Demo accounts panel) and `client/src/Staff.jsx` (Admin "Add staff user" and Reception "Invite patient or caregiver").
- Added `server/test/invites.test.js` and verified with `npm test` (109/109 passing), `npm run build`, and bundle check confirming Demo accounts is absent from production `dist/`.

## UI Milestone 1 — Design System, Self-Hosted Fonts, `/ui` Showcase & Login Redesign
- Self-hosted `Fraunces` (display) and `Plus Jakarta Sans` (body) via `@fontsource/fraunces` and `@fontsource/plus-jakarta-sans` in `client/src/main.jsx` (no CDN requests).
- Created `client/src/ui/` (`tokens.css`, `ui.css`, `index.jsx`, `Logo.jsx`, `LoginIllustration.jsx`, `UiShowcase.jsx`) with light-only CSS variables, 18px minimum font, 48px minimum tap targets, `prefers-reduced-motion` support, and components: `Button`, `Card`, `Field`, `Chip`, `Banner`, `Badge`, `Skeleton`, `EmptyState`, `Logo`, `LoginIllustration`.
- Added `/ui` route in `client/src/App.jsx` rendering `UiShowcase`, and redesigned the `Login` screen with a responsive split layout (stacked at `375px`, two-column at `1440px`), animated sound-wave SVG illustration, floating-label inputs, and stagger fade-up entrance.
- Verified with `node --check`, `npm test` (109/109 passing), and `npm run build`.

## UI Milestone 4 — Reception Alerts, Admin Audit Table & Inline SVG Metrics
- Updated `Reception` in `client/src/Staff.jsx` and `client/src/ui/ui.css` with severity-edged alert cards, patient avatar initials, slide-in highlight for new alerts, relative timestamps (exact UTC on hover), note + `Called` action, and a calm SVG empty state.
- Updated `Admin` in `client/src/Staff.jsx`:
  - Stat cards with count-up animation (respecting `prefers-reduced-motion`).
  - Inline SVG charts (no chart library): paired bar chart (`Approved unchanged` vs `Sampled audit correct`) and `Time-to-approve` distribution chart with plain-language captions.
  - Sticky-header zebra-striped audit log with action filter chips and relative timestamps (exact UTC on hover).
- Verified with `node --check`, `npm test` (109/109 passing), and `npm run build` (68.58 kB gzipped JS).

## UI Milestone 5 — Page Transitions, Skeletons, Motion Audit & QA
- Added `client/src/ui/motion.js` (`withViewTransition` using `document.startViewTransition` with CSS fallback, and `useMinLoading` enforcing a 200ms minimum skeleton display time).
- Removed initial-paint stagger animations on `Login` so nothing animates on first paint; wired `withViewTransition` on role sign-in/out and Doctor step transitions, and `Skeleton` loaders on `Doctor`, `Patient`, `Reception`, and `Admin` data fetches.
- Audited all CSS animations in `client/src/ui/ui.css` and `client/src/ui/StepProgress.jsx` to animate `transform` and `opacity` only (plus SVG `stroke-dashoffset` check-draw) under `400ms`, disabled under `prefers-reduced-motion: reduce`.
- Documented role views and inline SVG visuals in `README.md`.
- Note: Automated `npx lighthouse` timed out (>60s) in this environment without producing a score; verified syntax (`node --check`), `npm test` (109/109 passing), and `npm run build` (68.95 kB gzipped JS).

## UI Milestone 3 — Patient, Caregiver & Elderly-Friendly UI
- Added `subscribeSpeaking` in `client/src/voice.js` driven by `speechSynthesis` `onstart`/`onend`/`onerror`.
- Updated `client/src/Patient.jsx` and `client/src/ui/ui.css`:
  - Huge `104px` Play button with animated sound rings during speech playback, large `Repeat` and `Slower` icon+word buttons, and big language chips with cross-fade text transitions.
  - Medicine instruction cards with inline SVG pill, time-of-day, and food icons, showing plain schedule words first and numbers second.
  - Vertical dose timeline (`upcoming`, `due` pulsing, `taken`, `missed`) and slide-up due-dose card with large `Done` and `Later` buttons.
  - Interactive `"Bring with you"` checklist with tick animation, big mic button for check-ins, `dir="rtl"` Urdu styling, and read-only Caregiver view reusing the same cards.
- Verified with `node --check`, `npm test` (109/109 passing), and `npm run build`.

## UI Milestone 4 — Reception Alerts, Admin Audit Table & Inline SVG Metrics
- Updated `Reception` in `client/src/Staff.jsx` and `client/src/ui/ui.css` with severity-edged alert cards, patient avatar initials, slide-in highlight for new alerts, relative timestamps (exact UTC on hover), note + `Called` action, and a calm SVG empty state.
- Updated `Admin` in `client/src/Staff.jsx`:
  - Stat cards with count-up animation (respecting `prefers-reduced-motion`).
  - Inline SVG charts (no chart library): paired bar chart (`Approved unchanged` vs `Sampled audit correct`) and `Time-to-approve` distribution chart with plain-language captions.
  - Sticky-header zebra-striped audit log with action filter chips and relative timestamps (exact UTC on hover).
- Verified with `node --check`, `npm test` (109/109 passing), and `npm run build` (68.58 kB gzipped JS).

## UI Milestone 5 — Page Transitions, Skeletons, Motion Audit & QA
- Added `client/src/ui/motion.js` (`withViewTransition` using `document.startViewTransition` with CSS fallback, and `useMinLoading` enforcing a 200ms minimum skeleton display time).
- Removed initial-paint stagger animations on `Login` so nothing animates on first paint; wired `withViewTransition` on role sign-in/out and Doctor step transitions, and `Skeleton` loaders on `Doctor`, `Patient`, `Reception`, and `Admin` data fetches.
- Audited all CSS animations in `client/src/ui/ui.css` and `client/src/ui/StepProgress.jsx` to animate `transform` and `opacity` only (plus SVG `stroke-dashoffset` check-draw) under `400ms`, disabled under `prefers-reduced-motion: reduce`.
- Documented role views and inline SVG visuals in `README.md`.
- Note: Automated `npx lighthouse` timed out (>60s) in this environment without producing a score; verified syntax (`node --check`), `npm test` (109/109 passing), and `npm run build` (68.95 kB gzipped JS).

## UI Milestone 2 — Guided Doctor Flow
- Added `client/src/ui/StepProgress.jsx` (4-step Consent, Record, Review, Approve progress bar with animated fill) and `client/src/ui/Waveform.jsx` (live canvas waveform driven by analyser `level`).
- Updated `client/src/Doctor.jsx` and `client/src/ui/ui.css`:
  - **Consent step**: large patient card (`name`, `MRN`, language `Chip`), speaking pulse animation, and visible listening badge.
  - **Record step**: live `Waveform` canvas, held-state push-to-talk bars, and chat-bubble transcript (Doctor left, Patient right) with English translation beneath and soft amber pulse on low-confidence lines.
  - **Review step**: compact review timer pill, source-sentence chips, expandable colour-coded safety flag cards that turn green (`✓ Acknowledged`) when checked.
  - **Approve step**: self-drawing SVG checkmark + confetti-free shimmer on release.
  - Disabled all animations and transitions under `@media (prefers-reduced-motion: reduce)`.
- Verified with `node --check`, `npm test` (109/109 passing), and `npm run build`.

## UI Milestone 4 — Reception Alerts, Admin Audit Table & Inline SVG Metrics
- Updated `Reception` in `client/src/Staff.jsx` and `client/src/ui/ui.css` with severity-edged alert cards, patient avatar initials, slide-in highlight for new alerts, relative timestamps (exact UTC on hover), note + `Called` action, and a calm SVG empty state.
- Updated `Admin` in `client/src/Staff.jsx`:
  - Stat cards with count-up animation (respecting `prefers-reduced-motion`).
  - Inline SVG charts (no chart library): paired bar chart (`Approved unchanged` vs `Sampled audit correct`) and `Time-to-approve` distribution chart with plain-language captions.
  - Sticky-header zebra-striped audit log with action filter chips and relative timestamps (exact UTC on hover).
- Verified with `node --check`, `npm test` (109/109 passing), and `npm run build` (68.58 kB gzipped JS).

## UI Milestone 5 — Page Transitions, Skeletons, Motion Audit & QA
- Added `client/src/ui/motion.js` (`withViewTransition` using `document.startViewTransition` with CSS fallback, and `useMinLoading` enforcing a 200ms minimum skeleton display time).
- Removed initial-paint stagger animations on `Login` so nothing animates on first paint; wired `withViewTransition` on role sign-in/out and Doctor step transitions, and `Skeleton` loaders on `Doctor`, `Patient`, `Reception`, and `Admin` data fetches.
- Audited all CSS animations in `client/src/ui/ui.css` and `client/src/ui/StepProgress.jsx` to animate `transform` and `opacity` only (plus SVG `stroke-dashoffset` check-draw) under `400ms`, disabled under `prefers-reduced-motion: reduce`.
- Documented role views and inline SVG visuals in `README.md`.
- Note: Automated `npx lighthouse` timed out (>60s) in this environment without producing a score; verified syntax (`node --check`), `npm test` (109/109 passing), and `npm run build` (68.95 kB gzipped JS).

## UI Milestone 3 — Patient, Caregiver & Elderly-Friendly UI
- Added `subscribeSpeaking` in `client/src/voice.js` driven by `speechSynthesis` `onstart`/`onend`/`onerror`.
- Updated `client/src/Patient.jsx` and `client/src/ui/ui.css`:
  - Huge `104px` Play button with animated sound rings during speech playback, large `Repeat` and `Slower` icon+word buttons, and big language chips with cross-fade text transitions.
  - Medicine instruction cards with inline SVG pill, time-of-day, and food icons, showing plain schedule words first and numbers second.
  - Vertical dose timeline (`upcoming`, `due` pulsing, `taken`, `missed`) and slide-up due-dose card with large `Done` and `Later` buttons.
  - Interactive `"Bring with you"` checklist with tick animation, big mic button for check-ins, `dir="rtl"` Urdu styling, and read-only Caregiver view reusing the same cards.
- Verified with `node --check`, `npm test` (109/109 passing), and `npm run build`.

## UI Milestone 4 — Reception Alerts, Admin Audit Table & Inline SVG Metrics
- Updated `Reception` in `client/src/Staff.jsx` and `client/src/ui/ui.css` with severity-edged alert cards, patient avatar initials, slide-in highlight for new alerts, relative timestamps (exact UTC on hover), note + `Called` action, and a calm SVG empty state.
- Updated `Admin` in `client/src/Staff.jsx`:
  - Stat cards with count-up animation (respecting `prefers-reduced-motion`).
  - Inline SVG charts (no chart library): paired bar chart (`Approved unchanged` vs `Sampled audit correct`) and `Time-to-approve` distribution chart with plain-language captions.
  - Sticky-header zebra-striped audit log with action filter chips and relative timestamps (exact UTC on hover).
- Verified with `node --check`, `npm test` (109/109 passing), and `npm run build` (68.58 kB gzipped JS).

## UI Milestone 5 — Page Transitions, Skeletons, Motion Audit & QA
- Added `client/src/ui/motion.js` (`withViewTransition` using `document.startViewTransition` with CSS fallback, and `useMinLoading` enforcing a 200ms minimum skeleton display time).
- Removed initial-paint stagger animations on `Login` so nothing animates on first paint; wired `withViewTransition` on role sign-in/out and Doctor step transitions, and `Skeleton` loaders on `Doctor`, `Patient`, `Reception`, and `Admin` data fetches.
- Audited all CSS animations in `client/src/ui/ui.css` and `client/src/ui/StepProgress.jsx` to animate `transform` and `opacity` only (plus SVG `stroke-dashoffset` check-draw) under `400ms`, disabled under `prefers-reduced-motion: reduce`.
- Documented role views and inline SVG visuals in `README.md`.
- Note: Automated `npx lighthouse` timed out (>60s) in this environment without producing a score; verified syntax (`node --check`), `npm test` (109/109 passing), and `npm run build` (68.95 kB gzipped JS).

## Round 2 submission — Docker, one-click demo login, UI fixes
- Added `Dockerfile`, `docker-compose.yml` (port 8080) and `.dockerignore`. Starts with no `.env` and no API key (offline demo mode).
- `DEMO_MODE=true` (set in the Dockerfile, documented in `.env.example`): `server/src/index.js` seeds demo accounts when the database is empty; `POST /api/demo-login` signs in `@demo.local` accounts without a password; `GET /api/demo-accounts` lists them from the database (no passwords). Login page shows "Try the demo" buttons whenever the server enables them.
- Doctor review: duplicate source chips removed; medicine duration shows a visible "days" label.
- Admin charts: switched from SVG text (shrank to ~10px on phones) to HTML bars that respect the 18px minimum.
- Patient view: all screen text (headings, buttons, statuses, schedule words, messages, voice prompts) now follows the selected language (`en`, `te`, `hi`, `ur`) via `client/src/patientText.js`; whole view switches to RTL for Urdu. Translations are DEMO, needs native-speaker review. Voice yes/change words also match native script.
- Added `server/test/demo.test.js` and `server/test/patient-text.test.js`. `npm test` 111/111 passing; client build passes. Docker itself not run locally (not installed); the same install/build/start steps were verified from a clean copy.

## Exception-only doctor review
- Review step is now a summary ("Check and approve"): medicines as one line each, diagnosis/advice/tests/follow-up as a short list. Only incomplete medicines and warn/high safety flags need the doctor; a banner says how many. Edit opens the existing fields for that item; Done saves and re-runs the safety checks.
- Removed per-medicine spoken readback, Yes/Fix buttons, readback language picker and Re-check flags. Source sentences show only while editing; transcript is collapsed.
- Server `/approve`: no longer requires per-medicine confirmation; still rejects incomplete medicines and unacknowledged warn/high flags. Approval stamps unconfirmed medicines `confirm_method: "approve"`.
- Voice correction targets the medicine named in the command (or the only medicine).
- Updated approval tests in `api.test.js` and `commands.test.js`. `npm test` 111/111; client build passes; doctor flow (clean approve, 5000 mg exception → acknowledge → approve) checked in browser at desktop and 375px.

## Patient screen: reminders only, alarm bug fixed
- Bug: an unanswered alarm re-rang on every 15s tick (the client ignored the server's `next_alarm_at` unless the dose was snoozed), every overdue dose since morning rang on page open, alarms could overlap at demo speed, and the carry list auto-spoke near a visit. Fixed in `client/src/alarms.js` (`dueAlarm`: honour `next_alarm_at`, only ring doses due within the last hour) plus a no-overlap guard; covered by `server/test/alarms.test.js`.
- Patient view cut to: today's doses (time, medicine, dose, food, Hear, Done), the alarm sheet (Done / Later, "listening" hint), one "Hear doctor's instructions" button with the text collapsed, and the next visit date. Removed language switcher, medicine cards, follow-up booking, carry checklist and check-in from the screen. `patientText.js` trimmed to the strings still used.
- Checked in browser at 375px with `?demoClock=60`: each dose rang twice (due, +15 min), was marked missed, then silence; the 08:00 dose did not ring in the evening. `npm test` 113/113.

## Demo polish: copy, admin, speech fallback, real-time reminders
- Removed explanatory captions (login sub-lines, "No audio was stored…", consent explanation, "never free AI text", chart captions, audit-log description).
- Admin: removed Sampled audit card and both audit charts; access log is now "Recent activity" (When / Who / What in plain words, latest 30, page views hidden).
- Speech: `speak()` picks a voice for the language explicitly; if the device has none, it reads an English fallback (reminder, instructions, consent and silence prompts) instead of reading only the Latin words. Patient banner says it reads in English. Edge on Windows / Chrome on Android have te, hi, ur voices.
- Patient: demo clock removed; reminders run on real time only (every 15s check, ring at due time and once 15 min later).
- `npm test` 113/113; checked login, admin and Urdu patient (English fallback) in browser.

## Alarm waits for speech; single demo patient
- Patient alarm check skips while anything is being spoken or queued (`speechSynthesis.speaking/pending`), so a reminder no longer cuts off the instructions; it rings on the next 15s check after the voice ends. Verified in browser: instructions 0-24s uninterrupted, alarm at 28s.
- Seed creates one demo patient (Lakshmi Devi, Telugu); Hindi and Urdu demo patients removed from seed and therefore from the one-click demo list and the doctor's patient picker. Hindi/Urdu language support itself is unchanged.
