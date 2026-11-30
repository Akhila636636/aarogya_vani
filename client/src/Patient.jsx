import { useEffect, useRef, useState } from "react";
import { api, audioForm } from "./api.js";
import { LANGS, hasVoice, speak, subscribeSpeaking, recordOnce, micError, hasBrowserSpeech, browserSpeechRecognize } from "./voice.js";
import { Badge, Banner, Button, Card, Skeleton } from "./ui/index.jsx";
import { useMinLoading } from "./ui/motion.js";
import { patientText } from "./patientText.js";

const slotWord = (hhmm) => {
  const h = Number(hhmm.slice(0, 2));
  return h < 12 ? "morning" : h < 17 ? "afternoon" : h < 21 ? "evening" : "night";
};

const REMIND = {
  en: (n, tm) => `Time for your ${slotWord(tm)} tablet (${n}). Say done when taken.`,
  te: (n) => `${n} వేసుకునే సమయం అయింది. వేసుకున్న తర్వాత done అనండి.`,
  hi: (n) => `${n} लेने का समय हो गया है। लेने के बाद done बोलें।`,
  ur: (n) => `${n} لینے کا وقت ہو گیا ہے۔ لینے کے بعد done بولیں۔`,
};

const DONE_RE = /\b(done|taken|yes|ho gaya|le liya|chesanu|teesukunnanu|vesukunnanu)\b|हो गया|ले लिया|అయింది/i;
const LATER_RE = /\b(later|wait|taruvata|baad mein|baad)\b|बाद में|తర్వాత/i;
const YES_RE = /\b(yes|yeah|haan|avunu|ji)\b|అవును|हाँ|ہاں|جی/i;
const CHANGE_RE = /\b(change|edit|different|badlo|marchu)\b|మార్చు|बदलो|بدلو/i;

const times = (m) => { const f = m.frequency_per_day; return f === 1 ? [m.timing === "night" ? "21:00" : "08:00"] : f === 2 ? ["08:00", "20:00"] : f === 3 ? ["08:00", "14:00", "20:00"] : ["06:00", "12:00", "18:00", "22:00"]; };

function getDemoParams() {
  const sp = new URLSearchParams(window.location.search);
  const dc = Number(sp.get("demoClock") || 1);
  return Number.isFinite(dc) && dc > 1 ? Math.min(dc, 3600) : 1;
}

function PillIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect x="4" y="9" width="20" height="10" rx="5" fill="#eaf4f6" stroke="#0b5563" strokeWidth="2" />
      <path d="M14 9V19" stroke="#0b5563" strokeWidth="2" />
    </svg>
  );
}

function TimeIcon({ m }) {
  if (m.timing === "night") {
    return (
      <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
        <path d="M18 15.5A6.5 6.5 0 0 1 10.5 8a6.5 6.5 0 1 0 7.5 7.5Z" fill="#fff6e0" stroke="#0b5563" strokeWidth="2" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
      <circle cx="13" cy="13" r="5" fill="#fff6e0" stroke="#e59400" strokeWidth="2" />
      <path d="M13 3V5M13 21V23M3 13H5M21 13H23" stroke="#e59400" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function FoodIcon({ food }) {
  if (!food) return null;
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
      <circle cx="13" cy="13" r="8" fill={food === "after" ? "#eaf7f0" : "#fff4d6"} stroke="#0b5563" strokeWidth="1.8" />
      <circle cx="13" cy="13" r="4" stroke="#0b5563" strokeWidth="1.5" />
    </svg>
  );
}

function plainScheduleWords(m, t) {
  const f = m.frequency_per_day;
  const freqWords = f === 1 ? (m.timing === "night" ? t.atNight : t.inMorning)
    : f === 2 ? t.twice
      : f === 3 ? t.thrice
        : t.four;
  const foodWords = m.food === "after" ? `${t.comma || ", "}${t.afterFood}` : m.food === "before" ? `${t.comma || ", "}${t.beforeFood}` : "";
  return `${freqWords}${foodWords}`;
}

export default function Patient({ user }) {
  const readOnly = user?.role === "caregiver";
  const [d, setD] = useState(null), [lang, setLang] = useState("en"), [err, setErr] = useState(""), [voices, setVoices] = useState(0);
  const [doses, setDoses] = useState({}), [due, setDue] = useState(null), [text, setText] = useState(""), [msg, setMsg] = useState(""), [list, setList] = useState([]), [date, setDate] = useState("");
  const [showDatePick, setShowDatePick] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [carryChecked, setCarryChecked] = useState({});
  const demoClock = useRef(getDemoParams());
  const demoStart = useRef(new Date().toISOString());
  const fired = useRef(new Set());
  const dateInputRef = useRef(null);

  const load = () => api(`/patient/instructions?demoClock=${demoClock.current}&demoStart=${encodeURIComponent(demoStart.current)}`)
    .then((j) => {
      setD(j);
      setLang(j.patient.language);
      setDoses(Object.fromEntries((j.doses || []).map((x) => [`${x.med_idx}-${x.time}`, x.status])));
    })
    .catch((e) => setErr(e.message));

  useEffect(() => {
    load();
    if (!readOnly) api("/patient/checkins").then(setList).catch(() => {});
    if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => setVoices((v) => v + 1);
    return subscribeSpeaking(setSpeaking);
  }, [readOnly]);

  const c = d?.consultation;
  const t = patientText(lang);
  const schedule = d?.schedule || [];

  const triggerAlarm = async (row) => {
    setDue({ id: row.id, i: row.med_idx, tm: row.due_time, name: row.med_name });
    await speak(REMIND[lang]?.(row.med_name, row.due_time) || REMIND.en(row.med_name, row.due_time), lang);
    if (readOnly) return;
    if (hasBrowserSpeech()) {
      const res = await browserSpeechRecognize(lang, 5000);
      const reply = res?.text || "";
      if (DONE_RE.test(reply)) { await mark(row.med_idx, row.due_time, "taken"); return; }
      if (LATER_RE.test(reply)) { await snoozeLater(row.id); return; }
    }
    await api("/patient/doses/alarm", {
      method: "POST",
      body: { schedule_id: row.id, action: "unanswered", demoClock: demoClock.current, demoStart: demoStart.current },
    });
    load();
  };

  useEffect(() => {
    if (!c || !schedule.length || readOnly) return;
    const anchorMs = Date.parse(demoStart.current);
    const intervalMs = demoClock.current > 1 ? 1000 : 15000;
    const t = setInterval(() => {
      const virtualNow = demoClock.current > 1 ? anchorMs + (Date.now() - anchorMs) * demoClock.current : Date.now();
      for (const row of schedule) {
        if (row.status === "taken" || row.status === "missed") continue;
        const targetMs = row.status === "later" && row.next_alarm_at ? Date.parse(row.next_alarm_at) : Date.parse(row.due_at);
        const key = `${row.id}-${row.alarms_sent}-${row.status}`;
        if (Number.isFinite(targetMs) && virtualNow >= targetMs && !fired.current.has(key)) {
          fired.current.add(key);
          triggerAlarm(row);
          break;
        }
      }
    }, intervalMs);
    return () => clearInterval(t);
  }, [c, schedule, lang, readOnly]);

  useEffect(() => {
    if (!d?.appointment || !c?.carry) return;
    const visitMs = Date.parse(d.appointment.date + "T00:00:00");
    const diffDays = (visitMs - Date.now()) / 864e5;
    if (diffDays >= 0 && diffDays <= 1.5) {
      speak(`${c.carry.intro} ${c.carry.items.join(", ")}`, lang);
    }
  }, [d?.appointment?.date]);

  const mark = async (i, tm, status) => {
    if (readOnly) return;
    try {
      await api("/patient/doses", {
        method: "POST",
        body: { consultation_id: c.id, med_idx: i, time: tm, status, demoClock: demoClock.current, demoStart: demoStart.current },
      });
      setDoses((x) => ({ ...x, [`${i}-${tm}`]: status }));
      if (due && due.i === i && due.tm === tm) setDue(null);
      load();
    } catch (e) { setErr(e.message); }
  };

  const snoozeLater = async (scheduleId) => {
    if (readOnly) return;
    try {
      await api("/patient/doses/alarm", {
        method: "POST",
        body: { schedule_id: scheduleId, action: "later", demoClock: demoClock.current, demoStart: demoStart.current },
      });
      setDue(null);
      load();
    } catch (e) { setErr(e.message); }
  };

  const confirmVisit = async (newDate) => {
    if (readOnly) return;
    try {
      const j = await api("/patient/appointment", { method: "POST", body: { id: d.appointment.id, date: newDate || undefined } });
      setD({ ...d, appointment: { ...d.appointment, date: j.date, status: "confirmed" } });
      setShowDatePick(false);
    } catch (e) { setErr(e.message); }
  };

  const askBookVisit = async () => {
    if (!d?.appointment || readOnly) return;
    await speak(t.visitAsk(d.appointment.date), lang);
    if (hasBrowserSpeech()) {
      const res = await browserSpeechRecognize(lang, 5000);
      const reply = res?.text || "";
      if (YES_RE.test(reply)) { await confirmVisit(); return; }
      if (CHANGE_RE.test(reply)) { setShowDatePick(true); dateInputRef.current?.focus(); return; }
    }
    setShowDatePick(true);
  };

  const speakCarry = () => {
    const carryData = c.carry || { intro: "Please bring:", items: ["Previous prescriptions", "Lab and scan reports", "This instruction sheet", "ID and insurance card", ...c.tests] };
    speak(`${carryData.intro} ${carryData.items.join(", ")}`, lang);
  };

  const voiceAnswer = async () => {
    if (readOnly) return;
    setErr(""); setMsg(t.listening);
    try {
      const blob = await recordOnce(8000);
      if (!blob) return setMsg(t.noHear);
      const j = await api("/patient/transcribe", { method: "POST", form: audioForm(blob) });
      if (j.unavailable) return setMsg(t.voiceOff);
      setText(j.text); setMsg(j.low ? t.lowConf : t.checkWords);
    } catch (e) { setMsg(""); setErr(micError(e)); }
  };

  const send = async () => {
    if (readOnly) return;
    try {
      const j = await api("/patient/checkins", { method: "POST", body: { text } });
      setText("");
      setMsg(j.red_flag ? `${t.alerted} ${t.urgent}` : t.thanks);
      if (j.red_flag) speak(t.alerted, lang);
      setList(await api("/patient/checkins"));
    } catch (e) { setErr(e.message); }
  };

  const showSkeleton = useMinLoading(!d && !err, 200);
  if (err && !d) return <div className="err" role="alert">{err}</div>;
  if (showSkeleton || !d) return (
    <Card>
      <div style={{ display: "grid", gap: 12 }}>
        <Skeleton width="50%" height={28} />
        <Skeleton width="100%" height={80} />
        <Skeleton width="80%" height={24} />
      </div>
    </Card>
  );
  if (!c) return <Card><h2>{t.hello(d.patient.name)}</h2><p>{t.notYet}</p></Card>;

  const carryData = c.carry || { intro: "Please bring:", items: ["Previous prescriptions", "Lab and scan reports", "This instruction sheet", "ID and insurance card", ...c.tests] };
  const missingVoice = "speechSynthesis" in window && !hasVoice(lang) && voices >= 0;
  const slots = schedule.length
    ? schedule.map((s) => ({ id: s.id, i: s.med_idx, tm: s.due_time, m: { name: s.med_name, dose: s.dose }, status: s.status }))
    : c.medications.flatMap((m, i) => times(m).map((tm) => ({ i, tm, m, status: doses[`${i}-${tm}`] || "" }))).sort((a, b) => (a.tm < b.tm ? -1 : 1));

  return (
    <div dir={lang === "ur" ? "rtl" : "ltr"} className={lang === "ur" ? "rtl-urdu" : ""}>
      {err && <div className="err" role="alert">{err}</div>}
      {readOnly && <Banner tone="info">{t.caregiver(d.patient.name)}</Banner>}
      {demoClock.current > 1 && <Banner tone="warning">Demo clock active: {demoClock.current}x speed</Banner>}

      {due && !readOnly && (
        <div className="due-sheet" role="alert">
          <div style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: 8 }}>
            ⏰ {due.tm} · {t.timeFor(due.name)}
          </div>
          <div className="row">
            <Button variant="primary" style={{ flex: 1, minHeight: 56 }} onClick={() => mark(due.i, due.tm, "taken")}>✓ {t.done}</Button>
            <Button style={{ flex: 1, minHeight: 56 }} onClick={() => due.id ? snoozeLater(due.id) : mark(due.i, due.tm, "later")}>{t.later15}</Button>
          </div>
        </div>
      )}

      <Card style={{ marginBottom: 16 }}>
        <h2>{t.title}</h2>
        <div className="row" style={{ marginBottom: 16 }}>
          {Object.entries(LANGS).map(([k, v]) => (
            <button key={k} className={k === lang ? "sel" : ""} style={{ minHeight: 48, borderRadius: 999 }} onClick={() => setLang(k)}>{v}</button>
          ))}
        </div>

        <div className="row" style={{ justifyContent: "center", gap: 16, margin: "16px 0" }}>
          <button
            className={`play-hero ${speaking ? "play-hero--speaking" : ""}`}
            onClick={() => speak((c.lines[lang] || c.lines.en).join(" "), lang, 0.9)}
            aria-label="Play instructions aloud"
          >
            ▶
          </button>
        </div>
        <div className="row" style={{ justifyContent: "center", marginBottom: 12 }}>
          <Button variant="secondary" style={{ minHeight: 52 }} onClick={() => speak((c.lines[lang] || c.lines.en).join(" "), lang, 0.9)}>↻ {t.repeat}</Button>
          <Button style={{ minHeight: 52 }} onClick={() => speak((c.lines[lang] || c.lines.en).join(" "), lang, 0.6)}>🐢 {t.slower}</Button>
        </div>

        {missingVoice && <Banner tone="warning">{t.noVoice(LANGS[lang] || lang)}</Banner>}

        <div key={lang} className={`lang-fade ${lang === "ur" ? "rtl-urdu" : ""}`} dir={lang === "ur" ? "rtl" : "ltr"}>
          {(c.lines[lang] || c.lines.en).map((l, i) => <div className="line" key={i}>{l}</div>)}
        </div>

        <h3 style={{ marginTop: 20 }}>{t.medicines}</h3>
        {c.medications.map((m, i) => (
          <div className="med-card" key={i}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="row"><PillIcon /><strong>{m.name}</strong></span>
              <span className="row"><TimeIcon m={m} /><FoodIcon food={m.food} /></span>
            </div>
            <div>{plainScheduleWords(m, t)}</div>
            <div className="m">{m.dose || "—"} · {m.duration_days ? t.days(m.duration_days) : "—"}</div>
          </div>
        ))}
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <h2>{t.reminders}</h2>
        <div className="timeline">
          {slots.map((s) => {
            const k = `${s.i}-${s.tm}`;
            const st = s.status || doses[k] || "upcoming";
            const isDue = due && due.i === s.i && due.tm === s.tm;
            const dotCls = st === "taken" ? "timeline-dot--taken" : st === "missed" ? "timeline-dot--missed" : isDue ? "timeline-dot--due" : "";
            return (
              <div className="timeline-item" key={k}>
                <span className={`timeline-dot ${dotCls}`} aria-hidden="true" />
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div><b>{s.tm}</b> · {s.m.name} {s.m.dose}</div>
                  <Badge tone={st === "taken" ? "success" : st === "missed" ? "danger" : isDue ? "voice" : "neutral"}>{t.status[st] || st}</Badge>
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  <button aria-label={`Play reminder for ${s.m.name} at ${s.tm}`} onClick={() => speak(REMIND[lang]?.(s.m.name, s.tm) || REMIND.en(s.m.name, s.tm), lang)}>🔔 {t.play}</button>
                  {!readOnly && <Button variant="primary" onClick={() => mark(s.i, s.tm, "taken")}>{t.done}</Button>}
                  {!readOnly && <Button onClick={() => s.id ? snoozeLater(s.id) : mark(s.i, s.tm, "later")}>{t.later}</Button>}
                </div>
              </div>
            );
          })}
        </div>
        <p className="m">{t.remNote}</p>
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <h2>{t.nextVisit}</h2>
        {d.appointment ? <>
          <div className="line">{d.appointment.date} · {d.appointment.status === "confirmed" ? <span className="good">{t.booked}</span> : t.waiting}</div>
          {!readOnly && (
            <>
              <p className="row">
                {d.appointment.status !== "confirmed" && <Button variant="primary" onClick={askBookVisit}>🔊 {t.askVoice}</Button>}
                {d.appointment.status !== "confirmed" && <Button onClick={() => confirmVisit()}>{t.confirmDate}</Button>}
                <Button onClick={() => setShowDatePick((v) => !v)}>{t.change}</Button>
              </p>
              {(showDatePick || date) && (
                <p className="row">
                  <input ref={dateInputRef} type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label={t.chooseDate} />
                  <Button disabled={!date} onClick={() => confirmVisit(date)}>{t.saveDate}</Button>
                </p>
              )}
            </>
          )}
        </> : <p className="m">{t.noVisit}</p>}

        <h3>{t.bring}</h3>
        <div className={lang === "ur" ? "rtl-urdu" : ""} dir={lang === "ur" ? "rtl" : "ltr"}>
          <p className="m">{carryData.intro}</p>
          {carryData.items.map((x) => {
            const checked = !!carryChecked[x];
            return (
              <label key={x} className={`carry-item ${checked ? "carry-item--checked" : ""}`}>
                <input type="checkbox" checked={checked} onChange={(e) => setCarryChecked((c) => ({ ...c, [x]: e.target.checked }))} />
                <span className="carry-tick">{checked ? "✓" : "☐"}</span>
                <span>{x}</span>
              </label>
            );
          })}
        </div>
        <p className="row"><Button onClick={speakCarry}>🔊 {t.readAloud}</Button></p>
      </Card>

      {!readOnly && (
        <Card>
          <h2>{t.feeling}</h2>
          <p className="row"><Button variant="primary" style={{ minHeight: 64, width: "100%" }} onClick={voiceAnswer}>🎙 {t.answerVoice}</Button></p>
          <label htmlFor="ci">{t.typeHere}</label><textarea id="ci" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
          {msg && <div className="note" aria-live="polite">{msg}</div>}
          <p><Button variant="secondary" disabled={!text.trim()} onClick={send}>{t.send}</Button></p>
          {list.map((x, i) => <div key={i} className="m">{x.created_at} UTC · {x.text}{x.red_flag ? " ⚠" : ""}</div>)}
        </Card>
      )}
    </div>
  );
}
