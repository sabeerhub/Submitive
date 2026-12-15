// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { sanitizeRichText } from "./sanitize.js";

/**
 * Phase 3E-0 stored-XSS regression tests: malicious submitter payloads must
 * be neutralized, ordinary rich-text formatting must survive.
 */
describe("sanitizeRichText", () => {
  it("strips <script> tags", () => {
    const out = sanitizeRichText('<p>Hello</p><script>alert("xss")</script>');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("alert");
    expect(out).toContain("Hello");
  });

  it("strips inline event handlers", () => {
    const out = sanitizeRichText('<img src="x" onerror="alert(1)">');
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("alert");
  });

  it("neutralizes javascript: links", () => {
    const out = sanitizeRichText('<a href="javascript:alert(1)">click</a>');
    expect(out).not.toContain("javascript:");
    expect(out).toContain("click");
  });

  it("strips svg-based script vectors", () => {
    const out = sanitizeRichText('<svg onload="alert(1)"><circle /></svg>');
    expect(out).not.toContain("onload");
    expect(out).not.toContain("alert");
  });

  it("strips iframes and form elements", () => {
    const out = sanitizeRichText('<iframe src="https://evil.example"></iframe><form><input value="x"></form>');
    expect(out).not.toContain("<iframe");
    expect(out).not.toContain("<form");
    expect(out).not.toContain("<input");
  });

  it("removes style attributes that could carry url()/expression payloads", () => {
    const out = sanitizeRichText('<p style="background:url(javascript:alert(1))">text</p>');
    expect(out).not.toContain("style=");
    expect(out).toContain("text");
  });

  it("preserves legitimate formatting", () => {
    const out = sanitizeRichText(
      '<p>Dear <strong>Dr. Bello</strong>, see <em>attached</em>.</p><ul><li>One</li><li>Two</li></ul><p><a href="https://example.com/paper">Paper</a></p>'
    );
    expect(out).toContain("<strong>Dr. Bello</strong>");
    expect(out).toContain("<em>attached</em>");
    expect(out).toContain("<li>One</li>");
    expect(out).toContain('href="https://example.com/paper"');
  });

  it("strips overlay classes, ids and tracking images", () => {
    const out = sanitizeRichText('<p class="fixed inset-0" id="x">hi</p><img src="https://evil.example/p.gif">');
    expect(out).not.toContain("class="); expect(out).not.toContain("id="); expect(out).not.toContain("<img");
  });
  it("handles plain text and empty input", () => {
    expect(sanitizeRichText("Just text, no HTML")).toBe("Just text, no HTML");
    expect(sanitizeRichText("")).toBe("");
  });
});
