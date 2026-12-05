const env = import.meta.env || {};

export const BACKEND_URL = env.VITE_BACKEND_URL || "http://127.0.0.1:8000";
export const AGENT_URL = env.VITE_AGENT_URL || "http://127.0.0.1:8002";

export const getAdminKey = () => localStorage.getItem("admin_key") || "";
export const setAdminKey = (k) => localStorage.setItem("admin_key", k);
export const agentWsUrl = () => {
  const key = getAdminKey();
  return AGENT_URL.replace(/^http/, "ws") + "/ws/call" + (key ? `?key=${encodeURIComponent(key)}` : "");
};

export function authedFetch(url, options = {}) {
  const key = getAdminKey();
  return fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(key ? { "X-Admin-Key": key } : {}), ...(options.headers || {}) },
  }).then((res) => {
    if (res.status === 401) window.dispatchEvent(new Event("auth-required"));
    return res;
  });
}

export async function api(base, path, options = {}) {
  const res = await authedFetch(`${base}${path}`, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Request failed (${res.status})`);
  return data;
}

export const backend = (path, options) => api(BACKEND_URL, path, options);
export const agent = (path, options) => api(AGENT_URL, path, options);

export function fmtTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}
