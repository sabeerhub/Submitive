import { auth } from "./firebase.js";
import { ApiError } from "./errors.js";

// In local dev, "/api" is relative and gets proxied to localhost:4000 by
// Vite's dev server config (frontend/vite.config.ts). In production, the
// frontend (Vercel) and backend (Render) live on different domains, so
// there's no proxy — VITE_API_BASE_URL must be set to the real backend URL,
// e.g. https://submitiv-backend.onrender.com/api.
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "/api").replace(/\/+$/, "");

async function authHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

/** Fired when the API says the login session is no longer valid. */
export const SESSION_EXPIRED_EVENT = "submitiv:session-expired";

async function rawFetch(path: string, options: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(await authHeader()),
        ...options.headers,
      },
    });
  } catch {
    // Network itself failed: offline, DNS, or server unreachable.
    throw new ApiError(0);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 && auth.currentUser) {
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
    }
    throw new ApiError(res.status, typeof body.error === "string" ? body.error : null);
  }
  return res;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await rawFetch(path, options);
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body: unknown, headers?: Record<string, string>) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body), headers }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown, headers?: Record<string, string>) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body), headers }),
  delete: <T>(path: string, body?: unknown) => request<T>(path, { method: "DELETE", body: body ? JSON.stringify(body) : undefined }),
  /** Downloads a binary response (CSV/ZIP export) and triggers a browser save. */
  download: async (path: string, filename: string) => {
    const res = await rawFetch(path, { headers: {} });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  },
};
