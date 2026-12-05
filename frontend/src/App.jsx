import React, { useEffect, useState } from "react";
import { getAdminKey, setAdminKey } from "./api.js";
import Dashboard from "./pages/Dashboard.jsx";
import Calls from "./pages/Calls.jsx";
import Appointments from "./pages/Appointments.jsx";
import KnowledgeBase from "./pages/KnowledgeBase.jsx";
import AssistantConfig from "./pages/AssistantConfig.jsx";
import AuditAndWaitlist from "./pages/AuditAndWaitlist.jsx";
import SelfImprove from "./pages/SelfImprove.jsx";
import VoiceConsole from "./pages/VoiceConsole.jsx";
import Settings from "./pages/Settings.jsx";

const PAGES = [
  { id: "dashboard", label: "Overview", el: Dashboard },
  { id: "appointments", label: "Reservations & Check-In", el: Appointments },
  { id: "audit", label: "Waitlist & Audit", el: AuditAndWaitlist },
  { id: "calls", label: "Call History", el: Calls },
  { id: "knowledge", label: "Menu & Knowledge", el: KnowledgeBase },
  { id: "improve", label: "Self-Improvement", el: SelfImprove },
  { id: "assistant", label: "Voice & Integrations", el: AssistantConfig },
  { id: "console", label: "Live Voice Test", el: VoiceConsole },
  { id: "settings", label: "Settings", el: Settings },
];

function currentPage() {
  const id = window.location.hash.replace("#/", "");
  return PAGES.find((p) => p.id === id) ? id : "dashboard";
}

class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return <div className="card err">Something went wrong: {String(this.state.error.message)}</div>;
    }
    return this.props.children;
  }
}

export default function App() {
  const [page, setPage] = useState(currentPage());
  const [authNeeded, setAuthNeeded] = useState(false);
  const [keyInput, setKeyInput] = useState(getAdminKey());
  const [sessionEpoch, setSessionEpoch] = useState(0);

  useEffect(() => {
    const onHash = () => setPage(currentPage());
    const onAuth = () => setAuthNeeded(true);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("auth-required", onAuth);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("auth-required", onAuth);
    };
  }, []);

  function handleLogin(e) {
    e.preventDefault();
    setAdminKey(keyInput.trim());
    setAuthNeeded(false);
    setSessionEpoch((n) => n + 1);
  }

  function handleSignOut() {
    setAdminKey("");
    setKeyInput("");
    setAuthNeeded(true);
  }

  const active = PAGES.find((p) => p.id === page) || PAGES[0];
  const Page = active.el;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <h1>Zaffran &amp; Clay</h1>
          <p className="brand-sub">Bandra West host desk</p>
        </div>

        <nav className="side-nav" aria-label="Operations navigation">
          {PAGES.map((p) => (
            <a
              key={p.id}
              href={`#/${p.id}`}
              className={`nav-link ${page === p.id ? "nav-active" : ""}`}
            >
              {p.label}
            </a>
          ))}
        </nav>

        <div className="sidebar-footer">
          {getAdminKey() && (
            <button className="btn-ghost" onClick={handleSignOut}>
              Sign out
            </button>
          )}
        </div>
      </aside>

      <div className="workspace">
        <header className="workspace-header">
          <h2>{active.label}</h2>
        </header>
        <div className="page">
          <ErrorBoundary key={`${page}-${sessionEpoch}`}>
            <Page />
          </ErrorBoundary>
        </div>
      </div>

      {authNeeded && (
        <div className="modal-backdrop">
          <form className="card modal-card" onSubmit={handleLogin}>
            <h2>Sign in to host console</h2>
            <p className="muted">Enter your admin API key to manage reservations and knowledge files.</p>
            <input
              type="password"
              placeholder="Admin API key"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              autoFocus
              required
            />
            <button className="btn btn-primary" type="submit">Unlock console</button>
          </form>
        </div>
      )}
    </div>
  );
}
