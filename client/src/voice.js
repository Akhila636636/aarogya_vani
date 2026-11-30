export const LC = { en: "en-IN", te: "te-IN", hi: "hi-IN", ur: "ur-IN" };
export const LANGS = { te: "తెలుగు", hi: "हिन्दी", ur: "اردو", en: "English" };

export const hasVoice = (lang) => "speechSynthesis" in window && speechSynthesis.getVoices().some((v) => v.lang.toLowerCase().startsWith(lang));

const speakListeners = new Set();
const speakingStateListeners = new Set();
export const subscribeSpeak = (fn) => {
  speakListeners.add(fn);
  return () => speakListeners.delete(fn);
};
export const subscribeSpeaking = (fn) => {
  speakingStateListeners.add(fn);
  return () => speakingStateListeners.delete(fn);
};
const notifySpeaking = (on) => speakingStateListeners.forEach((fn) => fn(on));

const voiceFor = (lang) => {
  const vs = speechSynthesis.getVoices();
  const want = LC[lang] || "en-IN";
  return vs.find((v) => v.lang.replace("_", "-").toLowerCase() === want.toLowerCase())
    || vs.find((v) => v.lang.toLowerCase().startsWith(lang));
};

// Speaks `text` in `lang`. If the device has no voice for that language, the default voice would read
// only the Latin words in it (e.g. "paracetamol 500 mg"), so we read `fallbackEn` in English instead.
export function speak(text, lang, rate = 0.9, fallbackEn) {
  if (text) speakListeners.forEach((fn) => fn({ text, lang: lang || "en" }));
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve(false);
    speechSynthesis.cancel();
    const loaded = speechSynthesis.getVoices().length > 0;
    let voice = voiceFor(lang || "en");
    if (!voice && loaded && lang !== "en" && fallbackEn) { text = fallbackEn; lang = "en"; voice = voiceFor("en"); }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LC[lang] || "en-IN"; u.rate = rate;
    if (voice) u.voice = voice;
    u.onstart = () => notifySpeaking(true);
    u.onend = () => { notifySpeaking(false); resolve(true); };
    u.onerror = () => { notifySpeaking(false); resolve(false); };
    notifySpeaking(true);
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
    const finish = (text = "") => { if (!done) { done = true; resolve({ text: text.trim(), language: lang, confidence: null, confidence_unknown: true }); } };
    r.onresult = (e) => finish(Array.from(e.results).map((x) => x[0].transcript).join(" "));
    r.onerror = () => finish("");
    r.onend = () => finish("");
    const t = setTimeout(() => { try { r.stop(); } catch {} }, timeoutMs);
    r.onresult = (e) => { clearTimeout(t); finish(Array.from(e.results).map((x) => x[0].transcript).join(" ")); };
    r.start();
  });
}

export const hasBrowserSpeech = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);

// ── Hold-to-talk helpers (one clip per press-and-release) ─────────────────────
export async function startClipRecorder(onLevel, silence = 0.03) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true } });
  const ctx = new AudioContext();
  const an = ctx.createAnalyser(); an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Uint8Array(an.fftSize);
  let peak = 0;
  const meter = setInterval(() => {
    an.getByteTimeDomainData(buf);
    let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128) / 128);
    peak = Math.max(peak, m); onLevel?.(m);
  }, 100);
  const opts = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? { mimeType: "audio/webm;codecs=opus" } : undefined;
  const rec = new MediaRecorder(stream, opts);
  const parts = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  rec.start();
  return {
    stop: () => new Promise((resolve) => {
      clearInterval(meter);
      onLevel?.(0);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        ctx.close();
        resolve({ blob: new Blob(parts, { type: rec.mimeType || "audio/webm" }), spoke: peak >= silence });
      };
      if (rec.state !== "inactive") rec.stop();
      else { stream.getTracks().forEach((t) => t.stop()); ctx.close(); resolve({ blob: null, spoke: false }); }
    }),
  };
}

export function startBrowserSpeechHold(lang = "en") {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  const r = new SR();
  r.lang = LC[lang] || "en-IN";
  r.interimResults = false;
  r.continuous = true;
  r.maxAlternatives = 1;
  let captured = "";
  let settled = false;
  let resolveStop = null;
  const done = () => {
    if (settled) return;
    settled = true;
    resolveStop?.(captured.trim());
  };
  r.onresult = (e) => {
    captured = Array.from(e.results).map((x) => x[0].transcript).join(" ").trim();
  };
  r.onerror = () => done();
  r.onend = () => done();
  r.start();
  return {
    stop: () => new Promise((resolve) => {
      if (settled) return resolve(captured.trim());
      resolveStop = resolve;
      try { r.stop(); } catch { done(); }
      setTimeout(done, 800);
    }),
  };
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
