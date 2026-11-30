import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { runMigrations } from "./migrations.js";

const file = process.env.DB_PATH || "./data/aarogya.db";
if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });

export const db = new DatabaseSync(file);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

// Wrapper for db.transaction (compatible with better-sqlite3 API)
db.transaction = (fn) => (...args) => {
  db.exec("BEGIN");
  try {
    const res = fn(...args);
    db.exec("COMMIT");
    return res;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
};

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pw_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('doctor','nurse','patient','admin')), name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS patients(
  id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), doctor_id INTEGER REFERENCES users(id),
  mrn TEXT UNIQUE NOT NULL, name TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en','te','hi')));
CREATE TABLE IF NOT EXISTS consultations(
  id INTEGER PRIMARY KEY, doctor_id INTEGER NOT NULL REFERENCES users(id), patient_id INTEGER NOT NULL REFERENCES patients(id),
  consent TEXT NOT NULL CHECK(consent IN ('voice','manual','declined')), consent_at TEXT,
  status TEXT NOT NULL DEFAULT 'recording' CHECK(status IN ('recording','draft','approved')),
  transcript TEXT NOT NULL DEFAULT '[]', sheet TEXT, localized TEXT, source TEXT,
  approved_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS dose_logs(
  id INTEGER PRIMARY KEY, consultation_id INTEGER NOT NULL REFERENCES consultations(id), med_idx INTEGER NOT NULL,
  day TEXT NOT NULL, time TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('taken','later','missed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(consultation_id, med_idx, day, time));
CREATE TABLE IF NOT EXISTS checkins(
  id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id), text TEXT NOT NULL,
  red_flag INTEGER NOT NULL DEFAULT 0, acked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS appointments(
  id INTEGER PRIMARY KEY, consultation_id INTEGER NOT NULL REFERENCES consultations(id), patient_id INTEGER NOT NULL REFERENCES patients(id),
  date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','confirmed')));
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY, actor_id INTEGER, role TEXT, action TEXT NOT NULL, entity TEXT, entity_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
`);

runMigrations(db);

export const audit = (u, action, entity = null, entityId = null) =>
  db.prepare("INSERT INTO audit(actor_id,role,action,entity,entity_id) VALUES (?,?,?,?,?)").run(u?.id ?? null, u?.role ?? null, action, entity, entityId);