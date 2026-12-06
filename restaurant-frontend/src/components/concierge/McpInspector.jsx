import React, { useState } from "react";
import { Terminal } from "lucide-react";

export default function McpInspector({ toolTrace }) {
  const [open, setOpen] = useState(false);

  return (
    <div style={{ marginTop: 14, paddingTop: 10, borderTop: "1px solid #E6DFD5" }}>
      <button
        type="button"
        onClick={() => setOpen((s) => !s)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          background: "transparent",
          border: "none",
          color: "#787067",
          fontSize: 11.5,
          fontWeight: 600,
          cursor: "pointer",
          padding: 0,
        }}
      >
        <Terminal size={12} /> {open ? "Hide MCP Inspector" : `Developer / MCP Inspector (${toolTrace.length})`}
      </button>
      {open && (
        <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, maxHeight: 130, overflowY: "auto", fontSize: 11.5 }}>
          {toolTrace.length === 0 ? (
            <li style={{ color: "#787067" }}>No MCP tool calls yet.</li>
          ) : (
            toolTrace.map((t, idx) => (
              <li key={idx} style={{ padding: "4px 0", borderBottom: "1px solid #EFEAE2", color: "#433D37" }}>
                <strong style={{ color: t.ok ? "#1F5E48" : "#B91C1C" }}>[{t.ok ? "OK" : "ERR"}]</strong> {t.tool} ({t.via}) — {t.detail}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
