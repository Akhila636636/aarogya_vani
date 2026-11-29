import { useEffect, useState } from "react";
import { api } from "./api.js";

export function Nurse() {
  const [d, setD] = useState({ redFlags: [], missed: [] }), [err, setErr] = useState("");
  const load = () => api("/nurse/alerts").then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  const ack = (id) => api(`/nurse/alerts/${id}/ack`, { method: "POST" }).then(load).catch((e) => setErr(e.message));
  return (
    <>
      <h2>Care alerts</h2>{err && <div className="err">{err}</div>}
      <div className="card"><h3>Warning words in check-ins</h3>
        {d.redFlags.length === 0 && <p className="m">No open alerts.</p>}
        {d.redFlags.map((a) => (
          <div className="dose" key={a.id}><div><b>{a.name}</b> <span className="m small">{a.mrn} · {a.created_at} UTC</span><div>“{a.text}”</div></div><button onClick={() => ack(a.id)}>Mark seen</button></div>
        ))}
      </div>
      <div className="card"><h3>Missed doses today</h3>
        {d.missed.length === 0 && <p className="m">None reported.</p>}
        {d.missed.map((m, i) => <div className="dose" key={i}><b>{m.name}</b> {m.mrn} · {m.medicine} at {m.time}</div>)}
      </div>
    </>
  );
}

export function Admin() {
  const [rows, setRows] = useState([]), [err, setErr] = useState("");
  useEffect(() => { api("/admin/audit").then(setRows).catch((e) => setErr(e.message)); }, []);
  return (
    <div className="card"><h2>Access log</h2><p className="m small">Every sign-in, view, edit and approval, newest first.</p>{err && <div className="err">{err}</div>}
      <div style={{ overflowX: "auto" }}><table><thead><tr><th>Time (UTC)</th><th>Who</th><th>Action</th><th>Record</th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}><td>{r.created_at}</td><td>{r.actor || "—"} ({r.role || "none"})</td><td>{r.action}</td><td>{r.entity ? `${r.entity} #${r.entity_id}` : ""}</td></tr>)}</tbody></table></div>
    </div>
  );
}
