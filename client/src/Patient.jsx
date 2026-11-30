import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { LANGS, hasVoice, speak, hasBrowserSpeech, browserSpeechRecognize } from "./voice.js";
import { Badge, Banner, Button, Card, Skeleton } from "./ui/index.jsx";
import { useMinLoading } from "./ui/motion.js";
import { patientText } from "./patientText.js";
import { dueAlarm, alarmKey } from "./alarms.js";

const slotWord = (hhmm) => {
  const h = Number(hhmm.slice(0, 2));
  return h < 12 ? "morning" : h < 17 ? "afternoon" : h < 21 ? "evening" : "night";
};

const REMIND = {
  en: (n, tm) => `Time for your ${slotWord(tm)} tablet, ${n}. Say done when you have taken it.`,
  te: (n) => `${n} వేసుకునే సమయం అయింది. వేసుకున్న తర్వాత done అనండి.`,
  hi: (n) => `${n} लेने का समय हो गया है। लेने के बाद done बोलें।`,
  ur: (n) => `${n} لینے کا وقت ہو گیا ہے۔ لینے کے بعد done بولیں۔`,
};

const DONE_RE = /\b(done|taken|yes|ho gaya|le liya|chesanu|teesukunnanu|vesukunnanu)\b|हो गया|ले लिया|అయింది|لے لی|ہو گیا/i;
const LATER_RE = /\b(later|wait|taruvata|baad mein|baad)\b|बाद में|తర్వాత|بعد میں/i;

const times = (m) => { const f = m.frequency_per_day; return f === 1 ? [m.timing === "night" ? "21:00" : "08:00"] : f === 2 ? ["08:00", "20:00"] : f === 3 ? ["08:00", "14:00", "20:00"] : ["06:00", "12:00", "18:00", "22:00"]; };

export default function Patient({ user }) {
  const readOnly = user?.role === "caregiver";
  const [d, setD] = useState(null), [err, setErr] = useState(""), [voices, setVoices] = useState(() => ("speechSynthesis" in window ? speechSynthesis.getVoices().length : 0));
  const [doses, setDoses] = useState({}), [due, setDue] = useState(null), [listening, setListening] = useState(false);
  const fired = useRef(new Set());
  const ringing = useRef(false);

  const load = () => api("/patient/instructions")
    .then((j) => {
      setD(j);
      setDoses(Object.fromEntries((j.doses || []).map((x) => [`${x.med_idx}-${x.time}`, x.status])));
    })
    .catch((e) => setErr(e.message));

  useEffect(() => {
    load();
    if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => setVoices((v) => v + 1);
  }, []);

  const c = d?.consultation;
  const schedule = d?.schedule || [];
  const lang = d?.patient?.language || "en";
  const t = patientText(lang);
  const remind = (name, tm) => (REMIND[lang] || REMIND.en)(name, tm);
  // English fallback is read only when the device has no voice for the patient's language.
  const sayReminder = (name, tm) => speak(remind(name, tm), lang, 0.9, REMIND.en(name, tm));

  const mark = async (i, tm, status) => {
    if (readOnly) return;
    try {
      await api("/patient/doses", {
        method: "POST",
        body: { consultation_id: c.id, med_idx: i, time: tm, status },
      });
      setDoses((x) => ({ ...x, [`${i}-${tm}`]: status }));
      setDue((cur) => (cur && cur.i === i && cur.tm === tm ? null : cur));
      load();
    } catch (e) { setErr(e.message); }
  };

  const snoozeLater = async (scheduleId) => {
    if (readOnly) return;
    try {
      await api("/patient/doses/alarm", {
        method: "POST",
        body: { schedule_id: scheduleId, action: "later" },
      });
      setDue(null);
      load();
    } catch (e) { setErr(e.message); }
  };

  const triggerAlarm = async (row) => {
    ringing.current = true;
    try {
      setDue({ id: row.id, i: row.med_idx, tm: row.due_time, name: row.med_name });
      await sayReminder(row.med_name, row.due_time);
      if (hasBrowserSpeech()) {
        setListening(true);
        const reply = (await browserSpeechRecognize(lang, 6000))?.text || "";
        setListening(false);
        if (DONE_RE.test(reply)) return await mark(row.med_idx, row.due_time, "taken");
        if (LATER_RE.test(reply)) return await snoozeLater(row.id);
      }
      const j = await api("/patient/doses/alarm", {
        method: "POST",
        body: { schedule_id: row.id, action: "unanswered" },
      });
      if (j.status === "missed") setDue(null);
      load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setListening(false);
      ringing.current = false;
    }
  };

  useEffect(() => {
    if (!c || !schedule.length || readOnly) return;
    const tick = setInterval(() => {
      // Hold the alarm while an alarm is running or anything is being read aloud (speak() would cut it off);
      // the next 15s tick rings once the voice has finished.
      if (ringing.current || ("speechSynthesis" in window && (speechSynthesis.speaking || speechSynthesis.pending))) return;
      const row = dueAlarm(schedule, Date.now(), fired.current);
      if (row) { fired.current.add(alarmKey(row)); triggerAlarm(row); }
    }, 15000);
    return () => clearInterval(tick);
  }, [c, schedule, readOnly]);

  const showSkeleton = useMinLoading(!d && !err, 200);
  if (err && !d) return <div className="err" role="alert">{err}</div>;
  if (showSkeleton || !d) return (
    <Card>
      <div style={{ display: "grid", gap: 12 }}>
        <Skeleton width="50%" height={28} />
        <Skeleton width="100%" height={80} />
      </div>
    </Card>
  );
  if (!c) return <Card><h2>{t.hello(d.patient.name)}</h2><p>{t.notYet}</p></Card>;

  const instructionLines = c.lines[lang] || c.lines.en;
  const missingVoice = voices > 0 && !hasVoice(lang); // wait until the browser has loaded its voices
  const slots = schedule.length
    ? schedule.map((s) => ({ id: s.id, i: s.med_idx, tm: s.due_time, m: { name: s.med_name, dose: s.dose }, status: s.status }))
    : c.medications.flatMap((m, i) => times(m).map((tm) => ({ i, tm, m, status: doses[`${i}-${tm}`] || "" }))).sort((a, b) => (a.tm < b.tm ? -1 : 1));
  const statusOf = (s) => s.status || doses[`${s.i}-${s.tm}`] || "upcoming";
  const allTaken = slots.length > 0 && slots.every((s) => statusOf(s) === "taken");

  return (
    <div dir={lang === "ur" ? "rtl" : "ltr"} className={lang === "ur" ? "rtl-urdu" : ""}>
      {err && <div className="err" role="alert">{err}</div>}
      {readOnly && <Banner tone="info">{t.caregiver(d.patient.name)}</Banner>}

      {due && !readOnly && (
        <div className="due-sheet" role="alert">
          <div style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: 8 }}>⏰ {due.tm} · {t.timeFor(due.name)}</div>
          {listening && <p aria-live="polite">🎙 {t.listening}</p>}
          <div className="row">
            <Button variant="primary" style={{ flex: 1, minHeight: 56 }} onClick={() => mark(due.i, due.tm, "taken")}>✓ {t.done}</Button>
            <Button style={{ flex: 1, minHeight: 56 }} onClick={() => (due.id ? snoozeLater(due.id) : mark(due.i, due.tm, "later"))}>{t.later15}</Button>
          </div>
        </div>
      )}

      <Card style={{ marginBottom: 16 }}>
        <h2>{t.today}</h2>
        {allTaken && <Banner tone="success">{t.allDone}</Banner>}
        {missingVoice && <Banner tone="warning">{t.noVoice(LANGS[lang] || lang)}</Banner>}
        <div className="timeline">
          {slots.map((s) => {
            const st = statusOf(s);
            const food = c.medications[s.i]?.food;
            const isDue = due && due.i === s.i && due.tm === s.tm;
            const dotCls = st === "taken" ? "timeline-dot--taken" : st === "missed" ? "timeline-dot--missed" : isDue ? "timeline-dot--due" : "";
            return (
              <div className="timeline-item" key={`${s.i}-${s.tm}`}>
                <span className={`timeline-dot ${dotCls}`} aria-hidden="true" />
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <b style={{ fontSize: "1.25rem" }}>{s.tm}</b> · <strong>{s.m.name}</strong> {s.m.dose}
                    {food && <div className="m">{food === "after" ? t.afterFood : t.beforeFood}</div>}
                  </div>
                  {["taken", "missed", "later"].includes(st) && <Badge tone={st === "taken" ? "success" : st === "missed" ? "danger" : "neutral"}>{t.status[st]}</Badge>}
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  <Button aria-label={`${t.play}: ${s.m.name} ${s.tm}`} onClick={() => sayReminder(s.m.name, s.tm)}>🔊 {t.play}</Button>
                  {!readOnly && st !== "taken" && <Button variant="primary" onClick={() => mark(s.i, s.tm, "taken")}>✓ {t.done}</Button>}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card>
        <Button variant="secondary" style={{ width: "100%", minHeight: 56 }} onClick={() => speak(instructionLines.join(" "), lang, 0.9, (c.lines.en || []).join(" "))}>▶ {t.hear}</Button>
        <details style={{ marginTop: 12 }}>
          <summary>{t.readText}</summary>
          {instructionLines.map((l, i) => <div className="line" key={i}>{l}</div>)}
        </details>
        {d.appointment && <p className="line" style={{ marginTop: 12 }}>{t.nextVisitOn(d.appointment.date)}</p>}
      </Card>
    </div>
  );
}
