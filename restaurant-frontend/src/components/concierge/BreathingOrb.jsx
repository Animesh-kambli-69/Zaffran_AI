import React from "react";
import { Mic, Volume2 } from "lucide-react";

/**
 * Organic ambient breathing orb reflecting AI concierge state.
 * Uses pure CSS animation (no competing getUserMedia lock) so SpeechRecognition
 * has exclusive, reliable access to the browser microphone on Windows/Chrome.
 */
export default function BreathingOrb({ state = "idle", onClick }) {
  // state: "idle" | "ready" | "listening" | "thinking" | "speaking"
  const labels = {
    idle: "Tap to connect with the Host Desk",
    ready: "Tap to speak",
    listening: "Listening... speak now",
    thinking: "Checking floor plan...",
    speaking: "Speaking — tap anytime to interrupt",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "20px 0 12px" }}>
      <button
        type="button"
        onClick={onClick}
        aria-label={labels[state]}
        style={{
          position: "relative",
          width: 132,
          height: 132,
          borderRadius: "50%",
          border: "none",
          background: "transparent",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {/* Outer reactive halo */}
        <span
          className={state === "listening" || state === "speaking" ? "orb-breathe" : ""}
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "50%",
            background:
              state === "listening"
                ? "radial-gradient(circle, rgba(217,107,39,0.42) 0%, rgba(217,107,39,0) 72%)"
                : state === "speaking"
                  ? "radial-gradient(circle, rgba(20,18,16,0.22) 0%, rgba(217,107,39,0.14) 45%, rgba(217,107,39,0) 72%)"
                  : "radial-gradient(circle, rgba(217,107,39,0.16) 0%, rgba(217,107,39,0) 72%)",
          }}
        />
        {/* Inner tactile ceramic orb */}
        <span
          className={state === "ready" || state === "listening" || state === "speaking" || state === "thinking" ? "orb-breathe" : ""}
          style={{
            position: "relative",
            width: 86,
            height: 86,
            borderRadius: "50%",
            background:
              state === "listening"
                ? "radial-gradient(circle at 30% 30%, #F08A4B, #D96B27 65%, #A64B14)"
                : state === "idle"
                  ? "radial-gradient(circle at 30% 30%, #2D2925, #12131A)"
                  : "radial-gradient(circle at 30% 30%, #E07D3F, #C45B1C 70%, #8A3C0E)",
            boxShadow: "0 12px 30px rgba(20, 18, 16, 0.22), inset 0 1px 1px rgba(255,255,255,0.28)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#FAF6F0",
          }}
        >
          {state === "speaking" ? <Volume2 size={26} strokeWidth={1.75} /> : <Mic size={26} strokeWidth={1.75} />}
        </span>
      </button>

      <div
        style={{
          marginTop: 10,
          fontSize: 13,
          fontWeight: 600,
          letterSpacing: "0.02em",
          color: state === "listening" ? "#D96B27" : "#5A534B",
        }}
      >
        {labels[state]}
      </div>
    </div>
  );
}
