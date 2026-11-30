import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { JWT_SECRET } from "./config.js";
import { db, audit } from "./db.js";

export const sign = (u) => jwt.sign({ sub: u.id, role: u.role, name: u.name }, JWT_SECRET, { expiresIn: "8h" });

export const signConsent = ({ doctorId, patientId, language }) =>
  jwt.sign({ purpose: "consent", doctor_id: doctorId, patient_id: patientId, language }, JWT_SECRET, { expiresIn: "5m" });

export function verifyConsent(token, doctorId, patientId) {
  if (typeof token !== "string" || !token) return null;
  try {
    const p = jwt.verify(token, JWT_SECRET);
    if (p.purpose !== "consent" || p.doctor_id !== doctorId || p.patient_id !== patientId) return null;
    return p;
  } catch {
    return null;
  }
}

export const auth = (...roles) => (req, res, next) => {
  const h = req.headers.authorization || "";
  try {
    const p = jwt.verify(h.startsWith("Bearer ") ? h.slice(7) : "", JWT_SECRET);
    req.user = { id: p.sub, role: p.role, name: p.name };
  } catch {
    return res.status(401).json({ error: "Please sign in again." });
  }
  if (roles.length && !roles.includes(req.user.role)) return res.status(403).json({ error: "This account cannot do that." });
  next();
};

export function login(req, res) {
  const { email, password } = req.body || {};
  const u = typeof email === "string" && db.prepare("SELECT * FROM users WHERE email = ?").get(email.trim().toLowerCase());
  if (!u || typeof password !== "string" || !bcrypt.compareSync(password, u.pw_hash)) {
    audit(null, "login_failed");
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  audit(u, "login");
  res.json({ token: sign(u), user: { id: u.id, name: u.name, role: u.role, must_change_password: !!u.must_change_password } });
}

export function changePassword(req, res) {
  const { current_password, new_password } = req.body || {};
  if (typeof new_password !== "string" || new_password.length < 10) {
    return res.status(400).json({ error: "New password must be at least 10 characters." });
  }
  const u = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  if (!u || typeof current_password !== "string" || !bcrypt.compareSync(current_password, u.pw_hash)) {
    return res.status(401).json({ error: "Current password is incorrect." });
  }
  db.prepare("UPDATE users SET pw_hash = ?, must_change_password = 0 WHERE id = ?").run(bcrypt.hashSync(new_password, 10), u.id);
  audit(req.user, "change_password", "user", u.id);
  res.json({ ok: true, user: { id: u.id, name: u.name, role: u.role, must_change_password: false } });
}
