import { describe, expect, it } from "vitest";
import { ApiError, errorKind, friendlyError, isOfflineError, isRetryable, kindForStatus } from "./errors.js";
import { mapAuthError } from "./authErrors.js";

describe("error kinds", () => {
  it("maps statuses to kinds", () => {
    expect(kindForStatus(0)).toBe("offline");
    expect(kindForStatus(401)).toBe("unauthorized");
    expect(kindForStatus(403)).toBe("closed");
    expect(kindForStatus(404)).toBe("not_found");
    expect(kindForStatus(409)).toBe("conflict");
    expect(kindForStatus(422)).toBe("validation");
    expect(kindForStatus(429)).toBe("rate_limited");
    expect(kindForStatus(500)).toBe("server");
  });

  it("treats a fetch TypeError as offline", () => {
    expect(errorKind(new TypeError("Failed to fetch"))).toBe("offline");
    expect(isOfflineError(new ApiError(0))).toBe(true);
  });
});

describe("friendlyError copy", () => {
  it("never shows raw transport words to a student", () => {
    expect(friendlyError(new TypeError("Failed to fetch"))).toMatch(/offline/i);
    expect(friendlyError(new ApiError(500, "relation submissions does not exist"))).not.toMatch(/relation/);
    expect(friendlyError(new ApiError(401))).toMatch(/session has expired/i);
  });

  it("keeps specific safe server messages for validation and conflict", () => {
    expect(friendlyError(new ApiError(422, "File type .exe is not allowed for this submission."))).toMatch(/\.exe/);
    expect(friendlyError(new ApiError(409, "A submission already exists for this identifier."))).toMatch(/already exists/);
  });

  it("rate limit copy tells the person to wait", () => {
    expect(friendlyError(new ApiError(429))).toMatch(/wait/i);
  });

  it("retryable only where retry can help", () => {
    expect(isRetryable(new ApiError(0))).toBe(true);
    expect(isRetryable(new ApiError(503))).toBe(true);
    expect(isRetryable(new ApiError(404))).toBe(false);
    expect(isRetryable(new ApiError(422))).toBe(false);
  });
});

describe("auth error copy", () => {
  it("wrong password does not reveal which part was wrong", () => {
    expect(mapAuthError({ code: "auth/wrong-password" })).toMatch(/email or password/i);
    expect(mapAuthError({ code: "auth/user-not-found" })).toMatch(/email or password/i);
  });

  it("email in use points to login", () => {
    expect(mapAuthError({ code: "auth/email-already-in-use" })).toMatch(/log in/i);
  });

  it("weak password says the rule", () => {
    expect(mapAuthError({ code: "auth/weak-password" })).toMatch(/8 characters/);
  });

  it("offline auth failure is plain", () => {
    expect(mapAuthError({ code: "auth/network-request-failed" })).toMatch(/offline|connection/i);
  });
});
