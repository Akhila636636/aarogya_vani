process.env.DB_PATH = ":memory:";
process.env.MOCK_AI = "true";
process.env.JWT_SECRET = "test-secret-not-a-real-secret";
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { detectRedFlag, buildCarryLines } from "../src/clinical.js";

const { createApp } = await import("../src/app.js");
const { db } = await import("../src/db.js");
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
test.after(() => server.close());

const call = async (method, path, token, body) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

const RED_FLAG_CASES = [
  // Negated -> must NOT alert
  ["no chest pain", false],
  ["I am not breathless", false],
  ["never had shortness of breath", false],
  ["without any bleeding", false],
  ["no high fever today", false],
  ["not fainting", false],
  ["chati noppi ledu", false],
  ["oopiri ibbandi ledu", false],
  ["ఛాతి నొప్పి లేదు", false],
  ["seene mein dard nahi hai", false],
  ["saans phool nahi rahi", false],
  ["सीने में दर्द नहीं है", false],
  ["سانس پھول نہیں رہی", false],
  ["سینے میں درد نہیں", false],
  // Positive -> MUST alert
  ["I have chest pain", true],
  ["feeling breathless since morning", true],
  ["no chest pain, but I am breathless", true],
  ["saans phool rahi hai", true],
  ["seene mein dard hai", true],
  ["chati noppi undi", true],
  ["ఛాతి నొప్పి ఉంది", true],
  ["సీనే మే దర్ద్" && "सीने में दर्द है", true],
  ["سینے میں درد ہے", true],
  ["سانس پھول رہی ہے", true],
  ["heavy bleeding since an hour", true],
];

for (const [phrase, expected] of RED_FLAG_CASES) {
  test(`detectRedFlag: "${phrase}" -> ${expected}`, () => {
    assert.equal(detectRedFlag(phrase), expected);
  });
}

test("buildCarryLines generates templates for en, te, hi, ur with fasting test", () => {
  for (const lang of ["en", "te", "hi", "ur"]) {
    const out = buildCarryLines(["Fasting blood test (no food for 8 hours)"], lang);
    assert.ok(out.intro.length > 5);
    assert.equal(out.items.length, 5);
  }
});

test("demoClock, dose_schedule, two-unanswered-alarms -> missed + reception alert, and 30m alert dedupe", async () => {
  const docId = db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run("doc@f", bcrypt.hashSync("pw", 4), "doctor", "Dr F").lastInsertRowid;
  const recId = db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run("rec@f", bcrypt.hashSync("pw", 4), "reception", "Reception F").lastInsertRowid;
  const patUserId = db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run("pat@f", bcrypt.hashSync("pw", 4), "patient", "Pat F").lastInsertRowid;
  const pid = db.prepare("INSERT INTO patients(user_id,doctor_id,mrn,name,language,allergies) VALUES (?,?,?,?,?,?)").run(patUserId, docId, "MRN-F1", "Pat F", "ur", "[]").lastInsertRowid;

  const d = (await call("POST", "/login", null, { email: "doc@f", password: "pw" })).body.token;
  const n = (await call("POST", "/login", null, { email: "rec@f", password: "pw" })).body.token;
  const p = (await call("POST", "/login", null, { email: "pat@f", password: "pw" })).body.token;

  const cid = (await call("POST", "/consultations", d, { patient_id: pid, consent: "manual" })).body.id;
  await call("POST", `/consultations/${cid}/segments`, d, {
    speaker: "doctor",
    text: "Take paracetamol 500 mg twice a day for 2 days. Review in 14 days, with a fasting CBC test.",
  });
  const s = (await call("POST", `/consultations/${cid}/structure`, d)).body;
  await call("POST", `/consultations/${cid}/medications/0/confirm`, d, { method: "voice" });
  await call("POST", `/consultations/${cid}/approve`, d, {});

  // Demo clock at 60x: server_now advances 60x faster than real elapsed time
  const anchor = new Date(Date.now() - 2000).toISOString();
  const ins = (await call("GET", `/patient/instructions?demoClock=60&demoStart=${encodeURIComponent(anchor)}`, p)).body;
  assert.equal(ins.demo_clock, 60);
  const delta = Date.parse(ins.server_now) - Date.parse(anchor);
  assert.ok(delta >= 100_000, `expected >=100s virtual elapsed at 60x, got ${delta}ms`);
  assert.ok(ins.schedule.length >= 2);
  assert.ok(ins.consultation.carry.items.some((x) => /فاسٹنگ|fasting/i.test(x)));

  const schedId = ins.schedule[0].id;

  // Snooze "later"
  const laterRes = (await call("POST", "/patient/doses/alarm", p, { schedule_id: schedId, action: "later", demoClock: 60, demoStart: anchor })).body;
  assert.equal(laterRes.status, "later");
  assert.ok(laterRes.next_alarm_at);

  // 1st unanswered alarm -> alarms_sent = 1, not missed yet
  const a1 = (await call("POST", "/patient/doses/alarm", p, { schedule_id: schedId, action: "unanswered", demoClock: 60, demoStart: anchor })).body;
  assert.equal(a1.alarms_sent, 1);
  assert.notEqual(a1.status, "missed");

  // 2nd unanswered alarm -> server marks missed and creates reception alert
  const a2 = (await call("POST", "/patient/doses/alarm", p, { schedule_id: schedId, action: "unanswered", demoClock: 60, demoStart: anchor })).body;
  assert.equal(a2.alarms_sent, 2);
  assert.equal(a2.status, "missed");
  assert.equal(a2.alert_created, true);

  // Check-in red flag + repeat within 30 minutes -> deduplicated
  const rf1 = (await call("POST", "/patient/checkins", p, { text: "saans phool rahi hai" })).body;
  assert.equal(rf1.red_flag, true);
  assert.equal(rf1.deduped, false);

  const rf2 = (await call("POST", "/patient/checkins", p, { text: "I have chest pain" })).body;
  assert.equal(rf2.red_flag, true);
  assert.equal(rf2.deduped, true);

  const alerts = (await call("GET", "/reception/alerts", n)).body;
  assert.equal(alerts.missed.length, 1);
  assert.equal(alerts.open.length, 2);
  assert.equal(alerts.open[0].type, "red_flag"); // sorted by severity high first
  assert.equal(alerts.open[1].type, "missed_dose");
});
