import React from "react";

export default function LiveCaptions({ messages, endRef }) {
  return (
    <div
      style={{
        minHeight: 165,
        maxHeight: 240,
        overflowY: "auto",
        padding: "12px 4px",
        borderTop: "1px solid #E6DFD5",
        borderBottom: "1px solid #E6DFD5",
        marginBottom: 14,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      {messages.length === 0 ? (
        <p style={{ margin: "auto", textAlign: "center", fontSize: 13.5, color: "#787067", maxWidth: 320 }}>
          Tap the orb above to speak naturally with our receptionist, or choose a prompt below.
        </p>
      ) : (
        messages.map((m) => (
          <div
            key={m.id}
            className="caption-in"
            style={{
              alignSelf: m.role === "caller" ? "flex-end" : "flex-start",
              maxWidth: "88%",
              fontSize: m.role === "agent" ? 14.5 : 13.5,
              fontFamily: m.role === "agent" ? "var(--serif)" : "inherit",
              lineHeight: 1.5,
              color: m.role === "caller" ? "#5A534B" : "#141210",
              backgroundColor: m.role === "caller" ? "#EFEAE2" : "transparent",
              padding: m.role === "caller" ? "7px 12px" : "2px 4px",
              borderRadius: 12,
              overflowWrap: "anywhere",
            }}
          >
            {m.text}
          </div>
        ))
      )}
      <div ref={endRef} />
    </div>
  );
}
