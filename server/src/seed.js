// Creates demo accounts with RANDOM passwords (never stored in the repo). Credentials are printed and
// saved to ./credentials.local.txt, which is git-ignored.
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import fs from "node:fs";
import { db } from "./db.js";

const pw = () => crypto.randomBytes(6).toString("base64url");
const mk = (email, role, name) => {
  const password = pw();
  const id = db.prepare("INSERT INTO users(email,pw_hash,role,name) VALUES (?,?,?,?) ON CONFLICT(email) DO UPDATE SET pw_hash = excluded.pw_hash RETURNING id").get(email, bcrypt.hashSync(password, 10), role, name).id;
  return { id, email, password, role };
};
const out = [mk("doctor@demo.local", "doctor", "Dr. Meera Rao"), mk("reception@demo.local", "reception", "Reception Desk"), mk("admin@demo.local", "admin", "Hospital Admin")];
const doctor = out[0];
// DEMO DATA, needs clinician review: patient allergies for demo accounts (Telugu, Hindi, Urdu).
[["Lakshmi Devi", "te", "MRN-1001", ["penicillin"]], ["Ramesh Kumar", "hi", "MRN-1002", ["nsaid"]], ["Ayesha Khan", "ur", "MRN-1003", []]].forEach(([name, language, mrn, allergies], i) => {
  const u = mk(`patient${i + 1}@demo.local`, "patient", name); out.push(u);
  db.prepare("INSERT INTO patients(user_id,doctor_id,mrn,name,language,allergies) VALUES (?,?,?,?,?,?) ON CONFLICT(mrn) DO UPDATE SET user_id = excluded.user_id, doctor_id = excluded.doctor_id, language = excluded.language, allergies = excluded.allergies").run(u.id, doctor.id, mrn, name, language, JSON.stringify(allergies));
});
const text = out.map((u) => `${u.role.padEnd(8)} ${u.email.padEnd(22)} ${u.password}`).join("\n");
fs.writeFileSync("credentials.local.txt", text + "\n");
console.log("Demo accounts (also saved to credentials.local.txt, git-ignored):\n" + text);
