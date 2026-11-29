import { GROQ_KEY, MOCK_AI, STT_MODEL, LLM_MODEL } from "./config.js";
import { FORMULARY, ruleExtract, normalizeSheet } from "./clinical.js";

const BASE = "https://api.groq.com/openai/v1";
const HALLUCINATIONS = /^(thank you\.?|thanks for watching\.?|you|bye\.?|\.+)$/i;
export const aiMode = () => (MOCK_AI ? "offline" : "groq");

// ── Speaker auto-detection (rule-based, runs on server too for typed segments) ──
const DOCTOR_CUES = /\b(prescrib|diagnos|advice|advise|medication|tablet|capsule|syrup|dose|mg\b|ml\b|twice|thrice|once a day|after food|before food|review in|follow.?up|refer|test|scan|x.?ray|blood|urine|report|injection|drip|iv\b|antibiotic|paracetamol|amoxicillin|metformin|cetirizine|ibuprofen|omeprazole|atorvastatin|prednisolone|salbutamol|possible diagnosis)\b/i;
const PATIENT_CUES = /\b(i have|i am|i feel|i had|mujhe|naaku|naku|since|pain|fever|cough|cold|headache|vomiting|loose|motion|breathless|tired|weak|swelling|itching|rash|burning|dizziness|diarrhea|constipat|nausea|loss of appetite|no sleep|sleepless)\b/i;
export function detectSpeaker(text, lastSpeaker = "doctor") {
  const doc = (text.match(DOCTOR_CUES) || []).length;
  const pat = (text.match(PATIENT_CUES) || []).length;
  if (doc === 0 && pat === 0) return lastSpeaker;
  return doc >= pat ? "doctor" : "patient";
}

// Speech to text. Audio lives only in memory for this request and is never written to disk.
// Returns { text, confidence, language } or { unavailable: true } when no key and no browser-text provided.
// When the client sends browser_text (from Web Speech API), we skip Groq and use that directly.
export async function transcribe(buffer, mime, language, browserText) {
  // If browser sent us pre-transcribed text (offline mode), use it
  if (browserText && typeof browserText === "string" && browserText.trim()) {
    const text = browserText.trim().slice(0, 2000);
    return { text, confidence: 0.6, language: language || "en", source: "browser" };
  }
  if (MOCK_AI) return { text: "", confidence: 0, language: language || "en", unavailable: true };
  const fd = new FormData();
  fd.append("file", new Blob([buffer], { type: mime || "audio/webm" }), "chunk.webm");
  fd.append("model", STT_MODEL);
  fd.append("response_format", "verbose_json");
  fd.append("temperature", "0");
  if (["en", "te", "hi"].includes(language)) fd.append("language", language);
  fd.append("prompt", `Doctor-patient consultation in India. Drug names: ${FORMULARY.join(", ")}.`);
  const r = await fetch(`${BASE}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${GROQ_KEY}` }, body: fd });
  if (!r.ok) throw new Error(`Speech service error (${r.status})`);
  const j = await r.json();
  const segs = (j.segments || []).filter((s) => (s.no_speech_prob ?? 0) < 0.6 && !HALLUCINATIONS.test(s.text.trim()));
  const text = segs.map((s) => s.text.trim()).join(" ").trim();
  const confidence = segs.length ? +(segs.reduce((a, s) => a + Math.exp(s.avg_logprob ?? -1), 0) / segs.length).toFixed(2) : 0;
  return { text, confidence, language: j.language || language || "en", source: "groq" };
}

const SYSTEM = `You turn a doctor-patient consultation transcript (English, Telugu, Hindi or romanized mixes) into a clinical sheet.
Rules: use ONLY what was explicitly said. Never infer or add a diagnosis, drug, dose, frequency or duration. If something was not said use null or []. Translate everything to English. possible_diagnosis is the doctor's own words only.
Return JSON: {"symptoms":[string],"suggestions":[string],"possible_diagnosis":string|null,"medications":[{"name":string,"dose":string|null,"frequency_per_day":1|2|3|4|null,"timing":"night"|null,"food":"before"|"after"|null,"duration_days":number|null}],"follow_up_days":number|null,"tests":[string]}`;

export async function structure(transcript) {
  if (!MOCK_AI) {
    try {
      const body = transcript.map((s) => `${s.speaker}: ${s.text}`).join("\n");
      const r = await fetch(`${BASE}/chat/completions`, {
        method: "POST", headers: { Authorization: `Bearer ${GROQ_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: LLM_MODEL, temperature: 0, response_format: { type: "json_object" }, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: body }] }),
      });
      if (!r.ok) throw new Error(`LLM ${r.status}`);
      const j = await r.json();
      return { sheet: normalizeSheet(JSON.parse(j.choices[0].message.content)), source: "llm" };
    } catch (e) {
      console.warn("[ai] LLM extraction failed, using rule-based fallback:", e.message);
    }
  }
  return { sheet: normalizeSheet(ruleExtract(transcript)), source: "rules" };
}

// Translates only free-text advice (never doses). Returns [] if unavailable.
export async function translateAdvice(suggestions, lang) {
  if (MOCK_AI || lang === "en" || !suggestions.length) return [];
  try {
    const r = await fetch(`${BASE}/chat/completions`, {
      method: "POST", headers: { Authorization: `Bearer ${GROQ_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: LLM_MODEL, temperature: 0, response_format: { type: "json_object" }, messages: [
        { role: "system", content: `Translate each doctor's advice into simple ${lang === "te" ? "Telugu" : "Hindi"} for a patient. Do not add medical content. Return {"lines":[string]}.` },
        { role: "user", content: JSON.stringify(suggestions) }] }),
    });
    if (!r.ok) return [];
    const j = JSON.parse((await r.json()).choices[0].message.content);
    return Array.isArray(j.lines) ? j.lines.filter((x) => typeof x === "string").slice(0, 6) : [];
  } catch { return []; }
}
