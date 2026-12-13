import { describe, expect, it } from "vitest";
import { canShareFlyerFile, formatDeadline, shapeFlyerData, truncate, whatsappShareUrl } from "./flyer.js";

const base = {
  title: "Assignment 2",
  course_code: "CSC 308",
  course_title: "Operating Systems",
  description: null,
  instructions: "Explain process scheduling. Compare FCFS, SJF and Round Robin.",
  closes_at: "2026-12-18T22:59:00.000Z",
  timezone: "Africa/Lagos",
  slug: "csc308-h3vi3x",
};

describe("share flyer data", () => {
  it("shapes course, question, link and share text from the form", () => {
    const data = shapeFlyerData(base, "https://submitiv.vercel.app");
    expect(data.courseCode).toBe("CSC 308");
    expect(data.courseTitle).toBe("Operating Systems");
    expect(data.question).toContain("process scheduling");
    expect(data.url).toBe("https://submitiv.vercel.app/s/csc308-h3vi3x");
    expect(data.shortLink).toBe("submitiv.vercel.app/s/csc308-h3vi3x");
    expect(data.shareText).toContain(data.url);
    expect(data.fileName).toBe("submitiv-csc308-h3vi3x-flyer.png");
  });

  it("falls back to the form title when course fields are empty", () => {
    const data = shapeFlyerData({ ...base, course_code: null, course_title: null, instructions: null, description: null }, "https://x.app/");
    expect(data.courseCode).toBe("Assignment 2");
    expect(data.courseTitle).toBe("Assignment submission");
    expect(data.question).toBe("Assignment 2");
    expect(data.url).toBe("https://x.app/s/csc308-h3vi3x");
  });

  it("truncates a long question gracefully with an ellipsis", () => {
    const long = "word ".repeat(200);
    const data = shapeFlyerData({ ...base, instructions: long }, "https://x.app");
    expect(data.question.length).toBeLessThanOrEqual(220);
    expect(data.question.endsWith("…")).toBe(true);
    expect(truncate("short", 220)).toBe("short");
  });

  it("formats the deadline in the form timezone", () => {
    // 22:59 UTC = 23:59 Lagos, still Friday 18 Dec 2026 there.
    expect(formatDeadline(base.closes_at, "Africa/Lagos")).toBe("Friday 18 Dec · 11:59 PM");
    expect(formatDeadline(base.closes_at, "UTC")).toContain("10:59 PM");
  });

  it("builds an encoded WhatsApp share link", () => {
    const data = shapeFlyerData(base, "https://submitiv.vercel.app");
    const url = whatsappShareUrl(data);
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("CSC 308");
  });

  it("decides share-sheet support honestly", () => {
    const file = new File(["x"], "flyer.png", { type: "image/png" });
    expect(canShareFlyerFile({}, file)).toBe(false);
    expect(canShareFlyerFile({ share: () => undefined }, file)).toBe(false);
    expect(canShareFlyerFile({ share: () => undefined, canShare: () => false }, file)).toBe(false);
    expect(canShareFlyerFile({ share: () => undefined, canShare: () => true }, file)).toBe(true);
  });
});
