import { useEffect, useRef, useState } from "react";
import { api, audioForm } from "./api.js";
import { Recorder, recordOnce, speak, micError, hasBrowserSpeech, detectSpeaker, BrowserSTTLoop } from "./voice.js";

const CONSENT = {
  en: "This consultation will be recorded to prepare your instructions. Say yes to agree.",
  te: "మీ సూచనలు తయారు చేయడానికి ఈ సంభాషణను రికార్డ్ చేస్తారు. అంగీకరిస్తే అవును అనండి.",
  hi: "आपके निर्देश बनाने के लिए यह बातचीत रिकॉर्ड की जाएगी। सहमत हों तो हाँ बोलें।",
};
const FREQ = ["", "once a day", "twice a day", "three times a day", "four times a day"];
const DEMO = [
  ["patient", "Naaku fever undi, since two days, and daggu kuda undi."],
  ["doctor", "Possible diagnosis: viral fever with cough. I am prescribing paracetamol 500 mg twice a day after food for 5 days, and cetirizine 10 mg once at night for 5 days. Drink plenty of water and take rest. Review in 5 days, with a fasting CBC test."],
];
const lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const csv = (s) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const complete = (m) => m.name && m.dose && m.frequency_per_day && m.duration_days;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BLANK = { name: "", dose: "", frequency_per_day: null, timing: null, food: null, duration_days: null };

export default function Doctor() {
  const [patients, setPatients] = useState([]), [pid, setPid] = useState(""), [cid, setCid] = useState(null), [consent, setConsent] = useState(null);
  const [tr, setTr] = useState([]), [rec, setRec] = useState(false), [lang, setLang] = useState("");
  // detectedSpeaker: live label shown while recording, updated each chunk
  const [detectedSpeaker, setDetectedSpeaker] = useState("doctor");
  const [level, setLevel] = useState(0), [msg, setMsg] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(null), [txt, setTxt] = useState({}), [ok, setOk] = useState([]), [done, setDone] = useState(false), [typed, setTyped] = useState("");
  // mode: "groq" | "browser" | "unknown" — set once we hear back from first transcription
  const [sttMode, setSttMode] = useState("unknown");

  const rc = useRef(null), bloop = useRef(null), cidRef = useRef(null), langRef = useRef(""), last = useRef(Date.now()), pending = useRef(0), asked = useRef(false);
  const lastSpeakerRef = useRef("doctor"); // tracks last confirmed segment's speaker for auto-detect continuity
  langRef.current = lang;

  const P = patients.find((p) => String(p.id) === pid);

  useEffect(() => { api("/doctor/patients").then((p) => { setPatients(p); if (p[0]) setPid(String(p[0].id)); }).catch((e) => setErr(e.message)); }, []);
  useEffect(() => {
    if (!rec) return;
    asked.current = false;
    const t = setInterval(() => {
      if (Date.now() - last.current > 10000 && !asked.current) { asked.current = true; setMsg("Shall I continue listening?"); speak("Shall I continue listening?", "en"); }
      if (Date.now() - last.current <= 10000) asked.current = false;
    }, 1000);
    return () => clearInterval(t);
  }, [rec]);
  useEffect(() => () => { rc.current?.stop(); bloop.current?.stop(); }, []);

  const run = async (fn) => { setErr(""); try { await fn(); } catch (e) { setErr(e.message); } };

  const begin = async (c) => {
    const j = await api("/consultations", { method: "POST", body: { patient_id: +pid, consent: c } });
    setCid(j.id); cidRef.current = j.id; setConsent(c); setTr([]);
    if (c === "declined") { setMsg("The patient declined. Nothing from the patient is recorded; dictate your notes only."); } else setMsg("");
  };

  // ── Consent flow: try browser STT if no Groq key ─────────────────────────
  const askConsent = () => run(async () => {
    setMsg("Asking the patient…"); await speak(CONSENT[P.language], P.language);
    setMsg("Listening for the patient's answer…");
    // Try blob-based recording first; fall back to browser Speech Recognition
    let blob = null;
    try { blob = await recordOnce(5000); } catch (e) { /* mic error */ }

    if (blob) {
      // Send audio to server (Groq or browser_text path)
      const j = await api("/consent/transcribe", { method: "POST", form: audioForm(blob, { language: P.language }) });
      if (j.unavailable) {
        // Groq not available — use browser speech recognition for consent answer
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) return setMsg("Voice recognition unavailable. Tap Patient agreed instead.");
        setMsg("Please say yes or no…");
        const r = new SR(); r.lang = "en-IN"; r.maxAlternatives = 1;
        r.onresult = async (e) => {
          const text = e.results[0][0].transcript;
          if (/\b(yes|yeah|haan|haa|avunu|ok|okay)\b|అవును|हाँ|हां|ठीक/i.test(text)) await begin("voice");
          else setMsg(`I heard "${text}". That is not a clear yes. Ask again or choose below.`);
        };
        r.onerror = () => setMsg("Could not hear you. Try again or choose below.");
        r.start();
        return;
      }
      if (j.yes) await begin("voice");
      else setMsg(`I heard "${j.text}". That is not a clear yes, so nothing is recorded. Ask again or choose an option below.`);
    } else {
      setMsg("I didn't hear an answer. Ask again, or choose an option below.");
    }
  });

  const stopRec = () => { rc.current?.stop(); bloop.current?.stop(); setRec(false); setLevel(0); };

  // Helper: post a text segment to server and update transcript state
  const postSegment = async (text, language) => {
    pending.current++;
    try {
      const form = new FormData();
      form.append("browser_text", text);
      form.append("speaker", "auto");
      form.append("language", language || langRef.current || "en");
      const j = await api(`/consultations/${cidRef.current}/transcribe`, { method: "POST", form });
      if (!j.unavailable && j.segment) {
        last.current = Date.now();
        const seg = j.segment;
        lastSpeakerRef.current = seg.speaker;
        setDetectedSpeaker(seg.speaker);
        setTr((t) => [...t, seg]);
        if (/end consultation/i.test(seg.text)) finish();
      }
      if (j.message && !j.unavailable) setMsg(j.message);
    } catch (e) { setErr(e.message); } finally { pending.current--; }
  };

  // ── Main recording loop ───────────────────────────────────────────────────
  // Strategy A (Groq key set): MediaRecorder blobs → server → Groq STT → auto speaker.
  // Strategy B (no key / unavailable): BrowserSTTLoop (Web Speech API) → server text endpoint.
  const startRec = () => run(async () => {
    last.current = Date.now();

    if (sttMode === "browser") {
      // ── Browser STT mode (no key) ──────────────────────────────────────
      const loop = (bloop.current = new BrowserSTTLoop(langRef.current || "en"));
      const started = loop.start(
        (text, lang) => { setMsg(""); postSegment(text, lang); },
        (active) => setLevel(active ? 0.6 : 0),
      );
      if (!started) { setErr("Your browser does not support speech recognition. Use the typed input."); return; }
      setRec(true);
      return;
    }

    // ── Groq mode (try first) ──────────────────────────────────────────
    const R = (rc.current = new Recorder());
    try {
      await R.start(async (blob, spoke) => {
        if (!spoke) return setMsg("I didn't hear anything. Please speak closer to the microphone.");
        last.current = Date.now(); setMsg(""); pending.current++;
        try {
          const j = await api(`/consultations/${cidRef.current}/transcribe`, {
            method: "POST",
            form: audioForm(blob, { speaker: "auto", language: langRef.current }),
          });
          if (j.unavailable) {
            // Switch to browser mode for the rest of this session
            R.stop();
            if (hasBrowserSpeech()) {
              setSttMode("browser");
              setMsg("No API key — switching to browser speech recognition. Restarting…");
              setTimeout(() => startRec(), 400);
            } else {
              setMsg("No speech-to-text available. Type your lines or use the demo transcript."); stopRec();
            }
          } else if (j.segment) {
            if (sttMode !== "groq") setSttMode("groq");
            const seg = j.segment;
            lastSpeakerRef.current = seg.speaker;
            setDetectedSpeaker(seg.speaker);
            setTr((t) => [...t, seg]);
            if (/end consultation/i.test(seg.text)) finish();
          }
          if (j.message && !j.unavailable) setMsg(j.message);
        } catch (e) { setErr(e.message); } finally { pending.current--; }
      }, (l) => setLevel(l));
    } catch (e) { throw new Error(micError(e)); }
    setRec(true);
  });

  const addLine = async (speaker, text) => { const j = await api(`/consultations/${cidRef.current}/segments`, { method: "POST", body: { speaker, text } }); setTr(j.transcript); };
  const demo = () => run(async () => { for (const [s, t] of DEMO) if (!(consent === "declined" && s === "patient")) await addLine(s, t); });

  const finish = () => run(async () => {
    stopRec(); setBusy(true);
    try {
      await sleep(600); while (pending.current > 0) await sleep(200);
      const j = await api(`/consultations/${cidRef.current}/structure`, { method: "POST" });
      setSheet(j.sheet); setOk(j.sheet.medications.map(() => false));
      setTxt({ symptoms: j.sheet.symptoms.join(", "), suggestions: j.sheet.suggestions.join("\n"), tests: j.sheet.tests.join("\n") });
      setMsg(j.source === "llm" ? "" : "Drafted with the built-in rules (no AI key configured). Check every field.");
    } finally { setBusy(false); }
  });

  const payload = () => ({ symptoms: csv(txt.symptoms), suggestions: lines(txt.suggestions), tests: lines(txt.tests), possible_diagnosis: sheet.possible_diagnosis, follow_up_days: sheet.follow_up_days || null, medications: sheet.medications });
  const setMed = (i, k, v) => { setSheet((s) => ({ ...s, medications: s.medications.map((m, j) => (j === i ? { ...m, [k]: v } : m)) })); setOk((o) => o.map((x, j) => (j === i ? false : x))); };
  const recheck = () => run(async () => { const j = await api(`/consultations/${cid}/sheet`, { method: "PUT", body: { sheet: payload() } }); setSheet(j.sheet); setOk(j.sheet.medications.map(() => false)); });
  const approve = () => run(async () => { await api(`/consultations/${cid}/approve`, { method: "POST", body: { sheet: payload(), confirmed: ok } }); stopRec(); setDone(true); });
  const reset = () => { setCid(null); setConsent(null); setSheet(null); setTr([]); setDone(false); setMsg(""); setOk([]); setSttMode("unknown"); };

  if (done) return <div className="card"><h2>Released to {P?.name}</h2><p className="good">The patient can now hear these instructions in their language.</p><p className="m">No audio was stored. Only the approved text is kept, and this access is logged.</p><button className="p" onClick={reset}>Start another consultation</button></div>;

  return (
    <>
      {err && <div className="err" role="alert">{err}</div>}
      {!cid && (
        <div className="card"><h2>Patient and consent</h2>
          <label htmlFor="pt">Patient</label>
          <select id="pt" value={pid} onChange={(e) => setPid(e.target.value)}>{patients.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.mrn} · {p.language.toUpperCase()}</option>)}</select>
          {!patients.length && <p className="m">No patients are assigned to you yet.</p>}
          <p className="row"><button className="p" disabled={!P} onClick={askConsent}>🔊 Ask consent aloud</button><button disabled={!P} onClick={() => run(() => begin("manual"))}>Patient agreed</button><button disabled={!P} onClick={() => run(() => begin("declined"))}>Patient declined</button></p>
          {msg && <div className="note" aria-live="polite">{msg}</div>}
          <p className="m small">The question is spoken in the patient's language. Recording starts only after they agree.</p>
        </div>
      )}
      {cid && !sheet && (
        <div className="card"><h2>Consultation</h2>
          <div className="row">
            <button className={"mic" + (rec ? " rec" : "")} style={{ "--lv": level }} onClick={rec ? stopRec : startRec} aria-label={rec ? "Stop recording" : "Start recording"} disabled={busy}>{rec ? "■" : "🎙"}</button>
            {/* Auto-detected speaker badge — no manual toggle */}
            {rec && (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>Detected speaker</span>
                <span style={{ fontWeight: 700, color: detectedSpeaker === "doctor" ? "var(--accent)" : "#2a7" }}>
                  {detectedSpeaker === "doctor" ? "👨‍⚕️ Doctor" : "🧑 Patient"}
                </span>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>(auto-detected)</span>
              </div>
            )}
            <div><label htmlFor="ll" style={{ margin: 0 }}>Language spoken</label><select id="ll" value={lang} onChange={(e) => setLang(e.target.value)}><option value="">Auto (mixed)</option><option value="en">English</option><option value="te">Telugu</option><option value="hi">Hindi</option></select></div>
            {sttMode === "browser" && <span className="chip" style={{ background: "#f5a623" }}>Offline mode (browser STT)</span>}
            {sttMode === "groq" && <span className="chip" style={{ background: "#2a7" }}>AI transcription</span>}
          </div>
          {msg && <div className="note" aria-live="polite">{msg}</div>}
          <div className="tr" aria-live="polite">{tr.length === 0 ? <span className="m">Nothing said yet. Say "end consultation" when you finish.</span> : tr.map((s, i) => <div key={i}><b style={{ color: s.speaker === "doctor" ? "var(--accent)" : "#2a7" }}>{s.speaker === "doctor" ? "👨‍⚕️ Doctor" : "🧑 Patient"}</b> <span className="m small">[{s.language}]</span> <span className={s.low ? "low" : ""}>{s.text}</span>{s.low && <em className="small"> (unclear: please repeat)</em>}</div>)}</div>
          {/* Manual typed line: speaker auto-detected from text */}
          <div className="row" style={{ marginTop: 10 }}>
            <input style={{ flex: 1, minWidth: 180 }} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type a line (speaker auto-detected)" aria-label="Type a line" />
            <button disabled={!typed.trim()} onClick={() => run(async () => {
              const sp = detectSpeaker(typed, lastSpeakerRef.current);
              lastSpeakerRef.current = sp;
              await addLine(sp, typed); setTyped("");
            })}>Add line</button>
            <button onClick={demo}>Load demo (Telugu–English)</button>
            <button className="p" disabled={busy || !tr.length} onClick={finish}>{busy ? "Drafting…" : "Finish and draft sheet"}</button>
          </div>
          <p className="m small">The app listens continuously. It automatically decides who is speaking — doctor or patient — based on what was said. You can correct any line in the transcript below if needed.</p>
        </div>
      )}
      {sheet && (
        <div className="card"><h2>Consultation sheet</h2>{msg && <div className="note">{msg}</div>}
          <label htmlFor="s1">Patient symptoms (comma separated)</label><input id="s1" value={txt.symptoms} onChange={(e) => setTxt({ ...txt, symptoms: e.target.value })} />
          <label htmlFor="s2">Doctor suggestions (one per line)</label><textarea id="s2" rows={3} value={txt.suggestions} onChange={(e) => setTxt({ ...txt, suggestions: e.target.value })} />
          <label htmlFor="s3">Possible diagnosis (your words)</label><input id="s3" value={sheet.possible_diagnosis} onChange={(e) => setSheet({ ...sheet, possible_diagnosis: e.target.value })} />
          <label htmlFor="s4">Follow-up in (days)</label><input id="s4" type="number" min="1" style={{ width: 120 }} value={sheet.follow_up_days ?? ""} onChange={(e) => setSheet({ ...sheet, follow_up_days: e.target.value === "" ? null : +e.target.value })} />
          <label htmlFor="s5">Tests and what to bring (one per line)</label><textarea id="s5" rows={2} value={txt.tests} onChange={(e) => setTxt({ ...txt, tests: e.target.value })} />
          <h3 style={{ marginTop: 16 }}>Medicines and dosage</h3>
          {sheet.medications.length === 0 && <p className="m">No medicines were detected. Add them below.</p>}
          {sheet.medications.map((m, i) => (
            <div className="med" key={i}>
              <div className="row">
                <input aria-label="Medicine" placeholder="medicine" size={13} value={m.name} onChange={(e) => setMed(i, "name", e.target.value.toLowerCase())} />
                <input aria-label="Dose" placeholder="e.g. 500 mg" size={9} value={m.dose} onChange={(e) => setMed(i, "dose", e.target.value)} />
                <select aria-label="How often" value={m.frequency_per_day ?? ""} onChange={(e) => setMed(i, "frequency_per_day", e.target.value ? +e.target.value : null)}><option value="">how often?</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{FREQ[n]}</option>)}</select>
                <select aria-label="With food" value={m.food ?? ""} onChange={(e) => setMed(i, "food", e.target.value || null)}><option value="">any time</option><option value="after">after food</option><option value="before">before food</option></select>
                <select aria-label="Time of day" value={m.timing ?? ""} onChange={(e) => setMed(i, "timing", e.target.value || null)}><option value="">daytime</option><option value="night">at night</option></select>
                <input aria-label="Days" type="number" min="1" placeholder="days" value={m.duration_days ?? ""} onChange={(e) => setMed(i, "duration_days", e.target.value === "" ? null : +e.target.value)} />
                <button onClick={() => { setSheet((s) => ({ ...s, medications: s.medications.filter((_, j) => j !== i) })); setOk((o) => o.filter((_, j) => j !== i)); }} aria-label="Remove medicine">Remove</button>
              </div>
              <div>{(m.flags || []).map((f) => <span className="chip" key={f}>{f}</span>)}</div>
              <label className="inl"><input type="checkbox" disabled={!complete(m)} checked={!!ok[i]} onChange={(e) => setOk((o) => o.map((x, j) => (j === i ? e.target.checked : x)))} />
                Confirm: {m.dose || "?"}, {FREQ[m.frequency_per_day] || "?"}, for {m.duration_days || "?"} days</label>
            </div>
          ))}
          <p className="row"><button onClick={() => { setSheet((s) => ({ ...s, medications: [...s.medications, { ...BLANK }] })); setOk((o) => [...o, false]); }}>+ Add medicine</button><button onClick={recheck}>Re-check flags</button></p>
          <p className="row"><button className="p" disabled={!sheet.medications.length || !ok.length || !ok.every(Boolean)} onClick={approve}>Approve and release to patient</button><button onClick={() => { setSheet(null); }}>Back to transcript</button></p>
          <p className="m small">Approval needs every medicine confirmed. Medicine lines the patient hears are built from these confirmed fields, never written freely by AI.</p>
        </div>
      )}
    </>
  );
}
