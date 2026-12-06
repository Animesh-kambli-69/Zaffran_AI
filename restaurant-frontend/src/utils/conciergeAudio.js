import { AGENT_URL } from "../lib/api";

export const fmtTimer = (sec) =>
  `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

export function playDialTone() {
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
    setTimeout(() => {
      osc.stop();
      ctx.close().catch(() => {});
    }, 220);
  } catch {
    // ignore audio autoplay restrictions
  }
}

export function detectDietaryIntent(text) {
  const low = text.toLowerCase();
  if (low.includes("jain")) return "Jain";
  if (low.includes("veg") || low.includes("शाकाहारी")) return "Pure Veg";
  if (low.includes("halal")) return "Halal";
  if (low.includes("gluten")) return "Gluten-Free";
  if (low.includes("spicy") || low.includes("तीखा") || low.includes("तिखट")) return "Spicy";
  if (low.includes("menu") || low.includes("dish") || low.includes("special") || low.includes("खाना") || low.includes("मेनू")) return "ALL";
  return null;
}

export async function speakNeuralOrBrowser({ text, lang, audioRef, onFinished, onError }) {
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
      audio.onended = () => { URL.revokeObjectURL(url); onFinished(); };
      audio.onerror = () => { URL.revokeObjectURL(url); onFinished(); };
      await audio.play();
      return;
    }
  } catch {
    // Fall back to browser speechSynthesis
  }

  if (!("speechSynthesis" in window)) {
    onFinished();
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const targetLang = lang === "auto" ? (hasDevanagari ? "hi-IN" : "en-IN") : lang;
  utterance.lang = targetLang;
  const voices = window.speechSynthesis.getVoices();
  const match = voices.find((v) => v.lang.toLowerCase().startsWith(targetLang.toLowerCase().split("-")[0]));
  if (match) utterance.voice = match;
  utterance.rate = 1.02;
  utterance.onend = onFinished;
  utterance.onerror = onError;
  window.speechSynthesis.speak(utterance);
}
