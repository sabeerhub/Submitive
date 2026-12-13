import { createContext, useContext, useEffect, useState, useCallback, useMemo } from "react";
import type { ReactNode } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "../lib/firebase.js";
import { api } from "../lib/api.js";
import type { Owner, Workspace } from "../types/domain.js";

const ACTIVE_WORKSPACE_KEY = "submitiv:active-workspace-id";

interface AuthContextValue {
  firebaseUser: User | null;
  owner: Owner | null;
  workspaces: Workspace[];
  /** The workspace the owner is currently working in (picked on the /workspaces screen). */
  activeWorkspace: Workspace | null;
  setActiveWorkspaceId: (id: string) => void;
  /** True until auth + role + workspaces have all resolved for the
   *  current user. Screens must show a skeleton, never a guessed page. */
  loading: boolean;
  /** True when signed in but the workspace load failed (offline/server). */
  loadError: boolean;
  /** Server-decided landing: "/monitor" for staff, else "/workspaces". */
  homePath: string | null;
  refreshOwner: (options?: { blocking?: boolean }) => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [owner, setOwner] = useState<Owner | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceIdState] = useState<string | null>(() =>
    typeof window !== "undefined" ? localStorage.getItem(ACTIVE_WORKSPACE_KEY) : null
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [homePath, setHomePath] = useState<string | null>(null);

  const setActiveWorkspaceId = useCallback((id: string) => {
    setActiveWorkspaceIdState(id);
    localStorage.setItem(ACTIVE_WORKSPACE_KEY, id);
  }, []);

  const activeWorkspace = useMemo(() => {
    return workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0] ?? null;
  }, [workspaces, activeWorkspaceId]);

  const refreshOwner = useCallback(async (options?: { blocking?: boolean }) => {
    const user = auth.currentUser;
    if (!user) {
      setOwner(null);
      setWorkspaces([]);
      setHomePath(null);
      setLoadError(false);
      setLoading(false);
      return;
    }
    if (options?.blocking) setLoading(true);
    // Retry transient failures before declaring an error: a slow first
    // fetch must never look like "new user with no workspace".
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // Idempotent — safe to call every session; only inserts on first login.
        await api.post("/auth/bootstrap", {});
        const data = await api.get<{ owner: Owner; workspaces: Workspace[]; home_path?: string }>("/auth/me");
        if (auth.currentUser?.uid !== user.uid) return; // user changed mid-flight
        setOwner(data.owner);
        setWorkspaces(data.workspaces);
        // Only an exact server-issued "/monitor" is staff. Anything
        // else (missing, unknown) is a normal user — never guess staff.
        setHomePath(data.home_path === "/monitor" ? "/monitor" : "/workspaces");
        setLoadError(false);
        setLoading(false);
        return;
      } catch {
        if (attempt < 2) await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
    if (auth.currentUser?.uid !== user.uid) return;
    // Keep the signed-in user; flag the failure so screens offer retry
    // instead of wrongly sending them to create a workspace. Clear any
    // stale homePath so a failed retry can never route by an old
    // account's staff role.
    setHomePath(null);
    setLoadError(true);
    setLoading(false);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      // Clear the previous account's state immediately: a stale staff
      // homePath must never survive an account switch, logout, or a
      // failed retry and send a normal user to Monitor.
      setOwner(null);
      setWorkspaces([]);
      setHomePath(null);
      // Block routing until role + workspaces resolve for THIS user.
      // Without this, login navigation races the fetch and an existing
      // user briefly looks like a new user with zero workspaces.
      setLoading(true);
      setLoadError(false);
      if (user) {
        await refreshOwner({ blocking: true });
      } else {
        setOwner(null);
        setWorkspaces([]);
        setHomePath(null);
        setLoading(false);
      }
    });
    return unsubscribe;
  }, [refreshOwner]);

  return (
    <AuthContext.Provider
      value={{ firebaseUser, owner, workspaces, activeWorkspace, setActiveWorkspaceId, loading, loadError, homePath, refreshOwner }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
