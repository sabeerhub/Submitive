import { describe, expect, it } from "vitest";
import {
  MAX_LECTURE_TEXT_CHARS,
  checkFileCount,
  combineUploadedMaterials,
  type UploadedMaterial,
} from "./extractSlides.js";

const file = (name: string, text: string): UploadedMaterial => ({
  id: name,
  name,
  unitLabel: "10 slides",
  text,
  littleText: false,
});

describe("checkFileCount", () => {
  it("accepts up to 5 files total", () => {
    expect(checkFileCount(0, 5)).toEqual({ accepted: 5, error: null });
    expect(checkFileCount(3, 2)).toEqual({ accepted: 2, error: null });
  });

  it("adds only what fits and says so plainly", () => {
    const result = checkFileCount(4, 3);
    expect(result.accepted).toBe(1);
    expect(result.error).toContain("up to 5 slide files");
    expect(result.error).toContain("2 files were not added");
  });

  it("adds nothing when already at 5", () => {
    const result = checkFileCount(5, 1);
    expect(result.accepted).toBe(0);
    expect(result.error).toContain("Remove one first");
  });
});

describe("combineUploadedMaterials", () => {
  it("keeps file names and page/slide markers for source refs", () => {
    const { text, tooLarge } = combineUploadedMaterials([
      file("Lecture 1.pdf", "[Page 2] Processes and threads."),
      file("Lecture 2.pptx", "[Slide 4] CPU scheduling."),
    ]);
    expect(tooLarge).toBe(false);
    expect(text).toContain("=== File: Lecture 1.pdf ===");
    expect(text).toContain("[Page 2] Processes and threads.");
    expect(text).toContain("=== File: Lecture 2.pptx ===");
    expect(text).toContain("[Slide 4] CPU scheduling.");
  });

  it("caps total text at the backend limit and flags it", () => {
    const big = "x".repeat(MAX_LECTURE_TEXT_CHARS);
    const { text, tooLarge } = combineUploadedMaterials([
      file("a.pdf", big),
      file("b.pdf", big),
    ]);
    expect(tooLarge).toBe(true);
    expect(text.length).toBe(MAX_LECTURE_TEXT_CHARS);
  });
});
