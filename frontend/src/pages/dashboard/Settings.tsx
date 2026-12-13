import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ShieldCheck, LogOut } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout.js";
import { Card } from "../../components/ui/Card.js";
import { Button } from "../../components/ui/Button.js";
import { TextField } from "../../components/ui/TextField.js";
import { Badge } from "../../components/ui/Badge.js";
import { Modal } from "../../components/ui/Modal.js";
import { useAuth } from "../../contexts/AuthContext.js";
import { useToast } from "../../contexts/ToastContext.js";
import { api } from "../../lib/api.js";
import { logout, requestPasswordReset } from "../../lib/auth.js";
import type { NotificationPrefs } from "../../types/domain.js";

const DEFAULT_PREFS: NotificationPrefs = {
  new_submission_email: true, deadline_email: true, team_invite_email: true,
};
const COLOR_PRESETS = ["#DC2626", "#1A0508", "#B45309", "#15803D", "#1D4ED8", "#7C3AED"];
const PREF_ROWS: Array<{ key: keyof NotificationPrefs; label: string; help: string }> = [
  { key: "new_submission_email", label: "New submission email", help: "Email you when a submission arrives in your workspace." },
  { key: "deadline_email", label: "Deadline reminder email", help: "Email you before a live submission link closes." },
  { key: "team_invite_email", label: "Team invite email", help: "Email you when someone invites you to a workspace." },
];

function Section({ title, help, children }: { title: string; help: string; children: React.ReactNode }) {
  return (
    <Card>
      <h2 className="font-medium text-ink-900">{title}</h2>
      <p className="text-sm text-ink-600 mt-1 mb-5">{help}</p>
      {children}
    </Card>
  );
}

export default function Settings() {
  const { owner, activeWorkspace, firebaseUser, refreshOwner, setActiveWorkspaceId, workspaces } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const role = activeWorkspace?.role ?? "member";
  const canEditWorkspace = role === "owner" || role === "admin";

  const [fullName, setFullName] = useState("");
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS);
  const [wsName, setWsName] = useState("");
  const [wsSlug, setWsSlug] = useState("");
  const [wsColor, setWsColor] = useState("#DC2626");
  const [wsLogo, setWsLogo] = useState("");
  const [wsDescription, setWsDescription] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"leave" | "delete" | null>(null);
  const [confirmSlug, setConfirmSlug] = useState("");

  useEffect(() => { if (owner) { setFullName(owner.full_name ?? ""); setPrefs(owner.notification_prefs ?? DEFAULT_PREFS); } }, [owner]);
  useEffect(() => {
    if (activeWorkspace) {
      setWsName(activeWorkspace.name); setWsSlug(activeWorkspace.slug);
      setWsColor(activeWorkspace.brand_color || "#DC2626");
      setWsLogo(activeWorkspace.logo_url ?? ""); setWsDescription(activeWorkspace.description ?? "");
    }
  }, [activeWorkspace]);

  const run = async (key: string, fn: () => Promise<void>, done: string) => {
    setBusy(key); setError(null);
    try { await fn(); toast.show(done); }
    catch (err) { setError(err instanceof Error ? err.message : "Something went wrong. Try again."); }
    finally { setBusy(null); }
  };

  const saveProfile = () => run("profile", async () => {
    await api.patch("/auth/profile", { full_name: fullName.trim() });
    await refreshOwner();
  }, "Profile saved");

  const togglePref = (key: keyof NotificationPrefs) => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    void run("prefs", async () => {
      const res = await api.patch<{ notification_prefs: NotificationPrefs }>("/auth/notifications", next);
      setPrefs(res.notification_prefs);
    }, "Notification preference saved");
  };

  const saveWorkspace = () => run("workspace", async () => {
    if (!activeWorkspace) return;
    await api.patch(`/workspaces/${activeWorkspace.id}`, {
      name: wsName.trim(), slug: wsSlug.trim().toLowerCase(), brand_color: wsColor,
      logo_url: wsLogo.trim() || null, description: wsDescription.trim() || null,
    });
    await refreshOwner();
  }, "Workspace saved");

  const afterRemoval = async () => {
    setConfirm(null);
    const remaining = workspaces.filter((w) => w.id !== activeWorkspace?.id);
    await refreshOwner();
    if (remaining[0]) { setActiveWorkspaceId(remaining[0].id); navigate("/dashboard"); }
    else navigate("/onboarding");
  };

  const providers = firebaseUser?.providerData.map((p) => p.providerId) ?? [];
  const usesPassword = providers.includes("password");
  const initial = (owner?.full_name || owner?.email || "?").trim().slice(0, 1).toUpperCase();

  return (
    <DashboardLayout title="Settings" action={<span />}>
      <div className="max-w-3xl mx-auto space-y-6">
        {error && <p role="alert" className="text-sm font-medium text-ink-900 bg-primary-50 border border-primary-100 rounded-control px-4 py-3">{error}</p>}

        <Section title="Profile" help="Your name shows to your team. Your email is your sign-in identity.">
          <div className="flex items-center gap-4 mb-5">
            {owner?.avatar_url
              ? <img src={owner.avatar_url} alt="" className="h-14 w-14 rounded-full object-cover" />
              : <span aria-hidden="true" className="h-14 w-14 rounded-full bg-primary-600 text-white flex items-center justify-center text-xl font-medium">{initial}</span>}
            <div className="min-w-0">
              <p className="font-medium text-ink-900 truncate">{owner?.full_name || "Your profile"}</p>
              <p className="text-sm text-ink-600 truncate">{owner?.email}</p>
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <TextField label="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={120} />
            <TextField label="Email" value={owner?.email ?? ""} disabled aria-describedby="email-help" />
          </div>
          <p id="email-help" className="text-xs text-ink-400 mt-2">Email cannot be changed here because it is your sign-in identity.</p>
          <div className="flex justify-end mt-5">
            <Button onClick={saveProfile} disabled={busy === "profile" || !fullName.trim()}>Save profile</Button>
          </div>
        </Section>

        <Section title="Workspace" help="Name, URL and colour for the workspace you are working in now.">
          <div className="flex items-center gap-2 mb-5">
            <span aria-hidden="true" className="h-9 w-9 rounded-full text-white flex items-center justify-center text-sm font-medium" style={{ backgroundColor: wsColor }}>
              {(wsName.trim().slice(0, 1) || "?").toUpperCase()}
            </span>
            <span className="font-medium text-ink-900">{activeWorkspace?.name}</span>
            <Badge tone={role === "owner" ? "info" : "neutral"}>{role}</Badge>
          </div>
          {!canEditWorkspace && (
            <p className="text-sm text-ink-600 bg-stone-50 rounded-control px-4 py-3 mb-5">
              Member: view and review only. Ask a workspace owner or admin to change these settings.
            </p>
          )}
          <div className="grid sm:grid-cols-2 gap-4">
            <TextField label="Workspace name" value={wsName} disabled={!canEditWorkspace} onChange={(e) => setWsName(e.target.value)} maxLength={80} />
            <TextField label="Workspace slug" value={wsSlug} disabled={!canEditWorkspace}
              onChange={(e) => setWsSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} maxLength={40} />
            <TextField label="Logo URL (optional)" value={wsLogo} disabled={!canEditWorkspace} onChange={(e) => setWsLogo(e.target.value)} placeholder="https://…" />
            <TextField label="Description (optional)" value={wsDescription} disabled={!canEditWorkspace} onChange={(e) => setWsDescription(e.target.value)} maxLength={280} />
          </div>
          <p className="text-sm font-medium text-ink-900 mt-5 mb-2">Brand colour</p>
          <div className="flex flex-wrap items-center gap-2">
            {COLOR_PRESETS.map((c) => (
              <button key={c} type="button" disabled={!canEditWorkspace} aria-label={`Use colour ${c}`}
                aria-pressed={wsColor.toUpperCase() === c} onClick={() => setWsColor(c)}
                className="h-11 w-11 rounded-full border-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
                style={{ backgroundColor: c, borderColor: wsColor.toUpperCase() === c ? "#1A0508" : "transparent" }} />
            ))}
            <label className="flex items-center gap-2 text-sm text-ink-600 min-h-[44px]">
              Custom
              <input type="color" value={wsColor} disabled={!canEditWorkspace} onChange={(e) => setWsColor(e.target.value.toUpperCase())}
                className="h-11 w-14 rounded-control border border-stone-200 bg-white p-1 disabled:opacity-50" />
            </label>
            <span className="text-sm text-ink-600">{wsColor.toUpperCase()}</span>
          </div>
          <div className="flex justify-end mt-5">
            <Button onClick={saveWorkspace} disabled={!canEditWorkspace || busy === "workspace" || wsName.trim().length < 2 || wsSlug.length < 3}>
              Save workspace
            </Button>
          </div>
        </Section>

        <Section title="Notifications" help="Choose which emails Submitiv sends you. Changes save immediately.">
          <div className="divide-y divide-stone-100">
            {PREF_ROWS.map((row) => (
              <div key={row.key} className="flex items-center justify-between gap-4 py-4">
                <div>
                  <p className="text-sm font-medium text-ink-900">{row.label}</p>
                  <p className="text-sm text-ink-600 mt-0.5">{row.help}</p>
                </div>
                <button type="button" role="switch" aria-checked={prefs[row.key]} aria-label={row.label}
                  disabled={busy === "prefs"} onClick={() => togglePref(row.key)}
                  className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 disabled:opacity-50 ${prefs[row.key] ? "bg-primary-600" : "bg-stone-200"}`}>
                  <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${prefs[row.key] ? "left-[24px]" : "left-1"}`} />
                </button>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Security" help="How you sign in, and how to protect this account.">
          <div className="divide-y divide-stone-100 text-sm">
            <div className="flex justify-between gap-4 py-3">
              <span className="text-ink-600">Sign-in method</span>
              <span className="font-medium text-ink-900">{usesPassword ? "Email and password" : providers.includes("google.com") ? "Google" : "Email"}</span>
            </div>
            <div className="flex justify-between gap-4 py-3">
              <span className="text-ink-600">Email verified</span>
              <span className="font-medium text-ink-900">{firebaseUser?.emailVerified ? "Yes" : "Not yet"}</span>
            </div>
            <div className="flex justify-between gap-4 py-3">
              <span className="text-ink-600">Last sign-in</span>
              <span className="font-medium text-ink-900">
                {firebaseUser?.metadata.lastSignInTime ? new Date(firebaseUser.metadata.lastSignInTime).toLocaleString() : "This session"}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 mt-5">
            {usesPassword ? (
              <Button variant="outline" disabled={busy === "reset"} onClick={() => run("reset", async () => {
                if (owner?.email) await requestPasswordReset(owner.email);
              }, "Password reset email sent")}>
                <ShieldCheck size={16} /> Send password reset email
              </Button>
            ) : (
              <p className="text-sm text-ink-600">You sign in with Google, so there is no Submitiv password to reset. Protect your Google account with its own security settings.</p>
            )}
            <Button variant="ghost" onClick={async () => { await logout(); navigate("/login", { replace: true }); }}>
              <LogOut size={16} /> Sign out
            </Button>
          </div>
        </Section>

        <Card className="border-primary-100">
          <h2 className="font-medium text-ink-900">Danger zone</h2>
          {role === "owner" ? (
            <>
              <p className="text-sm text-ink-600 mt-1 mb-5">
                Deleting this workspace permanently removes its submission links, submissions, Quizy quizzes and team. This cannot be undone.
              </p>
              <Button variant="danger" onClick={() => { setConfirmSlug(""); setConfirm("delete"); }}>Delete workspace</Button>
            </>
          ) : (
            <>
              <p className="text-sm text-ink-600 mt-1 mb-5">
                Leave this workspace. You will lose access to its submissions and Quizy quizzes. The workspace itself stays.
              </p>
              <Button variant="danger" onClick={() => setConfirm("leave")}>Leave workspace</Button>
            </>
          )}
        </Card>
      </div>

      <Modal open={confirm !== null} onClose={() => setConfirm(null)}
        title={confirm === "delete" ? "Delete this workspace?" : "Leave this workspace?"}>
        {confirm === "delete" ? (
          <>
            <p className="text-sm text-ink-600 mb-4">
              This permanently deletes <span className="font-medium text-ink-900">{activeWorkspace?.name}</span> and everything in it.
              Type <span className="font-medium text-ink-900">{activeWorkspace?.slug}</span> to confirm.
            </p>
            <TextField label="Workspace slug" value={confirmSlug} onChange={(e) => setConfirmSlug(e.target.value)} />
            <div className="flex justify-end gap-3 mt-5">
              <Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
              <Button variant="danger" disabled={busy === "danger" || confirmSlug.trim() !== activeWorkspace?.slug}
                onClick={() => run("danger", async () => {
                  if (activeWorkspace) await api.delete(`/workspaces/${activeWorkspace.id}`, { confirm_slug: confirmSlug.trim() });
                  await afterRemoval();
                }, "Workspace deleted")}>
                Delete forever
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-ink-600 mb-5">You will lose access to {activeWorkspace?.name}. An owner or admin can invite you again.</p>
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
              <Button variant="danger" disabled={busy === "danger"}
                onClick={() => run("danger", async () => {
                  if (activeWorkspace) await api.post(`/workspaces/${activeWorkspace.id}/leave`, {});
                  await afterRemoval();
                }, "You left the workspace")}>
                Leave workspace
              </Button>
            </div>
          </>
        )}
      </Modal>
    </DashboardLayout>
  );
}
