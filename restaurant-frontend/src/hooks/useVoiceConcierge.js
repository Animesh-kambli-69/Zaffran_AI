import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiRequest, publicVoiceWsUrl } from "../lib/api";
import { useAuth } from "../AuthContext";
import { detectDietaryIntent, playDialTone, speakNeuralOrBrowser } from "../utils/conciergeAudio";

const CHAT_STORAGE_KEY = "zc_concierge_chat_v1";
const CHAT_TTL_MS = 3 * 60 * 1000;
const IDLE_HANGUP_MS = 60 * 1000;

const TOOL_LABELS = {
  search_knowledge_base: "Consulting seasonal menu & policies...",
  restaurant_check_availability: "Checking evening floor plan...",
  restaurant_create_booking: "Confirming table with host desk...",
  restaurant_cancel_booking: "Updating reservation ledger...",
  support_create_handoff_ticket: "Alerting host stand...",
};

function loadSavedChat() {
  try {
    const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.savedAt && Date.now() - parsed.savedAt < CHAT_TTL_MS) return parsed;
    sessionStorage.removeItem(CHAT_STORAGE_KEY);
  } catch { /* ignore */ }
  return null;
}

export function useVoiceConcierge() {
  const { user, refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [savedChat] = useState(loadSavedChat);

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
  const [messages, setMessages] = useState(() => savedChat?.messages || []);
  const [drawerTab, setDrawerTab] = useState("floorplan");
  const [tables, setTables] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [highlightedTable, setHighlightedTable] = useState(() => savedChat?.highlightedTable || null);
  const [dietFilter, setDietFilter] = useState(null);
  const [qrPass, setQrPass] = useState(() => savedChat?.qrPass || null);
  const [confirmedPass, setConfirmedPass] = useState(() => savedChat?.confirmedPass || null);
  const [statusPill, setStatusPill] = useState("");
  const [toolTrace, setToolTrace] = useState(() => savedChat?.toolTrace || []);

  const handsFreeRef = useRef(true);
  const mutedRef = useRef(false);
  const speakingRef = useRef(false);
  const thinkingRef = useRef(false);
  const messagesRef = useRef(messages);
  const lastActivityRef = useRef(Date.now());

  useEffect(() => { handsFreeRef.current = handsFree; }, [handsFree]);
  useEffect(() => { mutedRef.current = muted; }, [muted]);
  useEffect(() => { speakingRef.current = speaking; }, [speaking]);
  useEffect(() => { thinkingRef.current = thinking; }, [thinking]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  const addMessage = (role, text) =>
    setMessages((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, role, text }]);

  const loadContext = async () => {
    try {
      const [fp, cat] = await Promise.all([apiRequest("/guest/floor-plan"), apiRequest("/guest/resort-info")]);
      setTables(fp.data?.tables || []);
      setMenuItems((cat.data?.items || []).filter((i) => i.price?.startsWith("₹") || i.price?.startsWith("$")));
    } catch { /* ignore if backend offline */ }
  };

  useEffect(() => {
    try {
      if (messages.length || qrPass || confirmedPass || toolTrace.length) {
        sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({
          savedAt: Date.now(), messages, highlightedTable, qrPass, confirmedPass, toolTrace,
        }));
      }
    } catch { /* ignore */ }
  }, [messages, highlightedTable, qrPass, confirmedPass, toolTrace]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const stopAudio = () => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const bargeIn = () => {
    stopAudio();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "barge_in" }));
    }
  };

  const endCall = (idle = false) => {
    try { recRef.current?.abort(); } catch { /* ignore */ }
    stopAudio();
    wsRef.current?.close();
    setConnected(false);
    setListening(false);
    setThinking(false);
    if (idle) {
      setStatusPill("Call ended after 1 minute of inactivity.");
      addMessage("agent", "It seems quiet on the line — I've ended the call due to 1 minute of inactivity. Tap the orb anytime to reconnect.");
    }
  };

  useEffect(() => {
    if (!connected) { setCallSeconds(0); return; }
    lastActivityRef.current = Date.now();
    const id = setInterval(() => {
      setCallSeconds((s) => s + 1);
      if (!speakingRef.current && !thinkingRef.current && Date.now() - lastActivityRef.current >= IDLE_HANGUP_MS) {
        endCall(true);
      }
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const startListeningOnce = () => {
    if (mutedRef.current) return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setStatusPill("Use Chrome or Edge for live microphone input."); return; }
    try { recRef.current?.abort(); } catch { /* ignore */ }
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
      if (interim) { lastActivityRef.current = Date.now(); setStatusPill(`Hearing: "${interim}"`); }
      if (finalText.trim()) { setListening(false); sendUtterance(finalText.trim()); }
    };
    rec.onend = () => setListening(false);
    rec.onerror = (e) => {
      setListening(false);
      if (e.error === "not-allowed") setStatusPill("Microphone permission denied — allow mic in browser address bar.");
      else if (e.error === "no-speech") setStatusPill("No speech detected — tap the orb and speak clearly.");
      else if (e.error !== "aborted") setStatusPill(`Mic error: ${e.error}`);
    };
    try { rec.start(); } catch { setListening(false); }
  };

  const speakText = (text) => {
    if (!text?.trim()) return;
    bargeIn();
    setSpeaking(true);
    speakNeuralOrBrowser({
      text,
      lang,
      audioRef,
      onFinished: () => {
        setSpeaking(false);
        lastActivityRef.current = Date.now();
        if (handsFreeRef.current && !mutedRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
          setTimeout(() => startListeningOnce(), 250);
        }
      },
      onError: () => setSpeaking(false),
    });
  };

  const sendUtterance = (text) => {
    const trimmed = text.trim();
    if (!trimmed || wsRef.current?.readyState !== WebSocket.OPEN) return;
    lastActivityRef.current = Date.now();
    bargeIn();
    addMessage("caller", trimmed);
    setThinking(true);
    setStatusPill("Listening & consulting concierge...");
    const diet = detectDietaryIntent(trimmed);
    if (diet) { setDietFilter(diet === "ALL" ? null : diet); setDrawerTab("menu"); }
    else if (/table|patio|indoor|book|reserv/i.test(trimmed)) setDrawerTab("floorplan");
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
    ws.onclose = () => { setConnected(false); setThinking(false); setSpeaking(false); };
    ws.onmessage = (event) => {
      const d = JSON.parse(event.data);
      if (d.type === "session_started") {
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
          setStatusPill(TOOL_LABELS[events[events.length - 1]?.tool] || "");
          setTimeout(() => setStatusPill(""), 2400);
        } else setStatusPill("");

        const tblMatch = d.reply.match(/\b([MCSA][1-4])\b/i);
        if (tblMatch) { setHighlightedTable(tblMatch[1].toUpperCase()); setDrawerTab("floorplan"); }
        if (d.qr_pass && !d.qr_pass.verified) setQrPass(d.qr_pass);
        else if (d.qr_pass?.verified) setQrPass(null);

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

  useEffect(() => {
    loadContext();
    if (searchParams.get("q") || searchParams.get("autostart")) connectCall();
    return () => { wsRef.current?.close(); stopAudio(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleOrbClick = () => {
    if (!connected) { connectCall(); return; }
    if (speaking) bargeIn();
    if (listening) { try { recRef.current?.stop(); } catch { /* ignore */ } setListening(false); return; }
    startListeningOnce();
  };

  const clearChat = () => {
    setMessages([]); setQrPass(null); setConfirmedPass(null); setToolTrace([]); setStatusPill("");
    try { sessionStorage.removeItem(CHAT_STORAGE_KEY); } catch { /* ignore */ }
  };

  const queueOrSend = (prompt) => {
    if (connected) sendUtterance(prompt);
    else { pendingQueryRef.current = prompt; connectCall(); }
  };

  const orbState = !connected ? "idle" : listening ? "listening" : thinking ? "thinking" : speaking ? "speaking" : "ready";

  return {
    connected, lang, setLang, handsFree, setHandsFree, muted, setMuted, callSeconds,
    orbState, messages, endRef, drawerTab, setDrawerTab, tables, menuItems,
    highlightedTable, setHighlightedTable, dietFilter, setDietFilter, qrPass,
    confirmedPass, statusPill, toolTrace, handleOrbClick, endCall, clearChat,
    sendUtterance, queueOrSend,
  };
}
