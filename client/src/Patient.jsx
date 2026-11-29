import { useEffect, useRef, useState } from "react";
import { api, audioForm } from "./api.js";
import { LANGS, hasVoice, speak, recordOnce, micError } from "./voice.js";

const REMIND = {
  en: (n) => `Time for your ${n}. Tap Done after you take it.`,
  te: (n) => `${n} వేసుకునే సమయం అయింది. వేసుకున్న తర్వాత Done నొక్కండి.`,
  hi: (n) => `${n} लेने का समय हो गया है। लेने के बाद Done दबाएँ।`,
};
const times = (m) => { const f = m.frequency_per_day; return f === 1 ? [m.timing === "night" ? "21:00" : "08:00"] : f === 2 ? ["08:00", "20:00"] : f === 3 ? ["08:00", "14:00", "20:00"] : ["06:00", "12:00", "18:00", "22:00"]; };
const hhmm = () => new Date().toTimeString().slice(0, 5);

export default function Patient() {
  const [d, setD] = useState(null), [lang, setLang] = useState("en"), [err, setErr] = useState(""), [voices, setVoices] = useState(0);
  const [doses, setDoses] = useState({}), [due, setDue] = useState(null), [text, setText] = useState(""), [msg, setMsg] = useState(""), [list, setList] = useState([]), [date, setDate] = useState("");
  const fired = useRef(new Set());

  const load = () => api("/patient/instructions").then((j) => { setD(j); setLang(j.patient.language); setDoses(Object.fromEntries((j.doses || []).map((x) => [`${x.med_idx}-${x.time}`, x.status]))); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); api("/patient/checkins").then(setList).catch(() => {}); if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => setVoices((v) => v + 1); }, []);

  const c = d?.consultation;
  useEffect(() => {
    if (!c) return;
    const t = setInterval(() => {
      const now = hhmm();
      c.medications.forEach((m, i) => times(m).forEach((tm) => {
        const k = `${i}-${tm}`;
        if (tm === now && !doses[k] && !fired.current.has(k)) { fired.current.add(k); setDue({ i, tm, name: m.name }); speak(REMIND[lang](m.name), lang); }
      }));
    }, 15000);
    return () => clearInterval(t);
  }, [c, doses, lang]);

  const mark = async (i, tm, status) => {
    try { await api("/patient/doses", { method: "POST", body: { consultation_id: c.id, med_idx: i, time: tm, status } }); setDoses((x) => ({ ...x, [`${i}-${tm}`]: status })); if (due && due.i === i && due.tm === tm) setDue(null); }
    catch (e) { setErr(e.message); }
  };
  const confirmVisit = async (newDate) => { try { const j = await api("/patient/appointment", { method: "POST", body: { id: d.appointment.id, date: newDate || undefined } }); setD({ ...d, appointment: { ...d.appointment, date: j.date, status: "confirmed" } }); } catch (e) { setErr(e.message); } };
  const voiceAnswer = async () => {
    setErr(""); setMsg("Listening… speak now.");
    try {
      const blob = await recordOnce(8000);
      if (!blob) return setMsg("I didn’t hear anything. Please try again, or type your answer.");
      const j = await api("/patient/transcribe", { method: "POST", form: audioForm(blob) });
      if (j.unavailable) return setMsg("Voice answers are not available right now. Please type your answer.");
      setText(j.text); setMsg(j.low ? "I couldn’t hear that clearly. Check the words, fix them, or try again." : "Check the words, then tap Send.");
    } catch (e) { setMsg(""); setErr(micError(e)); }
  };
  const send = async () => {
    try { const j = await api("/patient/checkins", { method: "POST", body: { text } }); setText(""); setMsg(j.red_flag ? "I have alerted your nurse. If you feel very unwell, call your hospital or emergency number now." : "Thank you. Your update is saved for your doctor.");
      if (j.red_flag) speak("I have alerted your nurse.", "en"); setList(await api("/patient/checkins")); } catch (e) { setErr(e.message); }
  };

  if (!d) return err ? <div className="err">{err}</div> : <p className="m">Loading…</p>;
  if (!c) return <div className="card"><h2>Hello {d.patient.name}</h2><p>Your doctor hasn’t released any instructions yet. They will appear here after your visit.</p></div>;
  const carry = ["Previous prescriptions", "Lab and scan reports", "This instruction sheet", "ID and insurance card", ...c.tests];
  const missingVoice = "speechSynthesis" in window && !hasVoice(lang) && voices >= 0;
  const slots = c.medications.flatMap((m, i) => times(m).map((tm) => ({ i, tm, m }))).sort((a, b) => (a.tm < b.tm ? -1 : 1));

  return (
    <>
      {err && <div className="err" role="alert">{err}</div>}
      {due && <div className="note" role="alert"><b>{due.tm}</b> · Time for {due.name}. <button className="p" onClick={() => mark(due.i, due.tm, "taken")}>Done</button> <button onClick={() => mark(due.i, due.tm, "later")}>Later</button></div>}
      <div className="card"><h2>Your instructions</h2>
        <div className="row">{Object.entries(LANGS).map(([k, v]) => <button key={k} className={k === lang ? "sel" : ""} onClick={() => setLang(k)}>{v}</button>)}</div>
        <p className="row"><button className="p" onClick={() => speak(c.lines[lang].join(" "), lang, 0.9)}>▶ Play</button><button onClick={() => speak(c.lines[lang].join(" "), lang, 0.9)}>↻ Repeat</button><button onClick={() => speak(c.lines[lang].join(" "), lang, 0.6)}>Slower</button></p>
        {missingVoice && <div className="note">This device has no {LANGS[lang]} voice installed, so it may not read aloud. You can still read the words below, or add a voice in your device’s speech settings.</div>}
        {c.lines[lang].map((l, i) => <div className="line" key={i}>{l}</div>)}
      </div>
      <div className="card"><h2>Medicine reminders today</h2>
        {slots.map(({ i, tm, m }) => { const k = `${i}-${tm}`; return (
          <div className="dose" key={k}><b>{tm}</b><span>{m.name} {m.dose}</span><span className={doses[k] === "taken" ? "good" : "m"}>{doses[k] || ""}</span>
            <button onClick={() => speak(REMIND[lang](m.name), lang)}>🔔 Play</button><button onClick={() => mark(i, tm, "taken")}>Done</button><button onClick={() => mark(i, tm, "later")}>Later</button><button onClick={() => mark(i, tm, "missed")}>Missed</button></div>); })}
        <p className="m small">Spoken reminders play while this page is open.</p>
      </div>
      <div className="card"><h2>Next visit</h2>
        {d.appointment ? <>
          <div className="line">{d.appointment.date} · {d.appointment.status === "confirmed" ? <span className="good">Booked</span> : "Waiting for you to confirm"}</div>
          <p className="row">{d.appointment.status !== "confirmed" && <button className="p" onClick={() => confirmVisit()}>Confirm this date</button>}
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Choose another date" /><button disabled={!date} onClick={() => confirmVisit(date)}>Change date</button></p></> : <p className="m">No follow-up visit was set.</p>}
        <h3>Bring with you</h3>{carry.map((x) => <div key={x}>☐ {x}</div>)}
        <p><button onClick={() => speak("Please bring: " + carry.join(", "), "en")}>🔊 Read aloud</button></p>
      </div>
      <div className="card"><h2>How are you feeling today?</h2>
        <p className="row"><button className="p" onClick={voiceAnswer}>🎙 Answer by voice</button></p>
        <label htmlFor="ci">Or type it here</label><textarea id="ci" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        {msg && <div className="note" aria-live="polite">{msg}</div>}
        <p><button disabled={!text.trim()} onClick={send}>Send</button></p>
        {list.map((x, i) => <div key={i} className="small m">{x.created_at} UTC · {x.text}{x.red_flag ? " ⚠" : ""}</div>)}
      </div>
    </>
  );
}
