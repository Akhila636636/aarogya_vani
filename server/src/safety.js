// Pure deterministic medication safety checks. Never calls an LLM and never mutates inputs.

export const SEVERITY_RANK = { info: 0, warn: 1, high: 2 };

const DRUG_ALIASES = {
  acetaminophen: "paracetamol",
  paracetmol: "paracetamol",
  paracetemol: "paracetamol",
  amoxycillin: "amoxicillin",
  azithromicin: "azithromycin",
  albuterol: "salbutamol",
  ibuprophen: "ibuprofen",
  omeprazol: "omeprazole",
  pantoprazol: "pantoprazole",
  cetrizine: "cetirizine",
  citrizine: "cetirizine",
  metformine: "metformin",
  "diclofenac sodium": "diclofenac",
};

const ALLERGY_ALIASES = {
  penicillins: "penicillin",
  nsaids: "nsaid",
  macrolides: "macrolide",
  statins: "statin",
  fluoroquinolones: "fluoroquinolone",
  tetracyclines: "tetracycline",
  arbs: "arb",
  ppis: "ppi",
  corticosteroids: "corticosteroid",
  steroids: "corticosteroid",
  steroid: "corticosteroid",
  acetaminophen: "paracetamol",
  amoxycillin: "amoxicillin",
};

export function normalizeDrugName(name) {
  if (typeof name !== "string") return "";
  const clean = name.trim().toLowerCase().replace(/\s+/g, " ");
  return DRUG_ALIASES[clean] || clean;
}

export function normalizeAllergy(val) {
  if (typeof val !== "string") return "";
  const clean = val.trim().toLowerCase().replace(/\s+/g, " ");
  return ALLERGY_ALIASES[clean] || DRUG_ALIASES[clean] || clean;
}

export function parseDoseMg(dose) {
  if (typeof dose !== "string") return null;
  const m = dose.match(/(\d+(?:\.\d+)?)\s*(mg|g|mcg|ug|µg)\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2].toLowerCase();
  if (unit === "g") return n * 1000;
  if (unit === "mg") return n;
  return n / 1000;
}

export function doseAppearsInTranscript(dose, transcriptText) {
  if (!dose || !transcriptText) return true;
  const nums = String(dose).match(/\d+(?:\.\d+)?/g);
  if (!nums || !nums.length) return false;
  const esc = nums[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![\\d.])${esc}(?![\\d.])`);
  return re.test(transcriptText);
}

export const flagKey = (medIndex, rule) => `${medIndex}:${rule}`;
export const requiresAck = (flag) => (SEVERITY_RANK[flag?.severity] ?? 0) >= SEVERITY_RANK.warn;

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

export function drugSimilarity(name, formulary = []) {
  const norm = normalizeDrugName(name);
  const list = Array.isArray(formulary) ? formulary : (formulary?.drugs || []);
  if (!norm || !list.length) return { bestMatch: null, similarity: 0 };
  let bestMatch = null;
  let bestSim = -1;
  for (const f of list) {
    const target = normalizeDrugName(typeof f === "string" ? f : f.generic_name);
    if (!target) continue;
    if (target === norm) return { bestMatch: target, similarity: 1 };
    const maxLen = Math.max(norm.length, target.length);
    const sim = maxLen ? +(1 - levenshtein(norm, target) / maxLen).toFixed(3) : 0;
    if (sim > bestSim) {
      bestSim = sim;
      bestMatch = target;
    }
  }
  return { bestMatch, similarity: Math.max(0, bestSim) };
}

function parseAllergies(patient) {
  if (!patient) return [];
  const raw = Array.isArray(patient.allergies)
    ? patient.allergies
    : typeof patient.allergies === "string"
      ? (() => { try { return JSON.parse(patient.allergies); } catch { return []; } })()
      : [];
  return raw.map(normalizeAllergy).filter(Boolean);
}

function findFormularyEntry(drugName, formularyList) {
  const norm = normalizeDrugName(drugName);
  if (!norm) return null;
  return formularyList.find((f) => normalizeDrugName(f.generic_name) === norm) || null;
}

function allergyMatches(allergy, normName, entry) {
  if (allergy === normName) return true;
  if (!entry) return false;
  const cls = normalizeAllergy(entry.drug_class);
  if (allergy === cls) return true;
  // Aspirin is antiplatelet_nsaid; match nsaid allergy too.
  if (cls.includes("_") && cls.split("_").includes(allergy)) return true;
  return false;
}

/**
 * Pure safety check for a single medication against patient allergies, formulary ranges,
 * and other medications on the sheet.
 * @param {object} med
 * @param {object} patient
 * @param {Array|object} formulary - array of formulary rows, or { drugs, interactions }
 * @param {Array} otherMeds - other medications on the sheet
 * @param {Array} interactions - optional interaction rows when formulary is an array
 * @returns {Array<{rule: string, severity: string, reason: string, med_index: number}>}
 */
export function checkMedication(med, patient = {}, formulary = [], otherMeds = [], interactions = []) {
  const flags = [];
  const medIndex = Number.isInteger(med?.med_index) ? med.med_index : 0;
  const formularyList = Array.isArray(formulary) ? formulary : (formulary?.drugs || []);
  const interactionList = interactions.length ? interactions : (Array.isArray(formulary?.interactions) ? formulary.interactions : []);

  const normName = normalizeDrugName(med?.name);
  const entry = findFormularyEntry(med?.name, formularyList);

  const missing = [];
  if (!normName) missing.push("medicine name");
  if (!med?.dose || parseDoseMg(med.dose) === null) missing.push("dose");
  if (!med?.frequency_per_day) missing.push("frequency");
  if (!med?.duration_days) missing.push("duration");
  if (missing.length) {
    flags.push({
      rule: "missing_field",
      severity: "warn",
      reason: `Missing ${missing.join(", ")}`,
      med_index: medIndex,
    });
  }

  if (normName && !entry) {
    flags.push({
      rule: "unknown_drug",
      severity: "high",
      reason: `"${med.name}" is not in the hospital formulary`,
      med_index: medIndex,
    });
    if (formularyList.length) {
      const { bestMatch, similarity } = drugSimilarity(med.name, formularyList);
      if (similarity < 0.85) {
        flags.push({
          rule: "low_drug_similarity",
          severity: "warn",
          reason: `Drug name "${med.name}" has low similarity (${Math.round(similarity * 100)}%) to formulary${bestMatch ? ` (closest: ${bestMatch})` : ""}`,
          med_index: medIndex,
          best_match: bestMatch,
          similarity,
        });
      }
    }
  }

  const allergies = parseAllergies(patient);
  for (const allergy of allergies) {
    if (normName && allergyMatches(allergy, normName, entry)) {
      flags.push({
        rule: "allergy_conflict",
        severity: "high",
        reason: `Patient is allergic to ${allergy}${entry && entry.drug_class ? ` (conflicts with ${normName}, class: ${entry.drug_class})` : ""}`,
        med_index: medIndex,
      });
      break;
    }
  }

  const doseMg = parseDoseMg(med?.dose);
  if (entry && doseMg !== null) {
    if (entry.min_dose_mg != null && doseMg < entry.min_dose_mg) {
      flags.push({
        rule: "dose_out_of_range",
        severity: "warn",
        reason: `Single dose ${doseMg} mg is below demo range (${entry.min_dose_mg}–${entry.max_dose_mg} mg)`,
        med_index: medIndex,
      });
    } else if (entry.max_dose_mg != null && doseMg > entry.max_dose_mg) {
      flags.push({
        rule: "dose_out_of_range",
        severity: "warn",
        reason: `Single dose ${doseMg} mg exceeds demo max single dose (${entry.max_dose_mg} mg)`,
        med_index: medIndex,
      });
    }

    if (med?.frequency_per_day && entry.max_daily_mg != null) {
      const dailyMg = +(doseMg * med.frequency_per_day).toFixed(4);
      if (dailyMg > entry.max_daily_mg) {
        flags.push({
          rule: "daily_dose_exceeded",
          severity: "high",
          reason: `Total daily dose ${dailyMg} mg exceeds demo daily limit (${entry.max_daily_mg} mg/day)`,
          med_index: medIndex,
        });
      }
    }
  }

  if (entry && med?.duration_days != null && entry.max_days != null && med.duration_days > entry.max_days) {
    flags.push({
      rule: "duration_unusual",
      severity: "warn",
      reason: `Duration ${med.duration_days} days exceeds demo max (${entry.max_days} days)`,
      med_index: medIndex,
    });
  }

  if (normName && Array.isArray(otherMeds) && otherMeds.length && interactionList.length) {
    const seenPairs = new Set();
    for (const other of otherMeds) {
      const otherNorm = normalizeDrugName(other?.name);
      if (!otherNorm || otherNorm === normName) continue;
      for (const ix of interactionList) {
        const a = normalizeDrugName(ix.drug_a);
        const b = normalizeDrugName(ix.drug_b);
        const matches = (a === normName && b === otherNorm) || (b === normName && a === otherNorm);
        if (matches) {
          const pairKey = [normName, otherNorm].sort().join("+");
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);
          flags.push({
            rule: "interaction",
            severity: ix.severity === "high" ? "high" : "warn",
            reason: `Interaction with ${otherNorm}: ${ix.note}`,
            med_index: medIndex,
          });
        }
      }
    }
  }

  return flags;
}
