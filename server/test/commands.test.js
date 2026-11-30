process.env.DB_PATH = ":memory:";
process.env.MOCK_AI = "true";
process.env.JWT_SECRET = "test-secret-not-a-real-secret";
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { parseCommand, buildReadbackPrompt } from "../src/commands.js";

const { createApp } = await import("../src/app.js");
const { db } = await import("../src/db.js");
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
test.after(() => server.close());

const call = async (method, path, token, body) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

const GRAMMAR_CASES = [
  ["yes", { type: "confirm" }],
  ["Yes.", { type: "confirm" }],
  ["confirm", { type: "confirm" }],
  ["correct", { type: "confirm" }],
  ["okay", { type: "confirm" }],
  ["approve", { type: "approve" }],
  ["Approve and release.", { type: "approve" }],
  ["release to patient", { type: "approve" }],
  ["change dosage to 500 mg twice daily", { type: "change_dosage", dose: "500 mg", frequency_per_day: 2, timing: null, food: null }],
  ["change dose to 1 g once a day", { type: "change_dosage", dose: "1 g", frequency_per_day: 1, timing: null, food: null }],
  ["set dosage to 250 mg three times a day after food", { type: "change_dosage", dose: "250 mg", frequency_per_day: 3, timing: null, food: "after" }],
  ["update dose to 10 mg at night before food", { type: "change_dosage", dose: "10 mg", frequency_per_day: 1, timing: "night", food: "before" }],
  ["change dosage to 50 mcg daily", { type: "change_dosage", dose: "50 mcg", frequency_per_day: 1, timing: null, food: null }],
  ["change dosage to four times a day", { type: "change_dosage", dose: null, frequency_per_day: 4, timing: null, food: null }],
  ["change duration to 3 days", { type: "change_duration", duration_days: 3 }],
  ["set duration to 2 weeks", { type: "change_duration", duration_days: 14 }],
  ["update duration to five days", { type: "change_duration", duration_days: 5 }],
  ["remove cetirizine", { type: "remove_med", name: "cetirizine" }],
  ["delete paracetamol", { type: "remove_med", name: "paracetamol" }],
  ["add follow-up in 2 weeks", { type: "set_followup", follow_up_days: 14 }],
  ["follow up in 5 days", { type: "set_followup", follow_up_days: 5 }],
  ["change follow-up to 10 days", { type: "set_followup", follow_up_days: 10 }],
  ["set follow-up to 1 week", { type: "set_followup", follow_up_days: 7 }],
  ["hello world", { type: "unknown", raw: "hello world" }],
  ["", { type: "unknown", raw: "" }],
];

for (const [phrase, expected] of GRAMMAR_CASES) {
  test(`parseCommand: "${phrase}"`, () => {
    assert.deepEqual(parseCommand(phrase), expected);
  });
}

test("buildReadbackPrompt formats mg, frequency, and days", () => {
  assert.equal(
    buildReadbackPrompt({ dose: "500 mg", frequency_per_day: 2, duration_days: 5 }),
    "Did you say 500 milligrams, twice a day, for 5 days?"
  );
  assert.equal(
    buildReadbackPrompt({ dose: "1 g", frequency_per_day: 1, duration_days: 3 }),
    "Did you say 1 grams, once a day, for 3 days?"
  );
});

test("server-side confirmation: edit resets confirmation and unconfirmed med blocks approval", async () => {
  const docId = db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run("doc@cmd", bcrypt.hashSync("pw", 4), "doctor", "Dr Cmd").lastInsertRowid;
  const pId = db.prepare("INSERT INTO patients(doctor_id,mrn,name,language,allergies) VALUES (?,?,?,?,?)").run(docId, "MRN-CMD", "Pat Cmd", "en", "[]").lastInsertRowid;
  const token = (await call("POST", "/login", null, { email: "doc@cmd", password: "pw" })).body.token;
  const cid = (await call("POST", "/consultations", token, { patient_id: pId, consent: "manual" })).body.id;

  await call("POST", `/consultations/${cid}/segments`, token, {
    speaker: "doctor",
    text: "Take paracetamol 500 mg twice a day for 5 days and cetirizine 10 mg once at night for 5 days.",
  });
  await call("POST", `/consultations/${cid}/structure`, token);

  // Confirm med 0 via voice, med 1 via touch
  const c0 = await call("POST", `/consultations/${cid}/medications/0/confirm`, token, { method: "voice" });
  assert.equal(c0.status, 200);
  assert.equal(c0.body.sheet.medications[0].confirmed, true);
  assert.equal(c0.body.sheet.medications[0].confirm_method, "voice");
  assert.ok(c0.body.sheet.medications[0].confirmed_at);

  const c1 = await call("POST", `/consultations/${cid}/medications/1/confirm`, token, { method: "touch" });
  assert.equal(c1.status, 200);
  assert.equal(c1.body.sheet.medications[1].confirmed, true);
  assert.equal(c1.body.sheet.medications[1].confirm_method, "touch");

  // Edit med 0 duration -> resets med 0 confirmation, keeps med 1 confirmed
  const edited = JSON.parse(JSON.stringify(c1.body.sheet));
  edited.medications[0].duration_days = 3;
  const putRes = await call("PUT", `/consultations/${cid}/sheet`, token, { sheet: edited });
  assert.equal(putRes.status, 200);
  assert.equal(putRes.body.sheet.medications[0].confirmed, false);
  assert.equal(putRes.body.sheet.medications[0].confirm_method, null);
  assert.equal(putRes.body.sheet.medications[1].confirmed, true);

  // Approval rejected because med 0 is unconfirmed
  const rej = await call("POST", `/consultations/${cid}/approve`, token, {});
  assert.equal(rej.status, 400);
  assert.match(rej.body.error, /paracetamol/);

  // Re-confirm med 0 via voice -> approval succeeds
  await call("POST", `/consultations/${cid}/medications/0/confirm`, token, { method: "voice" });
  const ok = await call("POST", `/consultations/${cid}/approve`, token, {});
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
});
