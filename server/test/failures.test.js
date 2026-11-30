process.env.DB_PATH = ":memory:";
process.env.MOCK_AI = "true";
process.env.JWT_SECRET = "test-secret-not-a-real-secret";
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { createOfflineQueue } from "../../client/src/offlineQueue.js";
import { structure, PROVIDER_TIMEOUT_MS } from "../src/ai.js";

const { createApp } = await import("../src/app.js");
const { db } = await import("../src/db.js");
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
test.after(() => server.close());

test("offlineQueue queues items during simulated offline fetch and flushes in FIFO order on reconnect", async () => {
  const q = createOfflineQueue(null);
  let online = false;
  const delivered = [];

  const simulatedSend = async (item) => {
    if (!online) throw new TypeError("Failed to fetch");
    delivered.push(item.text);
  };

  for (const text of ["First line", "Second line", "Third line"]) {
    try {
      await simulatedSend({ text });
    } catch {
      await q.enqueue({ kind: "segment", text });
    }
  }

  assert.equal((await q.list()).length, 3);
  assert.equal(delivered.length, 0);

  // Reconnect and flush
  online = true;
  const sent = await q.flush(simulatedSend);
  assert.equal(sent, 3);
  assert.deepEqual(delivered, ["First line", "Second line", "Third line"]);
  assert.equal((await q.list()).length, 0);
});

test("provider timeout falls back to rule extraction without losing transcript", async () => {
  assert.equal(PROVIDER_TIMEOUT_MS, 15000);
  const hangingFetch = (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  const transcript = [
    { speaker: "patient", text: "I have fever." },
    { speaker: "doctor", text: "Take paracetamol 500 mg twice a day for 5 days." },
  ];
  const res = await structure(transcript, { mockAi: false, timeoutMs: 25, fetchImpl: hangingFetch });
  assert.equal(res.source, "rules_timeout_fallback");
  assert.equal(res.timed_out, true);
  assert.equal(res.sheet.medications[0].name, "paracetamol");
  assert.deepEqual(res.sheet.symptoms, ["fever"]);
});

test("doctor patients endpoint includes understands_english flag from migration 009", async () => {
  const docId = db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run("doc@fl", bcrypt.hashSync("pw", 4), "doctor", "Dr FL").lastInsertRowid;
  db.prepare("INSERT INTO patients(doctor_id,mrn,name,language,understands_english) VALUES (?,?,?,?,?)").run(docId, "MRN-FL1", "Pat NoEng", "te", 0);
  db.prepare("INSERT INTO patients(doctor_id,mrn,name,language,understands_english) VALUES (?,?,?,?,?)").run(docId, "MRN-FL2", "Pat Eng", "hi", 1);

  const token = (await (await fetch(base + "/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "doc@fl", password: "pw" }) })).json()).token;
  const list = await (await fetch(base + "/doctor/patients", { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal(list.find((p) => p.mrn === "MRN-FL1").understands_english, false);
  assert.equal(list.find((p) => p.mrn === "MRN-FL2").understands_english, true);
});
