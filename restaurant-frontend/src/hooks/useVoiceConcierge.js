// React hook managing the Voice Concierge WebSocket call, audio playback,
// mic capture, barge-in, 60-second idle hangup, and 3-minute chat memory.

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiRequest, publicVoiceWsUrl } from "../lib/api";
import { useAuth } from "../AuthContext";
import { detectDietaryIntent, playDialTone, speakNeuralOrBrowser } from "../utils/conciergeAudio";
import { clearChatState, loadSavedChat, saveChatState } from "../utils/conciergeStorage";
import { startBrowserSpeechRecognition } from "../utils/speechCapture";

const IDLE_HANGUP_MS = 60 * 1000;

const TOOL_STATUS_LABELS = {
  search_knowledge_base: "Consulting seasonal menu & policies...",
  restaurant_check_availability: "Checking evening floor plan...",
  restaurant_create_booking: "Confirming table with host desk...",
  restaurant_cancel_booking: "Updating reservation ledger...",
  support_create_handoff_ticket: "Alerting host stand...",
};

function getOrbState({ connected, listening, thinking, speaking }) {
  if (!connected) return "idle";
  if (listening) return "listening";
  if (thinking) return "thinking";
  if (speaking) return "speaking";
  return "ready";
}

export function useVoiceConcierge() {
  const { user, refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [savedChat] = useState(loadSavedChat);

  const socketRef = useRef(null);
  const recognitionRef = useRef(null);
  const audioRef = useRef(null);
  const captionsEndRef = useRef(null);
  const pendingQueryRef = useRef(searchParams.get("q") || "");

  const [connected, setConnected] = useState(false);
  const [lang, setLang] = useState("en-IN");
  const [handsFree, setHandsFree] = useState(true);
  const [muted, setMuted] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [listening, setListening] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [statusPill, setStatusPill] = useState("");

  const [messages, setMessages] = useState(() => savedChat?.messages || []);
  const [drawerTab, setDrawerTab] = useState("floorplan");
  const [tables, setTables] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [highlightedTable, setHighlightedTable] = useState(() => savedChat?.highlightedTable || null);
  const [dietFilter, setDietFilter] = useState(null);
  const [qrPass, setQrPass] = useState(() => savedChat?.qrPass || null);
  const [confirmedPass, setConfirmedPass] = useState(() => savedChat?.confirmedPass || null);
  const [toolTrace, setToolTrace] = useState(() => savedChat?.toolTrace || []);

  // Refs mirror latest flags for WebSocket & timer callbacks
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

  function addMessage(role, text) {
    setMessages((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, role, text }]);
  }

  async function loadRestaurantContext() {
    try {
      const [floorPlanRes, catalogRes] = await Promise.all([
        apiRequest("/guest/floor-plan"),
        apiRequest("/guest/resort-info"),
      ]);
      setTables(floorPlanRes.data?.tables || []);
      const dishes = (catalogRes.data?.items || []).filter(
        (item) => item.price?.startsWith("₹") || item.price?.startsWith("$")
      );
      setMenuItems(dishes);
    } catch {
      // Ignore if backend is offline
    }
  }

  useEffect(() => {
    if (messages.length || qrPass || confirmedPass || toolTrace.length) {
      saveChatState({ messages, highlightedTable, qrPass, confirmedPass, toolTrace });
    }
  }, [messages, highlightedTable, qrPass, confirmedPass, toolTrace]);

  useEffect(() => {
    captionsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  function stopAudio() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }

  function bargeIn() {
    stopAudio();
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: "barge_in" }));
    }
  }

  function endCall(endedByInactivity = false) {
    try { recognitionRef.current?.abort(); } catch { /* ignore */ }
    stopAudio();
    socketRef.current?.close();
    setConnected(false);
    setListening(false);
    setThinking(false);

    if (endedByInactivity) {
      setStatusPill("Call ended after 1 minute of inactivity.");
      addMessage("agent", "It seems quiet on the line — I've ended the call due to 1 minute of inactivity. Tap the orb anytime to reconnect.");
    }
  }

  // Call timer + 60-second inactivity auto-hangup
  useEffect(() => {
    if (!connected) { setCallSeconds(0); return; }
    lastActivityRef.current = Date.now();
    const timerId = setInterval(() => {
      setCallSeconds((prev) => prev + 1);
      const isIdle = !speakingRef.current && !thinkingRef.current;
      if (isIdle && Date.now() - lastActivityRef.current >= IDLE_HANGUP_MS) {
        endCall(true);
      }
    }, 1000);
    return () => clearInterval(timerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  function startListeningOnce() {
    if (mutedRef.current) return;
    startBrowserSpeechRecognition({
      lang,
      recognitionRef,
      onStart: () => setListening(true),
      onInterim: (text) => {
        lastActivityRef.current = Date.now();
        setStatusPill(`Hearing: "${text}"`);
      },
      onFinal: (text) => sendUtterance(text),
      onEnd: () => setListening(false),
      onStatus: setStatusPill,
    });
  }

  function speakText(text) {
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
        const canResumeMic = handsFreeRef.current && !mutedRef.current && socketRef.current?.readyState === WebSocket.OPEN;
        if (canResumeMic) setTimeout(() => startListeningOnce(), 250);
      },
      onError: () => setSpeaking(false),
    });
  }

  function sendUtterance(text) {
    const trimmed = text.trim();
    if (!trimmed || socketRef.current?.readyState !== WebSocket.OPEN) return;

    lastActivityRef.current = Date.now();
    bargeIn();
    addMessage("caller", trimmed);
    setThinking(true);
    setStatusPill("Listening & consulting concierge...");

    const detectedDiet = detectDietaryIntent(trimmed);
    if (detectedDiet) {
      setDietFilter(detectedDiet === "ALL" ? null : detectedDiet);
      setDrawerTab("menu");
    } else if (/table|patio|indoor|book|reserv/i.test(trimmed)) {
      setDrawerTab("floorplan");
    }

    socketRef.current.send(JSON.stringify({ type: "user_turn", text: trimmed }));
  }

  function handleTurnComplete(data) {
    setThinking(false);
    addMessage("agent", data.reply);
    speakText(data.reply);

    const toolEvents = data.tool_events || [];
    if (toolEvents.length > 0) {
      setToolTrace((prev) => [...[...toolEvents].reverse(), ...prev].slice(0, 15));
      setStatusPill(TOOL_STATUS_LABELS[toolEvents[toolEvents.length - 1]?.tool] || "");
      setTimeout(() => setStatusPill(""), 2400);
    } else {
      setStatusPill("");
    }

    const tableMatch = data.reply.match(/\b([MCSA][1-4])\b/i);
    if (tableMatch) {
      setHighlightedTable(tableMatch[1].toUpperCase());
      setDrawerTab("floorplan");
    }

    if (data.qr_pass && !data.qr_pass.verified) setQrPass(data.qr_pass);
    else if (data.qr_pass?.verified) setQrPass(null);

    const bookingIdMatch = data.reply.match(/\bTBL-\d+\b/i);
    const entryIdMatch = data.entry_id || (data.reply.match(/#\d{6}\b/) || [])[0];
    if (bookingIdMatch || entryIdMatch) {
      setConfirmedPass({
        id: bookingIdMatch ? bookingIdMatch[0].toUpperCase() : "CONFIRMED",
        entryId: entryIdMatch || null,
        tableNumber: tableMatch ? tableMatch[1].toUpperCase() : highlightedTable,
        zone: "Zaffran & Clay, Bandra West",
      });
      setQrPass(null);
      loadRestaurantContext();
      if (user) refreshUser();
    }
  }

  function connectCall() {
    if (socketRef.current?.readyState === WebSocket.OPEN) return;

    const socket = new WebSocket(publicVoiceWsUrl(user));
    socketRef.current = socket;

    socket.onopen = () => {
      playDialTone();
      setConnected(true);
      if (pendingQueryRef.current) {
        const queuedPrompt = pendingQueryRef.current;
        pendingQueryRef.current = "";
        setSearchParams({});
        setTimeout(() => sendUtterance(queuedPrompt), 250);
      }
    };

    socket.onclose = () => { setConnected(false); setThinking(false); setSpeaking(false); };

    socket.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.type === "session_started") {
        if (messagesRef.current.length === 0) {
          addMessage("agent", data.greeting);
          if (!pendingQueryRef.current) speakText(data.greeting);
        }
      } else if (data.type === "agent_chunk") {
        setThinking(false);
      } else if (data.type === "turn_complete") {
        handleTurnComplete(data);
      }
    };
  }

  useEffect(() => {
    loadRestaurantContext();
    if (searchParams.get("q") || searchParams.get("autostart")) connectCall();
    return () => { socketRef.current?.close(); stopAudio(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleOrbClick() {
    if (!connected) { connectCall(); return; }
    if (speaking) bargeIn();
    if (listening) {
      try { recognitionRef.current?.stop(); } catch { /* ignore */ }
      setListening(false);
      return;
    }
    startListeningOnce();
  }

  function clearChat() {
    setMessages([]); setQrPass(null); setConfirmedPass(null); setToolTrace([]); setStatusPill("");
    clearChatState();
  }

  function queueOrSend(prompt) {
    if (connected) sendUtterance(prompt);
    else { pendingQueryRef.current = prompt; connectCall(); }
  }

  return {
    connected, lang, setLang, handsFree, setHandsFree, muted, setMuted, callSeconds,
    orbState: getOrbState({ connected, listening, thinking, speaking }),
    messages, endRef: captionsEndRef, drawerTab, setDrawerTab, tables, menuItems,
    highlightedTable, setHighlightedTable, dietFilter, setDietFilter, qrPass,
    confirmedPass, statusPill, toolTrace, handleOrbClick, endCall, clearChat,
    sendUtterance, queueOrSend,
  };
}
