import { describe, expect, it } from "vitest";
import { canDeleteWorkspace, canEditWorkspace, normalizeNotificationPrefs, prefEnabled } from "../src/services/settings.js";

describe("settings notification prefs", () => {
  it("defaults every email on for missing or partial prefs", () => {
    expect(normalizeNotificationPrefs(null)).toEqual({
      new_submission_email: true, deadline_email: true, team_invite_email: true,
    });
    expect(normalizeNotificationPrefs({ deadline_email: false })).toEqual({
      new_submission_email: true, deadline_email: false, team_invite_email: true,
    });
  });
  it("only explicit false disables an email", () => {
    expect(prefEnabled({ new_submission_email: false }, "new_submission_email")).toBe(false);
    expect(prefEnabled({ new_submission_email: "no" }, "new_submission_email")).toBe(true);
  });
  it("workspace edit owner/admin, delete owner only", () => {
    expect(canEditWorkspace("owner")).toBe(true);
    expect(canEditWorkspace("admin")).toBe(true);
    expect(canEditWorkspace("member")).toBe(false);
    expect(canDeleteWorkspace("owner")).toBe(true);
    expect(canDeleteWorkspace("admin")).toBe(false);
    expect(canDeleteWorkspace(null)).toBe(false);
  });
});
