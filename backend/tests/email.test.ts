import { describe, expect, it } from "vitest";
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";
const { emailWrapper } = await import("../src/services/email.js");

describe("email design", () => {
  it("uses red ink white with cartoon clock and plain safety line", () => {
    const html = emailWrapper("<p>Hello</p>");
    expect(html).toContain("#DC2626");
    expect(html).toContain("#1A0508");
    expect(html).toContain("<svg");
    expect(html).toContain("Submitiv");
    expect(html).toContain("never ask for it");
    expect(html).not.toContain("#0EA5E9");
    expect(html).not.toContain("#0F172A");
  });
});
