import React, { useEffect, useState } from "react";
import { agent, fmtTime } from "../api.js";

const EDGE_VOICES = [
  "en-US-AriaNeural",
  "en-US-GuyNeural",
  "en-US-JennyNeural",
  "en-GB-SoniaNeural",
  "en-IN-NeerjaNeural",
];

export default function AssistantConfig() {
  const [profile, setProfile] = useState(null);
  const [tools, setTools] = useState([]);
  const [webhooks, setWebhooks] = useState([]);
  const [logs, setLogs] = useState([]);
  const [msg, setMsg] = useState("");

  const [newTool, setNewTool] = useState({ name: "", description: "", url: "", method: "POST" });
  const [newWh, setNewWh] = useState({ name: "", url: "", events: "call.completed, handoff.triggered" });

  async function load() {
    try {
      const d = await agent("/api/assistant/config");
      setProfile(d.profile);
      setTools(d.custom_tools || []);
      setWebhooks(d.webhooks || []);
      setLogs(d.webhook_logs || []);
    } catch (e) {
      setMsg(`Could not load assistant config: ${e.message}`);
    }
  }

  useEffect(() => { load(); }, []);

  async function saveProfile(e) {
    e.preventDefault();
    try {
      const res = await agent("/api/assistant/config", {
        method: "PUT",
        body: JSON.stringify({
          ...profile,
          temperature: Number(profile.temperature),
          tags: Array.isArray(profile.tags) ? profile.tags : String(profile.tags || "").split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      setProfile(res.profile);
      setMsg("Assistant profile & voice settings saved.");
    } catch (err) {
      setMsg(`Save failed: ${err.message}`);
    }
  }

  async function addTool(e) {
    e.preventDefault();
    try {
      const res = await agent("/api/assistant/tools", { method: "POST", body: JSON.stringify(newTool) });
      setTools(res.custom_tools || []);
      setNewTool({ name: "", description: "", url: "", method: "POST" });
      setMsg(`Custom tool "${res.tool.name}" registered.`);
    } catch (err) {
      setMsg(`Add tool failed: ${err.message}`);
    }
  }

  async function deleteTool(id) {
    const res = await agent(`/api/assistant/tools/${id}`, { method: "DELETE" });
    setTools(res.custom_tools || []);
  }

  async function addWebhook(e) {
    e.preventDefault();
    try {
      const events = newWh.events.split(",").map((s) => s.trim()).filter(Boolean);
      const res = await agent("/api/assistant/webhooks", {
        method: "POST",
        body: JSON.stringify({ name: newWh.name, url: newWh.url, events }),
      });
      setWebhooks(res.webhooks || []);
      setNewWh({ name: "", url: "", events: "call.completed, handoff.triggered" });
      setMsg(`Webhook "${res.webhook.name}" added.`);
    } catch (err) {
      setMsg(`Add webhook failed: ${err.message}`);
    }
  }

  async function deleteWebhook(id) {
    const res = await agent(`/api/assistant/webhooks/${id}`, { method: "DELETE" });
    setWebhooks(res.webhooks || []);
  }

  async function testWebhook(id) {
    setMsg("Sending test webhook event...");
    try {
      const res = await agent(`/api/assistant/webhooks/${id}/test`, { method: "POST" });
      setLogs(res.webhook_logs || []);
      setMsg(`Test delivery: ${res.log.ok ? "OK" : "FAILED"} (HTTP ${res.log.status_code}, ${res.log.latency_ms} ms)`);
    } catch (err) {
      setMsg(`Test failed: ${err.message}`);
    }
  }

  if (!profile) return <div className="card">{msg || "Loading assistant configuration..."}</div>;

  return (
    <div className="grid">
      {/* Left: Assistant Persona & Voice + Custom HTTP Tools */}
      <section className="side-stack">
        <div className="card">
          <h2>Assistant Profile & Voice Behavior</h2>
          {msg && <p className="status-line">{msg}</p>}
          <form className="rag-form" onSubmit={saveProfile}>
            <label>
              Assistant Name
              <input type="text" value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
            </label>
            <label>
              Persona Instructions
              <textarea rows={3} value={profile.persona_instructions} onChange={(e) => setProfile({ ...profile, persona_instructions: e.target.value })} />
            </label>
            <label>
              Free Neural Voice (edge-tts)
              <select value={profile.tts_voice} onChange={(e) => setProfile({ ...profile, tts_voice: e.target.value })}>
                {EDGE_VOICES.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
            <label>
              LLM Temperature ({profile.temperature})
              <input type="range" min="0" max="1" step="0.1" value={profile.temperature} onChange={(e) => setProfile({ ...profile, temperature: Number(e.target.value) })} />
            </label>
            <label>
              Tags (comma-separated)
              <input
                type="text"
                value={Array.isArray(profile.tags) ? profile.tags.join(", ") : profile.tags}
                onChange={(e) => setProfile({ ...profile, tags: e.target.value })}
              />
            </label>
            <button className="btn btn-accent" type="submit">Save Assistant Profile</button>
          </form>
        </div>

        <div className="card">
          <h2>Custom HTTP Tools ({tools.length})</h2>
          <form className="rag-form" onSubmit={addTool}>
            <input type="text" placeholder="Tool name (e.g., check_insurance)" value={newTool.name} onChange={(e) => setNewTool({ ...newTool, name: e.target.value })} required />
            <input type="text" placeholder="Description for the AI" value={newTool.description} onChange={(e) => setNewTool({ ...newTool, description: e.target.value })} required />
            <div className="text-input-row">
              <select value={newTool.method} onChange={(e) => setNewTool({ ...newTool, method: e.target.value })}>
                <option value="POST">POST</option>
                <option value="GET">GET</option>
              </select>
              <input type="text" placeholder="https://api.example.com/tool" value={newTool.url} onChange={(e) => setNewTool({ ...newTool, url: e.target.value })} required />
              <button className="btn btn-primary" type="submit">Add</button>
            </div>
          </form>
          <ul className="log-list" style={{ marginTop: "0.75rem" }}>
            {tools.map((t) => (
              <li key={t.id} className="rag-doc-item">
                <div>
                  <strong>{t.name}</strong> <span className="muted">({t.method} {t.url})</span>
                  <div className="doc-preview">{t.description}</div>
                </div>
                <button className="btn btn-danger-small" onClick={() => deleteTool(t.id)}>Delete</button>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Right: Post-Call Event Webhooks & Delivery Logs */}
      <aside className="side-stack">
        <section className="card">
          <h2>Event Webhooks ({webhooks.length})</h2>
          <form className="rag-form" onSubmit={addWebhook}>
            <input type="text" placeholder="Webhook name (e.g., Slack Alerts)" value={newWh.name} onChange={(e) => setNewWh({ ...newWh, name: e.target.value })} required />
            <input type="text" placeholder="https://hooks.example.com/events" value={newWh.url} onChange={(e) => setNewWh({ ...newWh, url: e.target.value })} required />
            <input type="text" placeholder="Events (call.completed, handoff.triggered)" value={newWh.events} onChange={(e) => setNewWh({ ...newWh, events: e.target.value })} />
            <button className="btn btn-primary" type="submit">Register Webhook</button>
          </form>
          <ul className="log-list" style={{ marginTop: "0.75rem" }}>
            {webhooks.map((w) => (
              <li key={w.id} className="rag-doc-item">
                <div>
                  <strong>{w.name}</strong>
                  <div className="doc-preview">{w.url} • {(w.events || []).join(", ")}</div>
                </div>
                <div style={{ display: "flex", gap: "0.35rem" }}>
                  <button className="btn btn-small" onClick={() => testWebhook(w.id)}>Test</button>
                  <button className="btn btn-danger-small" onClick={() => deleteWebhook(w.id)}>Delete</button>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <div className="card-header">
            <h2>Webhook Delivery Logs ({logs.length})</h2>
            <button className="btn btn-small" onClick={load}>Refresh</button>
          </div>
          <ul className="log-list">
            {logs.length === 0 ? (
              <li className="muted">No webhook deliveries yet. Click "Test" on any webhook above.</li>
            ) : (
              logs.map((l) => (
                <li key={l.id}>
                  <span className={l.ok ? "ok" : "err"}>[{l.ok ? `HTTP ${l.status_code}` : "ERR"}]</span>{" "}
                  <strong>{l.webhook_name}</strong> • {l.event} ({l.latency_ms} ms)
                  <div className="muted">{fmtTime(l.timestamp)} — {l.detail}</div>
                </li>
              ))
            )}
          </ul>
        </section>
      </aside>
    </div>
  );
}
