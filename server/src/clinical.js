// Deterministic clinical helpers: formulary, rule-based extraction, safety checks, patient-language lines.
import { checkMedication, doseAppearsInTranscript, drugSimilarity } from "./safety.js";

export const FORMULARY = "paracetamol amoxicillin azithromycin metformin amlodipine pantoprazole cetirizine ibuprofen omeprazole atorvastatin losartan telmisartan glimepiride levothyroxine montelukast ranitidine domperidone ondansetron diclofenac aspirin clopidogrel doxycycline ciprofloxacin ofloxacin salbutamol prednisolone calcium iron zinc ors".split(" ");
export const RED = /chest pain|breathless|short(ness)? of breath|bleeding|high fever|faint|unconscious|ఛాతి నొప్పి|ఊపిరి|రక్తస్రావం|सीने में दर्द|साँस|सांस|खून/i;

const RED_PHRASES = [
  "chest pain", "breathlessness", "breathless", "shortness of breath", "short of breath",
  "difficulty breathing", "cannot breathe", "cant breathe", "bleeding", "high fever",
  "fainting", "fainted", "faint", "unconscious",
  "ఛాతి నొప్పి", "chati noppi", "ఊపిరి", "oopiri", "రక్తస్రావం", "rakthasravam", "తలతిరుగుట",
  "सीने में दर्द", "seene mein dard", "sine mein dard", "साँस फूल", "सांस फूल", "saans phool",
  "साँस", "सांस", "खून", "khoon", "बेहोश", "behosh",
  "سینے میں درد", "سانس پھول", "سانس", "خون", "بے ہوش",
];
const RED_NEGATIONS = new Set([
  "no", "not", "never", "without", "none", "dont", "didnt", "isnt", "aint",
  "nahi", "nahin", "na", "mat", "नहीं", "नही", "ना", "نہیں", "نہ",
  "లేదు", "లేద", "కాదు", "వద్దు", "ledu", "kaadu", "kadu",
]);

export function detectRedFlag(text) {
  if (typeof text !== "string" || !text.trim()) return false;
  const clauses = text.toLowerCase().replace(/['’]/g, "").split(/[.!?;,]+|\b(?:but|and|kani|lekin|magar)\b|और|लेकिन|మరియు|కానీ/i);
  for (const rawClause of clauses) {
    const clause = rawClause.replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
    if (!clause) continue;
    for (const phrase of RED_PHRASES) {
      let idx = clause.indexOf(phrase);
      while (idx !== -1) {
        const before = clause.slice(0, idx).trim().split(/\s+/).filter(Boolean).slice(-4);
        const after = clause.slice(idx + phrase.length).trim().split(/\s+/).filter(Boolean).slice(0, 3);
        const negated = [...before, ...after].some((w) => RED_NEGATIONS.has(w));
        if (!negated) return true;
        idx = clause.indexOf(phrase, idx + phrase.length);
      }
    }
  }
  return false;
}

const CONSENT_YES = {
  en: ["yes"],
  te: ["avunu"],
  hi: ["ji haan", "haan", "ha"],
  ur: ["ji haan", "ji", "haan"],
};
const CONSENT_NO = new Set(["no", "not", "never", "dont", "cannot", "cant", "nope", "nah", "decline", "refuse", "kaadu", "nahi", "nahin"]);

function normalizeConsentText(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/అవును/g, " avunu ")
    .replace(/కాదు|వద్దు/g, " kaadu ")
    .replace(/जी\s*हाँ|जी\s*हां/g, " ji haan ")
    .replace(/हाँ|हां/g, " haan ")
    .replace(/नहीं|नही/g, " nahi ")
    .replace(/جی\s*ہاں/g, " ji haan ")
    .replace(/جی/g, " ji ")
    .replace(/ہاں/g, " haan ")
    .replace(/نہیں/g, " nahi ")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function evaluateConsent(text, lang = "en") {
  const norm = normalizeConsentText(text);
  if (!norm) return { yes: false, decision: "ambiguous" };
  const tokens = norm.split(" ");
  if (tokens.some((t) => CONSENT_NO.has(t))) return { yes: false, decision: "no" };
  const allowed = CONSENT_YES[lang] || CONSENT_YES.en;
  const matched = allowed.some((phrase) => {
    const pTokens = phrase.split(" ");
    if (pTokens.length === 1) return tokens.includes(pTokens[0]);
    return norm === phrase || norm.includes(` ${phrase} `) || norm.startsWith(`${phrase} `) || norm.endsWith(` ${phrase}`);
  });
  return matched ? { yes: true, decision: "yes" } : { yes: false, decision: "ambiguous" };
}

const SYMPTOMS = {
  fever: /fever|jwaram|bukhar|జ్వరం|बुखार/, cough: /cough|daggu|khansi|దగ్గు|खांसी/, headache: /headache|thalanoppi|తలనొప్పి|सिरदर्द/,
  "chest pain": /chest pain|ఛాతి నొప్పి|सीने में दर्द/, vomiting: /vomit|ulti|వాంతి|उल्टी/, "body pains": /body pain/, "sore throat": /sore throat/, breathlessness: /breathless/,
};

function splitSentences(transcript) {
  const out = [];
  for (const seg of transcript || []) {
    const raw = typeof seg?.text === "string" ? seg.text : "";
    for (const part of raw.split(/(?<=[.?!])\s+|\n+/)) {
      const s = part.trim();
      if (s) out.push(s);
    }
  }
  return out;
}

export function ruleExtract(transcript) {
  const sentences = splitSentences(transcript);
  const findSent = (re) => sentences.find((sent) => re.test(sent)) || sentences[0] || "";

  const symptoms = [];
  for (const [k, re] of Object.entries(SYMPTOMS)) {
    const sent = sentences.find((x) => re.test(x.toLowerCase()));
    if (sent) symptoms.push({ value: k, source_sentence: sent });
  }

  const suggestions = sentences
    .filter((x) => /drink|rest|avoid|diet|walk|salt/i.test(x) && !FORMULARY.some((d) => x.toLowerCase().includes(d)))
    .map((x) => ({ value: x, source_sentence: x }));

  const medications = [];
  for (const sent of sentences) {
    const low = sent.toLowerCase();
    const pos = FORMULARY.map((d) => [d, low.search(new RegExp(`\\b${d}\\b`))]).filter((x) => x[1] >= 0).sort((a, b) => a[1] - b[1]);
    pos.forEach(([name, p], i) => {
      const g = low.slice(p, i + 1 < pos.length ? pos[i + 1][1] : low.length);
      const rawSlice = sent.slice(p, i + 1 < pos.length ? pos[i + 1][1] : sent.length).trim() || sent;
      const dose = (g.match(/(\d+(?:\.\d+)?)\s?(mg|ml|mcg|g)\b/) || [""])[0];
      const f = /four times|4 times/.test(g) ? 4 : /thrice|three times|3 times/.test(g) ? 3 : /twice|two times|2 times/.test(g) ? 2 : /once|one time|daily|at night|nightly/.test(g) ? 1 : null;
      const timing = /night/.test(g) ? "night" : null;
      const food = /after (food|meal)/.test(g) ? "after" : /before (food|meal)/.test(g) ? "before" : null;
      const dur = +((g.match(/(\d+)\s*days?/) || [])[1]) || null;
      medications.push({
        name: { value: name, source_sentence: rawSlice },
        dose: dose ? { value: dose, source_sentence: rawSlice } : null,
        frequency_per_day: f ? { value: f, source_sentence: rawSlice } : null,
        timing: timing ? { value: timing, source_sentence: rawSlice } : null,
        food: food ? { value: food, source_sentence: rawSlice } : null,
        duration_days: dur ? { value: dur, source_sentence: rawSlice } : null,
      });
    });
  }

  const dxSent = sentences.find((x) => /(?:preliminary|possible) diagnosis[:\s-]/i.test(x));
  const dx = dxSent ? ((dxSent.match(/(?:preliminary|possible) diagnosis[:\s-]*(?:is)?\s*([^.]+)/i) || [])[1] || "").trim() : "";

  const fuSent = sentences.find((x) => /review in (\d+)\s*(day|week)/i.test(x));
  const fm = fuSent ? fuSent.toLowerCase().match(/review in (\d+)\s*(day|week)/) : null;

  const tests = [];
  if (sentences.some((x) => /fasting/i.test(x))) tests.push({ value: "Fasting blood test (no food for 8 hours)", source_sentence: findSent(/fasting/i) });
  if (sentences.some((x) => /\bcbc\b/i.test(x))) tests.push({ value: "CBC test", source_sentence: findSent(/\bcbc\b/i) });

  return {
    symptoms,
    suggestions,
    preliminary_diagnosis: dx ? { value: dx, source_sentence: dxSent } : null,
    medications,
    follow_up_days: fm ? { value: +fm[1] * (fm[2] === "week" ? 7 : 1), source_sentence: fuSent } : null,
    tests,
  };
}

const normWs = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().toLowerCase() : "");
const unwrap = (v) => (v && typeof v === "object" && "value" in v ? v.value : v);
const srcOf = (v) => (v && typeof v === "object" && typeof v.source_sentence === "string" ? v.source_sentence.trim() : "");

// Verifies every {value, source_sentence} against normalized transcript; nulls ungrounded fields.
export function verifyExtraction(raw = {}, transcript = []) {
  const corpus = (transcript || [])
    .flatMap((s) => [normWs(s?.text), normWs(s?.en_text)])
    .filter(Boolean)
    .join(" ");
  const grounded = (src) => {
    const n = normWs(src);
    return Boolean(n && corpus.includes(n));
  };
  const provenance_flags = [];
  const checkScalar = (field, label) => {
    if (field == null) return { value: null, source: null };
    if (typeof field !== "object" || !("value" in field)) {
      provenance_flags.push({ field: label, reason: "not found in transcript" });
      return { value: null, source: null };
    }
    if (field.value == null || field.value === "") return { value: null, source: null };
    if (!grounded(field.source_sentence)) {
      provenance_flags.push({ field: label, reason: "not found in transcript" });
      return { value: null, source: null };
    }
    return { value: field.value, source: srcOf(field) };
  };
  const checkList = (arr, label) => {
    const vals = [];
    const srcs = [];
    if (!Array.isArray(arr)) return { vals, srcs };
    arr.forEach((item, idx) => {
      const r = checkScalar(item, `${label}[${idx}]`);
      if (r.value != null && r.value !== "") {
        vals.push(r.value);
        srcs.push(r.source);
      }
    });
    return { vals, srcs };
  };

  const sym = checkList(raw.symptoms, "symptoms");
  const sug = checkList(raw.suggestions, "suggestions");
  const tst = checkList(raw.tests, "tests");
  const dx = checkScalar(raw.preliminary_diagnosis ?? raw.possible_diagnosis, "preliminary_diagnosis");
  const fu = checkScalar(raw.follow_up_days, "follow_up_days");

  const medications = (Array.isArray(raw.medications) ? raw.medications : []).slice(0, 12).map((m, i) => {
    const name = checkScalar(m?.name, `medications[${i}].name`);
    const dose = checkScalar(m?.dose, `medications[${i}].dose`);
    const freq = checkScalar(m?.frequency_per_day, `medications[${i}].frequency_per_day`);
    const timing = checkScalar(m?.timing, `medications[${i}].timing`);
    const food = checkScalar(m?.food, `medications[${i}].food`);
    const dur = checkScalar(m?.duration_days, `medications[${i}].duration_days`);
    const medUngrounded = [name, dose, freq, timing, food, dur].some((_, k) =>
      provenance_flags.some((pf) => pf.field.startsWith(`medications[${i}].`) && ["name", "dose", "frequency_per_day", "timing", "food", "duration_days"][k])
    );
    return {
      name: name.value,
      dose: dose.value,
      frequency_per_day: freq.value,
      timing: timing.value,
      food: food.value,
      duration_days: dur.value,
      source_sentences: {
        name: name.source,
        dose: dose.source,
        frequency_per_day: freq.source,
        timing: timing.source,
        food: food.source,
        duration_days: dur.source,
      },
      ungrounded: medUngrounded,
    };
  });

  return normalizeSheet({
    symptoms: sym.vals,
    suggestions: sug.vals,
    preliminary_diagnosis: dx.value,
    medications,
    follow_up_days: fu.value,
    tests: tst.vals,
    sources: {
      symptoms: sym.srcs,
      suggestions: sug.srcs,
      preliminary_diagnosis: dx.source,
      follow_up_days: fu.source,
      tests: tst.srcs,
    },
    provenance_flags,
  });
}

const str = (v) => (typeof v === "string" ? v.trim().slice(0, 400) : "");
const num = (v, lo, hi) => (Number.isFinite(+v) && +v >= lo && +v <= hi && v !== null && v !== "" ? Math.round(+v) : null);
const list = (v) => (Array.isArray(v) ? v.map((x) => str(unwrap(x))).filter(Boolean).slice(0, 12) : []);

// Coerces any extractor output (LLM or rules) into the one sheet shape the app stores.
export function normalizeSheet(raw = {}) {
  const dx = str(unwrap(raw.preliminary_diagnosis ?? raw.possible_diagnosis));
  return {
    symptoms: list(raw.symptoms),
    suggestions: list(raw.suggestions),
    preliminary_diagnosis: dx || null,
    medications: (Array.isArray(raw.medications) ? raw.medications : []).slice(0, 12).map((m) => ({
      name: str(unwrap(m?.name)).toLowerCase(),
      dose: str(unwrap(m?.dose)),
      frequency_per_day: num(unwrap(m?.frequency_per_day), 1, 4),
      timing: unwrap(m?.timing) === "night" ? "night" : null,
      food: ["before", "after"].includes(unwrap(m?.food)) ? unwrap(m?.food) : null,
      duration_days: num(unwrap(m?.duration_days), 1, 365),
      confirmed: false,
      confirm_method: null,
      confirmed_at: null,
      ...(m?.source_sentences ? { source_sentences: m.source_sentences } : {}),
      ...(m?.ungrounded ? { ungrounded: true } : {}),
    })),
    follow_up_days: num(unwrap(raw.follow_up_days), 1, 365),
    tests: list(raw.tests),
    ...(raw.sources ? { sources: raw.sources } : {}),
    ...(Array.isArray(raw.provenance_flags) && raw.provenance_flags.length ? { provenance_flags: raw.provenance_flags } : {}),
  };
}

// Flags never block silently and never edit fields: they tell the doctor exactly what to double-check.
export function flagSheet(sheet, transcript, { patient = null, formulary = [], interactions = [] } = {}) {
  const said = (transcript || []).map((s) => s.text).join(" ").toLowerCase();
  sheet.medications.forEach((m, i) => {
    const otherMeds = sheet.medications.filter((_, j) => j !== i);
    const flags = checkMedication({ ...m, med_index: i }, patient, formulary, otherMeds, interactions);
    if (m.dose && said && !doseAppearsInTranscript(m.dose, said)) {
      flags.push({
        rule: "dose_not_in_transcript",
        severity: "warn",
        reason: "Dose not found in what was said",
        med_index: i,
      });
    }
    if (m.ungrounded) {
      flags.push({
        rule: "not_found_in_transcript",
        severity: "warn",
        reason: "not found in transcript",
        med_index: i,
      });
    }
    if (m.name && formulary.length) {
      m.drug_similarity = drugSimilarity(m.name, formulary);
    }
    m.flags = flags;
  });
  return sheet;
}

const CONFIRM_FIELDS = ["name", "dose", "frequency_per_day", "timing", "food", "duration_days"];
export function preserveConfirmations(prevSheet, nextSheet) {
  const prevMeds = Array.isArray(prevSheet?.medications) ? prevSheet.medications : [];
  nextSheet.medications.forEach((m, i) => {
    const pm = prevMeds[i];
    const unchanged = pm && pm.confirmed === true && CONFIRM_FIELDS.every((k) => (pm[k] ?? null) === (m[k] ?? null));
    if (unchanged) {
      m.confirmed = true;
      m.confirm_method = pm.confirm_method || "touch";
      m.confirmed_at = pm.confirmed_at || null;
    } else {
      m.confirmed = false;
      m.confirm_method = null;
      m.confirmed_at = null;
    }
  });
  return nextSheet;
}

export const medComplete = (m) => m.name && m.dose && m.frequency_per_day && m.duration_days;

export function doseTimes(m) {
  const f = m.frequency_per_day;
  return f === 1 ? [m.timing === "night" ? "21:00" : "08:00"] : f === 2 ? ["08:00", "20:00"] : f === 3 ? ["08:00", "14:00", "20:00"] : ["06:00", "12:00", "18:00", "22:00"];
}

const FQ = {
  en: ["once a day", "twice a day", "three times a day", "four times a day"],
  te: ["రోజుకు ఒకసారి", "రోజుకు రెండుసార్లు", "రోజుకు మూడుసార్లు", "రోజుకు నాలుగుసార్లు"],
  hi: ["दिन में एक बार", "दिन में दो बार", "दिन में तीन बार", "दिन में चार बार"],
  ur: ["دن میں ایک بار", "دن میں دو بار", "دن میں تین بار", "دن میں چار بار"],
};
const FD = {
  en: { after: "after food", before: "before food" },
  te: { after: "భోజనం తర్వాత", before: "భోజనం ముందు" },
  hi: { after: "खाने के बाद", before: "खाने से पहले" },
  ur: { after: "کھانے کے بعد", before: "کھانے سے پہلے" },
};
const T = {
  en: { hi: (n) => `Hello ${n}. Here are your instructions from the doctor.`, med: (m, q, f) => `Take ${m.name} ${m.dose}, ${q} ${f}, for ${m.duration_days} days.`.replace(" ,", ","), fu: (d) => `Please come back for a review in ${d} days.` },
  te: { hi: (n) => `నమస్కారం ${n} గారు. డాక్టర్ గారి సూచనలు ఇవి.`, med: (m, q, f) => `${m.name} ${m.dose} ${q} ${f} ${m.duration_days} రోజులు వేసుకోండి.`, fu: (d) => `${d} రోజుల తర్వాత మళ్లీ రండి.` },
  hi: { hi: (n) => `नमस्ते ${n} जी। डॉक्टर के निर्देश ये हैं।`, med: (m, q, f) => `${m.name} ${m.dose} ${q} ${f} ${m.duration_days} दिन लें।`, fu: (d) => `${d} दिन बाद दोबारा आइए।` },
  ur: { hi: (n) => `السلام علیکم ${n}۔ ڈاکٹر کی ہدایات یہ ہیں۔`, med: (m, q, f) => `${m.name} ${m.dose} ${q} ${f} ${m.duration_days} دن لیں۔`, fu: (d) => `${d} دن بعد دوبارہ آئیں۔` },
};
export const ADVICE = {
  en: { water: "Drink plenty of water.", rest: "Take rest." },
  te: { water: "ఎక్కువ నీళ్లు తాగండి.", rest: "విశ్రాంతి తీసుకోండి." },
  hi: { water: "खूब पानी पिएं।", rest: "आराम करें।" },
  ur: { water: "خوب پانی پئیں۔", rest: "آرام کریں۔" },
};

// Medicine lines are always built from confirmed fields by template: an LLM never writes a dose.
export function buildLines(sheet, patientName, lang, extraAdvice = []) {
  const t = T[lang], first = patientName.split(" ")[0];
  const lines = [t.hi(first)];
  sheet.medications.forEach((m) => lines.push(t.med(m, FQ[lang][m.frequency_per_day - 1], m.food ? FD[lang][m.food] : "")));
  const adv = sheet.suggestions.join(" ").toLowerCase();
  if (/water|fluid/.test(adv)) lines.push(ADVICE[lang].water);
  if (/\brest\b/.test(adv)) lines.push(ADVICE[lang].rest);
  extraAdvice.forEach((a) => lines.push(a));
  if (sheet.follow_up_days) lines.push(t.fu(sheet.follow_up_days));
  return lines;
}

const MED_DIFF_FIELDS = ["name", "dose", "frequency_per_day", "duration_days", "food", "timing"];
const normVal = (v) => (typeof v === "string" ? v.trim() : v ?? null);
const normTests = (a) => (Array.isArray(a) ? a.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean) : []);

export function diffSheet(draft, final) {
  if (!draft || !final) {
    return { approved_unchanged: 0, edit_counts: { medications: 0, diagnosis: 0, follow_up: 0, tests: 0, total: 1 } };
  }
  const dMeds = Array.isArray(draft.medications) ? draft.medications : [];
  const fMeds = Array.isArray(final.medications) ? final.medications : [];
  let medEdits = 0;
  const maxMeds = Math.max(dMeds.length, fMeds.length);
  for (let i = 0; i < maxMeds; i++) {
    const dm = dMeds[i] || {};
    const fm = fMeds[i] || {};
    let rowDiffs = 0;
    for (const k of MED_DIFF_FIELDS) {
      if (normVal(dm[k]) !== normVal(fm[k])) rowDiffs++;
    }
    if (rowDiffs === 0 && (!dMeds[i] || !fMeds[i])) rowDiffs = 1;
    medEdits += rowDiffs;
  }

  const diagnosis = (normVal(draft.preliminary_diagnosis ?? draft.possible_diagnosis) || "") !== (normVal(final.preliminary_diagnosis ?? final.possible_diagnosis) || "") ? 1 : 0;
  const follow_up = (draft.follow_up_days ?? null) !== (final.follow_up_days ?? null) ? 1 : 0;

  const dTests = normTests(draft.tests);
  const fTests = normTests(final.tests);
  let tests = 0;
  const maxT = Math.max(dTests.length, fTests.length);
  for (let i = 0; i < maxT; i++) {
    if ((dTests[i] || "") !== (fTests[i] || "")) tests++;
  }

  const total = medEdits + diagnosis + follow_up + tests;
  return {
    approved_unchanged: total === 0 ? 1 : 0,
    edit_counts: { medications: medEdits, diagnosis, follow_up, tests, total },
  };
}

const CARRY_TMPL = {
  en: {
    intro: "Tomorrow is your hospital visit. Please bring:",
    base: ["Previous prescriptions", "Lab and scan reports", "This instruction sheet", "ID and insurance card"],
    fasting: "Fasting blood test, no food for eight hours",
  },
  te: {
    intro: "రేపు మీ ఆసుపత్రి సందర్శన ఉంది. దయచేసి ఇవి తీసుకురండి:",
    base: ["పాత ప్రిస్క్రిప్షన్లు", "ల్యాబ్ మరియు స్కాన్ రిపోర్టులు", "ఈ సూచనల పత్రం", "ఐడి మరియు బీమా కార్డు"],
    fasting: "ఫాస్టింగ్ రక్త పరీక్ష, ఎనిమిది గంటలు ఆహారం తీసుకోకండి",
  },
  hi: {
    intro: "कल आपका अस्पताल का दौरा है। कृपया ये साथ लाएँ:",
    base: ["पिछले प्रिस्क्रिप्शन", "लैब और स्कैन रिपोर्ट", "यह निर्देश पत्र", "पहचान पत्र और बीमा कार्ड"],
    fasting: "फास्टिंग ब्लड टेस्ट, आठ घंटे तक कुछ न खाएँ",
  },
  ur: {
    intro: "کل آپ کا ہسپتال کا دورہ ہے۔ براہ کرم یہ ساتھ لائیں:",
    base: ["پچھلے نسخے", "لیب اور اسکین رپورٹس", "یہ ہدایت نامہ", "شناختی کارڈ اور انشورنس کارڈ"],
    fasting: "فاسٹنگ بلڈ ٹیسٹ، آٹھ گھنٹے تک کچھ نہ کھائیں",
  },
};

export function buildCarryLines(tests = [], lang = "en") {
  const t = CARRY_TMPL[lang] || CARRY_TMPL.en;
  const mappedTests = (Array.isArray(tests) ? tests : []).map((x) =>
    /fasting/i.test(x) ? t.fasting : x
  );
  return { intro: t.intro, items: [...t.base, ...mappedTests] };
}
