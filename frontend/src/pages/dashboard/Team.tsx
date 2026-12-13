import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { UserPlus, Trash2, Users, Copy, LogOut } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout.js";
import { Card } from "../../components/ui/Card.js";
import { Button } from "../../components/ui/Button.js";
import { TextField } from "../../components/ui/TextField.js";
import { Badge } from "../../components/ui/Badge.js";
import { SkeletonRows } from "../../components/ui/Skeleton.js";
import { EmptyState } from "../../components/EmptyState.js";
import { ErrorState } from "../../components/ui/ErrorState.js";
import { useAuth } from "../../contexts/AuthContext.js";
import { useToast } from "../../contexts/ToastContext.js";
import { api } from "../../lib/api.js";
import type { WorkspaceInvite, WorkspaceMember } from "../../types/domain.js";

type Role = "owner" | "admin" | "member";
const ROLE_HELP: Record<Role, string> = {
  owner: "Full control",
  admin: "Review, publish, invite",
  member: "View and review only",
};

export default function Team() {
  const { activeWorkspace, owner, refreshOwner, setActiveWorkspaceId, workspaces } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [members, setMembers] = useState<WorkspaceMember[] | null>(null);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [myRole, setMyRole] = useState<Role | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "member">("member");
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  const load = () => {
    if (!activeWorkspace) return;
    setLoadError(false);
    api.get<{ members: WorkspaceMember[]; invites: WorkspaceInvite[]; my_role: Role }>(
      `/workspaces/${activeWorkspace.id}/members`)
      .then((res) => { setMembers(res.members); setInvites(res.invites ?? []); setMyRole(res.my_role); })
      .catch(() => setLoadError(true));
  };
  useEffect(load, [activeWorkspace]);

  const canManage = myRole === "owner" || myRole === "admin";

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !email) return;
    setInviting(true); setError(null); setInviteLink(null);
    try {
      const res = await api.post<{ invite_url: string; email_sent: boolean }>(
        `/workspaces/${activeWorkspace.id}/invites`, { email, role });
      setEmail("");
      setInviteLink(res.invite_url);
      toast.show(res.email_sent ? "Invite email sent" : "Invite created — share the link below");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send that invite.");
    } finally { setInviting(false); }
  };

  const act = async (id: string, fn: () => Promise<unknown>, done: string) => {
    setBusyId(id);
    try { await fn(); toast.show(done); load(); }
    catch (err) { toast.show(err instanceof Error ? err.message : "That did not work.", "error"); }
    finally { setBusyId(null); }
  };

  const leave = async () => {
    if (!activeWorkspace) return;
    if (!window.confirm(`Leave ${activeWorkspace.name}? You will lose access to this workspace.`)) return;
    await act("leave", async () => {
      await api.post(`/workspaces/${activeWorkspace.id}/leave`, {});
      await refreshOwner();
      const other = workspaces.find((w) => w.id !== activeWorkspace.id);
      if (other) setActiveWorkspaceId(other.id);
      navigate(other ? "/dashboard" : "/onboarding");
    }, "You left the workspace");
  };

  return (
    <DashboardLayout title="Team">
      <div className="max-w-2xl mx-auto flex flex-col gap-6">
        <p className="text-sm text-ink-600">
          Owner: full control. Admin: review, publish, invite. Member: view and review only.
        </p>

        {canManage ? (
          <Card>
            <h2 className="font-medium text-ink-900 mb-1">Invite a teammate</h2>
            <p className="text-sm text-ink-600 mb-4">
              Works with or without a Submitiv account. They accept from the email link or inside Submitiv.
            </p>
            <form onSubmit={handleInvite} className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1">
                <TextField label="Email address" type="email" placeholder="teammate@example.com"
                  value={email} onChange={(e) => setEmail(e.target.value)} error={error ?? undefined} />
              </div>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-900">
                Role
                <select value={role} onChange={(e) => setRole(e.target.value as "admin" | "member")}
                  className="rounded-control border border-stone-200 px-3.5 py-2.5 text-sm font-normal text-ink-700 min-h-[44px] focus:outline-none focus:ring-2 focus:ring-primary-600">
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
              </label>
              <Button type="submit" disabled={inviting || !email}>
                <UserPlus size={16} /> {inviting ? "Inviting…" : "Invite"}
              </Button>
            </form>
            {inviteLink && (
              <div className="mt-4 rounded-control bg-stone-50 px-3.5 py-3 flex items-center gap-3">
                <p className="text-xs text-ink-600 break-all flex-1">{inviteLink}</p>
                <Button variant="outline" onClick={() => { navigator.clipboard?.writeText(inviteLink); toast.show("Invite link copied"); }}>
                  <Copy size={14} /> Copy
                </Button>
              </div>
            )}
          </Card>
        ) : myRole === "member" ? (
          <Card>
            <p className="text-sm text-ink-600">
              You are a member here. You can view and review submissions. Owners and admins invite people and publish.
            </p>
          </Card>
        ) : null}

        {canManage && invites.length > 0 && (
          <Card>
            <h2 className="font-medium text-ink-900 mb-4">Pending invites</h2>
            <div className="divide-y divide-stone-100">
              {invites.map((inv) => (
                <div key={inv.id} className="flex items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink-900 truncate">{inv.email}</p>
                    <p className="text-xs text-ink-400">Expires {new Date(inv.expires_at).toLocaleDateString()}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <Badge tone="warning">Pending · {inv.role}</Badge>
                    <Button variant="outline" disabled={busyId === inv.id}
                      onClick={() => act(inv.id, () => api.delete(`/workspaces/${activeWorkspace!.id}/invites/${inv.id}`), "Invite revoked")}>
                      Revoke
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card>
          <h2 className="font-medium text-ink-900 mb-4">Members</h2>
          {loadError ? (
            <ErrorState title="Members could not load" description="Check your connection, then try again."
              action={<Button onClick={load}>Try again</Button>} />
          ) : members === null ? (
            <SkeletonRows count={2} height="h-14" />
          ) : members.length === 0 ? (
            <EmptyState icon={<Users size={20} />} title="No members yet" description="Invite teammates to collaborate on this workspace." />
          ) : (
            <div className="divide-y divide-stone-100">
              {members.map((m) => {
                const isMe = m.owner.id === owner?.id;
                const canRemove = canManage && m.role !== "owner" && (myRole === "owner" || m.role === "member");
                const canChange = canManage && m.role !== "owner" && !isMe && (myRole === "owner" || m.role === "member");
                return (
                  <div key={m.id} className="flex items-center justify-between gap-3 py-3.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`h-9 w-9 rounded-full text-xs font-medium flex items-center justify-center shrink-0 ${isMe ? "bg-primary-600 text-white" : "bg-stone-100 text-ink-600"}`}>
                        {(m.owner.full_name ?? m.owner.email).slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink-900 truncate">
                          {m.owner.full_name ?? m.owner.email}{isMe ? " (you)" : ""}
                        </p>
                        <p className="text-xs text-ink-400 truncate">{m.owner.email} · {ROLE_HELP[m.role]}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {canChange ? (
                        <select aria-label={`Role for ${m.owner.email}`} value={m.role}
                          disabled={busyId === m.id}
                          onChange={(e) => act(m.id, () => api.patch(`/workspaces/${activeWorkspace!.id}/members/${m.id}`, { role: e.target.value }), "Role updated")}
                          className="rounded-control border border-stone-200 px-2.5 py-2 text-sm font-normal text-ink-700 min-h-[44px] capitalize focus:outline-none focus:ring-2 focus:ring-primary-600">
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                        </select>
                      ) : (
                        <Badge tone={m.role === "owner" ? "info" : "neutral"}>{m.role}</Badge>
                      )}
                      {canRemove && !isMe && (
                        <button disabled={busyId === m.id} aria-label={`Remove ${m.owner.full_name ?? m.owner.email}`}
                          onClick={() => { if (window.confirm("Remove this member?")) act(m.id, () => api.delete(`/workspaces/${activeWorkspace!.id}/members/${m.id}`), "Member removed"); }}
                          className="text-ink-400 hover:text-danger-500 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center">
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {myRole && myRole !== "owner" && (
            <div className="border-t border-stone-100 mt-2 pt-4">
              <Button variant="outline" disabled={busyId === "leave"} onClick={leave}>
                <LogOut size={16} /> Leave workspace
              </Button>
            </div>
          )}
        </Card>
      </div>
    </DashboardLayout>
  );
}
