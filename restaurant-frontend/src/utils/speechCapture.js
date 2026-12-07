// Browser Web Speech API (SpeechRecognition) helper for live voice input.

export function startBrowserSpeechRecognition({
  lang,
  recognitionRef,
  onStart,
  onInterim,
  onFinal,
  onEnd,
  onStatus,
}) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    onStatus("Use Chrome or Edge for live microphone input.");
    return;
  }

  try {
    recognitionRef.current?.abort();
  } catch {
    // Ignore abort errors
  }

  const recognition = new SpeechRecognition();
  recognitionRef.current = recognition;
  recognition.lang = lang === "auto" ? "en-IN" : lang;
  recognition.interimResults = true;
  recognition.continuous = false;

  onStart();
  onStatus("Listening... speak now");

  recognition.onresult = (event) => {
    let interimText = "";
    let finalText = "";

    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcript = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText += transcript;
      else interimText += transcript;
    }

    if (interimText) onInterim(interimText);
    if (finalText.trim()) {
      onEnd();
      onFinal(finalText.trim());
    }
  };

  recognition.onend = onEnd;
  recognition.onerror = (event) => {
    onEnd();
    if (event.error === "not-allowed") {
      onStatus("Microphone permission denied — allow mic in browser address bar.");
    } else if (event.error === "no-speech") {
      onStatus("No speech detected — tap the orb and speak clearly.");
    } else if (event.error !== "aborted") {
      onStatus(`Mic error: ${event.error}`);
    }
  };

  try {
    recognition.start();
  } catch {
    onEnd();
  }
}
