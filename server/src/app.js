import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { fileURLToPath } from "node:url";
import { db, audit } from "./db.js";
import { auth, login, sign, changePassword, signConsent, verifyConsent } from "./auth.js";
import { today, PROD, TZ, DEMO_MODE } from "./config.js";
import { transcribe, structure, translateAdvice, translateSegmentToEnglish, aiMode } from "./ai.js";
import { flagSheet, normalizeSheet, medComplete, buildLines, diffSheet, preserveConfirmations, doseTimes, detectRedFlag, buildCarryLines, evaluateConsent } from "./clinical.js";
import { flagKey, requiresAck } from "./safety.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } }); // memory only: audio is never saved
const J = (s) => (s ? JSON.parse(s) : null);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => { console.error("[api]", e?.message || "Something went wrong."); res.status(500).json({ error: e.message || "Something went wrong." }); });

function getDemoClock(req) {
  const raw = Number(req.query?.demoClock || req.headers["x-demo-clock"] || req.body?.demoClock || 1);
  return Number.isFinite(raw) && raw > 1 ? Math.min(raw, 3600) : 1;
}

function getServerNowMs(req, anchorIso) {
  const factor = getDemoClock(req);
  const now = Date.now();
  if (factor === 1) return now;
  const anchor = anchorIso ? Date.parse(anchorIso) : now;
  if (!Number.isFinite(anchor)) return now;
  return anchor + (now - anchor) * factor;
}

function zonedIso(dayStr, hhmm, tz = TZ) {
  const [y, m, d] = dayStr.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, 0);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(new Date(utcGuess));
  const get = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
  const zonedMs = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") === 24 ? 0 : get("hour"), get("minute"), get("second"));
  return new Date(utcGuess - (zonedMs - utcGuess)).toISOString();
}

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet({ hsts: PROD, contentSecurityPolicy: { directives: { upgradeInsecureRequests: PROD ? [] : null, defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:"], mediaSrc: ["'self'", "blob:"], connectSrc: ["'self'"] } } }));
  app.use(express.json({ limit: "200kb" }));
  app.use("/api/", rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: true, legacyHeaders: false }));
  const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false });
  app.use("/api/login", authLimiter);
  app.use("/api/invites/accept", authLimiter);

  app.get("/api/health", (_q, r) => r.json({ ok: true, ai: aiMode() }));
  app.post("/api/login", login);
  app.post("/api/auth/change-password", auth(), changePassword);

  if (DEMO_MODE) {
    // One-click judge/demo login: only seeded @demo.local accounts, never real users.
    const demoUser = (email) => typeof email === "string" && email.endsWith("@demo.local")
      && db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    app.get("/api/demo-accounts", (_q, res) => {
      const accounts = db.prepare(`SELECT u.email, u.role, u.name, p.language FROM users u
        LEFT JOIN patients p ON p.user_id = u.id WHERE u.email LIKE '%@demo.local' ORDER BY u.id`).all();
      res.json({ enabled: true, accounts });
    });
    app.post("/api/demo-login", (req, res) => {
      const u = demoUser(req.body?.email);
      if (!u) return res.status(404).json({ error: "Demo account not found." });
      audit(u, "demo_login");
      res.json({ token: sign(u), user: { id: u.id, name: u.name, role: u.role, must_change_password: false } });
    });
  }

  const hashInviteCode = (code) => crypto.createHash("sha256").update(String(code || "").trim().toUpperCase()).digest("hex");

  app.post("/api/invites/accept", (req, res) => {
    const { code, email, password, name } = req.body || {};
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!cleanEmail || !cleanEmail.includes("@") || typeof password !== "string" || password.length < 10) {
      return bad(res, "Valid email and a password of at least 10 characters are required.");
    }
    const inv = typeof code === "string" && code.trim()
      ? db.prepare("SELECT * FROM invites WHERE code_hash = ?").get(hashInviteCode(code))
      : null;
    if (!inv || inv.used_at || Date.parse(inv.expires_at) <= Date.now()) {
      audit(null, "invite_accept_failed");
      return bad(res, "Invite code is invalid or expired.");
    }
    if (db.prepare("SELECT id FROM users WHERE email = ?").get(cleanEmail)) {
      return bad(res, "An account with that email already exists.");
    }
    const patient = db.prepare("SELECT * FROM patients WHERE id = ?").get(inv.patient_id);
    if (!patient) return bad(res, "Invite code is invalid or expired.");

    const displayName = typeof name === "string" && name.trim() ? name.trim().slice(0, 120) : patient.name;
    let createdUser;
    db.transaction(() => {
      const uid = db.prepare("INSERT INTO users(email,pw_hash,role,name,must_change_password) VALUES (?,?,?,?,0)")
        .run(cleanEmail, bcrypt.hashSync(password, 10), inv.role, displayName).lastInsertRowid;
      if (inv.role === "patient") {
        db.prepare("UPDATE patients SET user_id = ? WHERE id = ?").run(uid, patient.id);
      } else {
        db.prepare("INSERT INTO caregiver_links(user_id,patient_id) VALUES (?,?)").run(uid, patient.id);
      }
      db.prepare("UPDATE invites SET used_at = datetime('now') WHERE id = ?").run(inv.id);
      createdUser = { id: uid, name: displayName, role: inv.role, must_change_password: false };
    })();
    audit(createdUser, "invite_accepted", "patient", patient.id);
    audit(createdUser, "login");
    res.json({ token: sign(createdUser), user: createdUser });
  });

  // ---------- helpers that enforce who may see what ----------
  const myConsult = (req, res) => {
    const c = db.prepare("SELECT * FROM consultations WHERE id = ? AND doctor_id = ?").get(+req.params.id, req.user.id);
    if (!c) { bad(res, "Consultation not found.", 404); return null; }
    audit(req.user, "view_consultation", "consultation", c.id);
    return c;
  };
  const myPatient = (req) =>
    db.prepare("SELECT * FROM patients WHERE user_id = ?").get(req.user.id) ||
    db.prepare("SELECT p.* FROM patients p JOIN caregiver_links cl ON cl.patient_id = p.id WHERE cl.user_id = ? LIMIT 1").get(req.user.id);
  const loadSafetyData = () => ({
    formulary: db.prepare("SELECT * FROM formulary").all(),
    interactions: db.prepare("SELECT * FROM interactions").all(),
  });
  const parseAcked = (raw) => {
    if (Array.isArray(raw)) return new Set(raw.filter((x) => typeof x === "string"));
    if (raw && typeof raw === "object") return new Set(Object.keys(raw).filter((k) => raw[k] === true));
    return new Set();
  };

  // ---------- doctor ----------
  const doc = auth("doctor");
  app.get("/api/doctor/patients", doc, (req, res) => {
    audit(req.user, "view_patients");
    const rows = db.prepare("SELECT id,mrn,name,language,understands_english FROM patients WHERE doctor_id = ? ORDER BY name").all(req.user.id);
    res.json(rows.map((r) => ({ ...r, understands_english: !!r.understands_english })));
  });

  // Hears the patient's spoken answer to the consent question. Nothing is stored.
  app.post("/api/consent/transcribe", doc, upload.single("audio"), wrap(async (req, res) => {
    const p = db.prepare("SELECT * FROM patients WHERE id = ? AND doctor_id = ?").get(+req.body?.patient_id, req.user.id);
    if (!p) return bad(res, "That patient is not under your care.", 403);
    if (!req.file && !req.body.browser_text) return bad(res, "No audio received.");
    const lang = req.body.language || p.language || "en";
    const out = await transcribe(req.file?.buffer, req.file?.mimetype, lang, req.body.browser_text);
    if (out.unavailable) return res.json({ unavailable: true });
    const { yes, decision } = evaluateConsent(out.text, lang);
    const consent_token = yes ? signConsent({ doctorId: req.user.id, patientId: p.id, language: lang }) : undefined;
    res.json({ text: out.text, yes, decision, ...(consent_token && { consent_token }) });
  }));

  app.post("/api/consultations", doc, (req, res) => {
    const { patient_id, consent, consent_token, consent_language } = req.body || {};
    if (!["voice", "manual", "declined"].includes(consent)) return bad(res, "Record the patient's consent choice first.");
    const p = db.prepare("SELECT * FROM patients WHERE id = ? AND doctor_id = ?").get(+patient_id, req.user.id);
    if (!p) return bad(res, "That patient is not under your care.", 403);
    let lang = consent_language || p.language;
    if (consent === "voice") {
      if (!consent_token) return bad(res, "A valid voice consent token is required.");
      const verified = verifyConsent(consent_token, req.user.id, p.id);
      if (!verified) return bad(res, "Invalid or expired voice consent token.", 403);
      lang = verified.language || lang;
    }
    const r = db.prepare("INSERT INTO consultations(doctor_id,patient_id,consent,consent_language,consent_at) VALUES (?,?,?,?,?)")
      .run(req.user.id, p.id, consent, lang, consent === "declined" ? null : new Date().toISOString());
    audit(req.user, `consent_${consent}`, "consultation", r.lastInsertRowid);
    res.json({ id: r.lastInsertRowid });
  });

  const addSegment = (c, seg) => {
    const t = J(c.transcript); t.push(seg);
    // Declined consent: never store transcript text in the database.
    if (c.consent !== "declined") {
      db.prepare("UPDATE consultations SET transcript = ? WHERE id = ?").run(JSON.stringify(t), c.id);
    }
    return t;
  };
  // Doctor speech is allowed when consent was declined (dictation only); patient speech needs consent.
  // "auto" is explicitly rejected; speaker must be "doctor" or "patient".
  const speakerOk = (c, speaker) => ["doctor", "patient"].includes(speaker) && !(c.consent === "declined" && speaker === "patient");

  app.post("/api/consultations/:id/transcribe", doc, upload.single("audio"), wrap(async (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status === "approved") return bad(res, "This consultation is already approved.");
    const speaker = req.body?.speaker;
    if (!["doctor", "patient"].includes(speaker)) return bad(res, "Speaker must be doctor or patient.");
    if (c.consent === "declined" && speaker === "patient") return bad(res, "The patient did not consent to recording. Use doctor dictation only.", 403);

    if (!req.file && !req.body.browser_text) return bad(res, "No audio received.");

    const out = await transcribe(req.file?.buffer, req.file?.mimetype, req.body.language, req.body.browser_text);
    if (out.unavailable) {
      return res.json({
        unavailable: true,
        timed_out: Boolean(out.timed_out),
        message: out.timed_out
          ? "Speech service timed out after 15 seconds. Type your lines or switch to manual entry."
          : "Speech service is in offline demo mode. Type or use the demo transcript.",
      });
    }
    if (!out.text) return res.json({ empty: true, message: "I didn't catch that. Please say it again." });

    const en_text = await translateSegmentToEnglish(out.text, out.language);
    const low = out.confidence !== null && out.confidence < 0.70;
    const confidence_unknown = Boolean(out.confidence_unknown || out.confidence === null);
    const seg = { speaker, text: out.text, en_text, confidence: out.confidence, confidence_unknown, language: out.language, low, source: out.source };
    addSegment(c, seg);
    res.json({ segment: seg, message: low ? "I couldn't hear that clearly. Please say it again." : null });
  }));

  app.post("/api/consultations/:id/segments", doc, wrap(async (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    const { speaker, text, language } = req.body || {};
    if (c.status === "approved") return bad(res, "This consultation is already approved.");
    if (!["doctor", "patient"].includes(speaker)) return bad(res, "Speaker must be doctor or patient.");
    if (c.consent === "declined" && speaker === "patient") return bad(res, "The patient did not consent to recording. Use doctor dictation only.", 403);
    if (typeof text !== "string" || !text.trim()) return bad(res, "Speaker and text are required.");
    const clean = text.trim().slice(0, 2000);
    const lang = language || "typed";
    const en_text = await translateSegmentToEnglish(clean, lang);
    const seg = { speaker, text: clean, en_text, confidence: 1, language: lang, low: false };
    res.json({ transcript: addSegment(c, seg) });
  }));

  app.patch("/api/consultations/:id/segments/:idx/swap", doc, (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status === "approved") return bad(res, "This consultation is already approved.");
    const t = J(c.transcript);
    const idx = +req.params.idx;
    if (!Number.isInteger(idx) || idx < 0 || idx >= t.length) return bad(res, "Segment not found.", 404);
    const nextSpeaker = t[idx].speaker === "doctor" ? "patient" : "doctor";
    if (c.consent === "declined" && nextSpeaker === "patient") return bad(res, "The patient did not consent to recording. Use doctor dictation only.", 403);
    t[idx] = { ...t[idx], speaker: nextSpeaker };
    db.prepare("UPDATE consultations SET transcript = ? WHERE id = ?").run(JSON.stringify(t), c.id);
    audit(req.user, "swap_speaker", "consultation", c.id);
    res.json({ transcript: t });
  });

  app.post("/api/consultations/:id/structure", doc, wrap(async (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status === "approved") return bad(res, "This consultation is already approved.");
    const t = J(c.transcript);
    if (!t.length) return bad(res, "Nothing has been said yet.");
    const endedAt = c.ended_at || new Date().toISOString();
    const { sheet, source } = await structure(t);
    const p = db.prepare("SELECT * FROM patients WHERE id = ?").get(c.patient_id);
    flagSheet(sheet, t, { patient: p, ...loadSafetyData() });
    const draftJson = JSON.stringify(sheet);
    db.prepare("UPDATE consultations SET sheet = ?, draft_sheet = COALESCE(draft_sheet, ?), ended_at = COALESCE(ended_at, ?), source = ?, status = 'draft' WHERE id = ?").run(draftJson, draftJson, endedAt, source, c.id);
    res.json({ sheet, source, ended_at: endedAt });
  }));

  app.get("/api/consultations/:id", doc, (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    res.json({ id: c.id, status: c.status, consent: c.consent, source: c.source, ended_at: c.ended_at, transcript: J(c.transcript), sheet: J(c.sheet) });
  });

  app.put("/api/consultations/:id/sheet", doc, (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status !== "draft") return bad(res, "Only a draft sheet can be edited.");
    const p = db.prepare("SELECT * FROM patients WHERE id = ?").get(c.patient_id);
    const prevSheet = J(c.sheet);
    const sheet = flagSheet(preserveConfirmations(prevSheet, normalizeSheet(req.body?.sheet)), J(c.transcript), { patient: p, ...loadSafetyData() });
    db.prepare("UPDATE consultations SET sheet = ? WHERE id = ?").run(JSON.stringify(sheet), c.id);
    audit(req.user, "edit_sheet", "consultation", c.id);
    res.json({ sheet });
  });

  app.post("/api/consultations/:id/medications/:idx/confirm", doc, (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status !== "draft") return bad(res, "Only a draft sheet can be confirmed.");
    const sheet = J(c.sheet);
    const idx = +req.params.idx;
    const method = req.body?.method;
    if (!["voice", "touch"].includes(method)) return bad(res, "Confirmation method must be voice or touch.");
    if (!sheet || !Array.isArray(sheet.medications) || !Number.isInteger(idx) || idx < 0 || idx >= sheet.medications.length) {
      return bad(res, "Medicine not found.", 404);
    }
    const med = sheet.medications[idx];
    if (!medComplete(med)) return bad(res, "Complete medicine name, dose, frequency, and days before confirming.");
    med.confirmed = true;
    med.confirm_method = method;
    med.confirmed_at = new Date().toISOString();
    db.prepare("UPDATE consultations SET sheet = ? WHERE id = ?").run(JSON.stringify(sheet), c.id);
    audit(req.user, `confirm_med_${method}`, "consultation", c.id);
    res.json({ sheet });
  });

  app.post("/api/consultations/:id/approve", doc, wrap(async (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status !== "draft") return bad(res, "Structure the consultation before approving.");
    const p = db.prepare("SELECT * FROM patients WHERE id = ?").get(c.patient_id);
    const prevSheet = J(c.sheet);
    const rawSheet = req.body?.sheet ? normalizeSheet(req.body.sheet) : prevSheet;
    const sheet = flagSheet(preserveConfirmations(prevSheet, rawSheet), J(c.transcript), { patient: p, ...loadSafetyData() });
    const confirmed = req.body?.confirmed;
    if (Array.isArray(confirmed)) {
      const now = new Date().toISOString();
      sheet.medications.forEach((m, i) => {
        if (confirmed[i] === false) { m.confirmed = false; m.confirm_method = null; m.confirmed_at = null; }
        else if (confirmed[i] === true && !m.confirmed) { m.confirmed = true; m.confirm_method = "touch"; m.confirmed_at = now; }
      });
    }
    // Exception-only review: the doctor must fix incomplete medicines and acknowledge warn/high flags;
    // everything else is confirmed by this single approval.
    const incomplete = sheet.medications.filter((m) => !medComplete(m));
    if (!sheet.medications.length) return bad(res, "Add at least one medicine, or approve after dictating the plan.");
    if (incomplete.length) return bad(res, `Fill in dose, how often and days first: ${incomplete.map((m) => m.name || "unnamed").join(", ")}.`);
    const acked = parseAcked(req.body?.acked_flags);
    const unacked = sheet.medications.flatMap((m) => (m.flags || []).filter((f) => requiresAck(f) && !acked.has(flagKey(f.med_index, f.rule))));
    if (unacked.length) return bad(res, `Acknowledge every safety flag before approving: ${unacked.map((f) => `${f.rule} (#${f.med_index + 1})`).join(", ")}.`);
    const confirmedAt = new Date().toISOString();
    for (const m of sheet.medications) if (!m.confirmed) Object.assign(m, { confirmed: true, confirm_method: "approve", confirmed_at: confirmedAt });
    const localized = {};
    for (const lang of ["en", "te", "hi", "ur"]) localized[lang] = buildLines(sheet, p.name, lang, await translateAdvice(sheet.suggestions, lang));
    const approvedAt = new Date().toISOString();
    const { approved_unchanged, edit_counts } = diffSheet(J(c.draft_sheet), sheet);
    const endedMs = c.ended_at ? Date.parse(c.ended_at) : NaN;
    const timeToApproveS = Number.isFinite(endedMs) ? Math.max(0, Math.round((Date.parse(approvedAt) - endedMs) / 1000)) : null;
    db.transaction(() => {
      db.prepare("UPDATE consultations SET sheet = ?, localized = ?, transcript = CASE WHEN consent = 'declined' THEN '[]' ELSE transcript END, status = 'approved', approved_at = ?, approved_unchanged = ?, time_to_approve_s = ?, edit_counts = ? WHERE id = ?")
        .run(JSON.stringify(sheet), JSON.stringify(localized), approvedAt, approved_unchanged, timeToApproveS, JSON.stringify(edit_counts), c.id);
      if (sheet.follow_up_days) {
        const d = new Date(Date.now() + sheet.follow_up_days * 864e5).toLocaleDateString("en-CA", { timeZone: TZ });
        db.prepare("INSERT INTO appointments(consultation_id,patient_id,date) VALUES (?,?,?)").run(c.id, p.id, d);
      }
      const insSched = db.prepare("INSERT OR IGNORE INTO dose_schedule(consultation_id,patient_id,med_idx,med_name,dose,day,due_time,due_at) VALUES (?,?,?,?,?,?,?,?)");
      sheet.medications.forEach((m, medIdx) => {
        const days = Math.min(m.duration_days || 1, 90);
        const times = doseTimes(m);
        for (let offset = 0; offset < days; offset++) {
          const dayStr = new Date(Date.now() + offset * 864e5).toLocaleDateString("en-CA", { timeZone: TZ });
          for (const tm of times) {
            insSched.run(c.id, p.id, medIdx, m.name, m.dose, dayStr, tm, zonedIso(dayStr, tm, TZ));
          }
        }
      });
    })();
    audit(req.user, "approve", "consultation", c.id);
    res.json({ ok: true, approved_unchanged: !!approved_unchanged, time_to_approve_s: timeToApproveS, edit_counts });
  }));

  // ---------- patient & caregiver (sees only their own approved instructions) ----------
  const pat = auth("patient");
  app.get("/api/patient/instructions", auth("patient", "caregiver"), (req, res) => {
    const p = myPatient(req); if (!p) return bad(res, "No patient record is linked to this account.", 404);
    const c = db.prepare("SELECT * FROM consultations WHERE patient_id = ? AND status = 'approved' ORDER BY approved_at DESC LIMIT 1").get(p.id);
    audit(req.user, "view_instructions", "patient", p.id);
    if (!c) return res.json({ patient: { name: p.name, language: p.language }, consultation: null });
    const sheet = J(c.sheet);
    const virtualNowMs = getServerNowMs(req, req.query?.demoStart || c.approved_at);
    const day = new Date(virtualNowMs).toLocaleDateString("en-CA", { timeZone: TZ });
    const schedule = db.prepare("SELECT id,med_idx,med_name,dose,day,due_time,due_at,alarms_sent,next_alarm_at,status FROM dose_schedule WHERE consultation_id = ? AND day = ? ORDER BY due_time, med_idx").all(c.id, day);
    res.json({
      patient: { name: p.name, language: p.language },
      consultation: { id: c.id, approved_at: c.approved_at, medications: sheet.medications.map(({ name, dose, frequency_per_day, timing, food, duration_days }) => ({ name, dose, frequency_per_day, timing, food, duration_days })), tests: sheet.tests, follow_up_days: sheet.follow_up_days, lines: J(c.localized), carry: buildCarryLines(sheet.tests, p.language) },
      appointment: db.prepare("SELECT id,date,status FROM appointments WHERE consultation_id = ? ORDER BY id DESC LIMIT 1").get(c.id) || null,
      doses: db.prepare("SELECT med_idx,time,status FROM dose_logs WHERE consultation_id = ? AND day = ?").all(c.id, day),
      schedule,
      server_now: new Date(virtualNowMs).toISOString(),
      demo_clock: getDemoClock(req),
      day,
    });
  });

  app.post("/api/patient/doses/alarm", pat, (req, res) => {
    const p = myPatient(req);
    const { schedule_id, action, demoStart } = req.body || {};
    const row = p && db.prepare("SELECT s.*, c.approved_at FROM dose_schedule s JOIN consultations c ON c.id = s.consultation_id WHERE s.id = ? AND s.patient_id = ?").get(+schedule_id, p.id);
    if (!row || !["unanswered", "later"].includes(action)) return bad(res, "Invalid alarm update.");
    if (row.status === "taken" || row.status === "missed") return res.json({ status: row.status, alarms_sent: row.alarms_sent });

    const virtualNowMs = getServerNowMs(req, demoStart || row.approved_at);
    const nextIso = new Date(virtualNowMs + 15 * 60_000).toISOString();

    if (action === "later") {
      db.prepare("UPDATE dose_schedule SET status = 'later', next_alarm_at = ?, updated_at = datetime('now') WHERE id = ?").run(nextIso, row.id);
      audit(req.user, "dose_later_alarm", "dose_schedule", row.id);
      return res.json({ status: "later", next_alarm_at: nextIso, alarms_sent: row.alarms_sent });
    }

    const nextAlarms = row.alarms_sent + 1;
    if (nextAlarms >= 2) {
      db.transaction(() => {
        db.prepare("UPDATE dose_schedule SET status = 'missed', alarms_sent = ?, next_alarm_at = NULL, updated_at = datetime('now') WHERE id = ?").run(nextAlarms, row.id);
        db.prepare("INSERT INTO dose_logs(consultation_id,med_idx,day,time,status) VALUES (?,?,?,?,'missed') ON CONFLICT(consultation_id,med_idx,day,time) DO UPDATE SET status = 'missed'")
          .run(row.consultation_id, row.med_idx, row.day, row.due_time);
        db.prepare("INSERT INTO alerts(type,patient_id,consultation_id,reason,severity) VALUES ('missed_dose',?,?,?,'warn')")
          .run(p.id, row.consultation_id, `${row.med_name} ${row.dose || ""} at ${row.due_time} (2 unanswered alarms)`.trim());
      })();
      audit(req.user, "dose_missed_auto", "dose_schedule", row.id);
      return res.json({ status: "missed", alarms_sent: nextAlarms, alert_created: true });
    }

    db.prepare("UPDATE dose_schedule SET alarms_sent = ?, next_alarm_at = ?, updated_at = datetime('now') WHERE id = ?").run(nextAlarms, nextIso, row.id);
    audit(req.user, "dose_alarm_unanswered", "dose_schedule", row.id);
    res.json({ status: row.status, alarms_sent: nextAlarms, next_alarm_at: nextIso });
  });

  // Lets the patient answer the daily check-in by voice. The text is returned for them to review; audio is not stored.
  app.post("/api/patient/transcribe", pat, upload.single("audio"), wrap(async (req, res) => {
    const p = myPatient(req); if (!p || !req.file) return bad(res, "No audio received.");
    const out = await transcribe(req.file.buffer, req.file.mimetype, p.language);
    res.json(out.unavailable ? { unavailable: true } : { text: out.text, low: out.confidence !== null && out.confidence < 0.70, confidence_unknown: Boolean(out.confidence_unknown) });
  }));

  app.post("/api/patient/doses", pat, (req, res) => {
    const p = myPatient(req); const { consultation_id, med_idx, time, status } = req.body || {};
    const c = p && db.prepare("SELECT * FROM consultations WHERE id = ? AND patient_id = ? AND status = 'approved'").get(+consultation_id, p.id);
    if (!c || !["taken", "later", "missed"].includes(status) || !/^\d\d:\d\d$/.test(time) || !Number.isInteger(med_idx) || med_idx < 0 || med_idx >= J(c.sheet).medications.length) return bad(res, "Invalid dose update.");
    const day = new Date(getServerNowMs(req, req.body?.demoStart || c.approved_at)).toLocaleDateString("en-CA", { timeZone: TZ });
    db.prepare("INSERT INTO dose_logs(consultation_id,med_idx,day,time,status) VALUES (?,?,?,?,?) ON CONFLICT(consultation_id,med_idx,day,time) DO UPDATE SET status = excluded.status").run(c.id, med_idx, day, time, status);
    db.prepare("UPDATE dose_schedule SET status = ?, updated_at = datetime('now') WHERE consultation_id = ? AND med_idx = ? AND day = ? AND due_time = ?").run(status, c.id, med_idx, day, time);
    audit(req.user, `dose_${status}`, "consultation", c.id);
    res.json({ ok: true });
  });

  app.post("/api/patient/checkins", pat, (req, res) => {
    const p = myPatient(req); const text = typeof req.body?.text === "string" ? req.body.text.trim().slice(0, 1000) : "";
    if (!p || !text) return bad(res, "Please say or type how you feel.");
    const red = detectRedFlag(text) ? 1 : 0;
    let deduped = 0;
    if (red) {
      const recent = db.prepare("SELECT id FROM checkins WHERE patient_id = ? AND red_flag = 1 AND deduped = 0 AND created_at >= datetime('now', '-30 minutes') LIMIT 1").get(p.id);
      if (recent) deduped = 1;
    }
    db.prepare("INSERT INTO checkins(patient_id,text,red_flag,deduped) VALUES (?,?,?,?)").run(p.id, text, red, deduped);
    if (red && !deduped) {
      db.prepare("INSERT INTO alerts(type,patient_id,reason,severity) VALUES ('red_flag',?,?,'high')").run(p.id, text);
    }
    audit(req.user, red ? (deduped ? "checkin_red_flag_deduped" : "checkin_red_flag") : "checkin", "patient", p.id);
    res.json({ red_flag: !!red, deduped: !!deduped });
  });
  app.get("/api/patient/checkins", pat, (req, res) => {
    const p = myPatient(req);
    res.json(p ? db.prepare("SELECT text,red_flag,created_at FROM checkins WHERE patient_id = ? ORDER BY id DESC LIMIT 10").all(p.id) : []);
  });

  app.post("/api/patient/appointment", pat, (req, res) => {
    const p = myPatient(req); const { id, date } = req.body || {};
    const a = p && db.prepare("SELECT * FROM appointments WHERE id = ? AND patient_id = ?").get(+id, p.id);
    if (!a) return bad(res, "Appointment not found.", 404);
    const d = date || a.date;
    if (!/^\d{4}-\d\d-\d\d$/.test(d) || d < today()) return bad(res, "Choose a date that is today or later.");
    db.prepare("UPDATE appointments SET date = ?, status = 'confirmed' WHERE id = ?").run(d, a.id);
    audit(req.user, "appointment_confirmed", "appointment", a.id);
    res.json({ ok: true, date: d });
  });

  // ---------- reception ----------
  app.get("/api/reception/alerts", auth("reception"), (req, res) => {
    audit(req.user, "view_alerts");
    const open = db.prepare(`
      SELECT a.id,a.type,p.name,p.mrn,a.reason,a.severity,a.created_at,a.called_at,a.note
      FROM alerts a JOIN patients p ON p.id = a.patient_id
      WHERE a.called_at IS NULL
      ORDER BY CASE a.severity WHEN 'high' THEN 0 ELSE 1 END, a.created_at ASC, a.id ASC
    `).all();
    const resolved = db.prepare(`
      SELECT a.id,a.type,p.name,p.mrn,a.reason,a.severity,a.created_at,a.called_at,a.note
      FROM alerts a JOIN patients p ON p.id = a.patient_id
      WHERE a.called_at IS NOT NULL
      ORDER BY a.called_at DESC, a.id DESC
      LIMIT 50
    `).all();
    const missed = db.prepare("SELECT p.name,p.mrn,json_extract(s.sheet,'$.medications[' || d.med_idx || '].name') AS medicine,d.time,d.day FROM dose_logs d JOIN consultations s ON s.id = d.consultation_id JOIN patients p ON p.id = s.patient_id WHERE d.status = 'missed' AND d.day = ? ORDER BY d.id DESC").all(today());
    res.json({ open, resolved, missed });
  });
  app.post("/api/reception/alerts/:id/call", auth("reception"), (req, res) => {
    const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 400) : null;
    const r = db.prepare("UPDATE alerts SET called_at = datetime('now'), note = ?, called_by = ? WHERE id = ? AND called_at IS NULL").run(note || null, req.user.id, +req.params.id);
    if (!r.changes) return bad(res, "Alert not found.", 404);
    audit(req.user, "call_alert", "alert", +req.params.id);
    res.json({ ok: true });
  });

  // ---------- staff teach-back & invites (reception / admin) ----------
  app.get("/api/reception/patients", auth("reception", "admin"), (req, res) => {
    audit(req.user, "view_patients_reception");
    res.json(db.prepare("SELECT id,name,mrn,language FROM patients ORDER BY name").all());
  });

  app.post("/api/reception/invites", auth("reception", "admin"), (req, res) => {
    const { patient_id, role = "patient" } = req.body || {};
    if (!["patient", "caregiver"].includes(role)) return bad(res, "Invite role must be patient or caregiver.");
    const p = db.prepare("SELECT id FROM patients WHERE id = ?").get(+patient_id);
    if (!p) return bad(res, "Patient not found.", 404);
    const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.randomBytes(8);
    const code = Array.from(bytes, (b) => ALPHA[b % ALPHA.length]).join("");
    const expiresAt = new Date(Date.now() + 48 * 3600_000).toISOString();
    db.prepare("INSERT INTO invites(code_hash,patient_id,role,expires_at,created_by) VALUES (?,?,?,?,?)")
      .run(hashInviteCode(code), p.id, role, expiresAt, req.user.id);
    audit(req.user, "create_invite", "patient", p.id);
    res.json({ code, expires_at: expiresAt, role });
  });

  app.get("/api/staff/approved-patients", auth("reception", "admin"), (req, res) => {
    audit(req.user, "view_approved_patients");
    const rows = db.prepare(`
      SELECT c.id AS consultation_id, p.name, p.mrn, c.approved_at, c.sheet,
        (SELECT medicine_correct FROM teachback t WHERE t.consultation_id = c.id ORDER BY t.id DESC LIMIT 1) AS medicine_correct,
        (SELECT timing_correct FROM teachback t WHERE t.consultation_id = c.id ORDER BY t.id DESC LIMIT 1) AS timing_correct,
        (SELECT days_correct FROM teachback t WHERE t.consultation_id = c.id ORDER BY t.id DESC LIMIT 1) AS days_correct,
        (SELECT created_at FROM teachback t WHERE t.consultation_id = c.id ORDER BY t.id DESC LIMIT 1) AS teachback_at
      FROM consultations c
      JOIN patients p ON p.id = c.patient_id
      WHERE c.status = 'approved'
      ORDER BY c.approved_at DESC, c.id DESC
      LIMIT 50
    `).all();
    res.json(rows.map((r) => ({
      consultation_id: r.consultation_id,
      name: r.name,
      mrn: r.mrn,
      approved_at: r.approved_at,
      medications: (J(r.sheet)?.medications || []).map((m) => `${m.name} ${m.dose || ""}`.trim()),
      teachback: r.teachback_at ? {
        medicine_correct: !!r.medicine_correct,
        timing_correct: !!r.timing_correct,
        days_correct: !!r.days_correct,
        created_at: r.teachback_at,
      } : null,
    })));
  });

  app.post("/api/staff/teachback", auth("reception", "admin"), (req, res) => {
    const { consultation_id, medicine_correct, timing_correct, days_correct } = req.body || {};
    const c = db.prepare("SELECT id FROM consultations WHERE id = ? AND status = 'approved'").get(+consultation_id);
    if (!c) return bad(res, "Approved consultation not found.", 404);
    const toBit = (v) => (v === true || v === 1 ? 1 : v === false || v === 0 ? 0 : null);
    const mc = toBit(medicine_correct), tc = toBit(timing_correct), dc = toBit(days_correct);
    if (mc === null || tc === null || dc === null) return bad(res, "All three teach-back checks are required.");
    db.prepare("INSERT INTO teachback(consultation_id,medicine_correct,timing_correct,days_correct,recorded_by) VALUES (?,?,?,?,?)")
      .run(c.id, mc, tc, dc, req.user.id);
    audit(req.user, "record_teachback", "consultation", c.id);
    res.json({ ok: true, passed: mc === 1 && tc === 1 && dc === 1 });
  });

  // ---------- admin ----------
  app.post("/api/admin/users", auth("admin"), (req, res) => {
    const { name, email, role } = req.body || {};
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const cleanName = typeof name === "string" ? name.trim().slice(0, 120) : "";
    if (!cleanName || !cleanEmail || !cleanEmail.includes("@") || !["doctor", "reception", "admin"].includes(role)) {
      return bad(res, "Name, valid email, and role (doctor, reception, admin) are required.");
    }
    if (db.prepare("SELECT id FROM users WHERE email = ?").get(cleanEmail)) {
      return bad(res, "An account with that email already exists.");
    }
    const tempPassword = crypto.randomBytes(9).toString("base64url");
    const id = db.prepare("INSERT INTO users(email,pw_hash,role,name,must_change_password) VALUES (?,?,?,?,1)")
      .run(cleanEmail, bcrypt.hashSync(tempPassword, 10), role, cleanName).lastInsertRowid;
    audit(req.user, "create_staff_user", "user", id);
    res.json({ id, email: cleanEmail, name: cleanName, role, temp_password: tempPassword });
  });

  app.get("/api/admin/audit", auth("admin"), (_q, res) => {
    res.json(db.prepare("SELECT a.created_at,a.role,u.name AS actor,a.action,a.entity,a.entity_id FROM audit a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 200").all());
  });

  app.get("/api/admin/metrics", auth("admin"), (req, res) => {
    audit(req.user, "view_metrics");
    const approved = db.prepare("SELECT id, approved_unchanged, time_to_approve_s FROM consultations WHERE status = 'approved'").all();
    const approvedTotal = approved.length;
    const unchangedCount = approved.filter((r) => r.approved_unchanged === 1).length;
    const approvedUnchangedPct = approvedTotal ? Math.round((unchangedCount / approvedTotal) * 1000) / 10 : 0;

    const times = approved.map((r) => r.time_to_approve_s).filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
    const medianTimeS = times.length === 0
      ? null
      : times.length % 2 === 1
        ? times[(times.length - 1) / 2]
        : Math.round(((times[times.length / 2 - 1] + times[times.length / 2]) / 2) * 10) / 10;

    const doseStats = db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status = 'taken' THEN 1 ELSE 0 END), 0) AS taken FROM dose_logs").get();
    const reminderAckRate = doseStats.total ? Math.round((doseStats.taken / doseStats.total) * 1000) / 10 : 0;

    const apptStats = db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END), 0) AS confirmed FROM appointments").get();
    const followupConfirmRate = apptStats.total ? Math.round((apptStats.confirmed / apptStats.total) * 1000) / 10 : 0;

    const tbStats = db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN medicine_correct = 1 AND timing_correct = 1 AND days_correct = 1 THEN 1 ELSE 0 END), 0) AS passed FROM teachback").get();
    const teachbackPassRate = tbStats.total ? Math.round((tbStats.passed / tbStats.total) * 1000) / 10 : 0;

    const sampled = db.prepare(`
      SELECT c.id, p.name AS patient_name, p.mrn, u.name AS doctor_name, c.approved_at,
        c.approved_unchanged, c.time_to_approve_s,
        (SELECT verdict FROM audit_samples s WHERE s.consultation_id = c.id ORDER BY s.id DESC LIMIT 1) AS verdict,
        (SELECT note FROM audit_samples s WHERE s.consultation_id = c.id ORDER BY s.id DESC LIMIT 1) AS note
      FROM consultations c
      JOIN patients p ON p.id = c.patient_id
      JOIN users u ON u.id = c.doctor_id
      WHERE c.status = 'approved'
      ORDER BY RANDOM()
      LIMIT 10
    `).all();

    res.json({
      approved_total: approvedTotal,
      approved_unchanged_count: unchangedCount,
      approved_unchanged_pct: approvedUnchangedPct,
      median_time_to_approve_s: medianTimeS,
      reminder_ack_rate: reminderAckRate,
      dose_taken: doseStats.taken,
      dose_total: doseStats.total,
      followup_confirm_rate: followupConfirmRate,
      followup_confirmed: apptStats.confirmed,
      followup_total: apptStats.total,
      teachback_pass_rate: teachbackPassRate,
      teachback_passed: tbStats.passed,
      teachback_total: tbStats.total,
      sampled_audit: sampled.map((r) => ({ ...r, approved_unchanged: !!r.approved_unchanged })),
    });
  });

  app.post("/api/admin/audit-samples", auth("admin"), (req, res) => {
    const { consultation_id, verdict, note } = req.body || {};
    if (!["correct", "incorrect"].includes(verdict)) return bad(res, "Verdict must be correct or incorrect.");
    const c = db.prepare("SELECT id FROM consultations WHERE id = ? AND status = 'approved'").get(+consultation_id);
    if (!c) return bad(res, "Approved consultation not found.", 404);
    const cleanNote = typeof note === "string" ? note.trim().slice(0, 400) : null;
    db.prepare("INSERT INTO audit_samples(consultation_id,reviewer_id,verdict,note) VALUES (?,?,?,?)")
      .run(c.id, req.user.id, verdict, cleanNote || null);
    audit(req.user, "audit_sample", "consultation", c.id);
    res.json({ ok: true });
  });

  // ---------- built client ----------
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../client/dist");
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^\/(?!api).*/, (_q, res) => res.sendFile(path.join(dist, "index.html")));
  }
  app.use("/api", (_q, res) => bad(res, "Not found.", 404));
  return app;
}
