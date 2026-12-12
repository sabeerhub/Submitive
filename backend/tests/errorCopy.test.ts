import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { assertFormIsOpen } from "../src/services/deadlineEngine.js";
import { AppError, errorHandler } from "../src/middleware/errorHandler.js";

const base = { opens_at: null, closes_at: "2026-12-20T22:59:00.000Z" };

describe("student-facing deadline messages", () => {
  it("deadline passed says so plainly", () => {
    expect(() => assertFormIsOpen({ ...base, status: "live", closes_at: "2020-01-01T00:00:00.000Z" })).toThrow(
      /deadline has passed/i
    );
  });

  it("not yet open and draft are distinct", () => {
    expect(() =>
      assertFormIsOpen({ status: "live", opens_at: "2999-01-01T00:00:00.000Z", closes_at: "2999-01-02T00:00:00.000Z" })
    ).toThrow(/not opened yet/i);
    expect(() => assertFormIsOpen({ ...base, status: "draft" })).toThrow(/not published/i);
    expect(() => assertFormIsOpen({ ...base, status: "closed" })).toThrow(/closed/i);
  });

  it("open form does not throw", () => {
    expect(() => assertFormIsOpen({ ...base, status: "live", closes_at: "2999-01-01T00:00:00.000Z" })).not.toThrow();
  });
});

describe("error handler never leaks internals", () => {
  function run(err: unknown) {
    const res = {
      statusCode: 0,
      body: null as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        this.body = body;
        return this;
      },
    };
    const req = { method: "POST", path: "/api/test" };
    errorHandler(err, req as never, res as never, vi.fn());
    return res;
  }

  it("5xx AppError hides the wrapped database message", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = run(new AppError("relation submissions does not exist", 500));
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/relation/);
  });

  it("validation names the first problem without field paths", () => {
    const schema = z.object({ email: z.string().email("Enter a valid email address.") });
    const parsed = schema.safeParse({ email: "nope" });
    if (parsed.success) throw new Error("expected failure");
    const res = run(parsed.error);
    expect(res.statusCode).toBe(422);
    expect((res.body as { error: string }).error).toMatch(/valid email/);
    expect(JSON.stringify(res.body)).not.toMatch(/details/);
  });

  it("unknown errors are generic", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = run(new Error("boom at /srv/secret/path"));
    expect(JSON.stringify(res.body)).not.toMatch(/boom|secret/);
  });
});
