export const LC = { en: "en-IN", te: "te-IN", hi: "hi-IN" };
export const LANGS = { te: "తెలుగు", hi: "हिन्दी", en: "English" };

export const hasVoice = (lang) => "speechSynthesis" in window && speechSynthesis.getVoices().some((v) => v.lang.toLowerCase().startsWith(lang));

export function speak(text, lang, rate = 0.9) {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve(false);
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LC[lang] || "en-IN"; u.rate = rate;
    u.onend = () => resolve(true); u.onerror = () => resolve(false);
    speechSynthesis.speak(u);
  });
}

// ── Browser-native fallback STT (no API key needed) ─────────────────────────
// Returns { text, language, confidence } or null if unavailable.
export function browserSpeechRecognize(lang = "en", timeoutMs = 9000) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null; // browser doesn't support it
  return new Promise((resolve) => {
    const r = new SR();
    r.lang = LC[lang] || "en-IN";
    r.interimResults = false;
    r.maxAlternatives = 1;
    let done = false;
    const finish = (text = "") => { if (!done) { done = true; resolve({ text: text.trim(), language: lang, confidence: text ? 0.6 : 0 }); } };
    r.onresult = (e) => finish(Array.from(e.results).map((x) => x[0].transcript).join(" "));
    r.onerror = () => finish("");
    r.onend = () => finish("");
    const t = setTimeout(() => { try { r.stop(); } catch {} }, timeoutMs);
    r.onresult = (e) => { clearTimeout(t); finish(Array.from(e.results).map((x) => x[0].transcript).join(" ")); };
    r.start();
  });
}

export const hasBrowserSpeech = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);

// ── BrowserSTTLoop: continuous SpeechRecognition, one utterance at a time ───
// Used as the no-key fallback. Calls onResult(text, language) for each detected utterance.
export class BrowserSTTLoop {
  constructor(lang = "en") { this.lang = lang; this.on = false; }
  start(onResult, onActive) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return false;
    this.on = true;
    const cycle = () => {
      if (!this.on) return;
      const r = new SR();
      r.lang = LC[this.lang] || "en-IN";
      r.interimResults = false;
      r.maxAlternatives = 1;
      this.current = r;
      onActive?.(true);
      r.onresult = (e) => {
        const text = Array.from(e.results).map((x) => x[0].transcript).join(" ").trim();
        if (text) onResult(text, this.lang);
      };
      r.onend = () => { onActive?.(false); if (this.on) setTimeout(cycle, 300); };
      r.onerror = () => { onActive?.(false); if (this.on) setTimeout(cycle, 1000); };
      try { r.start(); } catch {}
    };
    cycle();
    return true;
  }
  stop() { this.on = false; try { this.current?.stop(); } catch {} }
}
// Analyses the transcript text and returns "doctor" or "patient".
// Doctor cues: prescribing verbs, drug names, clinical phrases.
// Patient cues: symptom self-report words (first-person complaints).
const DOCTOR_CUES = /\b(prescrib|diagnos|advice|advise|medication|tablet|capsule|syrup|dose|mg\b|ml\b|twice|thrice|once a day|after food|before food|review in|follow.?up|refer|test|scan|x.?ray|blood|urine|report|injection|drip|iv\b|antibiotic|paracetamol|amoxicillin|metformin|cetirizine|ibuprofen|omeprazole|atorvastatin|prednisolone|salbutamol|possible diagnosis)\b/i;
const PATIENT_CUES = /\b(i have|i am|i feel|i had|mujhe|mujhe|naaku|naku|నాకు|నాకు|since|pain|fever|cough|cold|headache|vomiting|loose|motion|breathless|tired|weak|swelling|itching|rash|burning|dizziness|diarrhea|constipat|nausea|loss of appetite|no sleep|sleepless)\b/i;

export function detectSpeaker(text, lastSpeaker = "doctor") {
  const docScore = (text.match(DOCTOR_CUES) || []).length;
  const patScore = (text.match(PATIENT_CUES) || []).length;
  if (docScore === 0 && patScore === 0) return lastSpeaker; // ambiguous → keep last
  return docScore >= patScore ? "doctor" : "patient";
}

// ── Recorder ──────────────────────────────────────────────────────────────────
// Records the microphone in short, independently decodable chunks. Chunks that are only silence are never
// uploaded (speech models invent words on silence); noise suppression is requested from the browser.
export class Recorder {
  constructor(chunkMs = 9000, silence = 0.05) { this.chunkMs = chunkMs; this.silence = silence; }
  async start(onChunk, onLevel) {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true } });
    this.ctx = new AudioContext();
    const an = this.ctx.createAnalyser(); an.fftSize = 1024;
    this.ctx.createMediaStreamSource(this.stream).connect(an);
    const buf = new Uint8Array(an.fftSize); this.peak = 0;
    this.meter = setInterval(() => {
      an.getByteTimeDomainData(buf);
      let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128) / 128);
      this.peak = Math.max(this.peak, m); onLevel?.(m);
    }, 100);
    this.on = true; this.onChunk = onChunk; this.cycle();
  }
  cycle() {
    if (!this.on) return;
    const opts = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? { mimeType: "audio/webm;codecs=opus" } : undefined;
    const rec = (this.rec = new MediaRecorder(this.stream, opts)), parts = []; this.peak = 0;
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    rec.onstop = () => this.onChunk(new Blob(parts, { type: rec.mimeType || "audio/webm" }), rec.peak >= this.silence);
    rec.start();
    this.timer = setTimeout(() => { rec.peak = this.peak; rec.stop(); this.cycle(); }, this.chunkMs);
  }
  stop() {
    this.on = false; clearTimeout(this.timer); clearInterval(this.meter);
    if (this.rec && this.rec.state !== "inactive") { this.rec.peak = this.peak; this.rec.stop(); }
    setTimeout(() => { this.stream?.getTracks().forEach((t) => t.stop()); this.ctx?.close(); }, 300);
  }
}

// Records one short answer (consent or check-in) and resolves with the blob, or null if nothing was said.
export async function recordOnce(ms = 6000) {
  const r = new Recorder(ms);
  return new Promise(async (resolve, reject) => {
    let done = false;
    try { await r.start((blob, spoke) => { if (!done) { done = true; resolve(spoke ? blob : null); } }); } catch (e) { reject(e); return; }
    setTimeout(() => r.stop(), ms - 200);
  });
}

export const micError = (e) => (e?.name === "NotAllowedError" ? "Microphone is blocked. Allow microphone access in your browser, or use the typed options." : e?.name === "NotFoundError" ? "No microphone found. Use the typed options." : e?.message || "Microphone problem.");
