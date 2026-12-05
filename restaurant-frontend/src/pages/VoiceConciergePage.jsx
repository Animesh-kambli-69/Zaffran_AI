import React, { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PhoneOff, Send, Terminal, UtensilsCrossed, Map } from "lucide-react";

import GuestLayout from "../components/layout/GuestLayout";
import BreathingOrb from "../components/concierge/BreathingOrb";
import FloorPlan from "../components/concierge/FloorPlan";
import ReservationPass from "../components/concierge/ReservationPass";
import { AGENT_URL, apiRequest, publicVoiceWsUrl } from "../lib/api";
import { useAuth } from "../AuthContext";

const QUICK_PROMPTS = [
  "Table for 4 tonight at 8:30 PM",
  "आज रात 9 बजे के लिए 2 लोगों की टेबल बुक करें",
  "आज संध्याकाळी ८ वाजता ४ जणांसाठी टेबल बुक करा",
  "Jain food options kya hain?",
];

const LANGUAGES = [
  { id: "en-IN", label: "EN" },
  { id: "hi-IN", label: "हिंदी" },
  { id: "mr-IN", label: "मराठी" },
  { id: "auto", label: "Auto" },
];

const TOOL_LABELS = {
  search_knowledge_base: "Consulting seasonal menu & policies...",
  restaurant_check_availability: "Checking evening floor plan...",
  restaurant_create_booking: "Confirming table with host desk...",
  restaurant_cancel_booking: "Updating reservation ledger...",
  support_create_handoff_ticket: "Alerting host stand...",
};

export default function VoiceConciergePage() {
  const { user, refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const wsRef = useRef(null);
  const recRef = useRef(null);
  const audioRef = useRef(null);
  const endRef = useRef(null);
  const pendingQueryRef = useRef(searchParams.get("q") || "");

  const [connected, setConnected] = useState(false);
  const [lang, setLang] = useState("en-IN");
  const [handsFree, setHandsFree] = useState(true);
  const [muted, setMuted] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [listening, setListening] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const handsFreeRef = useRef(true);
  const mutedRef = useRef(false);
  useEffect(() => { handsFreeRef.current = handsFree; }, [handsFree]);
  useEffect(() => { mutedRef.current = muted; }, [muted]);
  const lastUserActivityRef = useRef(Date.now());
  const speakingRef = useRef(false);
  const thinkingRef = useRef(false);
  useEffect(() => { speakingRef.current = speaking; }, [speaking]);
  useEffect(() => { thinkingRef.current = thinking; }, [thinking]);

  useEffect(() => {
    if (!connected) {
      setCallSeconds(0);
      return;
    }
    lastUserActivityRef.current = Date.now();
    const id = setInterval(() => {
      setCallSeconds((s) => s + 1);
      if (!speakingRef.current && !thinkingRef.current && Date.now() - lastUserActivityRef.current >= 60000) {
        try { recRef.current?.abort(); } catch { /* ignore */ }
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current = null;
        }
        if ("speechSynthesis" in window) window.speechSynthesis.cancel();
        wsRef.current?.close();
        setConnected(false);
        setListening(false);
        setSpeaking(false);
        setThinking(false);
        setStatusPill("Call ended after 1 minute of inactivity.");
        setMessages((prev) => [
          ...prev,
          { id: `${Date.now()}-idle`, role: "agent", text: "It seems quiet on the line — I've ended the call due to 1 minute of inactivity. Tap the orb anytime to reconnect." },
        ]);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [connected]);

  const playDialTone = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 440;
      gain.gain.value = 0.04;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => { osc.stop(); ctx.close().catch(() => {}); }, 220);
    } catch {
      // ignore audio autoplay restrictions
    }
  };

  const fmtTimer = (sec) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
  const CHAT_STORAGE_KEY = "zc_concierge_chat_v1";
  const CHAT_TTL_MS = 3 * 60 * 1000; // 3 minutes

  const [savedChat] = useState(() => {
    try {
      const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed?.savedAt && Date.now() - parsed.savedAt < CHAT_TTL_MS) {
        return parsed;
      }
      sessionStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    return null;
  });

  const [messages, setMessages] = useState(() => savedChat?.messages || []);
  const messagesRef = useRef(messages);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  const [inputText, setInputText] = useState("");

  // Dynamic Context Drawer state
  const [drawerTab, setDrawerTab] = useState("floorplan"); // "floorplan" | "menu"
  const [tables, setTables] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [highlightedTable, setHighlightedTable] = useState(() => savedChat?.highlightedTable || null);
  const [dietFilter, setDietFilter] = useState(null);
  const [qrPass, setQrPass] = useState(() => savedChat?.qrPass || null);
  const [qrImgFailed, setQrImgFailed] = useState(false);
  const [confirmedPass, setConfirmedPass] = useState(() => savedChat?.confirmedPass || null);

  // Subtle status pill + optional MCP Inspector drawer
  const [statusPill, setStatusPill] = useState("");
  const [toolTrace, setToolTrace] = useState(() => savedChat?.toolTrace || []);
  const [showInspector, setShowInspector] = useState(false);

  // Persist chat & active passes for 3 minutes across dashboard/tab switches
  useEffect(() => {
    try {
      if (messages.length || qrPass || confirmedPass || toolTrace.length) {
        sessionStorage.setItem(
          CHAT_STORAGE_KEY,
          JSON.stringify({
            savedAt: Date.now(),
            messages,
            highlightedTable,
            qrPass,
            confirmedPass,
            toolTrace,
          })
        );
      }
    } catch {
      // ignore storage errors
    }
  }, [messages, highlightedTable, qrPass, confirmedPass, toolTrace]);

  const loadContext = async () => {
    try {
      const [fp, cat] = await Promise.all([
        apiRequest("/guest/floor-plan"),
        apiRequest("/guest/resort-info"),
      ]);
      setTables(fp.data?.tables || []);
      setMenuItems((cat.data?.items || []).filter((i) => i.price?.startsWith("₹") || i.price?.startsWith("$")));
    } catch {
      // ignore if backend offline
    }
  };

  useEffect(() => {
    loadContext();
    if (searchParams.get("q") || searchParams.get("autostart")) {
      connectCall();
    }
    return () => {
      wsRef.current?.close();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const detectDietaryIntent = (text) => {
    const low = text.toLowerCase();
    if (low.includes("jain")) return "Jain";
    if (low.includes("veg") || low.includes("शाकाहारी")) return "Pure Veg";
    if (low.includes("halal")) return "Halal";
    if (low.includes("gluten")) return "Gluten-Free";
    if (low.includes("spicy") || low.includes("तीखा") || low.includes("तिखट")) return "Spicy";
    if (low.includes("menu") || low.includes("dish") || low.includes("special") || low.includes("खाना") || low.includes("मेनू")) return "ALL";
    return null;
  };

  const addMessage = (role, text) => {
    setMessages((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, role, text }]);
  };

  const speakText = async (text) => {
    if (!text?.trim()) return;
    bargeIn();
    setSpeaking(true);

    const onFinished = () => {
      setSpeaking(false);
      lastUserActivityRef.current = Date.now();
      if (handsFreeRef.current && !mutedRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
        setTimeout(() => startListeningOnce(), 250);
      }
    };

    // 1. Try free natural Neural TTS (en-IN-NeerjaNeural / hi-IN-SwaraNeural / mr-IN-AarohiNeural)
    try {
      const res = await fetch(`${AGENT_URL}/api/tts/speak`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, lang }),
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          onFinished();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          onFinished();
        };
        await audio.play();
        return;
      }
    } catch {
      // Fall back to browser speechSynthesis if edge-tts is unavailable
    }

    if (!("speechSynthesis" in window)) {
      onFinished();
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    const hasDevanagari = /[\u0900-\u097F]/.test(text);
    const targetLang = lang === "auto" ? (hasDevanagari ? "hi-IN" : "en-IN") : lang;
    u.lang = targetLang;
    const voices = window.speechSynthesis.getVoices();
    const match = voices.find((v) => v.lang.toLowerCase().startsWith(targetLang.toLowerCase().split("-")[0]));
    if (match) u.voice = match;
    u.rate = 1.02;
    u.onend = onFinished;
    u.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(u);
  };

  const startListeningOnce = () => {
    if (mutedRef.current) return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setStatusPill("Use Chrome or Edge for live microphone input.");
      return;
    }
    try {
      recRef.current?.abort();
    } catch {
      // ignore
    }
    const rec = new SR();
    recRef.current = rec;
    rec.lang = lang === "auto" ? "en-IN" : lang;
    rec.interimResults = true;
    rec.continuous = false;
    setListening(true);
    setStatusPill("Listening... speak now");

    rec.onresult = (e) => {
      let interim = "";
      let finalText = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t;
        else interim += t;
      }
      if (interim) {
        lastUserActivityRef.current = Date.now();
        setStatusPill(`Hearing: "${interim}"`);
      }
      if (finalText.trim()) {
        setListening(false);
        sendUtterance(finalText.trim());
      }
    };
    rec.onend = () => {
      setListening(false);
    };
    rec.onerror = (e) => {
      setListening(false);
      if (e.error === "not-allowed") {
        setStatusPill("Microphone permission denied — allow mic in browser address bar.");
      } else if (e.error === "no-speech") {
        setStatusPill("No speech detected — tap the orb and speak clearly.");
      } else if (e.error !== "aborted") {
        setStatusPill(`Mic error: ${e.error}`);
      }
    };
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const bargeIn = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "barge_in" }));
    }
  };

  const sendUtterance = (text) => {
    const trimmed = text.trim();
    if (!trimmed || wsRef.current?.readyState !== WebSocket.OPEN) return;
    lastUserActivityRef.current = Date.now();
    bargeIn();
    addMessage("caller", trimmed);
    setThinking(true);
    setStatusPill("Listening & consulting concierge...");

    const diet = detectDietaryIntent(trimmed);
    if (diet) {
      setDietFilter(diet === "ALL" ? null : diet);
      setDrawerTab("menu");
    } else if (/table|patio|indoor|book|reserv/i.test(trimmed)) {
      setDrawerTab("floorplan");
    }

    wsRef.current.send(JSON.stringify({ type: "user_turn", text: trimmed }));
  };

  const connectCall = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    const ws = new WebSocket(publicVoiceWsUrl(user));
    wsRef.current = ws;

    ws.onopen = () => {
      playDialTone();
      setConnected(true);
      if (pendingQueryRef.current) {
        const q = pendingQueryRef.current;
        pendingQueryRef.current = "";
        setSearchParams({});
        setTimeout(() => sendUtterance(q), 250);
      }
    };
    ws.onclose = () => {
      setConnected(false);
      setThinking(false);
      setSpeaking(false);
    };
    ws.onmessage = (event) => {
      const d = JSON.parse(event.data);
      if (d.type === "session_started") {
        // Don't repeat the welcome greeting if resuming an existing chat from the last 3 minutes
        if (messagesRef.current.length === 0) {
          addMessage("agent", d.greeting);
          if (!pendingQueryRef.current) speakText(d.greeting);
        }
      } else if (d.type === "agent_chunk") {
        setThinking(false);
      } else if (d.type === "turn_complete") {
        setThinking(false);
        addMessage("agent", d.reply);
        speakText(d.reply);

        const events = d.tool_events || [];
        if (events.length) {
          setToolTrace((prev) => [...[...events].reverse(), ...prev].slice(0, 15));
          const lastTool = events[events.length - 1]?.tool;
          setStatusPill(TOOL_LABELS[lastTool] || "");
          setTimeout(() => setStatusPill(""), 2400);
        } else {
          setStatusPill("");
        }

        // Highlight table mentioned in reply (e.g., M2, C1, S1, A1)
        const tblMatch = d.reply.match(/\b([MCSA][1-4])\b/i);
        if (tblMatch) {
          setHighlightedTable(tblMatch[1].toUpperCase());
          setDrawerTab("floorplan");
        }

        // Update simulated QR card state
        if (d.qr_pass && !d.qr_pass.verified) {
          setQrImgFailed(false);
          setQrPass(d.qr_pass);
        } else if (d.qr_pass?.verified) {
          setQrPass(null);
        }

        // Show Apple Wallet-style Reservation Pass on confirmed TBL-X or 6-digit Entry ID
        const passMatch = d.reply.match(/\bTBL-\d+\b/i);
        const entryMatch = d.entry_id || (d.reply.match(/#\d{6}\b/) || [])[0];
        if (passMatch || entryMatch) {
          setConfirmedPass({
            id: passMatch ? passMatch[0].toUpperCase() : "CONFIRMED",
            entryId: entryMatch || null,
            tableNumber: tblMatch ? tblMatch[1].toUpperCase() : highlightedTable,
            zone: "Zaffran & Clay, Bandra West",
          });
          setQrPass(null);
          loadContext();
          if (user) refreshUser();
        }
      }
    };
  };

  const handleOrbClick = () => {
    if (!connected) {
      connectCall();
      return;
    }
    if (speaking) {
      bargeIn();
    }
    if (listening) {
      try { recRef.current?.stop(); } catch { /* ignore */ }
      setListening(false);
      return;
    }
    startListeningOnce();
  };

  const orbState = !connected
    ? "idle"
    : listening
      ? "listening"
      : thinking
        ? "thinking"
        : speaking
          ? "speaking"
          : "ready";

  const filteredMenu = !dietFilter
    ? menuItems
    : menuItems.filter((item) => {
        const hay = `${item.badge || ""} ${item.description || ""}`.toLowerCase();
        if (dietFilter === "Allergy-Safe") return !hay.includes("pine nut") && !hay.includes("nut");
        return hay.includes(dietFilter.toLowerCase().replace("-free", ""));
      });

  return (
    <GuestLayout title="Host & Concierge Desk">
      <div className="concierge-grid">
        {/* LEFT: Editorial Voice Concierge */}
        <section
          style={{
            backgroundColor: "#FAF7F2",
            border: "1px solid #E6DFD5",
            borderRadius: 20,
            padding: 24,
            boxShadow: "0 8px 30px rgba(20, 18, 16, 0.05)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
            <div>
              <div style={{ fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase", color: "#D96B27", fontWeight: 700 }}>
                Zaffran &amp; Clay · Bandra West, Mumbai
              </div>
              <h2 style={{ fontFamily: "var(--serif)", fontSize: 28, fontWeight: 600, color: "#12131A", margin: "2px 0 0" }}>
                Voice Concierge
              </h2>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {/* Multilingual Language Pill Selector */}
              <div style={{ display: "inline-flex", padding: 3, borderRadius: 999, backgroundColor: "#EFE8DC", border: "1px solid #E5DCD0" }}>
                {LANGUAGES.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setLang(l.id)}
                    style={{
                      padding: "4px 9px",
                      borderRadius: 999,
                      border: "none",
                      backgroundColor: lang === l.id ? "#12131A" : "transparent",
                      color: lang === l.id ? "#FAF6F0" : "#5A534B",
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([]);
                    setQrPass(null);
                    setConfirmedPass(null);
                    setToolTrace([]);
                    setStatusPill("");
                    try { sessionStorage.removeItem(CHAT_STORAGE_KEY); } catch { /* ignore */ }
                  }}
                  style={{
                    padding: "5px 10px",
                    borderRadius: 999,
                    border: "1px solid #E5DCD0",
                    backgroundColor: "#FFFFFF",
                    color: "#6E655D",
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Clear Chat
                </button>
              )}
              {connected && (
                <>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#1F5E48", backgroundColor: "#E6F0EA", padding: "5px 10px", borderRadius: 999 }}>
                    Live {fmtTimer(callSeconds)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHandsFree((h) => !h)}
                    style={{
                      padding: "5px 10px",
                      borderRadius: 999,
                      border: `1px solid ${handsFree ? "#D96B27" : "#E5DCD0"}`,
                      backgroundColor: handsFree ? "#FFF3EC" : "#FFFFFF",
                      color: handsFree ? "#D96B27" : "#6E655D",
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {handsFree ? "Hands-Free: ON" : "Hands-Free: OFF"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    style={{
                      padding: "5px 10px",
                      borderRadius: 999,
                      border: "1px solid #E5DCD0",
                      backgroundColor: muted ? "#FEE2E2" : "#FFFFFF",
                      color: muted ? "#B91C1C" : "#6E655D",
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {muted ? "Muted" : "Mute"}
                  </button>
                  <button
                    type="button"
                    onClick={() => { bargeIn(); wsRef.current?.close(); }}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "6px 10px",
                      borderRadius: 999,
                      border: "1px solid #E5DCD0",
                      backgroundColor: "#FFFFFF",
                      color: "#6E655D",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    <PhoneOff size={13} /> End
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Ambient Reactive Orb */}
          <BreathingOrb state={orbState} onClick={handleOrbClick} />

          {/* Subtle Human-Friendly Tool Status Pill */}
          {statusPill && (
            <div style={{ textAlign: "center", marginBottom: 12 }}>
              <span
                style={{
                  display: "inline-block",
                  fontSize: 12,
                  fontWeight: 600,
                  color: "#8A4A35",
                  backgroundColor: "#F5E8E2",
                  border: "1px solid #EBD3C8",
                  padding: "4px 12px",
                  borderRadius: 999,
                }}
              >
                {statusPill}
              </span>
            </div>
          )}

          {/* Subtle Fade-In Live Captions */}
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
                  }}
                >
                  {m.text}
                </div>
              ))
            )}
            <div ref={endRef} />
          </div>

          {/* Quick-Tap Fallback Chips */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
            {QUICK_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  if (connected) sendUtterance(p);
                  else {
                    pendingQueryRef.current = p;
                    connectCall();
                  }
                }}
                style={{
                  padding: "6px 11px",
                  borderRadius: 999,
                  border: "1px solid #E6DFD5",
                  backgroundColor: "#FFFFFF",
                  color: "#433D37",
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                {p}
              </button>
            ))}
          </div>

          {/* Quiet Text Fallback */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!inputText.trim()) return;
              if (!connected) {
                pendingQueryRef.current = inputText.trim();
                setInputText("");
                connectCall();
                return;
              }
              sendUtterance(inputText);
              setInputText("");
            }}
            style={{ display: "flex", gap: 8 }}
          >
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Or type a quiet note to the host..."
              style={{
                flex: 1,
                height: 40,
                padding: "0 13px",
                borderRadius: 10,
                border: "1px solid #DCD3C7",
                backgroundColor: "#FFFFFF",
                fontSize: 13,
                color: "#141210",
                outline: "none",
              }}
            />
            <button
              type="submit"
              style={{
                height: 40,
                padding: "0 14px",
                borderRadius: 10,
                border: "none",
                backgroundColor: "#141210",
                color: "#FAF7F2",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <Send size={14} />
            </button>
          </form>

          {/* Optional Toggleable MCP Inspector for Demos */}
          <div style={{ marginTop: 14, paddingTop: 10, borderTop: "1px solid #E6DFD5" }}>
            <button
              type="button"
              onClick={() => setShowInspector((s) => !s)}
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
              <Terminal size={12} /> {showInspector ? "Hide MCP Inspector" : `Developer / MCP Inspector (${toolTrace.length})`}
            </button>
            {showInspector && (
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
        </section>

        {/* RIGHT: Dynamic Context Drawer (QR Pass / Digital Pass / Floor Plan / Smart Dietary Menu) */}
        <aside style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {qrPass && !qrPass.verified && (
            <div
              style={{
                backgroundColor: "#FFFFFF",
                border: "1.5px solid #D96B27",
                borderRadius: 18,
                padding: 20,
                textAlign: "center",
                boxShadow: "0 10px 28px rgba(217, 107, 39, 0.14)",
              }}
            >
              <div style={{ fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase", color: "#D96B27", fontWeight: 700, marginBottom: 4 }}>
                Scan to Complete Booking
              </div>
              <p style={{ fontSize: 13, color: "#5A534B", margin: "0 0 12px" }}>{qrPass.summary}</p>
              {!qrImgFailed && qrPass.qr_url ? (
                <img
                  src={qrPass.qr_url}
                  alt="Scan to Complete Booking"
                  onError={() => setQrImgFailed(true)}
                  style={{ width: 170, height: 170, margin: "0 auto 14px", display: "block", borderRadius: 10, border: "1px solid #E5DCD0", backgroundColor: "#FFFFFF" }}
                />
              ) : (
                <svg
                  viewBox="0 0 21 21"
                  width="170"
                  height="170"
                  aria-label="Booking QR Code"
                  style={{ margin: "0 auto 14px", display: "block", borderRadius: 10, border: "1px solid #E5DCD0", backgroundColor: "#FFFFFF", padding: 10 }}
                >
                  <path
                    fill="#12131A"
                    d="M0 0h7v7H0V0zm1 1v5h5V1H1zm1 1h3v3H2V2zm12-2h7v7h-7V0zm1 1v5h5V1h-5zm1 1h3v3h-3V2zM0 14h7v7H0v-7zm1 1v5h5v-5H1zm1 1h3v3H2v-3zm7-14h2v2H9V2zm3 0h1v3h-1V2zM9 5h2v2H9V5zm3 2h2v2h-2V7zM8 9h3v2H8V9zm4 0h3v1h-3V9zm4 0h2v3h-2V9zm3 0h2v2h-2V9zM2 9h2v2H2V9zm3 1h2v2H5v-2zm4 2h2v3H9v-3zm3 0h2v2h-2v-2zm3 2h3v2h-3v-2zm-6 2h2v2H9v-2zm3 1h2v4h-2v-4zm3 2h2v2h-2v-2zm3-2h3v4h-3v-4z"
                  />
                </svg>
              )}
              <button
                type="button"
                onClick={() => sendUtterance("Scanned")}
                style={{
                  width: "100%",
                  padding: "10px 14px",
                  borderRadius: 10,
                  border: "none",
                  backgroundColor: "#12131A",
                  color: "#FAF6F0",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                I&apos;ve Scanned the QR Code
              </button>
            </div>
          )}

          {confirmedPass && (
            <ReservationPass
              booking={confirmedPass}
              onCancelRequest={(id) => sendUtterance(`Please cancel my reservation ${id}`)}
            />
          )}

          <div
            style={{
              backgroundColor: "#FAF7F2",
              border: "1px solid #E6DFD5",
              borderRadius: 20,
              padding: 20,
            }}
          >
            <div style={{ display: "flex", gap: 8, marginBottom: 16, borderBottom: "1px solid #E6DFD5", paddingBottom: 12 }}>
              <button
                type="button"
                onClick={() => setDrawerTab("floorplan")}
                style={{
                  flex: 1,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  padding: "8px 10px",
                  borderRadius: 10,
                  border: "1px solid #E6DFD5",
                  backgroundColor: drawerTab === "floorplan" ? "#141210" : "#FFFFFF",
                  color: drawerTab === "floorplan" ? "#FAF7F2" : "#5A534B",
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                <Map size={14} /> Live Floor Plan
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab("menu")}
                style={{
                  flex: 1,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  padding: "8px 10px",
                  borderRadius: 10,
                  border: "1px solid #E6DFD5",
                  backgroundColor: drawerTab === "menu" ? "#141210" : "#FFFFFF",
                  color: drawerTab === "menu" ? "#FAF7F2" : "#5A534B",
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                <UtensilsCrossed size={14} /> Dietary Menu
              </button>
            </div>

            {drawerTab === "floorplan" ? (
              <FloorPlan
                tables={tables}
                highlightedTable={highlightedTable}
                onSelectTable={(t) => {
                  setHighlightedTable(t.table_number);
                  const prompt = `Can I reserve Table ${t.table_number} (${t.zone}, seats ${t.capacity}) for tomorrow at 7 PM?`;
                  if (connected) sendUtterance(prompt);
                  else {
                    pendingQueryRef.current = prompt;
                    connectCall();
                  }
                }}
              />
            ) : (
              <div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                  {[null, "Jain", "Pure Veg", "Halal", "Gluten-Free", "Spicy"].map((d) => (
                    <button
                      key={d || "all"}
                      type="button"
                      onClick={() => setDietFilter(d)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 999,
                        border: `1px solid ${dietFilter === d ? "#D96B27" : "#E5DCD0"}`,
                        backgroundColor: dietFilter === d ? "#D96B27" : "#FFFFFF",
                        color: dietFilter === d ? "#FAF6F0" : "#5A534B",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {d || "All Dishes"}
                    </button>
                  ))}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {filteredMenu.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 10,
                        backgroundColor: "#FFFFFF",
                        border: `1px solid ${dietFilter ? "#D96B27" : "#E5DCD0"}`,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 6 }}>
                        <strong style={{ fontFamily: "var(--serif)", fontSize: 17, color: "#12131A", display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <span
                            title={item.vegType === "non-veg" ? "Non-Veg" : "Pure Veg"}
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: 2,
                              border: `1.5px solid ${item.vegType === "non-veg" ? "#B91C1C" : "#15803D"}`,
                              backgroundColor: item.vegType === "non-veg" ? "#B91C1C" : "#15803D",
                              display: "inline-block",
                            }}
                          />
                          {item.title}
                        </strong>
                        <span style={{ fontSize: 13, fontWeight: 700, color: "#D96B27" }}>{item.price}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: "#787067", marginTop: 2 }}>{item.badge}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </GuestLayout>
  );
}
