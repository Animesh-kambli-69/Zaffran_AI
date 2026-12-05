import React from "react";
import { Sparkles } from "lucide-react";

export default function ResortInfoCard({ info, onClick }) {
  return (
    <div
      onClick={onClick}
      style={{
        backgroundColor: "#FFFFFF",
        borderRadius: 14,
        border: "1px solid #E5EAE7",
        padding: "16px 18px",
        marginBottom: 12,
        cursor: "pointer",
        boxShadow: "0 2px 6px rgba(23,32,28,0.03)",
        transition: "transform 0.15s, border-color 0.15s",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = "#167A65";
        e.currentTarget.style.transform = "translateY(-1px)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = "#E5EAE7";
        e.currentTarget.style.transform = "translateY(0)";
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
        <div style={{ minWidth: 0, flex: "1 1 160px" }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "#167A65", textTransform: "uppercase", letterSpacing: "0.04em" }}>
            {info.category}
          </span>
          <h4 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 15.5, fontWeight: 700, color: "#17201C", margin: "2px 0 0" }}>
            {info.title}
          </h4>
        </div>
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, maxWidth: "100%" }}>
          {info.badge && (
            <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 6, backgroundColor: "#F0F7F4", color: "#167A65", maxWidth: "100%", whiteSpace: "normal", wordBreak: "break-word" }}>
              {info.badge}
            </span>
          )}
          {info.price && (
            <span style={{ fontSize: 14, fontWeight: 800, color: "#17201C", whiteSpace: "nowrap" }}>{info.price}</span>
          )}
        </div>
      </div>
      <p style={{ fontSize: 13, color: "#66716C", margin: "0 0 8px", lineHeight: 1.5 }}>{info.description}</p>
      <div style={{ fontSize: 12, fontWeight: 600, color: "#5B63C7", display: "inline-flex", alignItems: "center", gap: 5 }}>
        <Sparkles size={13} /> Ask AI Voice Receptionist about this ›
      </div>
    </div>
  );
}
