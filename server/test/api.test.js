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

const user = (email, role, name) => db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run(email, bcrypt.hashSync("pw-" + email, 4), role, name).lastInsertRowid;
const docId = user("d@x", "doctor", "Dr A"), doc2Id = user("d2@x", "doctor", "Dr B");
user("n@x", "nurse", "Nurse"); user("a@x", "admin", "Admin");
const p1u = user("p1@x", "patient", "Lakshmi Devi"), p2u = user("p2@x", "patient", "Ramesh Kumar");
const pat = (u, d, mrn, name, l) => db.prepare("INSERT INTO patients(user_id,doctor_id,mrn,name,language) VALUES (?,?,?,?,?)").run(u, d, mrn, name, l).lastInsertRowid;
const pid1 = pat(p1u, docId, "M1", "Lakshmi Devi", "te"); pat(p2u, docId, "M2", "Ramesh Kumar", "hi");

const call = async (method, path, token, body) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const login = async (e) => (await call("POST", "/login", null, { email: e, password: "pw-" + e })).body.token;

const DEMO = [
  ["patient", "Naaku fever undi, since two days, and daggu kuda undi."],
  ["doctor", "Possible diagnosis: viral fever with cough. I am prescribing paracetamol 500 mg twice a day after food for 5 days, and cetirizine 10 mg once at night for 5 days. Drink plenty of water and take rest. Review in 5 days, with a fasting CBC test."],
];

test("login rejects bad credentials and protects routes", async () => {
  assert.equal((await call("POST", "/login", null, { email: "d@x", password: "nope" })).status, 401);
  assert.equal((await call("GET", "/doctor/patients")).status, 401);
  assert.equal((await call("GET", "/doctor/patients", await login("p1@x"))).status, 403);
});

test("full consultation flow: consent, structure, safety gate, approval, patient view", async () => {
  const d = await login("d@x"), p = await login("p1@x");
  assert.equal((await call("POST", "/consultations", d, { patient_id: pid1 })).status, 400, "consent is required");
  const { id } = (await call("POST", "/consultations", d, { patient_id: pid1, consent: "voice" })).body;
  for (const [speaker, text] of DEMO) assert.equal((await call("POST", `/consultations/${id}/segments`, d, { speaker, text })).status, 200);
  const { sheet } = (await call("POST", `/consultations/${id}/structure`, d)).body;
  assert.deepEqual(sheet.symptoms.sort(), ["cough", "fever"]);
  assert.equal(sheet.possible_diagnosis, "viral fever with cough");
  assert.equal(sheet.medications.length, 2);
  const [para, cet] = sheet.medications;
  assert.deepEqual([para.name, para.dose, para.frequency_per_day, para.food, para.duration_days], ["paracetamol", "500 mg", 2, "after", 5]);
  assert.deepEqual([cet.name, cet.dose, cet.frequency_per_day, cet.timing], ["cetirizine", "10 mg", 1, "night"]);
  assert.equal(sheet.follow_up_days, 5);
  assert.equal((await call("GET", "/patient/instructions", p)).body.consultation, null, "nothing visible before approval");
  assert.equal((await call("POST", `/consultations/${id}/approve`, d, { sheet, confirmed: [true, false] })).status, 400, "unconfirmed dose blocks approval");
  assert.equal((await call("POST", `/consultations/${id}/approve`, d, { sheet, confirmed: [true, true] })).status, 200);
  const ins = (await call("GET", "/patient/instructions", p)).body;
  assert.match(ins.consultation.lines.te[1], /paracetamol 500 mg రోజుకు రెండుసార్లు భోజనం తర్వాత 5 రోజులు/);
  assert.match(ins.consultation.lines.en[1], /Take paracetamol 500 mg, twice a day after food, for 5 days\./);
  assert.equal(ins.appointment.status, "proposed");
  assert.equal((await call("POST", "/patient/appointment", p, { id: ins.appointment.id })).body.ok, true);
  assert.equal((await call("POST", "/patient/doses", p, { consultation_id: id, med_idx: 0, time: "08:00", status: "taken" })).status, 200);
  assert.equal((await call("POST", "/patient/doses", p, { consultation_id: id, med_idx: 9, time: "08:00", status: "taken" })).status, 400);
});

test("confidentiality: other doctors and other patients see nothing", async () => {
  const d = await login("d@x"), d2 = await login("d2@x"), p2 = await login("p2@x");
  const { id } = (await call("POST", "/consultations", d, { patient_id: pid1, consent: "voice" })).body;
  assert.equal((await call("GET", `/consultations/${id}`, d2)).status, 404);
  assert.equal((await call("POST", "/consultations", d2, { patient_id: pid1, consent: "voice" })).status, 403);
  const ins2 = (await call("GET", "/patient/instructions", p2)).body;
  assert.equal(ins2.consultation, null);
});

test("declined consent allows doctor dictation only", async () => {
  const d = await login("d@x");
  const { id } = (await call("POST", "/consultations", d, { patient_id: pid1, consent: "declined" })).body;
  assert.equal((await call("POST", `/consultations/${id}/segments`, d, { speaker: "patient", text: "hello" })).status, 400);
  assert.equal((await call("POST", `/consultations/${id}/segments`, d, { speaker: "doctor", text: "Rest and fluids." })).status, 200);
});

test("red-flag check-in alerts the nurse, who can acknowledge it", async () => {
  const p = await login("p1@x"), n = await login("n@x");
  assert.equal((await call("POST", "/patient/checkins", p, { text: "Feeling better today" })).body.red_flag, false);
  assert.equal((await call("POST", "/patient/checkins", p, { text: "I have chest pain and I am breathless" })).body.red_flag, true);
  const a = (await call("GET", "/nurse/alerts", n)).body;
  assert.equal(a.redFlags.length, 1);
  assert.equal((await call("POST", `/nurse/alerts/${a.redFlags[0].id}/ack`, n)).status, 200);
  assert.equal((await call("GET", "/nurse/alerts", n)).body.redFlags.length, 0);
});

test("audit log is admin-only and records access", async () => {
  assert.equal((await call("GET", "/admin/audit", await login("d@x"))).status, 403);
  const log = (await call("GET", "/admin/audit", await login("a@x"))).body;
  assert.ok(log.some((r) => r.action === "approve") && log.some((r) => r.action === "view_consultation"));
});
