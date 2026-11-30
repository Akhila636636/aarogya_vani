import { useEffect, useRef, useState } from "react";
import { api, audioForm } from "./api.js";
import { recordOnce, speak, micError, hasBrowserSpeech, browserSpeechRecognize, startClipRecorder, startBrowserSpeechHold } from "./voice.js";
import { parseCommand } from "../../server/src/commands.js";
import { offlineQueue } from "./offlineQueue.js";
import { Badge, Banner, Button, Card, Chip, Skeleton, StepProgress, Waveform } from "./ui/index.jsx";
import { useMinLoading, withViewTransition } from "./ui/motion.js";

const SILENCE_PROMPT = {
  en: "Shall I continue listening?",
  te: "నేను వినడం కొనసాగించాలా?",
  hi: "क्या मैं सुनना जारी रखूँ?",
  ur: "کیا میں سننا جاری رکھوں؟",
};
const SUPPORTED_LANGS = new Set(["en", "te", "hi", "ur", "typed"]);

const CONSENT = {
  en: "This consultation will be recorded to prepare your instructions. Say yes to agree.",
  te: "మీ సూచనలు తయారు చేయడానికి ఈ సంభాషణను రికార్డ్ చేస్తారు. అంగీకరిస్తే అవును అనండి.",
  hi: "आपके निर्देश बनाने के लिए यह बातचीत रिकॉर्ड की जाएगी। सहमत हों तो हाँ बोलें।",
  ur: "آپ کی ہدایات تیار کرنے کے لیے یہ گفتگو ریکارڈ کی جائے گی۔ اگر آپ متفق ہیں تو جی ہاں کہیں۔",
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
// Flags the doctor must look at (missing fields are handled by the inline editor instead).
const visibleFlags = (m) => (m.flags || []).filter((f) => ["warn", "high"].includes(f.severity) && f.rule !== "missing_field");
const medLine = (m) => [m.dose, FREQ[m.frequency_per_day] + (m.timing === "night" ? ", at night" : ""), m.food && `${m.food} food`, `${m.duration_days} days`].filter(Boolean).join(" · ");

export default function Doctor() {
  const [patients, setPatients] = useState([]), [pid, setPid] = useState(""), [cid, setCid] = useState(null), [consent, setConsent] = useState(null);
  const [tr, setTr] = useState([]), [activeBar, setActiveBar] = useState(null), [lang, setLang] = useState("");
  const [level, setLevel] = useState(0), [msg, setMsg] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(null), [txt, setTxt] = useState({}), [acked, setAcked] = useState({}), [done, setDone] = useState(false), [typed, setTyped] = useState("");
  const [endedAt, setEndedAt] = useState(null), [elapsed, setElapsed] = useState(0);
  const [sttMode, setSttMode] = useState("unknown");
  const [showManualConsent, setShowManualConsent] = useState(false);
  const [highlightSrc, setHighlightSrc] = useState("");
  const [editing, setEditing] = useState(null); // null | "notes" | medicine index
  const [offlineCount, setOfflineCount] = useState(0);
  const [debugOffline, setDebugOffline] = useState(false);
  const [consentPhase, setConsentPhase] = useState("idle"); // "idle" | "speaking" | "listening"
  const [loadingPatients, setLoadingPatients] = useState(true);

  const holdRef = useRef(null), cidRef = useRef(null), langRef = useRef(""), pending = useRef(0), lastSpeechRef = useRef(Date.now()), consecutiveLowRef = useRef(0);
  langRef.current = lang;

  const P = patients.find((p) => String(p.id) === pid);

  useEffect(() => {
    api("/doctor/patients")
      .then((p) => { setPatients(p); if (p[0]) setPid(String(p[0].id)); })
      .catch((e) => setErr(e.message))
      .finally(() => setLoadingPatients(false));
  }, []);
  const showSkeleton = useMinLoading(loadingPatients, 200);

  const refreshOfflineCount = () => offlineQueue.list().then((items) => setOfflineCount(items.length)).catch(() => {});
  const flushOffline = async () => {
    try {
      const sent = await offlineQueue.flush(async (item) => {
        if (item.kind === "segment") {
          const j = await api(`/consultations/${item.cid}/segments`, { method: "POST", body: { speaker: item.speaker, text: item.text, language: item.language } });
          setTr(j.transcript);
        } else if (item.kind === "transcribe") {
          const f = new FormData();
          if (item.blob) f.append("audio", item.blob, "chunk.webm");
          if (item.browserText) f.append("browser_text", item.browserText);
          f.append("speaker", item.speaker);
          f.append("language", item.language || "en");
          const j = await api(`/consultations/${item.cid}/transcribe`, { method: "POST", form: f });
          if (j.segment) setTr((t) => [...t, j.segment]);
        }
      });
      await refreshOfflineCount();
      if (sent > 0) setMsg(`Reconnected: sent ${sent} offline item(s) in order.`);
    } catch {
      await refreshOfflineCount();
    }
  };

  useEffect(() => {
    refreshOfflineCount();
    window.addEventListener("online", flushOffline);
    return () => window.removeEventListener("online", flushOffline);
  }, []);

  useEffect(() => {
    if (!cid || sheet) return;
    const t = setInterval(() => {
      if (activeBar && Date.now() - lastSpeechRef.current > 10000) {
        lastSpeechRef.current = Date.now();
        const l = P?.language || "en";
        const prompt = SILENCE_PROMPT[l] || SILENCE_PROMPT.en;
        setMsg(prompt);
        speak(prompt, l, 0.9, SILENCE_PROMPT.en);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [cid, sheet, activeBar, P?.language]);
  useEffect(() => {
    if (!sheet || done || !endedAt) return;
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - endedAt) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [sheet, done, endedAt]);

  const run = async (fn) => { setErr(""); try { await fn(); } catch (e) { setErr(e.message); } };

  const begin = async (c, consentToken = null) => {
    const j = await api("/consultations", {
      method: "POST",
      body: { patient_id: +pid, consent: c, consent_token: consentToken, consent_language: P?.language || "en" },
    });
    withViewTransition(() => {
      setCid(j.id); cidRef.current = j.id; setConsent(c); setTr([]); setShowManualConsent(false);
      if (c === "declined") { setMsg("The patient declined. Nothing from the patient is recorded; dictate your notes only."); } else setMsg("");
    });
  };

  // Server-decided consent with 1 spoken re-ask on ambiguous, then Yes/No buttons.
  const evaluateSpokenConsent = async () => {
    let blob = null;
    try { blob = await recordOnce(5000); } catch { /* mic error */ }
    if (blob) {
      const j = await api("/consent/transcribe", {
        method: "POST",
        form: audioForm(blob, { patient_id: P.id, language: P.language }),
      });
      if (!j.unavailable) return j;
    }
    if (hasBrowserSpeech()) {
      const res = await browserSpeechRecognize(P.language, 6000);
      if (res?.text) {
        const form = new FormData();
        form.append("browser_text", res.text);
        form.append("patient_id", P.id);
        form.append("language", P.language);
        return api("/consent/transcribe", { method: "POST", form });
      }
    }
    return { decision: "ambiguous", text: "" };
  };

  const askConsent = () => run(async () => {
    setShowManualConsent(false);
    setConsentPhase("speaking");
    setMsg("Asking the patient…");
    await speak(CONSENT[P.language] || CONSENT.en, P.language, 0.9, CONSENT.en);
    setConsentPhase("listening");
    setMsg("Listening for the patient's answer…");
    let res = await evaluateSpokenConsent();
    if (res.yes && res.consent_token) {
      setConsentPhase("idle");
      await begin("voice", res.consent_token);
      return;
    }
    if (res.decision === "ambiguous") {
      setConsentPhase("speaking");
      setMsg("Answer unclear. Asking once more…");
      await speak(CONSENT[P.language] || CONSENT.en, P.language, 0.9, CONSENT.en);
      setConsentPhase("listening");
      setMsg("Listening for the patient's answer…");
      res = await evaluateSpokenConsent();
      if (res.yes && res.consent_token) {
        setConsentPhase("idle");
        await begin("voice", res.consent_token);
        return;
      }
    }
    setConsentPhase("idle");
    setShowManualConsent(true);
    setMsg(res.text ? `Heard "${res.text}" (not clear consent). Confirm below.` : "Could not confirm by voice. Tap Yes or No below.");
  });

  const switchToManual = (reason) => {
    holdRef.current = null;
    setActiveBar(null);
    setLevel(0);
    setManualLang(P?.language || "en");
    setSheet({ symptoms: [], suggestions: [], preliminary_diagnosis: null, follow_up_days: null, medications: [{ ...BLANK }], tests: [] });
    setTxt({ symptoms: "", suggestions: "", tests: "" });
    setAcked({});
    setMsg(reason);
  };

  const postAudioOrText = async (speaker, { blob, spoke, browserText }) => {
    pending.current++;
    try {
      if (blob && !spoke) { setMsg("Nothing heard. Hold and speak closer to the microphone."); return; }
      if (debugOffline || !navigator.onLine) {
        await offlineQueue.enqueue({ kind: "transcribe", cid: cidRef.current, speaker, language: langRef.current || "en", blob, browserText });
        await refreshOfflineCount();
        setMsg("Saved offline — will retry when reconnected.");
        return;
      }
      const form = blob
        ? audioForm(blob, { speaker, language: langRef.current })
        : (() => {
            const f = new FormData();
            f.append("browser_text", browserText);
            f.append("speaker", speaker);
            f.append("language", langRef.current || "en");
            return f;
          })();
      const j = await api(`/consultations/${cidRef.current}/transcribe`, { method: "POST", form });
      if (j.unavailable) {
        if (j.timed_out) {
          setMsg(j.message || "Speech service timed out. Type your lines or switch to manual entry.");
        } else if (hasBrowserSpeech()) {
          setSttMode("browser");
          setMsg("Offline mode: using browser speech recognition. Hold a bar again to speak.");
        } else {
          setMsg("No speech-to-text available. Type your lines or use the demo transcript.");
        }
        return;
      }
      if (j.segment) {
        lastSpeechRef.current = Date.now();
        if (blob && sttMode !== "groq") setSttMode("groq");
        consecutiveLowRef.current = j.segment.low ? consecutiveLowRef.current + 1 : 0;
        const unknownLang = j.segment.language && !SUPPORTED_LANGS.has(j.segment.language);
        if ((unknownLang || consecutiveLowRef.current >= 3) && !P?.understands_english) {
          setTr((t) => [...t, j.segment]);
          switchToManual("Unsupported language or 3 unclear segments (patient does not understand English). Switched to manual entry.");
          return;
        }
        setTr((t) => [...t, j.segment]);
        if (/end consultation/i.test(j.segment.text)) finish();
      }
      if (j.message) setMsg(j.message);
    } catch (e) {
      if (/reach the server|network|fetch/i.test(e.message || "")) {
        await offlineQueue.enqueue({ kind: "transcribe", cid: cidRef.current, speaker, language: langRef.current || "en", blob, browserText });
        await refreshOfflineCount();
        setMsg("Saved offline — will retry when reconnected.");
      } else {
        setErr(e.message);
      }
    } finally { pending.current--; }
  };

  const startHold = async (speaker) => {
    if (activeBar || busy) return;
    if (consent === "declined" && speaker === "patient") return;
    setErr(""); setMsg("");
    try {
      if (sttMode === "browser") {
        const h = startBrowserSpeechHold(langRef.current || "en");
        if (!h) { setErr("Browser speech recognition unavailable. Use typed input."); return; }
        holdRef.current = { speaker, mode: "browser", handle: h };
        setActiveBar(speaker);
        setLevel(0.6);
      } else {
        const h = await startClipRecorder(setLevel);
        holdRef.current = { speaker, mode: "groq", handle: h };
        setActiveBar(speaker);
      }
    } catch (e) {
      setErr(micError(e));
    }
  };

  const stopHold = async () => {
    const cur = holdRef.current;
    if (!cur) return;
    holdRef.current = null;
    setActiveBar(null);
    setLevel(0);
    if (cur.mode === "browser") {
      const text = await cur.handle.stop();
      if (!text) { setMsg("Nothing heard. Hold and speak again."); return; }
      await postAudioOrText(cur.speaker, { browserText: text });
    } else {
      const { blob, spoke } = await cur.handle.stop();
      await postAudioOrText(cur.speaker, { blob, spoke });
    }
  };

  const addLine = async (speaker, text) => {
    if (debugOffline || !navigator.onLine) {
      await offlineQueue.enqueue({ kind: "segment", cid: cidRef.current, speaker, text, language: langRef.current || "typed" });
      await refreshOfflineCount();
      setMsg("Saved offline — will retry when reconnected.");
      return;
    }
    try {
      const j = await api(`/consultations/${cidRef.current}/segments`, { method: "POST", body: { speaker, text, language: langRef.current || "typed" } });
      setTr(j.transcript);
    } catch (e) {
      if (/reach the server|network|fetch/i.test(e.message || "")) {
        await offlineQueue.enqueue({ kind: "segment", cid: cidRef.current, speaker, text, language: langRef.current || "typed" });
        await refreshOfflineCount();
        setMsg("Saved offline — will retry when reconnected.");
      } else throw e;
    }
  };
  const swapSpeaker = (idx) => run(async () => {
    const j = await api(`/consultations/${cidRef.current}/segments/${idx}/swap`, { method: "PATCH" });
    setTr(j.transcript);
  });
  const demo = () => run(async () => { for (const [s, t] of DEMO) if (!(consent === "declined" && s === "patient")) await addLine(s, t); });

  const finish = () => run(async () => {
    setBusy(true);
    try {
      await sleep(300); while (pending.current > 0) await sleep(200);
      const j = await api(`/consultations/${cidRef.current}/structure`, { method: "POST" });
      withViewTransition(() => {
        setEndedAt(j.ended_at ? Date.parse(j.ended_at) : Date.now());
        setSheet(j.sheet); setAcked({});
        setTxt({ symptoms: j.sheet.symptoms.join(", "), suggestions: j.sheet.suggestions.join("\n"), tests: j.sheet.tests.join("\n") });
        setMsg(j.source === "llm" ? "" : "Drafted with the built-in rules (no AI key set).");
      });
    } finally { setBusy(false); }
  });

  const payload = (s = sheet) => ({ symptoms: csv(txt.symptoms), suggestions: lines(txt.suggestions), tests: lines(txt.tests), preliminary_diagnosis: s.preliminary_diagnosis, follow_up_days: s.follow_up_days || null, medications: s.medications });
  const setMed = (i, k, v) => { setSheet((s) => ({ ...s, medications: s.medications.map((m, j) => (j === i ? { ...m, [k]: v, confirmed: false, confirm_method: null, confirmed_at: null } : m)) })); setAcked({}); };
  const saveSheet = async (nextSheet) => {
    const j = await api(`/consultations/${cid}/sheet`, { method: "PUT", body: { sheet: payload(nextSheet) } });
    setSheet(j.sheet); // acks survive: setMed/remove already clear them when a medicine changes
    return j.sheet;
  };
  // Exception-only review: only incomplete medicines and unacknowledged safety flags need the doctor.
  const issuesOf = (s, ak) => !s ? [] : [
    ...(s.medications.length ? [] : [{ i: -1, text: "Add at least one medicine." }]),
    ...s.medications.flatMap((m, i) => [
      ...(complete(m) ? [] : [{ i, text: `${m.name || "New medicine"}: fill in dose, how often and days.` }]),
      ...visibleFlags(m).filter((f) => !ak[`${i}:${f.rule}`]).map((f) => ({ i, text: f.reason })),
    ]),
  ];
  const issues = issuesOf(sheet, acked);
  const doneEditing = () => run(async () => { await saveSheet(sheet); setEditing(null); });
  const approve = () => run(async () => {
    const s = await saveSheet(sheet); // re-runs the safety checks on any edits
    setEditing(null);
    if (issuesOf(s, acked).length) return setMsg("Re-checked your edits. Look at the items marked below, then approve.");
    await api(`/consultations/${cid}/approve`, { method: "POST", body: { sheet: payload(s), acked_flags: Object.keys(acked).filter((k) => acked[k]) } });
    withViewTransition(() => setDone(true));
  });
  const reset = () => withViewTransition(() => { setCid(null); setConsent(null); setSheet(null); setTr([]); setDone(false); setMsg(""); setAcked({}); setEndedAt(null); setElapsed(0); setSttMode("unknown"); setShowManualConsent(false); setHighlightSrc(""); setEditing(null); });
  const normCmp = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().toLowerCase() : "");
  const SourceBtn = ({ src }) => src ? <button type="button" onClick={() => setHighlightSrc(src)} style={{ marginTop: 4 }}>Source: “{src}”</button> : null;

  const listenCommand = async () => {
    if (hasBrowserSpeech()) {
      const res = await browserSpeechRecognize("en", 6000);
      return res?.text || "";
    }
    return "";
  };

  const applyVoiceCommand = async (cmd, targetIdx) => {
    if (cmd.type === "change_dosage" && targetIdx != null) {
      const next = { ...sheet, medications: sheet.medications.map((m, i) => i === targetIdx ? { ...m, ...(cmd.dose && { dose: cmd.dose }), ...(cmd.frequency_per_day && { frequency_per_day: cmd.frequency_per_day }), ...(cmd.timing && { timing: cmd.timing }), ...(cmd.food && { food: cmd.food }), confirmed: false } : m) };
      await saveSheet(next);
      return "edited";
    }
    if (cmd.type === "change_duration" && targetIdx != null) {
      const next = { ...sheet, medications: sheet.medications.map((m, i) => i === targetIdx ? { ...m, duration_days: cmd.duration_days, confirmed: false } : m) };
      await saveSheet(next);
      return "edited";
    }
    if (cmd.type === "remove_med") {
      const next = { ...sheet, medications: sheet.medications.filter((m) => m.name !== cmd.name) };
      await saveSheet(next);
      return "edited";
    }
    if (cmd.type === "set_followup") {
      const next = { ...sheet, follow_up_days: cmd.follow_up_days };
      await saveSheet(next);
      return "edited";
    }
    if (cmd.type === "approve") {
      if (!issues.length) { await approve(); return "approved"; }
      await speak("Some items still need your attention before approving.", "en");
      setMsg("Some items still need your attention before approving.");
      return "blocked";
    }
    return "unknown";
  };

  const runVoiceCommand = () => run(async () => {
    setMsg("Listening… e.g. “paracetamol 650 mg”, “cetirizine for 3 days”, “follow up in 7 days”, “approve”.");
    let reply = await listenCommand();
    let cmd = parseCommand(reply);
    if (cmd.type === "unknown") {
      await speak("Sorry, please repeat the command.", "en");
      reply = await listenCommand();
      cmd = parseCommand(reply);
    }
    // Target the medicine named in the command; with one medicine, it's that one.
    const named = sheet.medications.findIndex((m) => m.name && reply.toLowerCase().includes(m.name.toLowerCase()));
    const targetIdx = named >= 0 ? named : sheet.medications.length === 1 ? 0 : null;
    if (targetIdx == null && ["change_dosage", "change_duration"].includes(cmd.type)) return setMsg("Say the medicine name with the change, e.g. “cetirizine for 3 days”.");
    const outcome = await applyVoiceCommand(cmd, targetIdx);
    if (outcome === "unknown") setMsg(`Unrecognized command${reply ? `: "${reply}"` : ""}.`);
  });

  const stepIndex = done ? 3 : sheet ? 2 : cid ? 1 : 0;

  if (done) return (
    <>
      <StepProgress step={3} />
      <Card className="step-enter success-shimmer" style={{ textAlign: "center" }}>
        <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden="true" style={{ margin: "0 auto 12px" }}>
          <circle cx="32" cy="32" r="28" fill="#eaf7f0" stroke="#1f7a4d" strokeWidth="3" />
          <path d="M20 33 L28 41 L45 24" stroke="#1f7a4d" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" className="check-draw" />
        </svg>
        <h2>Released to {P?.name}</h2>
        <p className="good">The patient can now hear these instructions in their language.</p>
        <Button variant="primary" onClick={reset}>Start another consultation</Button>
      </Card>
    </>
  );

  return (
    <>
      <StepProgress step={stepIndex} />
      {err && <div className="err" role="alert">{err}</div>}
      {offlineCount > 0 && (
        <div className="note row" role="status">
          <span>Saved offline ({offlineCount} pending). Will retry when reconnected.</span>
          <button type="button" onClick={() => { setDebugOffline(false); flushOffline(); }}>Retry now</button>
        </div>
      )}
      {import.meta.env.DEV && cid && (
        <div className="card">
          <h3>Dev Debug Panel (failure demos)</h3>
          <div className="row">
            <button type="button" onClick={() => switchToManual("Simulated unknown language (outside en/te/hi/ur). Switched to manual entry.")}>Force unknown language</button>
            <button type="button" onClick={() => switchToManual("Simulated 3 consecutive low-confidence segments. Switched to manual entry.")}>Force 3x low confidence</button>
            <button type="button" onClick={async () => {
              setDebugOffline((v) => !v);
              await offlineQueue.enqueue({ kind: "segment", cid, speaker: "doctor", text: "Offline queued note", language: "en" });
              await refreshOfflineCount();
              setMsg("Saved offline — will retry when reconnected.");
            }}>Force offline queue</button>
            <button type="button" onClick={() => {
              const l = P?.language || "en";
              const p = SILENCE_PROMPT[l] || SILENCE_PROMPT.en;
              setMsg(p);
              speak(p, l);
            }}>Force 10s silence</button>
            <button type="button" onClick={() => setMsg("Speech service timed out after 15 seconds. Type your lines or switch to manual entry.")}>Force provider timeout</button>
          </div>
        </div>
      )}
      {!cid && (
        <Card><h2>Patient and consent</h2>
          {showSkeleton ? (
            <div style={{ display: "grid", gap: 12 }}>
              <Skeleton width="45%" height={24} />
              <Skeleton width="100%" height={68} />
            </div>
          ) : (
            <>
          <label htmlFor="pt">Patient</label>
          <select id="pt" value={pid} onChange={(e) => setPid(e.target.value)}>{patients.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.mrn} · {p.language.toUpperCase()}</option>)}</select>
          {P && (
            <div className="card" style={{ background: "var(--surface-soft)", marginTop: 12 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <div>
                  <div style={{ fontSize: "1.25rem", fontWeight: 700 }}>{P.name}</div>
                  <div className="m">{P.mrn}</div>
                </div>
                <Chip>{P.language.toUpperCase()}</Chip>
              </div>
            </div>
          )}
          {!patients.length && <p className="m">No patients are assigned to you yet.</p>}
          <p className="row">
            <Button variant="primary" className={consentPhase === "speaking" ? "speaking-pulse" : ""} disabled={!P || consentPhase !== "idle"} onClick={askConsent}>
              {consentPhase === "speaking" ? "🔊 Speaking…" : consentPhase === "listening" ? "🎙 Listening…" : "🔊 Ask consent aloud"}
            </Button>
            <Button disabled={!P} onClick={() => run(() => begin("manual"))}>{showManualConsent ? "Yes (Patient agreed)" : "Patient agreed"}</Button>
            <Button disabled={!P} onClick={() => run(() => begin("declined"))}>{showManualConsent ? "No (Patient declined)" : "Patient declined"}</Button>
          </p>
          {consentPhase === "listening" && <Badge tone="voice">Listening for patient’s answer…</Badge>}
          {msg && <div className="note" aria-live="polite">{msg}</div>}
            </>
          )}
        </Card>
      )}
      {cid && !sheet && (
        <Card className="step-enter"><h2>Consultation</h2>
          <div className="row" style={{ marginBottom: 12 }}>
            <Waveform level={level} active={!!activeBar} />
          </div>
          <div className="row">
            <button
              className={"p" + (activeBar === "doctor" ? " sel" : "")}
              style={{ minWidth: 160, minHeight: 56 }}
              onPointerDown={() => startHold("doctor")}
              onPointerUp={stopHold}
              onPointerCancel={stopHold}
              disabled={busy || (activeBar && activeBar !== "doctor")}
            >
              {activeBar === "doctor" ? "● Recording Doctor…" : "🎙 Hold: Doctor"}
            </button>
            <button
              className={activeBar === "patient" ? "sel" : ""}
              style={{ minWidth: 160, minHeight: 56 }}
              onPointerDown={() => startHold("patient")}
              onPointerUp={stopHold}
              onPointerCancel={stopHold}
              disabled={busy || consent === "declined" || (activeBar && activeBar !== "patient")}
            >
              {activeBar === "patient" ? "● Recording Patient…" : "🎙 Hold: Patient"}
            </button>
            <div><label htmlFor="ll" style={{ margin: 0 }}>Language spoken</label><select id="ll" value={lang} onChange={(e) => setLang(e.target.value)}><option value="">Auto (mixed)</option><option value="en">English</option><option value="te">Telugu</option><option value="hi">Hindi</option><option value="ur">Urdu</option></select></div>
            {sttMode === "browser" && <Badge tone="warning">Offline mode (browser STT)</Badge>}
            {sttMode === "groq" && <Badge tone="success">AI transcription</Badge>}
          </div>
          {msg && <div className="note" aria-live="polite">{msg}</div>}
          <div className="chat-list" aria-live="polite" style={{ marginTop: 12 }}>
            {tr.length === 0 ? <span className="m">Nothing said yet. Hold Doctor or Patient to speak, or say "end consultation".</span> : tr.map((s, i) => {
              const isLow = s.low || s.confidence_unknown;
              return (
                <div key={i} className={`bubble ${s.speaker === "doctor" ? "bubble--doctor" : "bubble--patient"} ${isLow ? "bubble--low bubble-amber-pulse" : ""}`}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <span>
                      <b>{s.speaker === "doctor" ? "👨‍⚕️ Doctor" : "🧑 Patient"}</b>{" "}
                      <span className="m">[{s.language}]</span>
                    </span>
                    <button onClick={() => swapSpeaker(i)} aria-label={`Swap speaker on line ${i + 1}`}>Swap</button>
                  </div>
                  <div style={{ marginTop: 4 }}>{s.text}</div>
                  {s.en_text && s.en_text !== s.text && <div className="m" style={{ marginTop: 4 }}>EN: {s.en_text}</div>}
                  {s.low && <div className="m"><em>I couldn't hear that clearly. Please say it again.</em></div>}
                  {!s.low && s.confidence_unknown && <div className="m"><em>confidence unknown</em></div>}
                </div>
              );
            })}
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <input style={{ flex: 1, minWidth: 180 }} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type a line" aria-label="Type a line" />
            <button disabled={!typed.trim()} onClick={() => run(async () => { await addLine("doctor", typed); setTyped(""); })}>Add Doctor</button>
            <button disabled={!typed.trim() || consent === "declined"} onClick={() => run(async () => { await addLine("patient", typed); setTyped(""); })}>Add Patient</button>
            <button onClick={demo}>Load demo (Telugu–English)</button>
            <button className="p" disabled={busy || !tr.length} onClick={finish}>{busy ? "Drafting…" : "Finish and draft sheet"}</button>
            <button type="button" onClick={() => switchToManual("Manual sheet entry opened.")}>Manual entry</button>
          </div>
        </Card>
      )}
      {sheet && (
        <Card className="step-enter">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2>Check and approve</h2>
            {endedAt && <Badge tone="neutral" aria-live="off">Review timer: {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}</Badge>}
          </div>
          {issues.length
            ? <Banner tone="warning" role="status">{issues.length === 1 ? "1 item needs" : `${issues.length} items need`} your attention. Everything else is ready.</Banner>
            : <Banner tone="success" role="status">Nothing needs your attention. Glance over it and approve.</Banner>}
          {msg && <div className="note" aria-live="polite">{msg}</div>}
          {(sheet.provenance_flags || []).length > 0 && (
            <div className="note">Left blank because it wasn’t said: {sheet.provenance_flags.map((f) => f.field.replace(/_/g, " ")).join(", ")}</div>
          )}

          <h3 style={{ marginTop: 16 }}>Medicines</h3>
          {sheet.medications.length === 0 && <p className="m">No medicines were detected. Add them below.</p>}
          {sheet.medications.map((m, i) => {
            const open = editing === i || !complete(m);
            return (
              <div className="med" key={i}>
                {open ? (
                  <>
                    <div className="row">
                      <input aria-label="Medicine" placeholder="medicine" size={13} value={m.name} onChange={(e) => setMed(i, "name", e.target.value.toLowerCase())} />
                      <input aria-label="Dose" placeholder="e.g. 500 mg" size={9} value={m.dose} onChange={(e) => setMed(i, "dose", e.target.value)} />
                      <select aria-label="How often" value={m.frequency_per_day ?? ""} onChange={(e) => setMed(i, "frequency_per_day", e.target.value ? +e.target.value : null)}><option value="">how often?</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{FREQ[n]}</option>)}</select>
                      <select aria-label="With food" value={m.food ?? ""} onChange={(e) => setMed(i, "food", e.target.value || null)}><option value="">any time</option><option value="after">after food</option><option value="before">before food</option></select>
                      <select aria-label="Time of day" value={m.timing ?? ""} onChange={(e) => setMed(i, "timing", e.target.value || null)}><option value="">daytime</option><option value="night">at night</option></select>
                      <label className="inl"><input aria-label="Days" type="number" min="1" style={{ width: 80 }} value={m.duration_days ?? ""} onChange={(e) => setMed(i, "duration_days", e.target.value === "" ? null : +e.target.value)} /> days</label>
                    </div>
                    {!complete(m) && <p className="m">Fill in dose, how often and days.</p>}
                    <SourceBtn src={m.source_sentences?.name || m.source_sentences?.dose} />
                    <p className="row">
                      <Button variant="secondary" disabled={!complete(m) || busy} onClick={doneEditing}>Done</Button>
                      <Button variant="ghost" onClick={() => { setSheet((s) => ({ ...s, medications: s.medications.filter((_, j) => j !== i) })); setAcked({}); setEditing(null); }}>Remove</Button>
                    </p>
                  </>
                ) : (
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <span><strong>{m.name}</strong> · {medLine(m)}</span>
                    <Button variant="ghost" aria-label={`Edit ${m.name}`} disabled={editing !== null} onClick={() => setEditing(i)}>Edit</Button>
                  </div>
                )}
                {visibleFlags(m).map((f) => {
                  const k = `${i}:${f.rule}`;
                  const isAcked = !!acked[k];
                  const isRed = f.rule === "unknown_drug" || f.rule === "allergy_conflict";
                  const best = f.rule === "low_drug_similarity" && m.drug_similarity?.bestMatch;
                  return (
                    <div className={`flag-item ${isAcked ? "flag-acked" : isRed ? "flag-red" : "flag-warn"}`} key={k}>
                      <span>{isAcked ? `✓ ${f.reason}` : f.reason}</span>
                      <span className="row">
                        {best && !isAcked && <Button variant="secondary" onClick={() => run(async () => { await saveSheet({ ...sheet, medications: sheet.medications.map((x, j) => (j === i ? { ...x, name: best } : x)) }); setAcked({}); })}>Use {best}</Button>}
                        <label className="inl">
                          <input type="checkbox" checked={isAcked} onChange={(e) => setAcked((a) => ({ ...a, [k]: e.target.checked }))} />
                          {isAcked ? "Acknowledged" : "Acknowledge"}
                        </label>
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })}
          <p className="row"><Button variant="ghost" disabled={editing !== null} onClick={() => { setEditing(sheet.medications.length); setSheet((s) => ({ ...s, medications: [...s.medications, { ...BLANK }] })); }}>+ Add medicine</Button></p>

          <div className="row" style={{ justifyContent: "space-between", marginTop: 8 }}>
            <h3>Diagnosis and advice</h3>
            {editing !== "notes" && <Button variant="ghost" disabled={editing !== null} onClick={() => setEditing("notes")}>Edit</Button>}
          </div>
          {editing === "notes" ? (
            <>
              <label htmlFor="s3">Preliminary diagnosis (your words)</label><input id="s3" value={sheet.preliminary_diagnosis || ""} onChange={(e) => setSheet({ ...sheet, preliminary_diagnosis: e.target.value || null })} />
              <SourceBtn src={sheet.sources?.preliminary_diagnosis} />
              <label htmlFor="s1">Patient symptoms (comma separated)</label><input id="s1" value={txt.symptoms} onChange={(e) => setTxt({ ...txt, symptoms: e.target.value })} />
              <div className="row">{[...new Set(sheet.sources?.symptoms || [])].map((s) => <SourceBtn key={s} src={s} />)}</div>
              <label htmlFor="s2">Advice (one per line)</label><textarea id="s2" rows={3} value={txt.suggestions} onChange={(e) => setTxt({ ...txt, suggestions: e.target.value })} />
              <div className="row">{[...new Set(sheet.sources?.suggestions || [])].map((s) => <SourceBtn key={s} src={s} />)}</div>
              <label htmlFor="s5">Tests and what to bring (one per line)</label><textarea id="s5" rows={2} value={txt.tests} onChange={(e) => setTxt({ ...txt, tests: e.target.value })} />
              <div className="row">{[...new Set(sheet.sources?.tests || [])].map((s) => <SourceBtn key={s} src={s} />)}</div>
              <label htmlFor="s4">Follow-up in (days)</label><input id="s4" type="number" min="1" style={{ width: 120 }} value={sheet.follow_up_days ?? ""} onChange={(e) => setSheet({ ...sheet, follow_up_days: e.target.value === "" ? null : +e.target.value })} />
              <SourceBtn src={sheet.sources?.follow_up_days} />
              <p className="row"><Button variant="secondary" disabled={busy} onClick={doneEditing}>Done</Button></p>
            </>
          ) : (
            <dl className="summary">
              <dt>Diagnosis</dt><dd>{sheet.preliminary_diagnosis || "—"}</dd>
              <dt>Symptoms</dt><dd>{txt.symptoms || "—"}</dd>
              <dt>Advice</dt><dd>{lines(txt.suggestions || "").join(" · ") || "—"}</dd>
              <dt>Tests</dt><dd>{lines(txt.tests || "").join(" · ") || "—"}</dd>
              <dt>Follow-up</dt><dd>{sheet.follow_up_days ? `in ${sheet.follow_up_days} days` : "—"}</dd>
            </dl>
          )}

          <p className="row" style={{ marginTop: 16 }}>
            <Button variant="primary" disabled={issues.length > 0 || busy} onClick={approve}>{busy ? "Checking…" : "Approve and send to patient"}</Button>
            <Button onClick={runVoiceCommand}>🎙 Correct by voice</Button>
            <Button variant="ghost" onClick={() => { setSheet(null); setEditing(null); }}>Back to transcript</Button>
          </p>

          <details style={{ marginTop: 12 }}>
            <summary>Transcript</summary>
            <div className="tr">
              {tr.map((s, i) => {
                const hit = highlightSrc && (normCmp(s.text).includes(normCmp(highlightSrc)) || normCmp(s.en_text).includes(normCmp(highlightSrc)));
                return (
                  <div key={i} className={hit ? "low" : ""} style={{ padding: "4px 6px" }}>
                    <b>{s.speaker}:</b> {s.text}
                  </div>
                );
              })}
            </div>
          </details>
        </Card>
      )}
    </>
  );
}
