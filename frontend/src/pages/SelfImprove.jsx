import React, { useEffect, useState } from "react";
import { agent, fmtTime } from "../api.js";

export default function SelfImprove() {
  const [proposals, setProposals] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const res = await agent("/api/improvement/proposals");
      setProposals(res.proposals || []);
    } catch (e) {
      setStatusMsg(`Could not load proposals: ${e.message}`);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function runAnalysis() {
    setBusy(true);
    setStatusMsg("Scanning failed and escalated call transcripts for recurring gaps...");
    try {
      const res = await agent("/api/improvement/analyze", { method: "POST" });
      setProposals(res.proposals || []);
      setStatusMsg(`Generated ${res.created} new draft improvement proposal(s) awaiting operator approval.`);
    } catch (e) {
      setStatusMsg(`Analysis failed: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function approve(p) {
    setBusy(true);
    try {
      const content = drafts[p.id] !== undefined ? drafts[p.id] : p.draft_content;
      const res = await agent(`/api/improvement/proposals/${p.id}/approve`, {
        method: "POST",
        body: JSON.stringify({ content }),
      });
      setProposals(res.proposals || []);
      setStatusMsg(`Approved & deployed "${p.filename}" to RAG knowledge base (cache invalidated).`);
    } catch (e) {
      setStatusMsg(`Approval failed: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function rollback(p) {
    setBusy(true);
    try {
      const res = await agent(`/api/improvement/proposals/${p.id}/rollback`, { method: "POST" });
      setProposals(res.proposals || []);
      setStatusMsg(`Rolled back "${p.filename}" and re-indexed RAG.`);
    } catch (e) {
      setStatusMsg(`Rollback failed: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <section className="card">
        <div className="card-header">
          <div>
            <h2>Controlled Self-Improvement Loop</h2>
            <p className="muted" style={{ margin: "4px 0 0" }}>
              Analyzes failed or escalated call transcripts, groups knowledge gaps into themes, drafts a KB fix + regression test, and requires human approval before deploying.
            </p>
          </div>
          <button className="btn btn-primary" onClick={runAnalysis} disabled={busy}>
            {busy ? "Working..." : "Analyze Call Transcripts"}
          </button>
        </div>
        {statusMsg && <p className="status-line">{statusMsg}</p>}
      </section>

      {proposals.length === 0 ? (
        <div className="card muted">
          No improvement proposals yet. Click <strong>Analyze Call Transcripts</strong> to scan for knowledge gaps.
        </div>
      ) : (
        proposals.map((p) => (
          <section key={p.id} className="card">
            <div className="card-header">
              <div>
                <h2>{p.theme} — {p.filename}</h2>
                <span className="muted">{p.id} • {fmtTime(p.created_at)}</span>
              </div>
              <span className={`badge ${p.status === "approved_deployed" ? "badge-on" : "badge-off"}`}>
                {p.status.replace("_", " ")}
              </span>
            </div>

            <div className="grid" style={{ marginTop: 12 }}>
              <div>
                <h3>Recurring caller questions</h3>
                <ul className="log-list" style={{ marginBottom: 12 }}>
                  {(p.examples || []).map((ex, i) => (
                    <li key={i}>&ldquo;{ex}&rdquo;</li>
                  ))}
                </ul>

                <h3>Draft Knowledge Base fix (editable before approval)</h3>
                <textarea
                  rows={6}
                  style={{ width: "100%" }}
                  value={drafts[p.id] !== undefined ? drafts[p.id] : p.draft_content}
                  disabled={p.status === "approved_deployed"}
                  onChange={(e) => setDrafts({ ...drafts, [p.id]: e.target.value })}
                />
              </div>

              <div>
                <h3>Auto-generated regression test</h3>
                <pre style={{ background: "var(--surface)", border: "1px solid var(--rule)", padding: 12, borderRadius: 8, overflowX: "auto", fontSize: 12 }}>
                  {p.regression_test}
                </pre>

                <div className="controls" style={{ marginTop: 14 }}>
                  {p.status !== "approved_deployed" ? (
                    <button className="btn btn-primary" disabled={busy} onClick={() => approve(p)}>
                      Approve &amp; Deploy to RAG
                    </button>
                  ) : (
                    <button className="btn btn-danger-small" disabled={busy} onClick={() => rollback(p)}>
                      Rollback Deployment
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
        ))
      )}
    </div>
  );
}
