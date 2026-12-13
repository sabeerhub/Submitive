import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api.js";
import { useAuth } from "../contexts/AuthContext.js";
import { useToast } from "../contexts/ToastContext.js";
import { Button } from "../components/ui/Button.js";
import { Badge } from "../components/ui/Badge.js";
import { Wordmark } from "../components/ui/Wordmark.js";
import type { WorkspaceInvite } from "../types/domain.js";

/** Email-link landing: workspace, inviter, role — Accept / Decline. */
export default function InviteAccept() {
  const { token } = useParams();
  const { firebaseUser, owner, loading, refreshOwner, setActiveWorkspaceId } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<WorkspaceInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ invite: WorkspaceInvite }>(`/invites/${token}`)
      .then((r) => setInvite(r.invite))
      .catch((err) => setError(err instanceof Error ? err.message : "This invite link is not valid."));
  }, [token]);

  const respond = async (accept: boolean) => {
    setBusy(true);
    try {
      const res = await api.post<{ workspace?: { id: string; name: string } }>(
        `/workspaces/invites/${token}/${accept ? "accept" : "decline"}`, {});
      if (accept && res.workspace) {
        await refreshOwner();
        setActiveWorkspaceId(res.workspace.id);
        toast.show(`You joined ${res.workspace.name}`);
        navigate("/dashboard");
      } else {
        toast.show("Invitation declined");
        navigate("/dashboard");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not answer that invite.");
    } finally { setBusy(false); }
  };

  const wrongEmail = invite && owner && invite.email.toLowerCase() !== owner.email.toLowerCase();

  return (
    <div className="min-h-screen bg-paper py-12 px-4">
      <div className="max-w-2xl mx-auto">
        <div className="flex justify-center mb-6"><Wordmark className="text-2xl" /></div>
        <div className="bg-white rounded-card shadow-md border border-stone-100 p-6 sm:p-8">
          {error && !invite ? (
            <>
              <h1 className="text-2xl font-display text-ink-900">Invite not available</h1>
              <p className="text-sm text-ink-600 mt-2">{error}</p>
              <Link to="/" className="inline-block mt-6"><Button variant="outline">Go home</Button></Link>
            </>
          ) : !invite ? (
            <p className="text-sm text-ink-600">Loading invitation…</p>
          ) : invite.status !== "pending" ? (
            <>
              <h1 className="text-2xl font-display text-ink-900">This invite is {invite.status}</h1>
              <p className="text-sm text-ink-600 mt-2">Ask {invite.inviter?.name ?? "the workspace team"} to send a new invite.</p>
            </>
          ) : (
            <>
              <p className="text-xs text-ink-400 uppercase tracking-wide">Workspace invitation</p>
              <h1 className="text-2xl font-display text-ink-900 mt-1">
                Join {invite.workspace?.name ?? "this workspace"}
              </h1>
              <p className="text-sm text-ink-600 mt-2">
                {invite.inviter?.name ?? "Someone"} invited <span className="font-medium text-ink-900">{invite.email}</span> to join as{" "}
                <Badge tone="info">{invite.role}</Badge>
              </p>
              <p className="text-sm text-ink-600 mt-3">
                {invite.role === "admin"
                  ? "Admins can review submissions, publish, and invite teammates."
                  : "Members can view and review submissions."}
              </p>
              {error && <p className="text-sm text-danger-500 mt-3">{error}</p>}
              {loading ? null : !firebaseUser ? (
                <div className="mt-6 flex flex-col gap-3">
                  <p className="text-sm text-ink-600">Sign in or create an account with <span className="font-medium text-ink-900">{invite.email}</span>, then open this link again.</p>
                  <div className="flex gap-3">
                    <Link to="/login"><Button>Sign in</Button></Link>
                    <Link to="/register"><Button variant="outline">Create account</Button></Link>
                  </div>
                </div>
              ) : wrongEmail ? (
                <p className="text-sm text-ink-600 mt-6">
                  You are signed in as {owner?.email}. This invite is for {invite.email} — sign in with that email to accept.
                </p>
              ) : (
                <div className="mt-6 flex gap-3">
                  <Button disabled={busy} onClick={() => respond(true)}>Accept invitation</Button>
                  <Button variant="outline" disabled={busy} onClick={() => respond(false)}>Decline</Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
