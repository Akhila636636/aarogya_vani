import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { Badge, Button, Card, EmptyState, Skeleton } from "./ui/index.jsx";
import { useMinLoading } from "./ui/motion.js";

function initials(name = "") {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";
}

function relTime(utcStr) {
  if (!utcStr) return "—";
  const ms = Date.parse(utcStr.includes("T") ? utcStr : utcStr.replace(" ", "T") + "Z");
  if (!Number.isFinite(ms)) return utcStr;
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function useCountUp(target, duration = 400) {
  const [val, setVal] = useState(0);
  useEffect(() => {
    const num = Number(target);
    if (!Number.isFinite(num)) { setVal(target); return; }
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setVal(num);
      return;
    }
    const start = performance.now();
    let raf;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      setVal(Math.round(num * t * 10) / 10);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return val;
}

function CalmEmptySvg() {
  return (
    <svg width="88" height="64" viewBox="0 0 88 64" fill="none" aria-hidden="true" style={{ margin: "0 auto 8px", display: "block" }}>
      <circle cx="44" cy="32" r="24" fill="#eaf7f0" stroke="#1f7a4d" strokeWidth="2" />
      <path d="M34 33 L41 40 L55 25" stroke="#1f7a4d" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TeachbackRow({ item, onSaved, onErr }) {
  const [med, setMed] = useState(item.teachback?.medicine_correct ?? false);
  const [timing, setTiming] = useState(item.teachback?.timing_correct ?? false);
  const [days, setDays] = useState(item.teachback?.days_correct ?? false);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api("/staff/teachback", {
        method: "POST",
        body: {
          consultation_id: item.consultation_id,
          medicine_correct: med,
          timing_correct: timing,
          days_correct: days,
        },
      });
      onSaved();
    } catch (e) {
      onErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="med">
      <div><b>{item.name}</b> <span className="m">{item.mrn}</span> · {item.medications.join(", ") || "—"}</div>
      <div className="row" style={{ marginTop: 8 }}>
        <label className="inl"><input type="checkbox" checked={med} onChange={(e) => setMed(e.target.checked)} /> Medicine correct</label>
        <label className="inl"><input type="checkbox" checked={timing} onChange={(e) => setTiming(e.target.checked)} /> Timing correct</label>
        <label className="inl"><input type="checkbox" checked={days} onChange={(e) => setDays(e.target.checked)} /> Days correct</label>
        <Button variant="primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save teach-back"}</Button>
      </div>
      {item.teachback && (
        <div className="m">Last recorded: {item.teachback.medicine_correct && item.teachback.timing_correct && item.teachback.days_correct ? "Passed (3/3)" : "Needs follow-up"}</div>
      )}
    </div>
  );
}

export function Reception() {
  const [d, setD] = useState({ open: [], resolved: [], missed: [] }), [approved, setApproved] = useState([]), [patients, setPatients] = useState([]), [notes, setNotes] = useState({}), [err, setErr] = useState("");
  const [invPid, setInvPid] = useState(""), [invRole, setInvRole] = useState("patient"), [inviteOut, setInviteOut] = useState(null);
  const [newIds, setNewIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const seenIdsRef = useRef(new Set());

  const load = () => {
    const p1 = api("/reception/alerts").then((res) => {
      const fresh = new Set();
      for (const a of res.open || []) {
        if (seenIdsRef.current.size > 0 && !seenIdsRef.current.has(a.id)) fresh.add(a.id);
        seenIdsRef.current.add(a.id);
      }
      if (fresh.size) setNewIds(fresh);
      setD(res);
    }).catch((e) => setErr(e.message));
    const p2 = api("/staff/approved-patients").then(setApproved).catch((e) => setErr(e.message));
    const p3 = api("/reception/patients").then((p) => { setPatients(p); if (p[0] && !invPid) setInvPid(String(p[0].id)); }).catch((e) => setErr(e.message));
    return Promise.all([p1, p2, p3]).finally(() => setLoading(false));
  };
  const showSkeleton = useMinLoading(loading, 200);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  const markCalled = (id) => api(`/reception/alerts/${id}/call`, { method: "POST", body: { note: notes[id] || "" } }).then(load).catch((e) => setErr(e.message));
  const createInvite = async (e) => {
    e.preventDefault(); setErr(""); setInviteOut(null);
    try {
      const res = await api("/reception/invites", { method: "POST", body: { patient_id: +invPid, role: invRole } });
      setInviteOut(res);
    } catch (x) { setErr(x.message); }
  };

  return (
    <>
      <h2>Reception care alerts</h2>{err && <div className="err">{err}</div>}
      <Card style={{ marginBottom: 16 }}><h3>Open alerts (by severity, then time)</h3>
        {showSkeleton ? (
          <div style={{ display: "grid", gap: 10 }}><Skeleton width="60%" height={24} /><Skeleton width="100%" height={60} /></div>
        ) : d.open.length === 0 && (
          <EmptyState
            title="All clear"
            description="No open red-flag or missed-dose alerts right now."
            action={<CalmEmptySvg />}
          />
        )}
        {d.open.map((a) => (
          <div className={`alert-card ${a.severity === "high" ? "alert-card--high" : "alert-card--warn"} ${newIds.has(a.id) ? "alert-new" : ""}`} key={a.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div className="row">
                <span className="avatar-circle" aria-hidden="true">{initials(a.name)}</span>
                <div>
                  <div><b>{a.name}</b> <span className="m">{a.mrn}</span></div>
                  <div className="m" title={`${a.created_at} UTC`}>{relTime(a.created_at)}</div>
                </div>
              </div>
              <Badge tone={a.severity === "high" ? "danger" : "warning"}>{a.severity.toUpperCase()} · {a.type}</Badge>
            </div>
            <div>“{a.reason}”</div>
            <div className="row">
              <input aria-label={`Call note for ${a.name}`} placeholder="Call note (optional)" value={notes[a.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [a.id]: e.target.value }))} style={{ flex: 1, minWidth: 160 }} />
              <Button variant="primary" onClick={() => markCalled(a.id)}>Called</Button>
            </div>
          </div>
        ))}
      </Card>

      <Card style={{ marginBottom: 16 }}><h3>Resolved alerts</h3>
        {d.resolved.length === 0 && <p className="m">None resolved yet.</p>}
        {d.resolved.map((a) => (
          <div className="dose" key={a.id}>
            <b>{a.name}</b> <span className="m" title={`${a.called_at} UTC`}>{a.mrn} · {a.type} · called {relTime(a.called_at)}</span>
            <span>{a.reason}{a.note ? ` — Note: ${a.note}` : ""}</span>
          </div>
        ))}
      </Card>

      <Card style={{ marginBottom: 16 }}><h3>Invite patient or caregiver</h3>
        <form className="row" onSubmit={createInvite}>
          <select aria-label="Select patient" value={invPid} onChange={(e) => setInvPid(e.target.value)}>
            {patients.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.mrn})</option>)}
          </select>
          <select aria-label="Invite role" value={invRole} onChange={(e) => setInvRole(e.target.value)}>
            <option value="patient">Patient</option>
            <option value="caregiver">Caregiver</option>
          </select>
          <Button variant="primary" disabled={!invPid}>Generate invite code</Button>
        </form>
        {inviteOut && (
          <div className="note" role="status">
            One-time {inviteOut.role} code (shown once, expires in 48h): <strong>{inviteOut.code}</strong>
          </div>
        )}
      </Card>

      <Card style={{ marginBottom: 16 }}><h3>Missed doses today</h3>
        {d.missed.length === 0 && <p className="m">None reported.</p>}
        {d.missed.map((m, i) => <div className="dose" key={i}><b>{m.name}</b> {m.mrn} · {m.medicine} at {m.time}</div>)}
      </Card>

      <Card><h3>Teach-back (approved patients)</h3>
        {approved.length === 0 && <p className="m">No approved consultations yet.</p>}
        {approved.map((item) => <TeachbackRow key={item.consultation_id} item={item} onSaved={load} onErr={setErr} />)}
      </Card>
    </>
  );
}

function StatCard({ label, value, suffix = "%" }) {
  const animated = useCountUp(value ?? 0);
  return (
    <div className="stat-card">
      <div className="stat-val">{value == null ? "—" : `${animated}${suffix}`}</div>
      <div className="m">{label}</div>
    </div>
  );
}

const ACTION_WORDS = {
  login: "Signed in", demo_login: "Signed in", login_failed: "Failed sign-in",
  approve: "Approved a discharge plan", edit_sheet: "Edited a plan", structure: "Drafted a plan",
  dose_taken: "Took a dose", dose_later: "Snoozed a dose", dose_missed_auto: "Missed a dose",
  checkin: "Sent a check-in", checkin_red_flag: "Reported a warning sign",
  dose_alarm_unanswered: "Didn't answer a reminder", dose_later_alarm: "Snoozed a reminder",
  call_alert: "Called a patient", create_invite: "Created an invite", invite_accepted: "Activated an account",
  consent_manual: "Recorded consent", consent_voice: "Recorded consent", consent_declined: "Recorded no consent",
  confirm_med_touch: "Confirmed a medicine", confirm_med_voice: "Confirmed a medicine",
  create_staff_user: "Added a staff member", record_teachback: "Recorded teach-back", appointment_confirmed: "Confirmed a visit",
};

export function Admin() {
  const [rows, setRows] = useState([]), [metrics, setMetrics] = useState(null), [err, setErr] = useState("");
  const [staffName, setStaffName] = useState(""), [staffEmail, setStaffEmail] = useState(""), [staffRole, setStaffRole] = useState("doctor"), [createdStaff, setCreatedStaff] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    const p1 = api("/admin/audit").then(setRows).catch((e) => setErr(e.message));
    const p2 = api("/admin/metrics").then(setMetrics).catch((e) => setErr(e.message));
    return Promise.all([p1, p2]).finally(() => setLoading(false));
  };
  const showSkeleton = useMinLoading(loading, 200);
  useEffect(() => { load(); }, []);

  const addStaff = async (e) => {
    e.preventDefault(); setErr(""); setCreatedStaff(null);
    try {
      const res = await api("/admin/users", { method: "POST", body: { name: staffName, email: staffEmail, role: staffRole } });
      setCreatedStaff(res); setStaffName(""); setStaffEmail("");
      load();
    } catch (x) { setErr(x.message); }
  };

  // Routine page views are logged for compliance but are noise on screen.
  const logRows = rows.filter((r) => !r.action.startsWith("view_")).slice(0, 30);

  return (
    <>
      {err && <div className="err">{err}</div>}
      <Card style={{ marginBottom: 16 }}>
        <h2>Add staff user</h2>
        <form className="row" onSubmit={addStaff}>
          <input aria-label="Staff name" placeholder="Full name" value={staffName} onChange={(e) => setStaffName(e.target.value)} required />
          <input aria-label="Staff email" type="email" placeholder="Email" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} required />
          <select aria-label="Staff role" value={staffRole} onChange={(e) => setStaffRole(e.target.value)}>
            <option value="doctor">Doctor</option>
            <option value="reception">Reception</option>
            <option value="admin">Admin</option>
          </select>
          <Button variant="primary">Create staff user</Button>
        </form>
        {createdStaff && (
          <div className="note" role="status">
            Created {createdStaff.role} <strong>{createdStaff.email}</strong>. Temporary password (shown once): <strong>{createdStaff.temp_password}</strong>
          </div>
        )}
      </Card>

      {showSkeleton && (
        <Card style={{ marginBottom: 16 }}>
          <div style={{ display: "grid", gap: 12 }}><Skeleton width="50%" height={26} /><Skeleton width="100%" height={80} /></div>
        </Card>
      )}
      {!showSkeleton && metrics && (
        <>
          <Card style={{ marginBottom: 16 }}>
            <h2>Approval & safety metrics</h2>
            <div className="stat-grid">
              <StatCard label="Approved unchanged" value={metrics.approved_unchanged_pct} />
              <StatCard label="Median review time" value={metrics.median_time_to_approve_s} suffix=" s" />
              <StatCard label="Reminder ack rate" value={metrics.reminder_ack_rate} />
              <StatCard label="Follow-up confirmed" value={metrics.followup_confirm_rate} />
              <StatCard label="Teach-back pass rate" value={metrics.teachback_pass_rate} />
            </div>
          </Card>

        </>
      )}

      <Card>
        <h2>Recent activity</h2>
        <div className="audit-wrap">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
            <tbody>
              {logRows.map((r, i) => (
                <tr key={i}>
                  <td title={`${r.created_at} UTC`}>{relTime(r.created_at)}</td>
                  <td>{r.actor || "—"}</td>
                  <td>{ACTION_WORDS[r.action] || r.action.replace(/_/g, " ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
