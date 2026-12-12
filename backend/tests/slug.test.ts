import { describe, it, expect } from "vitest";
import { buildFormSlug, courseSlugPart } from "../src/services/slug.js";

describe("form slug (share flyer link)", () => {
  it("builds course + random suffix like Sabeer's example /s/csc308-h3vi3", () => {
    expect(buildFormSlug("CSC 308", "h3vi3x")).toBe("csc308-h3vi3x");
    expect(buildFormSlug("MTH-201", "abc234")).toBe("mth201-abc234");
  });

  it("normalizes course codes and caps their slug part", () => {
    expect(courseSlugPart(" CSC 308 ")).toBe("csc308");
    expect(courseSlugPart("")).toBe("");
    expect(courseSlugPart(null)).toBe("");
    expect(courseSlugPart("!!!")).toBe("");
    expect(courseSlugPart("A".repeat(40))).toHaveLength(20);
  });

  it("falls back to the legacy random slug without a course code", () => {
    expect(buildFormSlug()).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{7}$/);
    expect(buildFormSlug("!!!")).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{7}$/);
  });

  it("random suffixes are unambiguous and vary", () => {
    const slugs = new Set(Array.from({ length: 200 }, () => buildFormSlug("CSC 308")));
    expect(slugs.size).toBeGreaterThan(190);
    for (const slug of slugs) expect(slug).toMatch(/^csc308-[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
  });
});
