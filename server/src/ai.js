import { GROQ_KEY, MOCK_AI, STT_MODEL, LLM_MODEL } from "./config.js";
import { FORMULARY, ruleExtract, verifyExtraction } from "./clinical.js";

const BASE = "https://api.groq.com/openai/v1";
const HALLUCINATIONS = /^(thank you\.?|thanks for watching\.?|you|bye\.?|\.+)$/i;
export const PROVIDER_TIMEOUT_MS = 15000;
export const aiMode = () => (MOCK_AI ? "offline" : "groq");

export async function fetchWithTimeout(url, opts = {}, timeoutMs = PROVIDER_TIMEOUT_MS, fetchImpl = fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("Provider timeout")), timeoutMs);
  try {
    return await fetchImpl(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Speech to text. Audio lives only in memory for this request and is never written to disk.
// Returns { text, confidence, language } or { unavailable: true } when no key and no browser-text provided.
// When the client sends browser_text (from Web Speech API), we skip Groq and use that directly.
export async function transcribe(buffer, mime, language, browserText) {
  // If browser sent us pre-transcribed text (offline mode), use it with unknown confidence
  if (browserText && typeof browserText === "string" && browserText.trim()) {
    const text = browserText.trim().slice(0, 2000);
    return { text, confidence: null, confidence_unknown: true, language: language || "en", source: "browser" };
  }
  if (MOCK_AI) return { text: "", confidence: 0, language: language || "en", unavailable: true };
  const fd = new FormData();
  fd.append("file", new Blob([buffer], { type: mime || "audio/webm" }), "chunk.webm");
  fd.append("model", STT_MODEL);
  fd.append("response_format", "verbose_json");
  fd.append("temperature", "0");
  if (["en", "te", "hi", "ur"].includes(language)) fd.append("language", language);
  fd.append("prompt", `Doctor-patient consultation in India. Drug names: ${FORMULARY.join(", ")}.`);
  try {
    const r = await fetchWithTimeout(`${BASE}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${GROQ_KEY}` }, body: fd });
    if (!r.ok) throw new Error(`Speech service error (${r.status})`);
    const j = await r.json();
    const segs = (j.segments || []).filter((s) => (s.no_speech_prob ?? 0) < 0.6 && !HALLUCINATIONS.test(s.text.trim()));
    const text = segs.map((s) => s.text.trim()).join(" ").trim();
    const confidence = segs.length ? +(segs.reduce((a, s) => a + Math.exp(s.avg_logprob ?? -1), 0) / segs.length).toFixed(2) : 0;
    return { text, confidence, language: j.language || language || "en", source: "groq" };
  } catch (e) {
    const timedOut = e?.name === "AbortError" || /timeout/i.test(e?.message || "");
    if (timedOut) return { text: "", confidence: null, language: language || "en", unavailable: true, timed_out: true };
    throw e;
  }
}

const SYSTEM = `You turn a doctor-patient consultation transcript (English, Telugu, Hindi, Urdu or romanized mixes) into a clinical sheet.
Rules: use ONLY what was explicitly said. Never infer or add a diagnosis, drug, dose, frequency or duration. If something was not said use null or []. Translate values to English, but keep source_sentence as an EXACT verbatim substring from the transcript. preliminary_diagnosis is the doctor's own words only.
Every filled field MUST be an object {"value": ..., "source_sentence": string} (or null if not said).
Return JSON: {"symptoms":[{"value":string,"source_sentence":string}],"suggestions":[{"value":string,"source_sentence":string}],"preliminary_diagnosis":{"value":string,"source_sentence":string}|null,"medications":[{"name":{"value":string,"source_sentence":string},"dose":{"value":string,"source_sentence":string}|null,"frequency_per_day":{"value":1|2|3|4,"source_sentence":string}|null,"timing":{"value":"night","source_sentence":string}|null,"food":{"value":"before"|"after","source_sentence":string}|null,"duration_days":{"value":number,"source_sentence":string}|null}],"follow_up_days":{"value":number,"source_sentence":string}|null,"tests":[{"value":string,"source_sentence":string}]}`;

export async function structure(transcript, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const timeoutMs = opts.timeoutMs ?? PROVIDER_TIMEOUT_MS;
  const useMock = opts.mockAi ?? MOCK_AI;
  if (!useMock) {
    try {
      const body = transcript.map((s) => `${s.speaker}: ${s.text}`).join("\n");
      const r = await fetchWithTimeout(`${BASE}/chat/completions`, {
        method: "POST", headers: { Authorization: `Bearer ${GROQ_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: LLM_MODEL, temperature: 0, response_format: { type: "json_object" }, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: body }] }),
      }, timeoutMs, fetchImpl);
      if (!r.ok) throw new Error(`LLM ${r.status}`);
      const j = await r.json();
      return { sheet: verifyExtraction(JSON.parse(j.choices[0].message.content), transcript), source: "llm" };
    } catch (e) {
      const timedOut = e?.name === "AbortError" || /timeout/i.test(e?.message || "");
      console.warn("[ai] LLM extraction failed, using rule-based fallback:", e.message);
      return { sheet: verifyExtraction(ruleExtract(transcript), transcript), source: timedOut ? "rules_timeout_fallback" : "rules", timed_out: timedOut };
    }
  }
  return { sheet: verifyExtraction(ruleExtract(transcript), transcript), source: "rules" };
}

// Translates only free-text advice (never doses). Returns [] if unavailable.
export async function translateAdvice(suggestions, lang) {
  if (MOCK_AI || lang === "en" || !suggestions.length) return [];
  try {
    const r = await fetchWithTimeout(`${BASE}/chat/completions`, {
      method: "POST", headers: { Authorization: `Bearer ${GROQ_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: LLM_MODEL, temperature: 0, response_format: { type: "json_object" }, messages: [
        { role: "system", content: `Translate each doctor's advice into simple ${lang === "te" ? "Telugu" : lang === "hi" ? "Hindi" : "Urdu"} for a patient. Do not add medical content. Return {"lines":[string]}.` },
        { role: "user", content: JSON.stringify(suggestions) }] }),
    });
    if (!r.ok) return [];
    const j = JSON.parse((await r.json()).choices[0].message.content);
    return Array.isArray(j.lines) ? j.lines.filter((x) => typeof x === "string").slice(0, 6) : [];
  } catch { return []; }
}

// Translates a single transcript segment to English. Never drops a segment; falls back to original text.
export async function translateSegmentToEnglish(text, lang) {
  if (!text || typeof text !== "string") return "";
  if (MOCK_AI || lang === "en") return text;
  try {
    const r = await fetchWithTimeout(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${GROQ_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "Translate this single doctor-patient utterance into English. Preserve medicine names and numbers exactly. Return {\"en\": string}." },
          { role: "user", content: text },
        ],
      }),
    });
    if (!r.ok) return text;
    const j = JSON.parse((await r.json()).choices[0].message.content);
    return typeof j.en === "string" && j.en.trim() ? j.en.trim() : text;
  } catch {
    return text;
  }
}
