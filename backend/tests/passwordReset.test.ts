import { describe, expect, it, vi } from "vitest";
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";
const { processPasswordReset, FORGOT_PASSWORD_MESSAGE } = await import(
  "../src/services/passwordReset.js"
);

describe("password reset (anti-enumeration)", () => {
  it("sends the generated link only to the account email, normalized", async () => {
    const generateLink = vi.fn(async () => "https://example.test/reset?secret=1");
    const sendEmail = vi.fn(async () => "msg_1");
    const sent = await processPasswordReset("  Person@Example.com ", { generateLink, sendEmail });
    expect(sent).toBe(true);
    expect(generateLink).toHaveBeenCalledWith("person@example.com");
    expect(sendEmail).toHaveBeenCalledWith({
      to: "person@example.com",
      resetUrl: "https://example.test/reset?secret=1",
    });
  });

  it("unknown account: no email, no throw, same silent outcome", async () => {
    const generateLink = vi.fn(async () => {
      throw Object.assign(new Error("no user"), { code: "auth/user-not-found" });
    });
    const sendEmail = vi.fn(async () => "msg_1");
    await expect(
      processPasswordReset("nobody@example.com", { generateLink, sendEmail })
    ).resolves.toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("email provider failure: swallowed, never throws to the route", async () => {
    const generateLink = vi.fn(async () => "https://example.test/reset?secret=1");
    const sendEmail = vi.fn(async () => {
      throw new Error("provider down");
    });
    await expect(
      processPasswordReset("person@example.com", { generateLink, sendEmail })
    ).resolves.toBe(false);
  });

  it("generic message never confirms an account exists", () => {
    expect(FORGOT_PASSWORD_MESSAGE).toContain("If an account exists");
    expect(FORGOT_PASSWORD_MESSAGE).not.toMatch(/sent to|we sent/i);
  });
});
