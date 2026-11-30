process.env.DB_PATH = ":memory:";
process.env.MOCK_AI = "true";
process.env.JWT_SECRET = "test-secret-not-a-real-secret";
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { diffSheet } from "../src/clinical.js";

const { createApp } = await import("../src/app.js");
const { db } = await import("../src/db.js");
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
test.after(() => server.close());

const user = (email, role, name) => db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run(email, bcrypt.hashSync("pw-" + email, 4), role, name).lastInsertRowid;
const docId = user("doc@m", "doctor", "Dr M");
user("rec@m", "reception", "Reception M");
user("admin@m", "admin", "Admin M");
const p1u = user("p1@m", "patient", "Pat One");
const pid1 = db.prepare("INSERT INTO patients(user_id,doctor_id,mrn,name,language,allergies) VALUES (?,?,?,?,?,?)").run(p1u, docId, "MRN-M1", "Pat One", "en", "[]").lastInsertRowid;

const call = async (method, path, token, body) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const login = async (e) => (await call("POST", "/login", null, { email: e, password: "pw-" + e })).body.token;

test("diffSheet returns approved_unchanged=1 only when nothing changed", () => {
  const baseSheet = {
    preliminary_diagnosis: "viral fever",
    follow_up_days: 5,
    tests: ["CBC test"],
    medications: [{ name: "paracetamol", dose: "500 mg", frequency_per_day: 2, duration_days: 5, food: "after", timing: null }],
  };
  const same = JSON.parse(JSON.stringify(baseSheet));
  assert.deepEqual(diffSheet(baseSheet, same), {
    approved_unchanged: 1,
    edit_counts: { medications: 0, diagnosis: 0, follow_up: 0, tests: 0, total: 0 },
  });

  const changedDose = JSON.parse(JSON.stringify(baseSheet));
  changedDose.medications[0].dose = "650 mg";
  const r1 = diffSheet(baseSheet, changedDose);
  assert.equal(r1.approved_unchanged, 0);
  assert.equal(r1.edit_counts.medications, 1);

  const changedDx = JSON.parse(JSON.stringify(baseSheet));
  changedDx.preliminary_diagnosis = "bacterial infection";
  assert.equal(diffSheet(baseSheet, changedDx).edit_counts.diagnosis, 1);
  assert.equal(diffSheet(baseSheet, changedDx).approved_unchanged, 0);

  const changedFu = JSON.parse(JSON.stringify(baseSheet));
  changedFu.follow_up_days = 7;
  assert.equal(diffSheet(baseSheet, changedFu).edit_counts.follow_up, 1);

  const changedTests = JSON.parse(JSON.stringify(baseSheet));
  changedTests.tests.push("Fasting blood sugar");
  assert.equal(diffSheet(baseSheet, changedTests).edit_counts.tests, 1);
});

test("approved_unchanged, draft_sheet immutability, teach-back, and admin metrics on seeded fixtures", async () => {
  const d = await login("doc@m");
  const n = await login("rec@m");
  const a = await login("admin@m");
  const p = await login("p1@m");

  // Consultation 1: approved UNCHANGED
  const c1 = (await call("POST", "/consultations", d, { patient_id: pid1, consent: "manual" })).body.id;
  await call("POST", `/consultations/${c1}/segments`, d, {
    speaker: "doctor",
    text: "Possible diagnosis: viral fever. Take paracetamol 500 mg twice a day after food for 5 days. Review in 5 days.",
  });
  const s1 = (await call("POST", `/consultations/${c1}/structure`, d)).body;
  assert.ok(s1.ended_at);
  const app1 = (await call("POST", `/consultations/${c1}/approve`, d, { sheet: s1.sheet, confirmed: [true] })).body;
  assert.equal(app1.approved_unchanged, true);
  assert.equal(app1.edit_counts.total, 0);

  // Consultation 2: edited before approval -> approved_unchanged = false
  const c2 = (await call("POST", "/consultations", d, { patient_id: pid1, consent: "manual" })).body.id;
  await call("POST", `/consultations/${c2}/segments`, d, {
    speaker: "doctor",
    text: "Possible diagnosis: viral fever. Take paracetamol 500 mg twice a day after food for 5 days. Review in 5 days.",
  });
  const s2 = (await call("POST", `/consultations/${c2}/structure`, d)).body;
  const editedSheet = JSON.parse(JSON.stringify(s2.sheet));
  editedSheet.follow_up_days = 7; // edit follow-up
  await call("PUT", `/consultations/${c2}/sheet`, d, { sheet: editedSheet });
  const app2 = (await call("POST", `/consultations/${c2}/approve`, d, { sheet: editedSheet, confirmed: [true] })).body;
  assert.equal(app2.approved_unchanged, false);
  assert.equal(app2.edit_counts.follow_up, 1);

  // Set deterministic ended_at / approved_at timestamps to test median time_to_approve_s (10s and 30s -> median 20s)
  db.prepare("UPDATE consultations SET time_to_approve_s = 10 WHERE id = ?").run(c1);
  db.prepare("UPDATE consultations SET time_to_approve_s = 30 WHERE id = ?").run(c2);

  // Dose logs: 1 taken, 1 missed -> 50% reminder_ack_rate
  await call("POST", "/patient/doses", p, { consultation_id: c1, med_idx: 0, time: "08:00", status: "taken" });
  await call("POST", "/patient/doses", p, { consultation_id: c1, med_idx: 0, time: "20:00", status: "missed" });

  // Appointments: 2 proposed (from c1 and c2), confirm 1 -> 50% followup_confirm_rate
  const ins = (await call("GET", "/patient/instructions", p)).body;
  await call("POST", "/patient/appointment", p, { id: ins.appointment.id });

  // Teach-back: 1 pass (all 3 true), 1 fail -> 50% teachback_pass_rate
  assert.equal((await call("GET", "/staff/approved-patients", n)).status, 200);
  assert.equal((await call("POST", "/staff/teachback", n, { consultation_id: c1, medicine_correct: true, timing_correct: true, days_correct: true })).body.passed, true);
  assert.equal((await call("POST", "/staff/teachback", n, { consultation_id: c2, medicine_correct: true, timing_correct: false, days_correct: true })).body.passed, false);

  // Sampled audit verdict
  assert.equal((await call("POST", "/admin/audit-samples", a, { consultation_id: c1, verdict: "correct", note: "Looks good" })).status, 200);

  // Non-admin rejected
  assert.equal((await call("GET", "/admin/metrics", d)).status, 403);
  assert.equal((await call("GET", "/admin/metrics", n)).status, 403);

  // Admin metrics exact check
  const m = (await call("GET", "/admin/metrics", a)).body;
  assert.equal(m.approved_total, 2);
  assert.equal(m.approved_unchanged_count, 1);
  assert.equal(m.approved_unchanged_pct, 50);
  assert.equal(m.median_time_to_approve_s, 20);
  assert.equal(m.reminder_ack_rate, 50);
  assert.equal(m.followup_confirm_rate, 50);
  assert.equal(m.teachback_pass_rate, 50);
  assert.equal(m.sampled_audit.length, 2);
  const sRow1 = m.sampled_audit.find((x) => x.id === c1);
  assert.equal(sRow1.verdict, "correct");
  assert.equal(sRow1.approved_unchanged, true);
});
