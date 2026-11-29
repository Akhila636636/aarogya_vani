import { useState } from "react";
import { api, setToken } from "./api.js";
import Doctor from "./Doctor.jsx";
import Patient from "./Patient.jsx";
import { Nurse, Admin } from "./Staff.jsx";

function Login({ onIn }) {
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { const r = await api("/login", { method: "POST", body: { email, password } }); setToken(r.token); onIn(r.user); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <main style={{ maxWidth: 440 }}>
      <h1 style={{ marginTop: 48 }}>Aarogya Vani</h1>
      <p className="m">Doctors speak. Patients hear it in their own language. Sign in with the account your hospital gave you.</p>
      <form className="card" onSubmit={submit}>
        <label htmlFor="e">Email</label><input id="e" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <label htmlFor="p">Password</label><input id="p" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {err && <div className="err" role="alert">{err}</div>}
        <p><button className="p" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button></p>
      </form>
    </main>
  );
}

export default function App() {
  const [user, setUser] = useState(() => { try { return JSON.parse(sessionStorage.getItem("av_user")); } catch { return null; } });
  if (!user) return <Login onIn={(u) => { sessionStorage.setItem("av_user", JSON.stringify(u)); setUser(u); }} />;
  const out = () => { setToken(""); sessionStorage.removeItem("av_user"); setUser(null); };
  const View = { doctor: Doctor, patient: Patient, nurse: Nurse, admin: Admin }[user.role];
  return (
    <>
      <header><h1>Aarogya Vani</h1><div className="row"><span>{user.name} · {user.role}</span><button onClick={out}>Sign out</button></div></header>
      <main><View user={user} /></main>
    </>
  );
}
