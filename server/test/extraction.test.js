process.env.DB_PATH = ":memory:";
process.env.MOCK_AI = "true";
process.env.JWT_SECRET = "test-secret-not-a-real-secret";
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { ruleExtract, verifyExtraction, flagSheet } from "../src/clinical.js";
import { drugSimilarity, checkMedication } from "../src/safety.js";
import { MIGRATIONS } from "../src/migrations.js";

const { createApp } = await import("../src/app.js");
const { db } = await import("../src/db.js");
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
test.after(() => server.close());

const formulary = db.prepare("SELECT * FROM formulary").all();

test("golden: verifyExtraction nulls hallucinated fields and flags not found in transcript", () => {
  const transcript = [
    { speaker: "patient", text: "I have fever since two days." },
    { speaker: "doctor", text: "Preliminary diagnosis: viral fever. Take paracetamol 500 mg twice a day for 5 days." },
  ];
  const rawWithHallucination = {
    symptoms: [
      { value: "fever", source_sentence: "I have fever since two days." },
      { value: "chest pain", source_sentence: "Patient has severe chest pain." }, // hallucinated
    ],
    suggestions: [{ value: "Avoid cold drinks", source_sentence: "Avoid cold drinks." }], // hallucinated
    preliminary_diagnosis: { value: "pneumonia", source_sentence: "Diagnosis is pneumonia." }, // hallucinated
    follow_up_days: { value: 7, source_sentence: "Come back in 7 days." }, // hallucinated
    tests: [{ value: "ECG", source_sentence: "Do an ECG." }], // hallucinated
    medications: [
      {
        name: { value: "paracetamol", source_sentence: "Take paracetamol 500 mg twice a day for 5 days." },
        dose: { value: "500 mg", source_sentence: "Take paracetamol 500 mg twice a day for 5 days." },
        frequency_per_day: { value: 2, source_sentence: "Take paracetamol 500 mg twice a day for 5 days." },
        duration_days: { value: 10, source_sentence: "Take for 10 days." }, // hallucinated
        timing: null,
        food: null,
      },
    ],
  };

  const verified = verifyExtraction(rawWithHallucination, transcript);
  assert.deepEqual(verified.symptoms, ["fever"]);
  assert.deepEqual(verified.suggestions, []);
  assert.equal(verified.preliminary_diagnosis, null);
  assert.equal(verified.follow_up_days, null);
  assert.deepEqual(verified.tests, []);
  assert.equal(verified.medications[0].name, "paracetamol");
  assert.equal(verified.medications[0].dose, "500 mg");
  assert.equal(verified.medications[0].duration_days, null);
  assert.ok(verified.provenance_flags.some((f) => f.reason === "not found in transcript"));

  flagSheet(verified, transcript, { patient: { allergies: [] }, formulary });
  assert.ok(verified.medications[0].flags.some((f) => f.rule === "not_found_in_transcript" && f.reason === "not found in transcript"));
});

test("golden: ruleExtract produces {value, source_sentence} and verifies cleanly", () => {
  const transcript = [
    { speaker: "patient", text: "I have fever and cough." },
    { speaker: "doctor", text: "Preliminary diagnosis: viral fever. Take paracetamol 500 mg twice a day after food for 5 days. Review in 5 days." },
  ];
  const raw = ruleExtract(transcript);
  assert.equal(raw.preliminary_diagnosis.value, "viral fever");
  assert.ok(raw.preliminary_diagnosis.source_sentence.includes("Preliminary diagnosis: viral fever"));
  const verified = verifyExtraction(raw, transcript);
  assert.equal(verified.preliminary_diagnosis, "viral fever");
  assert.equal(verified.follow_up_days, 5);
  assert.equal(verified.medications[0].name, "paracetamol");
  assert.ok(verified.sources.preliminary_diagnosis);
});

test("golden: misspelled drug below 0.85 similarity highlights amber and flags low_drug_similarity", () => {
  const sim = drugSimilarity("paracetam", formulary);
  assert.equal(sim.bestMatch, "paracetamol");
  assert.ok(sim.similarity < 0.85);

  const flags = checkMedication(
    { med_index: 0, name: "paracetam", dose: "500 mg", frequency_per_day: 2, duration_days: 5 },
    { allergies: [] },
    formulary,
    []
  );
  const lowSim = flags.find((f) => f.rule === "low_drug_similarity");
  assert.ok(lowSim);
  assert.equal(lowSim.best_match, "paracetamol");
  assert.ok(lowSim.similarity < 0.85);
});

test("browser-STT segments have confidence null and confidence_unknown=true", async () => {
  const docId = db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run("doc@e", bcrypt.hashSync("pw", 4), "doctor", "Dr E").lastInsertRowid;
  const pId = db.prepare("INSERT INTO patients(doctor_id,mrn,name,language) VALUES (?,?,?,?)").run(docId, "MRN-E", "Pat E", "en").lastInsertRowid;
  const token = (await (await fetch(base + "/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "doc@e", password: "pw" }) })).json()).token;
  const cid = (await (await fetch(base + "/consultations", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ patient_id: pId, consent: "manual" }) })).json()).id;

  const form = new FormData();
  form.append("speaker", "doctor");
  form.append("browser_text", "Take paracetamol 500 mg");
  const trRes = await (await fetch(`${base}/consultations/${cid}/transcribe`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form })).json();
  assert.equal(trRes.segment.confidence, null);
  assert.equal(trRes.segment.confidence_unknown, true);
  assert.equal(trRes.segment.low, false);
});

test("migration 006 renames possible_diagnosis to preliminary_diagnosis idempotently", () => {
  const docId = db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run("doc@m6", bcrypt.hashSync("pw", 4), "doctor", "Dr M6").lastInsertRowid;
  const pId = db.prepare("INSERT INTO patients(doctor_id,mrn,name,language) VALUES (?,?,?,?)").run(docId, "MRN-M6", "Pat M6", "en").lastInsertRowid;
  const cid = db.prepare("INSERT INTO consultations(doctor_id,patient_id,consent,sheet,draft_sheet) VALUES (?,?,?,?,?)")
    .run(docId, pId, "manual", JSON.stringify({ possible_diagnosis: "migraine" }), JSON.stringify({ possible_diagnosis: "migraine" })).lastInsertRowid;
  const m6 = MIGRATIONS.find((m) => m.version === 6);
  m6.up(db);
  const row = db.prepare("SELECT sheet, draft_sheet FROM consultations WHERE id = ?").get(cid);
  assert.equal(JSON.parse(row.sheet).preliminary_diagnosis, "migraine");
  assert.equal(JSON.parse(row.sheet).possible_diagnosis, undefined);
  assert.equal(JSON.parse(row.draft_sheet).preliminary_diagnosis, "migraine");
});
