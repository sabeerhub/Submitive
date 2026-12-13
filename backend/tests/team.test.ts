import { describe, expect, it } from "vitest";
import { canChangeRole, canManageTeam, canPublish, canRemoveMember, canReview, hashInviteToken, inviteState, newInviteToken } from "../src/services/team.js";

describe("team role rules", () => {
  it("owner/admin manage+publish, member view+review only", () => {
    expect(canManageTeam("owner")).toBe(true);
    expect(canManageTeam("admin")).toBe(true);
    expect(canManageTeam("member")).toBe(false);
    expect(canPublish("member")).toBe(false);
    expect(canReview("member")).toBe(true);
    expect(canReview(null)).toBe(false);
  });
  it("remove rules protect owner and admins", () => {
    expect(canRemoveMember("owner", "admin")).toBe(true);
    expect(canRemoveMember("admin", "member")).toBe(true);
    expect(canRemoveMember("admin", "admin")).toBe(false);
    expect(canRemoveMember("owner", "owner")).toBe(false);
    expect(canRemoveMember("member", "member")).toBe(false);
  });
  it("role change rules", () => {
    expect(canChangeRole("owner", "admin", "member")).toBe(true);
    expect(canChangeRole("admin", "member", "admin")).toBe(true);
    expect(canChangeRole("admin", "admin", "member")).toBe(false);
    expect(canChangeRole("member", "member", "admin")).toBe(false);
  });
  it("invite token is hashed and expires in 7 days", () => {
    const t = newInviteToken();
    expect(t.hash).toBe(hashInviteToken(t.raw));
    expect(t.hash).not.toContain(t.raw);
    const days = (new Date(t.expiresAt).getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(6.9);
    expect(inviteState({ status: "pending", expires_at: "2000-01-01T00:00:00Z" })).toBe("expired");
    expect(inviteState({ status: "accepted", expires_at: "2000-01-01T00:00:00Z" })).toBe("accepted");
  });
});
