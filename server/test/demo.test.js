process.env.DB_PATH = ":memory:";
process.env.MOCK_AI = "true";
process.env.JWT_SECRET = "test-secret-not-a-real-secret";
process.env.DEMO_MODE = "true";
import test from "node:test";
import assert from "node:assert/strict";

const { createApp } = await import("../src/app.js");
const { db } = await import("../src/db.js");
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
test.after(() => server.close());

const post = async (path, body) => {
  const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

test("one-click demo login lists only demo accounts and signs in without a password", async () => {
  db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run("doctor@demo.local", "x", "doctor", "Dr Demo");
  db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run("real@hospital.in", "x", "admin", "Real Admin");

  const list = await (await fetch(base + "/demo-accounts")).json();
  assert.equal(list.enabled, true);
  assert.deepEqual(list.accounts.map((a) => a.email), ["doctor@demo.local"]);
  assert.equal(list.accounts[0].password, undefined);

  const ok = await post("/demo-login", { email: "doctor@demo.local" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.role, "doctor");
  assert.ok(ok.body.token);

  assert.equal((await post("/demo-login", { email: "real@hospital.in" })).status, 404);
  assert.equal((await post("/demo-login", { email: "nobody@demo.local" })).status, 404);
});
