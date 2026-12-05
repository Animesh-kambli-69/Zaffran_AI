import React, { useEffect, useState } from "react";
import { backend, fmtTime } from "../api.js";

export default function Settings() {
  const [s, setS] = useState(null);
  const [msg, setMsg] = useState("");
  const [adminKey, setAdminKey] = useState(localStorage.getItem("admin_key") || "");
  const [tickets, setTickets] = useState([]);

  useEffect(() => {
    backend("/api/settings").then(setS).catch((e) => setMsg(e.message));
    backend("/api/handoffs").then((d) => setTickets(d.tickets || [])).catch(() => {});
  }, []);

  async function save(e) {
    e.preventDefault();
    localStorage.setItem("admin_key", adminKey);
    try {
      setS(await backend("/api/settings", { method: "PUT", body: JSON.stringify(s) }));
      setMsg("Settings saved. The agent uses the new greeting on the next call.");
    } catch (err) {
      setMsg(`Save failed: ${err.message}`);
    }
  }

  if (!s) return <div className="card">{msg || "Loading…"}</div>;
  const set = (k) => (e) => setS({ ...s, [k]: e.target.value });
  const base = window.__PUBLIC_AGENT_URL__ || "https://YOUR-PUBLIC-DOMAIN";

  return (
    <div className="grid">
      <section className="card">
        <h2>Phone & Agent Settings</h2>
        <form className="rag-form" onSubmit={save}>
          <label>Clinic name<input type="text" value={s.clinic_name} onChange={set("clinic_name")} /></label>
          <label>AI agent phone number (E.164, e.g. +14155550123)
            <input type="text" value={s.agent_phone_number} onChange={set("agent_phone_number")} placeholder="+14155550123" />
          </label>
          <label>Human transfer number (where handoffs are dialed)
            <input type="text" value={s.human_transfer_number} onChange={set("human_transfer_number")} placeholder="+14155550999" />
          </label>
          <label>Greeting
            <textarea rows={4} value={s.greeting} onChange={set("greeting")} />
          </label>
          <label>Max silent turns before hanging up
            <input type="number" min="0" max="5" value={s.max_silence_retries} onChange={(e) => setS({ ...s, max_silence_retries: Number(e.target.value) })} />
          </label>
          <label>Admin key (only if the backend has ADMIN_API_KEY set)
            <input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} />
          </label>
          <button className="btn btn-accent" type="submit">Save Settings</button>
          {msg && <p className="status-line">{msg}</p>}
        </form>
      </section>

      <aside className="side-stack">
        <section className="card">
          <h2>Connect Your Number (Twilio)</h2>
          <ol className="steps">
            <li>Buy/verify a Twilio number and enter it on the left.</li>
            <li>Deploy the agent on a public HTTPS URL (or run <code>ngrok http 8002</code>) and set <code>PUBLIC_BASE_URL</code>.</li>
            <li>In Twilio Console → Phone Numbers → your number → Voice: <strong>A call comes in</strong> → Webhook, POST:
              <pre>{base}/twilio/voice</pre></li>
            <li>Set <strong>Call status changes</strong> to <pre>{base}/twilio/status</pre></li>
            <li>Set <code>TWILIO_AUTH_TOKEN</code> so webhook signatures are verified.</li>
            <li>Call the number to test.</li>
          </ol>
        </section>
        <section className="card">
          <h2>Human Handoff Tickets ({tickets.length})</h2>
          <ul className="log-list">
            {tickets.map((t) => (
              <li key={t.id}><strong>{t.id}</strong> • {t.transfer_status} • {fmtTime(t.created_at)}<div className="muted">{t.reason}</div></li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}
