import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { db, audit } from "./db.js";
import { auth, login } from "./auth.js";
import { today, PROD } from "./config.js";
import { transcribe, structure, translateAdvice, aiMode, detectSpeaker } from "./ai.js";
import { flagSheet, normalizeSheet, medComplete, buildLines, RED, YES } from "./clinical.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } }); // memory only: audio is never saved
const J = (s) => (s ? JSON.parse(s) : null);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => { console.error(e); res.status(500).json({ error: e.message || "Something went wrong." }); });

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet({ hsts: PROD, contentSecurityPolicy: { directives: { upgradeInsecureRequests: PROD ? [] : null, defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:"], mediaSrc: ["'self'", "blob:"], connectSrc: ["'self'"] } } }));
  app.use(express.json({ limit: "200kb" }));
  app.use("/api/", rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: true, legacyHeaders: false }));
  app.use("/api/login", rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false }));

  app.get("/api/health", (_q, r) => r.json({ ok: true, ai: aiMode() }));
  app.post("/api/login", login);

  // ---------- helpers that enforce who may see what ----------
  const myConsult = (req, res) => {
    const c = db.prepare("SELECT * FROM consultations WHERE id = ? AND doctor_id = ?").get(+req.params.id, req.user.id);
    if (!c) { bad(res, "Consultation not found.", 404); return null; }
    audit(req.user, "view_consultation", "consultation", c.id);
    return c;
  };
  const myPatient = (req) => db.prepare("SELECT * FROM patients WHERE user_id = ?").get(req.user.id);

  // ---------- doctor ----------
  const doc = auth("doctor");
  app.get("/api/doctor/patients", doc, (req, res) => {
    res.json(db.prepare("SELECT id,mrn,name,language FROM patients WHERE doctor_id = ? ORDER BY name").all(req.user.id));
  });

  // Hears the patient's spoken answer to the consent question. Nothing is stored.
  app.post("/api/consent/transcribe", doc, upload.single("audio"), wrap(async (req, res) => {
    if (!req.file && !req.body.browser_text) return bad(res, "No audio received.");
    const out = await transcribe(req.file?.buffer, req.file?.mimetype, req.body.language, req.body.browser_text);
    if (out.unavailable) return res.json({ unavailable: true });
    res.json({ text: out.text, yes: YES.test(out.text) });
  }));

  app.post("/api/consultations", doc, (req, res) => {
    const { patient_id, consent } = req.body || {};
    if (!["voice", "manual", "declined"].includes(consent)) return bad(res, "Record the patient's consent choice first.");
    const p = db.prepare("SELECT * FROM patients WHERE id = ? AND doctor_id = ?").get(+patient_id, req.user.id);
    if (!p) return bad(res, "That patient is not under your care.", 403);
    const r = db.prepare("INSERT INTO consultations(doctor_id,patient_id,consent,consent_at) VALUES (?,?,?,?)").run(req.user.id, p.id, consent, consent === "declined" ? null : new Date().toISOString());
    audit(req.user, `consent_${consent}`, "consultation", r.lastInsertRowid);
    res.json({ id: r.lastInsertRowid });
  });

  const addSegment = (c, seg) => {
    const t = J(c.transcript); t.push(seg);
    db.prepare("UPDATE consultations SET transcript = ? WHERE id = ?").run(JSON.stringify(t), c.id);
    return t;
  };
  // Doctor speech is allowed when consent was declined (dictation only); patient speech needs consent.
  // "auto" speaker means detection happens after transcription.
  const speakerOk = (c, speaker) => ["doctor", "patient", "auto"].includes(speaker) && !(c.consent === "declined" && speaker === "patient");

  app.post("/api/consultations/:id/transcribe", doc, upload.single("audio"), wrap(async (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status === "approved") return bad(res, "This consultation is already approved.");
    // Auto-detect speaker when client sends speaker="auto" or omits it
    const existing = JSON.parse(c.transcript || "[]");
    const lastSpeaker = existing.length ? existing[existing.length - 1].speaker : "doctor";
    const clientSpeaker = req.body.speaker; // may be "auto", "doctor", "patient", or undefined

    if (!req.file && !req.body.browser_text) return bad(res, "No audio received.");

    // Transcribe: use browser_text if provided (offline mode), else call Groq
    const out = await transcribe(req.file?.buffer, req.file?.mimetype, req.body.language, req.body.browser_text);
    if (out.unavailable) return res.json({ unavailable: true, message: "Speech service is in offline demo mode. Type or use the demo transcript." });
    if (!out.text) return res.json({ empty: true, message: "I didn't catch that. Please say it again." });

    // Determine speaker: auto-detect unless doctor explicitly overrides
    let speaker = (!clientSpeaker || clientSpeaker === "auto")
      ? detectSpeaker(out.text, lastSpeaker)
      : clientSpeaker;

    // If consent was declined and auto-detection thinks it's patient, attribute to doctor (dictation mode)
    if (c.consent === "declined" && speaker === "patient") speaker = "doctor";
    if (!speakerOk(c, speaker)) return bad(res, "The patient did not consent to recording. Use doctor dictation only.", 403);
    const seg = { speaker, text: out.text, confidence: out.confidence, language: out.language, low: out.confidence < 0.55, source: out.source };
    addSegment(c, seg);
    res.json({ segment: seg, message: seg.low ? "I couldn't hear that clearly. Please say it again." : null });
  }));

  app.post("/api/consultations/:id/segments", doc, (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    const { speaker, text } = req.body || {};
    if (c.status === "approved") return bad(res, "This consultation is already approved.");
    if (!speakerOk(c, speaker) || typeof text !== "string" || !text.trim()) return bad(res, "Speaker and text are required.");
    const seg = { speaker, text: text.trim().slice(0, 2000), confidence: 1, language: "typed", low: false };
    res.json({ transcript: addSegment(c, seg) });
  });

  app.post("/api/consultations/:id/structure", doc, wrap(async (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status === "approved") return bad(res, "This consultation is already approved.");
    const t = J(c.transcript);
    if (!t.length) return bad(res, "Nothing has been said yet.");
    const { sheet, source } = await structure(t);
    flagSheet(sheet, t);
    db.prepare("UPDATE consultations SET sheet = ?, source = ?, status = 'draft' WHERE id = ?").run(JSON.stringify(sheet), source, c.id);
    res.json({ sheet, source });
  }));

  app.get("/api/consultations/:id", doc, (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    res.json({ id: c.id, status: c.status, consent: c.consent, source: c.source, transcript: J(c.transcript), sheet: J(c.sheet) });
  });

  app.put("/api/consultations/:id/sheet", doc, (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status !== "draft") return bad(res, "Only a draft sheet can be edited.");
    const sheet = flagSheet(normalizeSheet(req.body?.sheet), J(c.transcript)); // edits reset confirmations on purpose
    db.prepare("UPDATE consultations SET sheet = ? WHERE id = ?").run(JSON.stringify(sheet), c.id);
    audit(req.user, "edit_sheet", "consultation", c.id);
    res.json({ sheet });
  });

  app.post("/api/consultations/:id/approve", doc, wrap(async (req, res) => {
    const c = myConsult(req, res); if (!c) return;
    if (c.status !== "draft") return bad(res, "Structure the consultation before approving.");
    const sheet = flagSheet(normalizeSheet(req.body?.sheet), J(c.transcript));
    const confirmed = req.body?.confirmed;
    sheet.medications.forEach((m, i) => { m.confirmed = Array.isArray(confirmed) && confirmed[i] === true; });
    const incomplete = sheet.medications.filter((m) => !medComplete(m) || !m.confirmed);
    if (!sheet.medications.length) return bad(res, "Add at least one medicine, or approve after dictating the plan.");
    if (incomplete.length) return bad(res, `Confirm every dose, frequency and number first: ${incomplete.map((m) => m.name || "unnamed").join(", ")}.`);
    const p = db.prepare("SELECT * FROM patients WHERE id = ?").get(c.patient_id);
    const localized = {};
    for (const lang of ["en", "te", "hi"]) localized[lang] = buildLines(sheet, p.name, lang, await translateAdvice(sheet.suggestions, lang));
    db.transaction(() => {
      db.prepare("UPDATE consultations SET sheet = ?, localized = ?, status = 'approved', approved_at = ? WHERE id = ?").run(JSON.stringify(sheet), JSON.stringify(localized), new Date().toISOString(), c.id);
      if (sheet.follow_up_days) {
        const d = new Date(Date.now() + sheet.follow_up_days * 864e5).toLocaleDateString("en-CA", { timeZone: process.env.TZ || "Asia/Kolkata" });
        db.prepare("INSERT INTO appointments(consultation_id,patient_id,date) VALUES (?,?,?)").run(c.id, p.id, d);
      }
    })();
    audit(req.user, "approve", "consultation", c.id);
    res.json({ ok: true });
  }));

  // ---------- patient (sees only their own approved instructions) ----------
  const pat = auth("patient");
  app.get("/api/patient/instructions", pat, (req, res) => {
    const p = myPatient(req); if (!p) return bad(res, "No patient record is linked to this account.", 404);
    const c = db.prepare("SELECT * FROM consultations WHERE patient_id = ? AND status = 'approved' ORDER BY approved_at DESC LIMIT 1").get(p.id);
    audit(req.user, "view_instructions", "patient", p.id);
    if (!c) return res.json({ patient: { name: p.name, language: p.language }, consultation: null });
    const sheet = J(c.sheet), day = today();
    res.json({
      patient: { name: p.name, language: p.language },
      consultation: { id: c.id, approved_at: c.approved_at, medications: sheet.medications.map(({ name, dose, frequency_per_day, timing, food, duration_days }) => ({ name, dose, frequency_per_day, timing, food, duration_days })), tests: sheet.tests, follow_up_days: sheet.follow_up_days, lines: J(c.localized) },
      appointment: db.prepare("SELECT id,date,status FROM appointments WHERE consultation_id = ? ORDER BY id DESC LIMIT 1").get(c.id) || null,
      doses: db.prepare("SELECT med_idx,time,status FROM dose_logs WHERE consultation_id = ? AND day = ?").all(c.id, day), day,
    });
  });

  // Lets the patient answer the daily check-in by voice. The text is returned for them to review; audio is not stored.
  app.post("/api/patient/transcribe", pat, upload.single("audio"), wrap(async (req, res) => {
    const p = myPatient(req); if (!p || !req.file) return bad(res, "No audio received.");
    const out = await transcribe(req.file.buffer, req.file.mimetype, p.language);
    res.json(out.unavailable ? { unavailable: true } : { text: out.text, low: out.confidence < 0.55 });
  }));

  app.post("/api/patient/doses", pat, (req, res) => {
    const p = myPatient(req); const { consultation_id, med_idx, time, status } = req.body || {};
    const c = p && db.prepare("SELECT * FROM consultations WHERE id = ? AND patient_id = ? AND status = 'approved'").get(+consultation_id, p.id);
    if (!c || !["taken", "later", "missed"].includes(status) || !/^\d\d:\d\d$/.test(time) || !Number.isInteger(med_idx) || med_idx < 0 || med_idx >= J(c.sheet).medications.length) return bad(res, "Invalid dose update.");
    db.prepare("INSERT INTO dose_logs(consultation_id,med_idx,day,time,status) VALUES (?,?,?,?,?) ON CONFLICT(consultation_id,med_idx,day,time) DO UPDATE SET status = excluded.status").run(c.id, med_idx, today(), time, status);
    audit(req.user, `dose_${status}`, "consultation", c.id);
    res.json({ ok: true });
  });

  app.post("/api/patient/checkins", pat, (req, res) => {
    const p = myPatient(req); const text = typeof req.body?.text === "string" ? req.body.text.trim().slice(0, 1000) : "";
    if (!p || !text) return bad(res, "Please say or type how you feel.");
    const red = RED.test(text) ? 1 : 0;
    db.prepare("INSERT INTO checkins(patient_id,text,red_flag) VALUES (?,?,?)").run(p.id, text, red);
    audit(req.user, red ? "checkin_red_flag" : "checkin", "patient", p.id);
    res.json({ red_flag: !!red });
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

  // ---------- nurse ----------
  app.get("/api/nurse/alerts", auth("nurse"), (req, res) => {
    audit(req.user, "view_alerts");
    res.json({
      redFlags: db.prepare("SELECT c.id,p.name,p.mrn,c.text,c.created_at FROM checkins c JOIN patients p ON p.id = c.patient_id WHERE c.red_flag = 1 AND c.acked = 0 ORDER BY c.id DESC").all(),
      missed: db.prepare("SELECT p.name,p.mrn,json_extract(s.sheet,'$.medications[' || d.med_idx || '].name') AS medicine,d.time,d.day FROM dose_logs d JOIN consultations s ON s.id = d.consultation_id JOIN patients p ON p.id = s.patient_id WHERE d.status = 'missed' AND d.day = ? ORDER BY d.id DESC").all(today()),
    });
  });
  app.post("/api/nurse/alerts/:id/ack", auth("nurse"), (req, res) => {
    const r = db.prepare("UPDATE checkins SET acked = 1 WHERE id = ? AND red_flag = 1").run(+req.params.id);
    if (!r.changes) return bad(res, "Alert not found.", 404);
    audit(req.user, "ack_alert", "checkin", +req.params.id);
    res.json({ ok: true });
  });

  // ---------- admin ----------
  app.get("/api/admin/audit", auth("admin"), (_q, res) => {
    res.json(db.prepare("SELECT a.created_at,a.role,u.name AS actor,a.action,a.entity,a.entity_id FROM audit a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 200").all());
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
