const env = import.meta.env || {};

export const BACKEND_URL = (env.VITE_BACKEND_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
export const AGENT_URL = (env.VITE_AGENT_URL || "http://127.0.0.1:8002").replace(/\/$/, "");

export function getGuestToken() {
  return localStorage.getItem("bistro_guest_token") || "";
}

export function setGuestToken(token) {
  if (token) localStorage.setItem("bistro_guest_token", token);
  else localStorage.removeItem("bistro_guest_token");
}

export function publicVoiceWsUrl(user = null) {
  const base = AGENT_URL.replace(/^http/, "ws") + "/ws/public-call";
  const params = new URLSearchParams();
  if (user?.name) params.set("guest_name", user.name);
  if (user?.phone) params.set("guest_phone", user.phone);
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export async function apiRequest(path, options = {}) {
  const token = getGuestToken();
  const res = await fetch(`${BACKEND_URL}/api${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.detail || payload.message || `Request failed (${res.status})`);
  }
  return payload;
}
