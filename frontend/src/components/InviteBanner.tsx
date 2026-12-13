import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Mail } from "lucide-react";
import { api } from "../lib/api.js";
import { useAuth } from "../contexts/AuthContext.js";
import { useToast } from "../contexts/ToastContext.js";
import { Button } from "./ui/Button.js";
import { Badge } from "./ui/Badge.js";
import type { WorkspaceInvite } from "../types/domain.js";

/** In-app invite card: shown in the dashboard when someone invited you. */
export function InviteBanner() {
  const { refreshOwner, setActiveWorkspaceId } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ invites: WorkspaceInvite[] }>("/workspaces/invites/mine")
      .then((r) => setInvites(r.invites)).catch(() => setInvites([]));
  }, []);

  const respond = async (invite: WorkspaceInvite, accept: boolean) => {
    setBusyId(invite.id);
    try {
      const res = await api.post<{ workspace?: { id: string; name: string } }>(
        `/workspaces/invites/by-id/${invite.id}/${accept ? "accept" : "decline"}`, {});
      setInvites((list) => list.filter((i) => i.id !== invite.id));
      if (accept && res.workspace) {
        await refreshOwner();
        setActiveWorkspaceId(res.workspace.id);
        toast.show(`You joined ${res.workspace.name}`);
        navigate("/dashboard");
      } else {
        toast.show("Invitation declined");
      }
    } catch (err) {
      toast.show(err instanceof Error ? err.message : "Could not answer that invite.", "error");
    } finally { setBusyId(null); }
  };

  if (invites.length === 0) return null;
  return (
    <div className="flex flex-col gap-3 mb-6">
      {invites.map((invite) => (
        <div key={invite.id} className="rounded-card border border-stone-200 bg-white shadow-xs px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <span className="h-9 w-9 rounded-full bg-stone-50 text-primary-700 flex items-center justify-center shrink-0"><Mail size={16} /></span>
            <div className="min-w-0">
              <p className="text-sm text-ink-700">
                {invite.inviter?.name ?? "Someone"} invited you to {invite.workspace?.name ?? "a workspace"}
              </p>
              <p className="text-xs text-ink-400 mt-0.5 flex items-center gap-2">
                You will join as <Badge tone="info">{invite.role}</Badge>
                <span>Expires {new Date(invite.expires_at).toLocaleDateString()}</span>
              </p>
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            <Button variant="outline" disabled={busyId === invite.id} onClick={() => respond(invite, false)}>Decline</Button>
            <Button disabled={busyId === invite.id} onClick={() => respond(invite, true)}>Accept</Button>
          </div>
        </div>
      ))}
    </div>
  );
}
