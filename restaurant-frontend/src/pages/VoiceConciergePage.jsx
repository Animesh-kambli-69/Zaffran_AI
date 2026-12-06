import React, { useState } from "react";
import { PhoneOff, Send, UtensilsCrossed, Map } from "lucide-react";

import GuestLayout from "../components/layout/GuestLayout";
import BreathingOrb from "../components/concierge/BreathingOrb";
import FloorPlan from "../components/concierge/FloorPlan";
import ReservationPass from "../components/concierge/ReservationPass";
import QrPassCard from "../components/concierge/QrPassCard";
import DietaryMenuPanel from "../components/concierge/DietaryMenuPanel";
import LiveCaptions from "../components/concierge/LiveCaptions";
import McpInspector from "../components/concierge/McpInspector";
import { useVoiceConcierge } from "../hooks/useVoiceConcierge";
import { fmtTimer } from "../utils/conciergeAudio";

const QUICK_PROMPTS = [
  "Table for 4 tomorrow at 8:30 PM",
  "कल रात 9 बजे के लिए 2 लोगों की टेबल बुक करें",
  "उद्या संध्याकाळी ८ वाजता ४ जणांसाठी टेबल बुक करा",
  "Jain food options kya hain?",
];

const LANGUAGES = [
  { id: "en-IN", label: "EN" },
  { id: "hi-IN", label: "हिंदी" },
  { id: "mr-IN", label: "मराठी" },
  { id: "auto", label: "Auto" },
];

export default function VoiceConciergePage() {
  const [inputText, setInputText] = useState("");
  const vc = useVoiceConcierge();

  return (
    <GuestLayout title="Host & Concierge Desk">
      <div className="concierge-grid">
        {/* LEFT: Editorial Voice Concierge */}
        <section style={{ backgroundColor: "#FAF7F2", border: "1px solid #E6DFD5", borderRadius: 20, padding: 20, boxShadow: "0 8px 30px rgba(20, 18, 16, 0.05)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
            <div>
              <div style={{ fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase", color: "#D96B27", fontWeight: 700 }}>
                Zaffran &amp; Clay · Bandra West, Mumbai
              </div>
              <h2 style={{ fontFamily: "var(--serif)", fontSize: 28, fontWeight: 600, color: "#12131A", margin: "2px 0 0" }}>
                Voice Concierge
              </h2>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <div style={{ display: "inline-flex", padding: 3, borderRadius: 999, backgroundColor: "#EFE8DC", border: "1px solid #E5DCD0" }}>
                {LANGUAGES.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => vc.setLang(l.id)}
                    style={{
                      padding: "4px 9px", borderRadius: 999, border: "none",
                      backgroundColor: vc.lang === l.id ? "#12131A" : "transparent",
                      color: vc.lang === l.id ? "#FAF6F0" : "#5A534B",
                      fontSize: 11, fontWeight: 700, cursor: "pointer",
                    }}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
              {vc.messages.length > 0 && (
                <button
                  type="button"
                  onClick={vc.clearChat}
                  style={{ padding: "5px 10px", borderRadius: 999, border: "1px solid #E5DCD0", backgroundColor: "#FFFFFF", color: "#6E655D", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}
                >
                  Clear Chat
                </button>
              )}
              {vc.connected && (
                <>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#1F5E48", backgroundColor: "#E6F0EA", padding: "5px 10px", borderRadius: 999 }}>
                    Live {fmtTimer(vc.callSeconds)}
                  </span>
                  <button
                    type="button"
                    onClick={() => vc.setHandsFree((h) => !h)}
                    style={{
                      padding: "5px 10px", borderRadius: 999,
                      border: `1px solid ${vc.handsFree ? "#D96B27" : "#E5DCD0"}`,
                      backgroundColor: vc.handsFree ? "#FFF3EC" : "#FFFFFF",
                      color: vc.handsFree ? "#D96B27" : "#6E655D",
                      fontSize: 11.5, fontWeight: 700, cursor: "pointer",
                    }}
                  >
                    {vc.handsFree ? "Hands-Free: ON" : "Hands-Free: OFF"}
                  </button>
                  <button
                    type="button"
                    onClick={() => vc.setMuted((m) => !m)}
                    style={{
                      padding: "5px 10px", borderRadius: 999,
                      border: "1px solid #E5DCD0",
                      backgroundColor: vc.muted ? "#FEE2E2" : "#FFFFFF",
                      color: vc.muted ? "#991B1B" : "#5A534B",
                      fontSize: 11.5, fontWeight: 700, cursor: "pointer",
                    }}
                  >
                    {vc.muted ? "Muted" : "Mute"}
                  </button>
                  <button
                    type="button"
                    onClick={() => vc.endCall(false)}
                    style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "5px 10px", borderRadius: 999, border: "1px solid #FECACA", backgroundColor: "#FEF2F2", color: "#991B1B", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}
                  >
                    <PhoneOff size={12} /> End
                  </button>
                </>
              )}
            </div>
          </div>

          <BreathingOrb state={vc.orbState} onClick={vc.handleOrbClick} />

          <div style={{ minHeight: 22, textAlign: "center", marginBottom: 10 }}>
            {vc.statusPill && (
              <span style={{ display: "inline-block", fontSize: 12, fontWeight: 600, color: "#1F5E48", backgroundColor: "#EBF3EE", border: "1px solid #D5E6DC", padding: "3px 12px", borderRadius: 999 }}>
                {vc.statusPill}
              </span>
            )}
          </div>

          <LiveCaptions messages={vc.messages} endRef={vc.endRef} />

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
            {QUICK_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => vc.queueOrSend(p)}
                style={{ padding: "6px 11px", borderRadius: 999, border: "1px solid #E6DFD5", backgroundColor: "#FFFFFF", color: "#433D37", fontSize: 12, fontWeight: 500, cursor: "pointer" }}
              >
                {p}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!inputText.trim()) return;
              vc.queueOrSend(inputText.trim());
              setInputText("");
            }}
            style={{ display: "flex", gap: 8 }}
          >
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Or type a quiet note to the host..."
              style={{ flex: 1, minWidth: 0, height: 40, padding: "0 13px", borderRadius: 10, border: "1px solid #DCD3C7", backgroundColor: "#FFFFFF", fontSize: 13, color: "#141210", outline: "none" }}
            />
            <button
              type="submit"
              style={{ height: 40, padding: "0 14px", borderRadius: 10, border: "none", backgroundColor: "#141210", color: "#FAF7F2", fontSize: 13, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}
            >
              <Send size={14} />
            </button>
          </form>

          <McpInspector toolTrace={vc.toolTrace} />
        </section>

        {/* RIGHT: Dynamic Context Drawer */}
        <aside style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <QrPassCard qrPass={vc.qrPass} onScanned={() => vc.sendUtterance("Scanned")} />

          {vc.confirmedPass && (
            <ReservationPass
              booking={vc.confirmedPass}
              onCancelRequest={(id) => vc.sendUtterance(`Please cancel my reservation ${id}`)}
            />
          )}

          <div style={{ backgroundColor: "#FAF7F2", border: "1px solid #E6DFD5", borderRadius: 20, padding: 20 }}>
            <div style={{ display: "flex", gap: 8, marginBottom: 16, borderBottom: "1px solid #E6DFD5", paddingBottom: 12 }}>
              <button
                type="button"
                onClick={() => vc.setDrawerTab("floorplan")}
                style={{
                  flex: 1, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6,
                  padding: "8px 10px", borderRadius: 10, border: "1px solid #E6DFD5",
                  backgroundColor: vc.drawerTab === "floorplan" ? "#141210" : "#FFFFFF",
                  color: vc.drawerTab === "floorplan" ? "#FAF7F2" : "#5A534B",
                  fontSize: 12.5, fontWeight: 600, cursor: "pointer",
                }}
              >
                <Map size={14} /> Live Floor Plan
              </button>
              <button
                type="button"
                onClick={() => vc.setDrawerTab("menu")}
                style={{
                  flex: 1, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6,
                  padding: "8px 10px", borderRadius: 10, border: "1px solid #E6DFD5",
                  backgroundColor: vc.drawerTab === "menu" ? "#141210" : "#FFFFFF",
                  color: vc.drawerTab === "menu" ? "#FAF7F2" : "#5A534B",
                  fontSize: 12.5, fontWeight: 600, cursor: "pointer",
                }}
              >
                <UtensilsCrossed size={14} /> Dietary Menu
              </button>
            </div>

            {vc.drawerTab === "floorplan" ? (
              <FloorPlan
                tables={vc.tables}
                highlightedTable={vc.highlightedTable}
                onSelectTable={(t) => {
                  vc.setHighlightedTable(t.table_number);
                  vc.queueOrSend(`Can I reserve Table ${t.table_number} (${t.zone}, seats ${t.capacity}) for tomorrow at 7 PM?`);
                }}
              />
            ) : (
              <DietaryMenuPanel
                menuItems={vc.menuItems}
                dietFilter={vc.dietFilter}
                onSelectDiet={vc.setDietFilter}
              />
            )}
          </div>
        </aside>
      </div>
    </GuestLayout>
  );
}
