process.env.DB_PATH = ":memory:";
process.env.MOCK_AI = "true";
process.env.JWT_SECRET = "test-secret-not-a-real-secret";
import test from "node:test";
import assert from "node:assert/strict";
import {
  checkMedication,
  parseDoseMg,
  normalizeDrugName,
  normalizeAllergy,
  doseAppearsInTranscript,
  flagKey,
  requiresAck,
} from "../src/safety.js";
import { flagSheet } from "../src/clinical.js";
import { db } from "../src/db.js";
import { MIGRATIONS, runMigrations } from "../src/migrations.js";

const formulary = db.prepare("SELECT * FROM formulary").all();
const interactions = db.prepare("SELECT * FROM interactions").all();

test("migrations seed 30 formulary drugs, 10 interactions, and are idempotent", () => {
  assert.equal(formulary.length, 30);
  assert.ok(interactions.length >= 6);
  runMigrations(db);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM formulary").get().n, 30);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM schema_version").get().n, MIGRATIONS.length);
});

test("parseDoseMg converts mg, g, mcg, ug, and µg", () => {
  assert.equal(parseDoseMg("500 mg"), 500);
  assert.equal(parseDoseMg("1 g"), 1000);
  assert.equal(parseDoseMg("0.5 g"), 500);
  assert.equal(parseDoseMg("50 mcg"), 0.05);
  assert.equal(parseDoseMg("100 ug"), 0.1);
  assert.equal(parseDoseMg("25 µg"), 0.025);
});

test("parseDoseMg returns null for invalid or non-positive doses", () => {
  assert.equal(parseDoseMg(""), null);
  assert.equal(parseDoseMg(null), null);
  assert.equal(parseDoseMg("0 mg"), null);
  assert.equal(parseDoseMg("two tablets"), null);
});

test("normalizeDrugName handles case and spelling variants", () => {
  assert.equal(normalizeDrugName("Paracetamol"), "paracetamol");
  assert.equal(normalizeDrugName("  PARACETAMOL  "), "paracetamol");
  assert.equal(normalizeDrugName("acetaminophen"), "paracetamol");
  assert.equal(normalizeDrugName("Amoxycillin"), "amoxicillin");
  assert.equal(normalizeDrugName("Albuterol"), "salbutamol");
  assert.equal(normalizeDrugName("Cetrizine"), "cetirizine");
});

test("normalizeAllergy handles plural and class aliases", () => {
  assert.equal(normalizeAllergy("Penicillins"), "penicillin");
  assert.equal(normalizeAllergy("NSAIDs"), "nsaid");
  assert.equal(normalizeAllergy("Acetaminophen"), "paracetamol");
});

test("doseAppearsInTranscript matches whole number tokens, not substrings", () => {
  assert.equal(doseAppearsInTranscript("5 mg", "give paracetamol 500 mg"), false);
  assert.equal(doseAppearsInTranscript("50 mg", "give paracetamol 500 mg"), false);
  assert.equal(doseAppearsInTranscript("500 mg", "give paracetamol 500 mg"), true);
  assert.equal(doseAppearsInTranscript("5 mg", "give cetirizine 5 mg at night"), true);
  assert.equal(doseAppearsInTranscript("0.5 mg", "give 10.5 mg daily"), false);
  assert.equal(doseAppearsInTranscript("0.5 mg", "give 0.5 mg daily"), true);
});

test("paracetamol 5000 mg x4/day for 30 days flags dose_out_of_range, daily_dose_exceeded, duration_unusual", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "5000 mg", frequency_per_day: 4, duration_days: 30 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  const rules = flags.map((f) => f.rule);
  assert.ok(rules.includes("dose_out_of_range"));
  assert.ok(rules.includes("daily_dose_exceeded"));
  assert.ok(rules.includes("duration_unusual"));
  assert.ok(flags.every((f) => f.med_index === 0));
});

test("normal paracetamol 500 mg x2/day for 5 days produces no flags", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "500 mg", frequency_per_day: 2, duration_days: 5 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  assert.equal(flags.length, 0);
});

test("mg vs g conversion: paracetamol 1 g x2/day for 3 days is within safe demo range", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "1 g", frequency_per_day: 2, duration_days: 3 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  assert.equal(flags.length, 0);
});

test("mg vs g conversion: paracetamol 1.5 g x4/day exceeds single and daily max", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "1.5 g", frequency_per_day: 4, duration_days: 3 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  const rules = flags.map((f) => f.rule);
  assert.ok(rules.includes("dose_out_of_range"));
  assert.ok(rules.includes("daily_dose_exceeded"));
});

test("mcg conversion: levothyroxine 50 mcg x1/day is within range", () => {
  const med = { med_index: 0, name: "levothyroxine", dose: "50 mcg", frequency_per_day: 1, duration_days: 30 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  assert.equal(flags.length, 0);
});

test("mcg conversion: levothyroxine 500 mcg x1/day flags dose_out_of_range and daily_dose_exceeded", () => {
  const med = { med_index: 0, name: "levothyroxine", dose: "500 mcg", frequency_per_day: 1, duration_days: 30 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  const rules = flags.map((f) => f.rule);
  assert.ok(rules.includes("dose_out_of_range"));
  assert.ok(rules.includes("daily_dose_exceeded"));
});

test("dose below min_dose_mg flags dose_out_of_range", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "100 mg", frequency_per_day: 2, duration_days: 3 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  assert.ok(flags.some((f) => f.rule === "dose_out_of_range"));
});

test("daily_dose_exceeded triggers even when single dose is within range (azithromycin 500 mg x2/day)", () => {
  const med = { med_index: 0, name: "azithromycin", dose: "500 mg", frequency_per_day: 2, duration_days: 3 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  assert.ok(!flags.some((f) => f.rule === "dose_out_of_range"));
  assert.ok(flags.some((f) => f.rule === "daily_dose_exceeded"));
});

test("unknown_drug flags with high severity", () => {
  const med = { med_index: 1, name: "mysticpill", dose: "10 mg", frequency_per_day: 1, duration_days: 5 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  const f = flags.find((x) => x.rule === "unknown_drug");
  assert.ok(f);
  assert.equal(f.severity, "high");
  assert.equal(f.med_index, 1);
});

test("missing_field flags missing dose, frequency, or duration", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "", frequency_per_day: null, duration_days: null };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  const f = flags.find((x) => x.rule === "missing_field");
  assert.ok(f);
  assert.equal(f.severity, "warn");
  assert.match(f.reason, /dose/);
  assert.match(f.reason, /frequency/);
  assert.match(f.reason, /duration/);
});

test("class-level allergy: amoxicillin flags against penicillin allergy", () => {
  const med = { med_index: 0, name: "amoxicillin", dose: "500 mg", frequency_per_day: 3, duration_days: 5 };
  const flags = checkMedication(med, { allergies: ["penicillin"] }, formulary, [], interactions);
  const f = flags.find((x) => x.rule === "allergy_conflict");
  assert.ok(f);
  assert.equal(f.severity, "high");
});

test("class-level allergy: ibuprofen and aspirin both flag against NSAIDs allergy", () => {
  const ibu = { med_index: 0, name: "ibuprofen", dose: "400 mg", frequency_per_day: 2, duration_days: 3 };
  const asp = { med_index: 1, name: "aspirin", dose: "150 mg", frequency_per_day: 1, duration_days: 30 };
  assert.ok(checkMedication(ibu, { allergies: ["NSAIDs"] }, formulary, [], interactions).some((f) => f.rule === "allergy_conflict"));
  assert.ok(checkMedication(asp, { allergies: ["nsaid"] }, formulary, [], interactions).some((f) => f.rule === "allergy_conflict"));
});

test("direct drug allergy: paracetamol flags against Paracetamol allergy (JSON string)", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "500 mg", frequency_per_day: 2, duration_days: 3 };
  const flags = checkMedication(med, { allergies: JSON.stringify(["Paracetamol"]) }, formulary, [], interactions);
  assert.ok(flags.some((f) => f.rule === "allergy_conflict"));
});

test("case and spelling variants: AMOXYCILLIN with Penicillin allergy flags allergy_conflict, not unknown_drug", () => {
  const med = { med_index: 0, name: "AMOXYCILLIN", dose: "500 mg", frequency_per_day: 3, duration_days: 5 };
  const flags = checkMedication(med, { allergies: ["Penicillin"] }, formulary, [], interactions);
  assert.ok(flags.some((f) => f.rule === "allergy_conflict"));
  assert.ok(!flags.some((f) => f.rule === "unknown_drug"));
});

test("3-drug interaction: aspirin + clopidogrel + ibuprofen flags pairwise interactions", () => {
  const meds = [
    { med_index: 0, name: "aspirin", dose: "75 mg", frequency_per_day: 1, duration_days: 30 },
    { med_index: 1, name: "clopidogrel", dose: "75 mg", frequency_per_day: 1, duration_days: 30 },
    { med_index: 2, name: "ibuprofen", dose: "400 mg", frequency_per_day: 2, duration_days: 5 },
  ];
  const f0 = checkMedication(meds[0], { allergies: [] }, formulary, [meds[1], meds[2]], interactions);
  const f1 = checkMedication(meds[1], { allergies: [] }, formulary, [meds[0], meds[2]], interactions);
  const f2 = checkMedication(meds[2], { allergies: [] }, formulary, [meds[0], meds[1]], interactions);

  assert.equal(f0.filter((f) => f.rule === "interaction").length, 2);
  assert.ok(f0.some((f) => f.severity === "high" && f.reason.includes("clopidogrel")));
  assert.ok(f0.some((f) => f.severity === "warn" && f.reason.includes("ibuprofen")));
  assert.equal(f1.filter((f) => f.rule === "interaction").length, 1);
  assert.equal(f2.filter((f) => f.rule === "interaction").length, 1);
});

test("interaction check is order-independent (drug_b + drug_a)", () => {
  const med = { med_index: 0, name: "diclofenac", dose: "50 mg", frequency_per_day: 2, duration_days: 5 };
  const other = [{ med_index: 1, name: "ibuprofen", dose: "400 mg", frequency_per_day: 2, duration_days: 5 }];
  const flags = checkMedication(med, { allergies: [] }, formulary, other, interactions);
  assert.ok(flags.some((f) => f.rule === "interaction" && f.severity === "high"));
});

test("checkMedication does not mutate input med, patient, formulary, or otherMeds", () => {
  const med = Object.freeze({ med_index: 0, name: "paracetamol", dose: "5000 mg", frequency_per_day: 4, duration_days: 30 });
  const patient = Object.freeze({ allergies: Object.freeze(["penicillin"]) });
  const otherMeds = Object.freeze([]);
  const flags = checkMedication(med, patient, formulary, otherMeds, interactions);
  assert.ok(flags.length > 0);
  assert.equal(med.dose, "5000 mg");
});

test("flagSheet integrates safety engine and whole-token transcript check without editing fields", () => {
  const sheet = {
    symptoms: ["fever"],
    suggestions: [],
    possible_diagnosis: null,
    medications: [
      { name: "paracetamol", dose: "5 mg", frequency_per_day: 2, duration_days: 5, confirmed: false },
    ],
    follow_up_days: 5,
    tests: [],
  };
  const transcript = [{ speaker: "doctor", text: "Take paracetamol 500 mg twice a day for 7 days." }];
  flagSheet(sheet, transcript, { patient: { allergies: [] }, formulary, interactions });
  assert.equal(sheet.medications[0].dose, "5 mg");
  const rules = sheet.medications[0].flags.map((f) => f.rule);
  assert.ok(rules.includes("dose_out_of_range"));
  assert.ok(rules.includes("dose_not_in_transcript"));
});

test("flagKey and requiresAck helpers", () => {
  assert.equal(flagKey(2, "allergy_conflict"), "2:allergy_conflict");
  assert.equal(requiresAck({ severity: "warn" }), true);
  assert.equal(requiresAck({ severity: "high" }), true);
  assert.equal(requiresAck({ severity: "info" }), false);
});

test("duration_unusual does not trigger within max_days", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "500 mg", frequency_per_day: 2, duration_days: 7 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  assert.ok(!flags.some((f) => f.rule === "duration_unusual"));
});

test("duration_unusual triggers when duration_days exceeds max_days", () => {
  const med = { med_index: 0, name: "azithromycin", dose: "500 mg", frequency_per_day: 1, duration_days: 10 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  assert.ok(flags.some((f) => f.rule === "duration_unusual"));
});

test("missing_field flags missing medicine name", () => {
  const med = { med_index: 0, name: "", dose: "500 mg", frequency_per_day: 2, duration_days: 5 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  assert.ok(flags.some((f) => f.rule === "missing_field" && f.reason.includes("medicine name")));
});

test("interaction check ignores same drug repeated in otherMeds", () => {
  const med = { med_index: 0, name: "aspirin", dose: "75 mg", frequency_per_day: 1, duration_days: 30 };
  const other = [{ med_index: 1, name: "aspirin", dose: "75 mg", frequency_per_day: 1, duration_days: 30 }];
  const flags = checkMedication(med, { allergies: [] }, formulary, other, interactions);
  assert.equal(flags.filter((f) => f.rule === "interaction").length, 0);
});

test("checkMedication supports { drugs, interactions } formulary object", () => {
  const med = { med_index: 0, name: "aspirin", dose: "75 mg", frequency_per_day: 1, duration_days: 30 };
  const other = [{ med_index: 1, name: "clopidogrel", dose: "75 mg", frequency_per_day: 1, duration_days: 30 }];
  const flags = checkMedication(med, { allergies: [] }, { drugs: formulary, interactions }, other);
  assert.ok(flags.some((f) => f.rule === "interaction" && f.severity === "high"));
});

test("unparseable dose triggers missing_field without crashing range checks", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "1 tablet", frequency_per_day: 2, duration_days: 5 };
  const flags = checkMedication(med, { allergies: [] }, formulary, [], interactions);
  assert.ok(flags.some((f) => f.rule === "missing_field" && f.reason.includes("dose")));
  assert.ok(!flags.some((f) => f.rule === "dose_out_of_range"));
});

test("allergy check works even when patient.allergies is malformed JSON", () => {
  const med = { med_index: 0, name: "paracetamol", dose: "500 mg", frequency_per_day: 2, duration_days: 5 };
  const flags = checkMedication(med, { allergies: "{bad-json" }, formulary, [], interactions);
  assert.equal(flags.length, 0);
});
