import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { JWT_SECRET } from "./config.js";
import { db, audit } from "./db.js";

export const sign = (u) => jwt.sign({ sub: u.id, role: u.role, name: u.name }, JWT_SECRET, { expiresIn: "8h" });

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
  res.json({ token: sign(u), user: { id: u.id, name: u.name, role: u.role } });
}
