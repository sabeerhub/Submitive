import { describe, expect, it } from "vitest";
import { MONITOR_PAGES, monitorPageFromPath, monitorPathForPage } from "./monitorNav.js";

describe("monitor navigation routes", () => {
  it("gives every nav item its own page route", () => {
    const paths = MONITOR_PAGES.map((page) => monitorPathForPage(page.id));
    expect(new Set(paths).size).toBe(MONITOR_PAGES.length);
    expect(monitorPathForPage("overview")).toBe("/monitor");
    expect(monitorPathForPage("errors")).toBe("/monitor/errors");
    expect(monitorPathForPage("access")).toBe("/monitor/access");
  });

  it("reads the page back from the URL for refresh and deep links", () => {
    for (const page of MONITOR_PAGES) {
      expect(monitorPageFromPath(monitorPathForPage(page.id))).toBe(page.id);
    }
    expect(monitorPageFromPath("/monitor/")).toBe("overview");
    expect(monitorPageFromPath("/monitor/health/")).toBe("health");
  });

  it("rejects unknown monitor paths", () => {
    expect(monitorPageFromPath("/monitor/nope")).toBeNull();
    expect(monitorPageFromPath("/monitor/errors/extra")).toBeNull();
    expect(monitorPageFromPath("/dashboard")).toBeNull();
  });
});
