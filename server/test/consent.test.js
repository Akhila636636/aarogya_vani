process.env.DB_PATH = ":memory:";
process.env.MOCK_AI = "true";
process.env.JWT_SECRET = "test-secret-not-a-real-secret";
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { evaluateConsent } from "../src/clinical.js";

const { createApp } = await import("../src/app.js");
const { db } = await import("../src/db.js");
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
test.after(() => server.close());

const user = (email, role, name) => db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run(email, bcrypt.hashSync("pw-" + email, 4), role, name).lastInsertRowid;
const docId = user("doc@c", "doctor", "Dr C");
const doc2Id = user("doc2@c", "doctor", "Dr C2");
user("admin@c", "admin", "Admin C");
const p1u = user("p1@c", "patient", "Pat C1");
const p2u = user("p2@c", "patient", "Pat C2");
const pid1 = db.prepare("INSERT INTO patients(user_id,doctor_id,mrn,name,language) VALUES (?,?,?,?,?)").run(p1u, docId, "MRN-C1", "Pat C1", "te").lastInsertRowid;
const pid2 = db.prepare("INSERT INTO patients(user_id,doctor_id,mrn,name,language) VALUES (?,?,?,?,?)").run(p2u, docId, "MRN-C2", "Pat C2", "hi").lastInsertRowid;

const call = async (method, path, token, body) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const login = async (e) => (await call("POST", "/login", null, { email: e, password: "pw-" + e })).body.token;

test("evaluateConsent closed word lists and negation override", () => {
  assert.deepEqual(evaluateConsent("yes", "en"), { yes: true, decision: "yes" });
  assert.deepEqual(evaluateConsent("Yes.", "en"), { yes: true, decision: "yes" });
  assert.deepEqual(evaluateConsent("not okay", "en"), { yes: false, decision: "no" });
  assert.deepEqual(evaluateConsent("yes no", "en"), { yes: false, decision: "no" });
  assert.deepEqual(evaluateConsent("avunu", "te"), { yes: true, decision: "yes" });
  assert.deepEqual(evaluateConsent("అవును", "te"), { yes: true, decision: "yes" });
  assert.deepEqual(evaluateConsent("kaadu", "te"), { yes: false, decision: "no" });
  assert.deepEqual(evaluateConsent("haan", "hi"), { yes: true, decision: "yes" });
  assert.deepEqual(evaluateConsent("ji haan", "hi"), { yes: true, decision: "yes" });
  assert.deepEqual(evaluateConsent("हाँ", "hi"), { yes: true, decision: "yes" });
  assert.deepEqual(evaluateConsent("nahi", "hi"), { yes: false, decision: "no" });
  assert.deepEqual(evaluateConsent("nahin", "hi"), { yes: false, decision: "no" });
  assert.deepEqual(evaluateConsent("ji", "ur"), { yes: true, decision: "yes" });
  assert.deepEqual(evaluateConsent("نہیں", "ur"), { yes: false, decision: "no" });
  assert.deepEqual(evaluateConsent("maybe later", "en"), { yes: false, decision: "ambiguous" });
  assert.deepEqual(evaluateConsent("", "en"), { yes: false, decision: "ambiguous" });
});

test("voice consent requires valid signed consent_token bound to doctor and patient", async () => {
  const d = await login("doc@c");
  const d2 = await login("doc2@c");

  // "not okay" -> no token
  const noRes = await call("POST", "/consent/transcribe", d, { patient_id: pid1, language: "en", browser_text: "not okay" });
  assert.equal(noRes.body.yes, false);
  assert.equal(noRes.body.decision, "no");
  assert.equal(noRes.body.consent_token, undefined);

  // "nahi" -> no token
  const nahiRes = await call("POST", "/consent/transcribe", d, { patient_id: pid2, language: "hi", browser_text: "nahi" });
  assert.equal(nahiRes.body.yes, false);
  assert.equal(nahiRes.body.decision, "no");
  assert.equal(nahiRes.body.consent_token, undefined);

  // "maybe" -> ambiguous, no token
  const ambRes = await call("POST", "/consent/transcribe", d, { patient_id: pid1, language: "te", browser_text: "hmm maybe" });
  assert.equal(ambRes.body.yes, false);
  assert.equal(ambRes.body.decision, "ambiguous");
  assert.equal(ambRes.body.consent_token, undefined);

  // Missing token rejected
  assert.equal((await call("POST", "/consultations", d, { patient_id: pid1, consent: "voice" })).status, 400);

  // Forged token rejected
  const forged = jwt.sign({ purpose: "consent", doctor_id: docId, patient_id: pid1, language: "te" }, "wrong-secret");
  assert.equal((await call("POST", "/consultations", d, { patient_id: pid1, consent: "voice", consent_token: forged })).status, 403);

  // Valid token for pid1 rejected for pid2 and rejected for doc2
  const okRes = await call("POST", "/consent/transcribe", d, { patient_id: pid1, language: "te", browser_text: "avunu" });
  assert.equal(okRes.body.yes, true);
  assert.ok(okRes.body.consent_token);
  assert.equal((await call("POST", "/consultations", d, { patient_id: pid2, consent: "voice", consent_token: okRes.body.consent_token })).status, 403);
  assert.equal((await call("POST", "/consultations", d2, { patient_id: pid1, consent: "voice", consent_token: okRes.body.consent_token })).status, 403);

  // Valid token succeeds and stores consent_language + consent_at
  const created = await call("POST", "/consultations", d, { patient_id: pid1, consent: "voice", consent_token: okRes.body.consent_token });
  assert.equal(created.status, 200);
  const row = db.prepare("SELECT consent, consent_language, consent_at FROM consultations WHERE id = ?").get(created.body.id);
  assert.equal(row.consent, "voice");
  assert.equal(row.consent_language, "te");
  assert.ok(row.consent_at);
});

test("speaker auto is rejected and swap-speaker is audited", async () => {
  const d = await login("doc@c");
  const a = await login("admin@c");
  const { id } = (await call("POST", "/consultations", d, { patient_id: pid1, consent: "manual" })).body;

  assert.equal((await call("POST", `/consultations/${id}/segments`, d, { speaker: "auto", text: "hello" })).status, 400);
  assert.equal((await call("POST", `/consultations/${id}/transcribe`, d, { speaker: "auto", browser_text: "hello" })).status, 400);

  const segRes = await call("POST", `/consultations/${id}/segments`, d, { speaker: "doctor", text: "Naaku fever undi", language: "te" });
  assert.equal(segRes.status, 200);
  assert.equal(segRes.body.transcript[0].speaker, "doctor");
  assert.ok(segRes.body.transcript[0].en_text);

  const swapRes = await call("PATCH", `/consultations/${id}/segments/0/swap`, d);
  assert.equal(swapRes.status, 200);
  assert.equal(swapRes.body.transcript[0].speaker, "patient");

  const log = (await call("GET", "/admin/audit", a)).body;
  assert.ok(log.some((r) => r.action === "swap_speaker" && r.entity_id === id));
  assert.ok(log.some((r) => r.action === "consent_manual" && r.entity_id === id));
});
