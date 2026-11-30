process.env.DB_PATH = ":memory:";
process.env.MOCK_AI = "true";
process.env.JWT_SECRET = "test-secret-not-a-real-secret";
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";

const { createApp } = await import("../src/app.js");
const { db } = await import("../src/db.js");
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
test.after(() => server.close());

const call = async (method, path, token, body) => {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
};

test("end-to-end demo: consent, push-to-talk, structure, safety flags, ack, voice confirm, approve, Telugu readback, demoClock reminders, missed-dose & red-flag alerts, teach-back, metrics", async () => {
  const mk = (e, r, n) => db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run(e, bcrypt.hashSync("pw", 4), r, n).lastInsertRowid;
  const docId = mk("doc@e2e", "doctor", "Dr E2E");
  mk("rec@e2e", "reception", "Reception E2E");
  mk("adm@e2e", "admin", "Admin E2E");
  const patU = mk("pat@e2e", "patient", "Lakshmi E2E");
  const pid = db.prepare("INSERT INTO patients(user_id,doctor_id,mrn,name,language,allergies) VALUES (?,?,?,?,?,?)")
    .run(patU, docId, "MRN-E2E", "Lakshmi E2E", "te", JSON.stringify(["penicillin"])).lastInsertRowid;

  const d = (await call("POST", "/login", null, { email: "doc@e2e", password: "pw" })).body.token;
  const p = (await call("POST", "/login", null, { email: "pat@e2e", password: "pw" })).body.token;
  const r = (await call("POST", "/login", null, { email: "rec@e2e", password: "pw" })).body.token;
  const a = (await call("POST", "/login", null, { email: "adm@e2e", password: "pw" })).body.token;

  // 1. Voice consent in Telugu
  const ct = (await call("POST", "/consent/transcribe", d, { patient_id: pid, language: "te", browser_text: "avunu" })).body;
  assert.equal(ct.yes, true);
  assert.ok(ct.consent_token);
  const cid = (await call("POST", "/consultations", d, { patient_id: pid, consent: "voice", consent_token: ct.consent_token })).body.id;

  // 2. Push-to-talk transcript (patient + doctor)
  const postClip = async (speaker, text, language) => {
    const f = new FormData();
    f.append("speaker", speaker);
    f.append("language", language);
    f.append("browser_text", text);
    const res = await fetch(`${base}/consultations/${cid}/transcribe`, { method: "POST", headers: { Authorization: `Bearer ${d}` }, body: f });
    assert.equal(res.status, 200);
  };
  await postClip("patient", "Naaku fever undi since two days.", "te");
  await postClip("doctor", "Preliminary diagnosis: viral fever. Take paracetamol 5000 mg twice a day after food for 5 days. Drink plenty of water. Review in 5 days.", "en");

  // 3. Structure & safety flags (5000 mg exceeds single & daily max)
  const structRes = (await call("POST", `/consultations/${cid}/structure`, d)).body;
  const paraFlags = structRes.sheet.medications[0].flags;
  assert.ok(paraFlags.some((f) => f.rule === "dose_out_of_range"));
  assert.ok(paraFlags.some((f) => f.rule === "daily_dose_exceeded"));

  // 4. Spoken confirmation
  const confRes = await call("POST", `/consultations/${cid}/medications/0/confirm`, d, { method: "voice" });
  assert.equal(confRes.status, 200);
  assert.equal(confRes.body.sheet.medications[0].confirm_method, "voice");

  // 5. Approval rejected without flag ack, then succeeds with acked_flags
  assert.equal((await call("POST", `/consultations/${cid}/approve`, d, {})).status, 400);
  const ackKeys = paraFlags.map((f) => `0:${f.rule}`);
  const appRes = await call("POST", `/consultations/${cid}/approve`, d, { acked_flags: ackKeys });
  assert.equal(appRes.status, 200);
  assert.equal(appRes.body.approved_unchanged, true);

  // 6. Telugu readback & demoClock reminders
  const anchor = new Date(Date.now() - 2000).toISOString();
  const ins = (await call("GET", `/patient/instructions?demoClock=60&demoStart=${encodeURIComponent(anchor)}`, p)).body;
  assert.match(ins.consultation.lines.te[1], /paracetamol 5000 mg రోజుకు రెండుసార్లు భోజనం తర్వాత 5 రోజులు/);
  assert.equal(ins.demo_clock, 60);
  assert.ok(ins.schedule.length >= 2);

  // 7. Two unanswered alarms -> missed-dose alert
  const schedId = ins.schedule[0].id;
  await call("POST", "/patient/doses/alarm", p, { schedule_id: schedId, action: "unanswered", demoClock: 60, demoStart: anchor });
  const a2 = (await call("POST", "/patient/doses/alarm", p, { schedule_id: schedId, action: "unanswered", demoClock: 60, demoStart: anchor })).body;
  assert.equal(a2.status, "missed");

  // 8. Red-flag check-in -> reception alert sorted by severity -> mark Called with note
  await call("POST", "/patient/checkins", p, { text: "saans phool rahi hai" });
  const alerts = (await call("GET", "/reception/alerts", r)).body;
  assert.equal(alerts.open.length, 2);
  assert.equal(alerts.open[0].type, "red_flag");
  assert.equal(alerts.open[1].type, "missed_dose");
  await call("POST", `/reception/alerts/${alerts.open[0].id}/call`, r, { note: "Advised ER" });

  // 9. Teach-back & admin metrics
  const tb = (await call("POST", "/staff/teachback", r, { consultation_id: cid, medicine_correct: true, timing_correct: true, days_correct: true })).body;
  assert.equal(tb.passed, true);

  const metrics = (await call("GET", "/admin/metrics", a)).body;
  assert.equal(metrics.approved_total, 1);
  assert.equal(metrics.approved_unchanged_pct, 100);
  assert.equal(metrics.teachback_pass_rate, 100);
});

test("declined consent never stores transcript in consultations table", async () => {
  const mk = (e, r, n) => db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run(e, bcrypt.hashSync("pw", 4), r, n).lastInsertRowid;
  const docId = mk("doc@dec", "doctor", "Dr Dec");
  const pid = db.prepare("INSERT INTO patients(doctor_id,mrn,name,language) VALUES (?,?,?,?)").run(docId, "MRN-DEC", "Pat Dec", "en").lastInsertRowid;
  const d = (await call("POST", "/login", null, { email: "doc@dec", password: "pw" })).body.token;
  const cid = (await call("POST", "/consultations", d, { patient_id: pid, consent: "declined" })).body.id;
  await call("POST", `/consultations/${cid}/segments`, d, { speaker: "doctor", text: "Private dictation note." });
  const row = db.prepare("SELECT transcript FROM consultations WHERE id = ?").get(cid);
  assert.equal(row.transcript, "[]");
});
