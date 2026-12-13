import { createHash, randomBytes } from "node:crypto";

export type WorkspaceRole = "owner" | "admin" | "member";
export type InviteRole = "admin" | "member";

/** Standard team rules: owner full; admin review/publish/invite; member view+review only. */
export const canManageTeam = (role: WorkspaceRole | null) => role === "owner" || role === "admin";
export const canPublish = canManageTeam;
export const canReview = (role: WorkspaceRole | null) => role !== null;

export function canRemoveMember(actor: WorkspaceRole | null, target: WorkspaceRole): boolean {
  if (target === "owner") return false;
  if (actor === "owner") return true;
  if (actor === "admin") return target === "member";
  return false;
}

export function canChangeRole(actor: WorkspaceRole | null, target: WorkspaceRole, next: InviteRole): boolean {
  if (target === "owner") return false;
  if (actor === "owner") return true;
  // Admins may promote a member, never touch another admin or the owner.
  if (actor === "admin") return target === "member" && next === "admin";
  return false;
}

export const INVITE_TTL_DAYS = 7;
export function newInviteToken(): { raw: string; hash: string; expiresAt: string } {
  const raw = randomBytes(32).toString("base64url");
  return {
    raw,
    hash: hashInviteToken(raw),
    expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  };
}
export const hashInviteToken = (raw: string) => createHash("sha256").update(raw).digest("hex");

export function inviteState(invite: { status: string; expires_at: string }, now = new Date()): string {
  if (invite.status === "pending" && new Date(invite.expires_at).getTime() <= now.getTime()) return "expired";
  return invite.status;
}
