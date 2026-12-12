import { describe, it, expect } from "vitest";
import { neutralizeCsvCell, neutralizeCsvRows } from "../src/utils/csvSafety.js";

describe("neutralizeCsvCell (Phase 3E-0 formula-injection guard)", () => {
  it("neutralizes cells starting with formula lead characters", () => {
    expect(neutralizeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(neutralizeCsvCell("+2+3")).toBe("'+2+3");
    expect(neutralizeCsvCell("-2+3")).toBe("'-2+3");
    expect(neutralizeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(neutralizeCsvCell("\t=cmd")).toBe("'\t=cmd");
    expect(neutralizeCsvCell("\r=cmd")).toBe("'\r=cmd");
  });

  it("leaves ordinary values untouched", () => {
    expect(neutralizeCsvCell("Ada Lovelace")).toBe("Ada Lovelace");
    expect(neutralizeCsvCell("STV-2026-0001248")).toBe("STV-2026-0001248");
    expect(neutralizeCsvCell("2026-07-12T00:00:00.000Z")).toBe("2026-07-12T00:00:00.000Z");
    expect(neutralizeCsvCell("a=b")).toBe("a=b");
    expect(neutralizeCsvCell("")).toBe("");
  });

  it("neutralizes every string cell in a row set and leaves non-strings alone", () => {
    const rows = neutralizeCsvRows([["Name", "=evil"], [42, "@x"]]);
    expect(rows[0]).toEqual(["Name", "'=evil"]);
    expect(rows[1]).toEqual([42, "'@x"]);
  });
});
