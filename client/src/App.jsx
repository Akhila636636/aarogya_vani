import { useEffect, useState } from "react";
import { api, setToken } from "./api.js";
import Doctor from "./Doctor.jsx";
import Patient from "./Patient.jsx";
import { Reception, Admin } from "./Staff.jsx";
import SpokenBanner from "./SpokenBanner.jsx";
import { LANGS } from "./voice.js";
import { Banner, Button, Card, Field, LoginIllustration, Logo } from "./ui/index.jsx";
import { withViewTransition } from "./ui/motion.js";
import UiShowcase from "./ui/UiShowcase.jsx";

function Login({ onIn }) {
  const [mode, setMode] = useState("login"); // "login" | "invite"
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [code, setCode] = useState(""), [name, setName] = useState("");
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState([]);

  useEffect(() => {
    api("/demo-accounts").then((r) => { if (r.enabled && Array.isArray(r.accounts)) setDemoAccounts(r.accounts); }).catch(() => {});
  }, []);

  const submitLogin = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { const r = await api("/login", { method: "POST", body: { email, password } }); setToken(r.token); onIn(r.user); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };

  const demoLogin = async (email) => {
    setBusy(true); setErr("");
    try { const r = await api("/demo-login", { method: "POST", body: { email } }); setToken(r.token); onIn(r.user); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };

  const submitInvite = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { const r = await api("/invites/accept", { method: "POST", body: { code, email, password, name } }); setToken(r.token); onIn(r.user); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };

  return (
    <div className="login-shell">
      <section className="login-hero">
        <Logo />
        <LoginIllustration />
        <h1 className="login-tagline">Clear discharge care, spoken in your patient’s language.</h1>
        <p className="login-sub">Doctors review and approve every word before anything reaches a patient or caregiver.</p>
      </section>

      <section>
        {mode === "login" ? (
          <Card>
            <form onSubmit={submitLogin}>
              <h2>Sign in</h2>
              <Field id="e" label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
              <Field id="p" label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={err || undefined} required />
              <div className="row" style={{ marginTop: 16 }}>
                <Button variant="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
                <Button type="button" variant="ghost" onClick={() => withViewTransition(() => { setMode("invite"); setErr(""); setPassword(""); })}>I have an invite code</Button>
              </div>
            </form>
          </Card>
        ) : (
          <Card>
            <form onSubmit={submitInvite}>
              <h2>Activate with invite code</h2>
              <Field id="ic" label="8-character invite code" value={code} onChange={(e) => setCode(e.target.value)} required />
              <Field id="ie" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              <Field id="in" label="Your name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
              <Field id="ip" label="New password (min 10 chars)" type="password" minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={err || undefined} required />
              <div className="row" style={{ marginTop: 16 }}>
                <Button variant="primary" disabled={busy}>{busy ? "Activating…" : "Create account and sign in"}</Button>
                <Button type="button" variant="ghost" onClick={() => withViewTransition(() => { setMode("login"); setErr(""); })}>Back to sign in</Button>
              </div>
            </form>
          </Card>
        )}

        {demoAccounts.length > 0 && (
          <Card style={{ marginTop: 16 }}>
            <h2>Try the demo</h2>
            <p className="login-sub">One click, no password. Demo data only.</p>
            <div className="row">
              {demoAccounts.map((a) => (
                <Button key={a.email} type="button" variant="secondary" disabled={busy} onClick={() => demoLogin(a.email)}>
                  {a.role === "patient" ? `Patient: ${a.name} (${LANGS[a.language] || a.language})` : `${a.role[0].toUpperCase()}${a.role.slice(1)}`}
                </Button>
              ))}
            </div>
          </Card>
        )}
      </section>
    </div>
  );
}

function ForcePasswordChange({ onDone, onOut }) {
  const [cur, setCur] = useState(""), [nextPw, setNextPw] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = await api("/auth/change-password", { method: "POST", body: { current_password: cur, new_password: nextPw } });
      onDone(r.user);
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <main style={{ maxWidth: 480 }}>
      <Card>
        <form onSubmit={submit}>
          <h2>Change your temporary password</h2>
          <Banner tone="info">Your account requires a new password (at least 10 characters) before continuing.</Banner>
          <Field id="cp" label="Temporary password" type="password" value={cur} onChange={(e) => setCur(e.target.value)} required />
          <Field id="np" label="New password (min 10 chars)" type="password" minLength={10} value={nextPw} onChange={(e) => setNextPw(e.target.value)} error={err || undefined} required />
          <div className="row" style={{ marginTop: 16 }}>
            <Button variant="primary" disabled={busy}>{busy ? "Saving…" : "Update password"}</Button>
            <Button type="button" variant="ghost" onClick={onOut}>Sign out</Button>
          </div>
        </form>
      </Card>
    </main>
  );
}

export default function App() {
  if (window.location.pathname === "/ui") return <UiShowcase />;
  const [user, setUser] = useState(() => { try { return JSON.parse(sessionStorage.getItem("av_user")); } catch { return null; } });
  const saveUser = (u) => withViewTransition(() => { sessionStorage.setItem("av_user", JSON.stringify(u)); setUser(u); });
  if (!user) return <Login onIn={saveUser} />;
  const out = () => withViewTransition(() => { setToken(""); sessionStorage.removeItem("av_user"); setUser(null); });
  if (user.must_change_password) return <ForcePasswordChange onDone={saveUser} onOut={out} />;
  const View = { doctor: Doctor, patient: Patient, caregiver: Patient, reception: Reception, admin: Admin }[user.role];
  return (
    <>
      <header><Logo inverted /><div className="row"><span>{user.name} · {user.role}</span><button onClick={out}>Sign out</button></div></header>
      <main><SpokenBanner /><View user={user} /></main>
    </>
  );
}
