// Saves and restores active concierge chat & passes for 3 minutes across tab switches.

const CHAT_STORAGE_KEY = "zc_concierge_chat_v1";
const CHAT_TTL_MS = 3 * 60 * 1000;

export function loadSavedChat() {
  try {
    const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return null;

    const saved = JSON.parse(raw);
    const isFresh = saved?.savedAt && Date.now() - saved.savedAt < CHAT_TTL_MS;
    if (isFresh) return saved;

    sessionStorage.removeItem(CHAT_STORAGE_KEY);
  } catch {
    // Ignore storage errors (e.g. private browsing)
  }
  return null;
}

export function saveChatState(state) {
  try {
    sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({ savedAt: Date.now(), ...state }));
  } catch {
    // Ignore storage errors
  }
}

export function clearChatState() {
  try {
    sessionStorage.removeItem(CHAT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
