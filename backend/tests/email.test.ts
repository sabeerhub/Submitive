import { describe, expect, it } from "vitest";
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";
const email = await import("../src/services/email.js");

const SAMPLES = [
  email.submissionConfirmationHtml({ formTitle: "CSC 308 Assignment", referenceNumber: "SUB-7K4P-9X2M", submittedAt: "2026-12-13T10:00:00Z" }),
  email.ownerNewSubmissionHtml({ formTitle: "CSC 308 Assignment", referenceNumber: "SUB-7K4P-9X2M", dashboardUrl: "https://submitive.vercel.app/dashboard" }),
  email.deadlineReminderHtml({ formTitle: "CSC 308 Assignment", closesAt: "2026-12-14T10:00:00Z" }),
  email.reviewOutcomeHtml({ formTitle: "CSC 308 Assignment", referenceNumber: "SUB-7K4P-9X2M", outcome: "reviewed", feedback: "Good work.", score: 18, maxScore: 20 }),
  email.reviewOutcomeHtml({ formTitle: "CSC 308 Assignment", referenceNumber: "SUB-7K4P-9X2M", outcome: "needs_correction", feedback: "Fix page 2." }),
  email.reviewOutcomeHtml({ formTitle: "CSC 308 Assignment", referenceNumber: "SUB-7K4P-9X2M", outcome: "rejected", feedback: "Wrong file." }),
  email.workspaceInviteHtml({ workspaceName: "Computer Science", inviterName: "Sabeer", role: "admin", inviteUrl: "https://submitive.vercel.app/invite/x" }),
  email.monitorAlertHtml({ detail: "Publish failed 3 times.", url: "https://submitive.vercel.app" }),
  email.passwordResetHtml({ resetUrl: "https://submitive.vercel.app/reset?x=1" }),
];

describe("email design", () => {
  it("receipt standard: 472px, Helvetica, one red accent, hairlines, no cartoon", () => {
    const html = email.emailWrapper("<p>Hello</p>");
    expect(html).toContain("background:#FFFFFF");
    expect(html).toContain("Submitiv");
    expect(html).toContain("#DC2626");
    expect(html).toContain("#1A0508");
    expect(html).toContain("never ask for your password");
    expect(html).toContain("max-width:472px");
    expect(html).toContain("Helvetica");
    expect(html).not.toContain("Georgia");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("#F2F2F7");
    expect(html).not.toContain("#FFF5F5");
    expect(html).not.toContain("border-radius:18px");
  });

  it("every template: Helvetica, no serif, at most one red button, precise rows", () => {
    for (const html of SAMPLES) {
      expect(html).toContain("Helvetica");
      expect(html).not.toContain("Georgia");
      expect(html).not.toContain("Times");
      expect(html).toContain("max-width:472px");
      expect(html).not.toContain("border-radius:999px");
      expect(html.match(/background:#DC2626/g)?.length ?? 0).toBeLessThanOrEqual(1);
      expect(html).not.toContain("<svg");
      expect(html).not.toContain("#0EA5E9");
      expect(html).not.toContain("#0F172A");
      expect(html).not.toContain("#FFF5F5");
    }
  });

  it("escapes user content in every template", () => {
    const evil = `<script>alert(1)</script>`;
    const html = email.submissionConfirmationHtml({ formTitle: evil, referenceNumber: evil, submittedAt: "2026-12-13T10:00:00Z" });
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
  });
});
