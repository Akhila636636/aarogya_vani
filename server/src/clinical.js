// Deterministic clinical helpers: formulary, rule-based extraction, safety checks, patient-language lines.
export const FORMULARY = "paracetamol amoxicillin azithromycin metformin amlodipine pantoprazole cetirizine ibuprofen omeprazole atorvastatin losartan telmisartan glimepiride levothyroxine montelukast ranitidine domperidone ondansetron diclofenac aspirin clopidogrel doxycycline ciprofloxacin ofloxacin salbutamol prednisolone calcium iron zinc ors".split(" ");
export const RED = /chest pain|breathless|short(ness)? of breath|bleeding|high fever|faint|unconscious|ఛాతి నొప్పి|ఊపిరి|రక్తస్రావం|सीने में दर्द|साँस|सांस|खून/i;
export const YES = /\b(yes|yeah|haan|haa|avunu|ok|okay)\b|అవును|हाँ|हां|ठीक/i;

const SYMPTOMS = {
  fever: /fever|jwaram|bukhar|జ్వరం|बुखार/, cough: /cough|daggu|khansi|దగ్గు|खांसी/, headache: /headache|thalanoppi|తలనొప్పి|सिरदर्द/,
  "chest pain": /chest pain|ఛాతి నొప్పి|सीने में दर्द/, vomiting: /vomit|ulti|వాంతి|उल्टी/, "body pains": /body pain/, "sore throat": /sore throat/, breathlessness: /breathless/,
};

export function ruleExtract(transcript) {
  const T = transcript.map((s) => s.text).join(". "), s = T.toLowerCase();
  const pos = FORMULARY.map((d) => [d, s.search(new RegExp(`\\b${d}\\b`))]).filter((x) => x[1] >= 0).sort((a, b) => a[1] - b[1]);
  const medications = pos.map(([name, p], i) => {
    const g = s.slice(p, i + 1 < pos.length ? pos[i + 1][1] : s.length).split(/[.?!]\s/)[0];
    const dose = (g.match(/(\d+(?:\.\d+)?)\s?(mg|ml|mcg|g)\b/) || [""])[0];
    const f = /four times|4 times/.test(g) ? 4 : /thrice|three times|3 times/.test(g) ? 3 : /twice|two times|2 times/.test(g) ? 2 : /once|one time|daily|at night|nightly/.test(g) ? 1 : null;
    return {
      name, dose: dose || null, frequency_per_day: f, timing: /night/.test(g) ? "night" : null,
      food: /after (food|meal)/.test(g) ? "after" : /before (food|meal)/.test(g) ? "before" : null,
      duration_days: +((g.match(/(\d+)\s*days?/) || [])[1]) || null,
    };
  });
  const dx = ((s.match(/possible diagnosis[:\s-]*(?:is)?\s*([^.]+)/) || [])[1] || "").trim();
  const fm = s.match(/review in (\d+)\s*(day|week)/);
  return {
    symptoms: Object.keys(SYMPTOMS).filter((k) => SYMPTOMS[k].test(s)),
    suggestions: T.split(/[.?!]\s+/).filter((x) => /drink|rest|avoid|diet|walk|salt/i.test(x) && !FORMULARY.some((d) => x.toLowerCase().includes(d))).map((x) => x.trim()),
    possible_diagnosis: dx || null, medications, follow_up_days: fm ? +fm[1] * (fm[2] === "week" ? 7 : 1) : null,
    tests: [/fasting/.test(s) && "Fasting blood test (no food for 8 hours)", /\bcbc\b/.test(s) && "CBC test"].filter(Boolean),
  };
}

const str = (v) => (typeof v === "string" ? v.trim().slice(0, 400) : "");
const num = (v, lo, hi) => (Number.isFinite(+v) && +v >= lo && +v <= hi && v !== null && v !== "" ? Math.round(+v) : null);
const list = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean).slice(0, 12) : []);

// Coerces any extractor output (LLM or rules) into the one sheet shape the app stores.
export function normalizeSheet(raw = {}) {
  return {
    symptoms: list(raw.symptoms), suggestions: list(raw.suggestions), possible_diagnosis: str(raw.possible_diagnosis),
    medications: (Array.isArray(raw.medications) ? raw.medications : []).slice(0, 12).map((m) => ({
      name: str(m?.name).toLowerCase(), dose: str(m?.dose), frequency_per_day: num(m?.frequency_per_day, 1, 4),
      timing: m?.timing === "night" ? "night" : null, food: ["before", "after"].includes(m?.food) ? m.food : null,
      duration_days: num(m?.duration_days, 1, 365), confirmed: false,
    })),
    follow_up_days: num(raw.follow_up_days, 1, 365), tests: list(raw.tests),
  };
}

// Flags never block silently: they tell the doctor exactly what to double-check.
export function flagSheet(sheet, transcript) {
  const said = transcript.map((s) => s.text).join(" ").toLowerCase();
  const digits = (x) => (x.match(/\d+(\.\d+)?/g) || []).join(",");
  sheet.medications.forEach((m) => {
    m.flags = [];
    if (!FORMULARY.includes(m.name)) m.flags.push("Not in this hospital's drug list");
    if (!m.dose) m.flags.push("Dose missing");
    else if (said && !said.includes(digits(m.dose).split(",")[0])) m.flags.push("Dose not found in what was said");
    if (!m.frequency_per_day) m.flags.push("How often is missing");
    if (!m.duration_days) m.flags.push("Number of days is missing");
  });
  return sheet;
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
};
const FD = { en: { after: "after food", before: "before food" }, te: { after: "భోజనం తర్వాత", before: "భోజనం ముందు" }, hi: { after: "खाने के बाद", before: "खाने से पहले" } };
const T = {
  en: { hi: (n) => `Hello ${n}. Here are your instructions from the doctor.`, med: (m, q, f) => `Take ${m.name} ${m.dose}, ${q} ${f}, for ${m.duration_days} days.`.replace(" ,", ","), fu: (d) => `Please come back for a review in ${d} days.` },
  te: { hi: (n) => `నమస్కారం ${n} గారు. డాక్టర్ గారి సూచనలు ఇవి.`, med: (m, q, f) => `${m.name} ${m.dose} ${q} ${f} ${m.duration_days} రోజులు వేసుకోండి.`, fu: (d) => `${d} రోజుల తర్వాత మళ్లీ రండి.` },
  hi: { hi: (n) => `नमस्ते ${n} जी। डॉक्टर के निर्देश ये हैं।`, med: (m, q, f) => `${m.name} ${m.dose} ${q} ${f} ${m.duration_days} दिन लें।`, fu: (d) => `${d} दिन बाद दोबारा आइए।` },
};
export const ADVICE = {
  en: { water: "Drink plenty of water.", rest: "Take rest." },
  te: { water: "ఎక్కువ నీళ్లు తాగండి.", rest: "విశ్రాంతి తీసుకోండి." },
  hi: { water: "खूब पानी पिएं।", rest: "आराम करें।" },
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
