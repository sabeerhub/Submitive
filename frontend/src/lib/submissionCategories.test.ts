import { describe, expect, it } from "vitest";
import { CATEGORIES, categoryById } from "./submissionCategories.js";
describe("submission categories",()=>{
 it("has seven categories with ready fields",()=>{expect(CATEGORIES).toHaveLength(7);for(const c of CATEGORIES)expect(c.fields.length).toBeGreaterThan(2);});
 it("assignment deadline required, no late, one per reg",()=>{const a=categoryById("assignment");expect(a.deadlineRequired).toBe(true);expect(a.allowLate).toBe(false);expect(a.duplicatePolicy).toBe("one_per_matric");expect(a.fields.map(f=>f.label)).toContain("Assignment File");});
 it("project review and grant presets",()=>{expect(categoryById("project_review").fields.map(f=>f.label)).toContain("Project Link");expect(categoryById("grant").duplicatePolicy).toBe("one_per_organization");});
});
