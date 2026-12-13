import { describe, expect, it } from "vitest";
import { protectedRedirect, resolveHomePath } from "./authRouting.js";

describe("resolveHomePath", () => {
  it("staff land in Monitor only, even from a workspace page", () => {
    expect(resolveHomePath({ homePath: "/monitor", workspaceCount: 1, fromPath: "/workspaces" })).toBe("/monitor");
    expect(resolveHomePath({ homePath: "/monitor", workspaceCount: 0, fromPath: "/onboarding" })).toBe("/monitor");
    expect(resolveHomePath({ homePath: "/monitor", workspaceCount: 2, fromPath: "/monitor/users" })).toBe("/monitor/users");
  });
  it("existing user never sees create workspace", () => {
    expect(resolveHomePath({ homePath: "/workspaces", workspaceCount: 1 })).toBe("/dashboard");
    expect(resolveHomePath({ homePath: "/workspaces", workspaceCount: 3 })).toBe("/workspaces");
    expect(resolveHomePath({ homePath: "/workspaces", workspaceCount: 1, fromPath: "/onboarding" })).toBe("/dashboard");
  });
  it("only zero workspaces is a new user", () => {
    expect(resolveHomePath({ homePath: "/workspaces", workspaceCount: 0 })).toBe("/onboarding");
  });
});

describe("protectedRedirect", () => {
  it("staff are kept out of regular dashboard and onboarding", () => {
    for (const pathname of ["/dashboard", "/workspaces", "/onboarding", "/forms/new"]) {
      expect(protectedRedirect({ pathname, homePath: "/monitor", workspaceCount: 1, requireWorkspace: true })).toBe("/monitor");
    }
    expect(protectedRedirect({ pathname: "/monitor/users", homePath: "/monitor", workspaceCount: 0, requireWorkspace: false })).toBeNull();
  });
  it("existing user on onboarding goes to their workspace", () => {
    expect(protectedRedirect({ pathname: "/onboarding", homePath: "/workspaces", workspaceCount: 1, requireWorkspace: false })).toBe("/dashboard");
    expect(protectedRedirect({ pathname: "/onboarding", homePath: "/workspaces", workspaceCount: 2, requireWorkspace: false })).toBe("/workspaces");
    expect(protectedRedirect({ pathname: "/onboarding", homePath: "/workspaces", workspaceCount: 0, requireWorkspace: false })).toBeNull();
  });
});
