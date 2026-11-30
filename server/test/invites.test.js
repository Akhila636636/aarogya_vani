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

test("staff creation, forced password change, invite expiry/reuse/wrong code, and patient cannot create doctor", async () => {
  const mk = (e, r, n) => db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?)").run(e, bcrypt.hashSync("pw", 4), r, n).lastInsertRowid;
  const docId = mk("doc@inv", "doctor", "Dr Inv");
  mk("rec@inv", "reception", "Rec Inv");
  mk("adm@inv", "admin", "Adm Inv");
  const patU = mk("pat@inv", "patient", "Pat Inv");
  const pid = db.prepare("INSERT INTO patients(user_id,doctor_id,mrn,name,language) VALUES (?,?,?,?,?)").run(patU, docId, "MRN-INV1", "Pat Inv", "en").lastInsertRowid;
  const pid2 = db.prepare("INSERT INTO patients(doctor_id,mrn,name,language) VALUES (?,?,?,?)").run(docId, "MRN-INV2", "Pat Inv2", "te").lastInsertRowid;

  const d = (await call("POST", "/login", null, { email: "doc@inv", password: "pw" })).body.token;
  const r = (await call("POST", "/login", null, { email: "rec@inv", password: "pw" })).body.token;
  const a = (await call("POST", "/login", null, { email: "adm@inv", password: "pw" })).body.token;
  const p = (await call("POST", "/login", null, { email: "pat@inv", password: "pw" })).body.token;

  // Patient, doctor, reception cannot create a doctor or admin
  for (const tok of [p, d, r]) {
    assert.equal((await call("POST", "/admin/users", tok, { name: "Hacker", email: "h@x", role: "doctor" })).status, 403);
    assert.equal((await call("POST", "/admin/users", tok, { name: "Hacker", email: "h2@x", role: "admin" })).status, 403);
  }

  // Admin creates a new doctor with temp password and must_change_password = 1
  const created = await call("POST", "/admin/users", a, { name: "Dr New", email: "drnew@inv", role: "doctor" });
  assert.equal(created.status, 200);
  assert.ok(created.body.temp_password.length >= 10);

  const firstLogin = await call("POST", "/login", null, { email: "drnew@inv", password: created.body.temp_password });
  assert.equal(firstLogin.status, 200);
  assert.equal(firstLogin.body.user.must_change_password, true);

  // Forced password change rejects short password, succeeds with >= 10 chars
  assert.equal((await call("POST", "/auth/change-password", firstLogin.body.token, { current_password: created.body.temp_password, new_password: "short" })).status, 400);
  const changed = await call("POST", "/auth/change-password", firstLogin.body.token, { current_password: created.body.temp_password, new_password: "new-strong-password-123" });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.user.must_change_password, false);

  const secondLogin = await call("POST", "/login", null, { email: "drnew@inv", password: "new-strong-password-123" });
  assert.equal(secondLogin.body.user.must_change_password, false);

  // Reception generates 8-char invite code (stored hashed)
  const invRes = await call("POST", "/reception/invites", r, { patient_id: pid2, role: "patient" });
  assert.equal(invRes.status, 200);
  assert.equal(invRes.body.code.length, 8);
  const storedRow = db.prepare("SELECT * FROM invites ORDER BY id DESC LIMIT 1").get();
  assert.notEqual(storedRow.code_hash, invRes.body.code);

  // Wrong code -> generic error
  const wrong = await call("POST", "/invites/accept", null, { code: "WRONGCOD", email: "newpat@inv", password: "valid-password-123" });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error, "Invite code is invalid or expired.");

  // Accept valid code -> links patient and signs in
  const accepted = await call("POST", "/invites/accept", null, { code: invRes.body.code, email: "newpat@inv", password: "valid-password-123" });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.user.role, "patient");
  assert.ok(accepted.body.token);

  // Reuse same code -> generic error
  const reused = await call("POST", "/invites/accept", null, { code: invRes.body.code, email: "other@inv", password: "valid-password-123" });
  assert.equal(reused.status, 400);
  assert.equal(reused.body.error, "Invite code is invalid or expired.");

  // Expired code -> generic error
  const expInv = await call("POST", "/reception/invites", r, { patient_id: pid, role: "caregiver" });
  db.prepare("UPDATE invites SET expires_at = ? WHERE id = (SELECT MAX(id) FROM invites)").run(new Date(Date.now() - 60_000).toISOString());
  const expired = await call("POST", "/invites/accept", null, { code: expInv.body.code, email: "cg@inv", password: "valid-password-123" });
  assert.equal(expired.status, 400);
  assert.equal(expired.body.error, "Invite code is invalid or expired.");

  // Caregiver invite links to patient
  const cgInv = await call("POST", "/reception/invites", r, { patient_id: pid, role: "caregiver" });
  const cgAcc = await call("POST", "/invites/accept", null, { code: cgInv.body.code, email: "cg@inv", password: "valid-password-123", name: "Caregiver One" });
  assert.equal(cgAcc.status, 200);
  assert.equal(cgAcc.body.user.role, "caregiver");
  const cgIns = await call("GET", "/patient/instructions", cgAcc.body.token);
  assert.equal(cgIns.status, 200);
  assert.equal(cgIns.body.patient.name, "Pat Inv");

  // Audit log captured all steps
  const auditRows = (await call("GET", "/admin/audit", a)).body;
  for (const act of ["create_staff_user", "change_password", "create_invite", "invite_accepted", "invite_accept_failed"]) {
    assert.ok(auditRows.some((x) => x.action === act), `missing audit action ${act}`);
  }
});
