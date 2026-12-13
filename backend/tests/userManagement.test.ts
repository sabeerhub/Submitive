import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { anonymizedEmail, canDoUserAction, isProtectedAccount } from "../src/services/userManagement.js";
describe("monitor user management RBAC", () => {
  it("support view only", () => {
    expect(canDoUserAction("support","view")).toBe(true);
    for (const a of ["password_reset","verify_email","workspace_role","remove_workspace","disable","delete","monitor_role"] as const)
      expect(canDoUserAction("support",a)).toBe(false);
  });
  it("admin limited, owner full", () => {
    expect(canDoUserAction("admin","password_reset")).toBe(true);
    expect(canDoUserAction("admin","disable")).toBe(false);
    expect(canDoUserAction("admin","delete")).toBe(false);
    expect(canDoUserAction("owner","delete")).toBe(true);
    expect(canDoUserAction(null,"view")).toBe(false);
  });
  it("protects self and founding owner, anonymizes email", () => {
    expect(isProtectedAccount({targetEmail:"A@x.com",actorEmail:"a@x.com",foundingOwners:[]})).toBe(true);
    expect(isProtectedAccount({targetEmail:"boss@x.com",actorEmail:"a@x.com",foundingOwners:["boss@x.com"]})).toBe(true);
    expect(isProtectedAccount({targetEmail:"u@x.com",actorEmail:"a@x.com",foundingOwners:["boss@x.com"]})).toBe(false);
    expect(anonymizedEmail("abc")).toBe("deleted-abc@deleted.invalid");
  });
  it("migration adds disabled/anonymized and audit, routes audit actions", () => {
    const sql=readFileSync(new URL("../../database/migrations/20261213_user_management.sql",import.meta.url),"utf8");
    expect(sql).toContain("disabled_at"); expect(sql).toContain("anonymized_at"); expect(sql).toContain("monitor_audit");
    const routes=readFileSync(new URL("../src/routes/monitor.ts",import.meta.url),"utf8");
    for (const a of ["user_${action}","user_password_reset","user_verify_email","user_monitor_role","user_workspace_role","user_remove_workspace","user_delete_anonymize"])
      expect(routes).toContain(a);
    expect(routes).not.toContain("password_hash");
  });
});
