import { describe, it, expect, vi, beforeEach } from "vitest";

const { app, validate, lookupRequestLimit } = vi.hoisted(() => ({
  app: { use: vi.fn(), get: vi.fn(), listen: vi.fn() },
  validate: vi.fn(),
  lookupRequestLimit: vi.fn(),
}));

vi.mock("express", () => ({
  default: Object.assign(
    vi.fn(() => app),
    { json: vi.fn() },
  ),
}));

vi.mock("../src/dataAccess/redisClient", () => ({ RedisClient: vi.fn() }));

vi.mock("../src/services/rateLimitService", () => ({
  validate,
  lookupRequestLimit,
  loadRequestLimitCsv: vi.fn(() => []),
  addRequestLimitsToRedis: vi.fn(),
}));

import "../src/index";

// the first app.use() call in index.ts is the rate limit middleware
const rateLimitMiddleware = app.use.mock.calls[0][0];

function makeReq(opts: { ip?: string; path?: string; headers?: Record<string, string> } = {}) {
  const headers = opts.headers ?? {};
  return {
    ip: opts.ip,
    path: opts.path ?? "/customer",
    header: (name: string) => headers[name],
  };
}

function makeRes() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  return res;
}

describe("rate limit middleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("STATUS_TOO_MANY", "429");
    vi.stubEnv("AUTH_IDENTIFIER", "Auth");
    vi.stubEnv("NO_AUTH_IDENTIFIER", "Noauth");
    lookupRequestLimit.mockResolvedValue(25);
    validate.mockResolvedValue(true);
  });

  it("passes ip, auth status, path and the looked-up limit to validate for an authenticated request", async () => {
    const req = makeReq({ ip: "192.168.1.10", path: "/product", headers: { Authorization: "Bearer abc" } });

    await rateLimitMiddleware(req, makeRes(), vi.fn());

    expect(lookupRequestLimit).toHaveBeenCalledWith("/product", "Auth");
    expect(validate).toHaveBeenCalledWith("192.168.1.10", "Auth", "/product", 25);
  });

  it("uses the no-auth identifier when there is no Authorization header", async () => {
    await rateLimitMiddleware(makeReq({ ip: "192.168.1.10" }), makeRes(), vi.fn());

    expect(lookupRequestLimit).toHaveBeenCalledWith("/customer", "Noauth");
    expect(validate).toHaveBeenCalledWith("192.168.1.10", "Noauth", "/customer", 25);
  });

  it("falls back to X-Forwarded-For when req.ip is too short", async () => {
    const req = makeReq({ ip: "::1", headers: { "X-Forwarded-For": "203.0.113.5" } });

    await rateLimitMiddleware(req, makeRes(), vi.fn());

    expect(validate).toHaveBeenCalledWith("203.0.113.5", "Noauth", "/customer", 25);
  });

  it("uses 'unknown' when neither req.ip nor X-Forwarded-For is usable", async () => {
    await rateLimitMiddleware(makeReq({ ip: "::1" }), makeRes(), vi.fn());

    expect(validate).toHaveBeenCalledWith("unknown", "Noauth", "/customer", 25);
  });

  it("calls next() when the request is allowed", async () => {
    const next = vi.fn();
    const res = makeRes();

    await rateLimitMiddleware(makeReq({ ip: "192.168.1.10" }), res, next);

    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("responds with the too-many status and does not call next() when the limit is exceeded", async () => {
    validate.mockResolvedValue(false);
    const next = vi.fn();
    const res = makeRes();

    await rateLimitMiddleware(makeReq({ ip: "192.168.1.10" }), res, next);

    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith({ error: "Too many requests - limit exceeded" });
    expect(next).not.toHaveBeenCalled();
  });

  it("passes errors to next()", async () => {
    const err = new Error("redis down");
    validate.mockRejectedValue(err);
    const next = vi.fn();

    await rateLimitMiddleware(makeReq({ ip: "192.168.1.10" }), makeRes(), next);

    expect(next).toHaveBeenCalledWith(err);
  });
});
