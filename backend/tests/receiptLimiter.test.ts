import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { receiptLimiter } from "../src/middleware/rateLimiter.js";

/**
 * Phase 3E-0: the public receipt endpoint has a dedicated rate limit
 * (30 requests/minute/IP). This test mounts the real limiter on a bare
 * route and verifies the 31st rapid request is rejected with 429.
 * (Route wiring itself is a one-line middleware addition in
 * routes/submissions.ts; live behaviour is re-verified after deployment.)
 */
describe("receiptLimiter", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.get("/receipt", receiptLimiter, (_req, res) => res.json({ ok: true }));
    server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("allows normal use but rejects the 31st request within a minute", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      const res = await fetch(`${base}/receipt`);
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});
