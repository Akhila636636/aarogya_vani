// Ordered, idempotent SQLite migrations.
// All formulary ranges, interaction pairs, and patient allergies below are
// DEMO DATA, needs clinician review before any clinical use.

const DEMO_FORMULARY = [
  // [generic_name, drug_class, strengths_mg, min_dose_mg, max_dose_mg, max_daily_mg, max_days, plain_description]
  // DEMO DATA, needs clinician review
  ["paracetamol", "analgesic_antipyretic", [500, 650], 250, 1000, 4000, 7, "white oblong tablet"],
  ["amoxicillin", "penicillin", [250, 500], 250, 1000, 3000, 14, "pink and cream capsule"],
  ["azithromycin", "macrolide", [250, 500], 250, 500, 500, 5, "white oval tablet"],
  ["metformin", "biguanide", [500, 850, 1000], 250, 1000, 2550, 90, "white round tablet"],
  ["amlodipine", "ccb", [2.5, 5, 10], 2.5, 10, 10, 90, "small white octagonal tablet"],
  ["pantoprazole", "ppi", [20, 40], 20, 40, 80, 60, "yellow enteric-coated tablet"],
  ["cetirizine", "antihistamine", [5, 10], 5, 10, 10, 30, "small white tablet"],
  ["ibuprofen", "nsaid", [200, 400, 600], 200, 800, 2400, 10, "orange film-coated tablet"],
  ["omeprazole", "ppi", [20, 40], 10, 40, 80, 60, "purple and pink capsule"],
  ["atorvastatin", "statin", [10, 20, 40, 80], 10, 80, 80, 90, "white oval film-coated tablet"],
  ["losartan", "arb", [25, 50, 100], 25, 100, 100, 90, "white tear-shaped tablet"],
  ["telmisartan", "arb", [20, 40, 80], 20, 80, 80, 90, "white oblong tablet"],
  ["glimepiride", "sulfonylurea", [1, 2, 4], 1, 8, 8, 90, "light green flat tablet"],
  ["levothyroxine", "thyroid_hormone", [0.025, 0.05, 0.075, 0.1], 0.0125, 0.3, 0.3, 90, "small round scored tablet"],
  ["montelukast", "leukotriene_antagonist", [4, 5, 10], 4, 10, 10, 90, "beige square tablet"],
  ["ranitidine", "h2_blocker", [150, 300], 150, 300, 600, 30, "light orange round tablet"],
  ["domperidone", "prokinetic", [10], 10, 20, 30, 14, "small white round tablet"],
  ["ondansetron", "antiemetic_5ht3", [4, 8], 4, 8, 24, 7, "white oval tablet"],
  ["diclofenac", "nsaid", [50, 75, 100], 25, 100, 150, 10, "brownish-orange round tablet"],
  ["aspirin", "antiplatelet_nsaid", [75, 150, 325], 75, 650, 4000, 90, "white round tablet"],
  ["clopidogrel", "antiplatelet", [75, 300], 75, 300, 300, 90, "pink round film-coated tablet"],
  ["doxycycline", "tetracycline", [100], 100, 200, 200, 21, "green and yellow capsule"],
  ["ciprofloxacin", "fluoroquinolone", [250, 500, 750], 250, 750, 1500, 14, "white oblong tablet"],
  ["ofloxacin", "fluoroquinolone", [200, 400], 200, 400, 800, 14, "pale yellow oval tablet"],
  ["salbutamol", "beta2_agonist", [2, 4], 2, 4, 16, 30, "pink round tablet or inhaler"],
  ["prednisolone", "corticosteroid", [5, 10, 20], 5, 60, 60, 21, "small white flat tablet"],
  ["calcium", "mineral_supplement", [500], 250, 1000, 2000, 90, "large white oval tablet"],
  ["iron", "mineral_supplement", [60, 100, 200], 30, 200, 300, 90, "reddish-brown coated tablet"],
  ["zinc", "mineral_supplement", [20, 50], 10, 50, 100, 30, "white dispersible tablet"],
  ["ors", "rehydration_salt", [20500], 1000, 30000, 100000, 14, "oral rehydration powder sachet"],
];

const DEMO_INTERACTIONS = [
  // [drug_a, drug_b, severity, note] — DEMO DATA, needs clinician review
  ["aspirin", "clopidogrel", "high", "Increased bleeding risk when combining antiplatelet drugs."],
  ["aspirin", "ibuprofen", "warn", "Ibuprofen may reduce aspirin effect and increase stomach bleeding risk."],
  ["ibuprofen", "diclofenac", "high", "Duplicate NSAID therapy increases stomach bleeding and kidney risk."],
  ["losartan", "telmisartan", "high", "Combining two ARBs increases low blood pressure, high potassium, and kidney risk."],
  ["ciprofloxacin", "metformin", "warn", "Ciprofloxacin can cause blood sugar highs or lows with metformin."],
  ["azithromycin", "ondansetron", "warn", "Both medicines can prolong the QT heart interval."],
  ["amlodipine", "atorvastatin", "warn", "Amlodipine may increase atorvastatin levels; monitor for muscle pain."],
  ["amoxicillin", "doxycycline", "warn", "Combining penicillin and tetracycline antibiotics may reduce effectiveness."],
  ["prednisolone", "ibuprofen", "warn", "Combining a steroid and NSAID increases stomach ulcer and bleeding risk."],
  ["iron", "ciprofloxacin", "warn", "Iron reduces ciprofloxacin absorption; separate doses by at least 2 hours."],
];

const hasColumn = (db, table, col) =>
  db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);

export const MIGRATIONS = [
  {
    version: 1,
    name: "001_init_schema_version",
    up: (_db) => {
      // Baseline marker for initial schema created in db.js.
    },
  },
  {
    version: 2,
    name: "002_patient_allergies",
    up: (db) => {
      if (!hasColumn(db, "patients", "allergies")) {
        db.exec("ALTER TABLE patients ADD COLUMN allergies TEXT NOT NULL DEFAULT '[]';");
      }
    },
  },
  {
    version: 3,
    name: "003_formulary_and_interactions",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS formulary(
          id INTEGER PRIMARY KEY,
          generic_name TEXT UNIQUE NOT NULL,
          drug_class TEXT NOT NULL,
          strengths TEXT NOT NULL DEFAULT '[]',
          min_dose_mg REAL,
          max_dose_mg REAL,
          max_daily_mg REAL,
          max_days INTEGER,
          plain_description TEXT
        );
        CREATE TABLE IF NOT EXISTS interactions(
          id INTEGER PRIMARY KEY,
          drug_a TEXT NOT NULL,
          drug_b TEXT NOT NULL,
          severity TEXT NOT NULL CHECK(severity IN ('warn','high')),
          note TEXT NOT NULL,
          UNIQUE(drug_a, drug_b)
        );
      `);
      const insForm = db.prepare(
        "INSERT OR IGNORE INTO formulary(generic_name,drug_class,strengths,min_dose_mg,max_dose_mg,max_daily_mg,max_days,plain_description) VALUES (?,?,?,?,?,?,?,?)"
      );
      for (const [name, cls, strengths, minMg, maxMg, dailyMg, maxDays, desc] of DEMO_FORMULARY) {
        insForm.run(name, cls, JSON.stringify(strengths), minMg, maxMg, dailyMg, maxDays, desc);
      }
      const insInt = db.prepare(
        "INSERT OR IGNORE INTO interactions(drug_a,drug_b,severity,note) VALUES (?,?,?,?)"
      );
      for (const [a, b, sev, note] of DEMO_INTERACTIONS) {
        insInt.run(a, b, sev, note);
      }
    },
  },
  {
    version: 4,
    name: "004_approval_metrics_and_teachback",
    up: (db) => {
      for (const [col, def] of [
        ["draft_sheet", "TEXT"],
        ["ended_at", "TEXT"],
        ["approved_unchanged", "INTEGER"],
        ["time_to_approve_s", "INTEGER"],
        ["edit_counts", "TEXT"],
      ]) {
        if (!hasColumn(db, "consultations", col)) {
          db.exec(`ALTER TABLE consultations ADD COLUMN ${col} ${def};`);
        }
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS teachback(
          id INTEGER PRIMARY KEY,
          consultation_id INTEGER NOT NULL REFERENCES consultations(id),
          medicine_correct INTEGER NOT NULL CHECK(medicine_correct IN (0,1)),
          timing_correct INTEGER NOT NULL CHECK(timing_correct IN (0,1)),
          days_correct INTEGER NOT NULL CHECK(days_correct IN (0,1)),
          recorded_by INTEGER REFERENCES users(id),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS audit_samples(
          id INTEGER PRIMARY KEY,
          consultation_id INTEGER NOT NULL REFERENCES consultations(id),
          reviewer_id INTEGER NOT NULL REFERENCES users(id),
          verdict TEXT NOT NULL CHECK(verdict IN ('correct','incorrect')),
          note TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    },
  },
  {
    version: 5,
    name: "005_consent_language",
    up: (db) => {
      if (!hasColumn(db, "consultations", "consent_language")) {
        db.exec("ALTER TABLE consultations ADD COLUMN consent_language TEXT;");
      }
    },
  },
  {
    version: 6,
    name: "006_rename_preliminary_diagnosis",
    up: (db) => {
      const renameKey = (raw) => {
        if (!raw) return raw;
        try {
          const obj = JSON.parse(raw);
          if (obj && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, "possible_diagnosis")) {
            if (!Object.prototype.hasOwnProperty.call(obj, "preliminary_diagnosis")) {
              obj.preliminary_diagnosis = obj.possible_diagnosis;
            }
            delete obj.possible_diagnosis;
            return JSON.stringify(obj);
          }
        } catch { /* ignore malformed JSON */ }
        return raw;
      };
      const rows = db.prepare("SELECT id, sheet, draft_sheet FROM consultations").all();
      const upd = db.prepare("UPDATE consultations SET sheet = ?, draft_sheet = ? WHERE id = ?");
      for (const r of rows) {
        const s = renameKey(r.sheet);
        const d = renameKey(r.draft_sheet);
        if (s !== r.sheet || d !== r.draft_sheet) upd.run(s, d, r.id);
      }
    },
  },
  {
    version: 7,
    name: "007_dose_schedule_and_alerts",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS dose_schedule(
          id INTEGER PRIMARY KEY,
          consultation_id INTEGER NOT NULL REFERENCES consultations(id),
          patient_id INTEGER NOT NULL REFERENCES patients(id),
          med_idx INTEGER NOT NULL,
          med_name TEXT NOT NULL,
          dose TEXT,
          day TEXT NOT NULL,
          due_time TEXT NOT NULL,
          due_at TEXT NOT NULL,
          alarms_sent INTEGER NOT NULL DEFAULT 0,
          next_alarm_at TEXT,
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','taken','later','missed')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(consultation_id, med_idx, day, due_time)
        );
        CREATE TABLE IF NOT EXISTS reception_alerts(
          id INTEGER PRIMARY KEY,
          patient_id INTEGER NOT NULL REFERENCES patients(id),
          consultation_id INTEGER REFERENCES consultations(id),
          kind TEXT NOT NULL,
          message TEXT NOT NULL,
          acked INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      if (!hasColumn(db, "checkins", "deduped")) {
        db.exec("ALTER TABLE checkins ADD COLUMN deduped INTEGER NOT NULL DEFAULT 0;");
      }
    },
  },
  {
    version: 8,
    name: "008_reception_role_alerts_and_urdu",
    up: (db) => {
      db.exec(`
        CREATE TABLE users_new(
          id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pw_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('doctor','reception','patient','admin')), name TEXT NOT NULL
        );
        INSERT INTO users_new(id,email,pw_hash,role,name)
          SELECT id,email,pw_hash,CASE WHEN role='nurse' THEN 'reception' ELSE role END,name FROM users;
        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;

        CREATE TABLE patients_new(
          id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), doctor_id INTEGER REFERENCES users(id),
          mrn TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
          language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en','te','hi','ur')),
          allergies TEXT NOT NULL DEFAULT '[]'
        );
        INSERT INTO patients_new(id,user_id,doctor_id,mrn,name,language,allergies)
          SELECT id,user_id,doctor_id,mrn,name,language,allergies FROM patients;
        DROP TABLE patients;
        ALTER TABLE patients_new RENAME TO patients;

        CREATE TABLE IF NOT EXISTS alerts(
          id INTEGER PRIMARY KEY,
          type TEXT NOT NULL CHECK(type IN ('red_flag','missed_dose')),
          patient_id INTEGER NOT NULL REFERENCES patients(id),
          consultation_id INTEGER REFERENCES consultations(id),
          reason TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'warn' CHECK(severity IN ('warn','high')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          called_at TEXT,
          note TEXT,
          called_by INTEGER REFERENCES users(id)
        );
      `);
    },
  },
  {
    version: 9,
    name: "009_understands_english",
    up: (db) => {
      if (!hasColumn(db, "patients", "understands_english")) {
        db.exec("ALTER TABLE patients ADD COLUMN understands_english INTEGER NOT NULL DEFAULT 0;");
      }
    },
  },
  {
    version: 10,
    name: "010_account_creation_and_invites",
    up: (db) => {
      const hasMcp = hasColumn(db, "users", "must_change_password");
      db.exec(`
        CREATE TABLE users_v10(
          id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pw_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('doctor','reception','patient','caregiver','admin')),
          name TEXT NOT NULL,
          must_change_password INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO users_v10(id,email,pw_hash,role,name,must_change_password)
          SELECT id,email,pw_hash,role,name,${hasMcp ? "must_change_password" : "0"} FROM users;
        DROP TABLE users;
        ALTER TABLE users_v10 RENAME TO users;

        CREATE TABLE IF NOT EXISTS invites(
          id INTEGER PRIMARY KEY,
          code_hash TEXT NOT NULL,
          patient_id INTEGER NOT NULL REFERENCES patients(id),
          role TEXT NOT NULL DEFAULT 'patient' CHECK(role IN ('patient','caregiver')),
          expires_at TEXT NOT NULL,
          used_at TEXT,
          created_by INTEGER REFERENCES users(id),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS caregiver_links(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id),
          patient_id INTEGER NOT NULL REFERENCES patients(id),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(user_id, patient_id)
        );
      `);
    },
  },
];

export function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version(
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  const applied = new Set(db.prepare("SELECT version FROM schema_version").all().map((r) => r.version));
  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    for (const m of MIGRATIONS) {
      if (applied.has(m.version)) continue;
      db.transaction(() => {
        m.up(db);
        db.prepare("INSERT OR IGNORE INTO schema_version(version,name) VALUES (?,?)").run(m.version, m.name);
      })();
    }
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}
