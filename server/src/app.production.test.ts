import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";

const SITE = "https://steps.example.com";

/** The protections that a merge once dropped without any test noticing. */
describe("the API in production", () => {
  const baseEnv = { ...process.env };
  let app: Express;

  beforeAll(async () => {
    vi.resetModules();
    process.env = { ...baseEnv, NODE_ENV: "production", VITEST: "true", APP_ORIGIN: `${SITE}/` };
    app = (await import("./app")).default;
  });

  afterAll(() => {
    process.env = baseEnv;
    vi.resetModules();
  });

  it("sends security headers and hides the framework", async () => {
    const res = await request(app).get("/api/health").expect(200);
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(res.headers["strict-transport-security"]).toBeDefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-request-id"]).toBeDefined();
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("refuses a change without the CSRF token, and accepts one with it", async () => {
    const login = { email: "nobody@example.com", password: "wrong-password" };
    const refused = await request(app).post("/api/auth/login").send(login);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/csrf/i);

    const { headers, body } = await request(app).get("/api/csrf-token");
    const cookie = (headers["set-cookie"] as unknown as string[]).map((c) => c.split(";")[0]);
    const accepted = await request(app)
      .post("/api/auth/login")
      .set("Cookie", cookie)
      .set("x-csrf-token", body.token)
      .send(login);
    expect(accepted.status).toBe(401);
    expect(accepted.body.error).not.toMatch(/csrf/i);
  });

  it("lets bearer clients such as iPhone Shortcuts through to their own check", async () => {
    const res = await request(app)
      .post("/api/integrations/apple-health")
      .set("Authorization", "Bearer not-a-real-token")
      .send({});
    expect(res.body.error ?? "").not.toMatch(/csrf/i);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("allows only its own site to read answers", async () => {
    const own = await request(app).get("/api/health").set("Origin", SITE);
    const ownApi = await request(app).get("/api/csrf-token").set("Origin", SITE);
    const other = await request(app).get("/api/csrf-token").set("Origin", "https://evil.example");
    expect(own.status).toBe(200);
    expect(ownApi.headers["access-control-allow-origin"]).toBe(SITE);
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("counts visitors behind the proxy separately", () => {
    expect(app.get("trust proxy")).toBe(1);
  });

  it("answers broken JSON with JSON", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{broken");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid request" });
  });
});
