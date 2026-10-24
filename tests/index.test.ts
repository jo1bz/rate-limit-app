import { describe, it, expect, vi, beforeEach } from "vitest";

const { pathRows, overrideRows } = vi.hoisted(() => ({
  pathRows: [{ Endpoint: "/health", RequestLimitWithAuth: 8, RequestLimitNoAuth: 2 }],
  overrideRows: [
    { IpAddress: "192.168.1.99", EventDate: undefined, RequestLimitWithAuth: 100, RequestLimitNoAuth: 50 },
  ],
}));

const {
  app,
  validate,
  lookupRequestLimit,
  lookupOverrideUserAndEvent,
  loadRequestLimitCsv,
  loadEventUserLimitsOverrideCsv,
  addRequestLimitsToRedis,
  addEventUserOverridesToRedis,
} = vi.hoisted(() => ({
  app: { use: vi.fn(), get: vi.fn(), listen: vi.fn() },
  validate: vi.fn(),
  lookupRequestLimit: vi.fn(),
  lookupOverrideUserAndEvent: vi.fn(),
  loadRequestLimitCsv: vi.fn(() => pathRows),
  loadEventUserLimitsOverrideCsv: vi.fn(() => overrideRows),
  addRequestLimitsToRedis: vi.fn(),
  addEventUserOverridesToRedis: vi.fn(),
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
  lookupOverrideUserAndEvent,
  loadRequestLimitCsv,
  loadEventUserLimitsOverrideCsv,
  addRequestLimitsToRedis,
  addEventUserOverridesToRedis,
}));

import "../src/index";

// importing index.ts runs the startup code once; capture what it did before any mock is cleared
const startup = {
  pathCsv: loadRequestLimitCsv.mock.calls[0],
  overrideCsv: loadEventUserLimitsOverrideCsv.mock.calls[0],
  pathRedis: addRequestLimitsToRedis.mock.calls[0],
  overrideRedis: addEventUserOverridesToRedis.mock.calls[0],
};

// app.use() calls in index.ts: rate limit middleware, express.json(), then the error handler
const rateLimitMiddleware = app.use.mock.calls[0][0];
const errorHandler = app.use.mock.calls[2][0];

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
    vi.stubEnv("ALTERNATE_IP_HEADER", "X-Forwarded-For");
    lookupOverrideUserAndEvent.mockResolvedValue(undefined);
    lookupRequestLimit.mockResolvedValue(25);
    validate.mockResolvedValue(true);
  });

  describe("arguments passed to validate()", () => {
    it("passes ip, auth status, path and the path limit for an authenticated request", async () => {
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
  });

  describe("IP address detection", () => {
    it("falls back to X-Forwarded-For when req.ip is too short", async () => {
      const req = makeReq({ ip: "::1", headers: { "X-Forwarded-For": "203.0.113.5" } });

      await rateLimitMiddleware(req, makeRes(), vi.fn());

      expect(validate).toHaveBeenCalledWith("203.0.113.5", "Noauth", "/customer", 25);
    });

    it("reads the alternate IP header named in ALTERNATE_IP_HEADER", async () => {
      vi.stubEnv("ALTERNATE_IP_HEADER", "X-Real-IP");
      const req = makeReq({
        ip: "::1",
        headers: { "X-Real-IP": "203.0.113.9", "X-Forwarded-For": "203.0.113.5" },
      });

      await rateLimitMiddleware(req, makeRes(), vi.fn());

      expect(validate).toHaveBeenCalledWith("203.0.113.9", "Noauth", "/customer", 25);
    });

    it("uses 'unknown' when neither req.ip nor the alternate header is usable", async () => {
      await rateLimitMiddleware(makeReq({ ip: "::1" }), makeRes(), vi.fn());

      expect(validate).toHaveBeenCalledWith("unknown", "Noauth", "/customer", 25);
    });
  });

  describe("IP / event date overrides", () => {
    it("looks up an override using the resolved IP address and auth status", async () => {
      const req = makeReq({ ip: "192.168.1.99", headers: { Authorization: "Bearer abc" } });

      await rateLimitMiddleware(req, makeRes(), vi.fn());

      expect(lookupOverrideUserAndEvent).toHaveBeenCalledWith("192.168.1.99", "Auth");
    });

    it("passes the override limit to validate() and skips the path limit lookup when an override matches", async () => {
      lookupOverrideUserAndEvent.mockResolvedValue(200);

      await rateLimitMiddleware(makeReq({ ip: "192.168.1.99", path: "/product" }), makeRes(), vi.fn());

      expect(lookupRequestLimit).not.toHaveBeenCalled();
      expect(validate).toHaveBeenCalledWith("192.168.1.99", "Noauth", "/product", 200);
    });

    it("falls back to the path limit when no override matches", async () => {
      lookupOverrideUserAndEvent.mockResolvedValue(undefined);

      await rateLimitMiddleware(makeReq({ ip: "10.0.0.1", path: "/product" }), makeRes(), vi.fn());

      expect(lookupRequestLimit).toHaveBeenCalledWith("/product", "Noauth");
      expect(validate).toHaveBeenCalledWith("10.0.0.1", "Noauth", "/product", 25);
    });

    it("looks the override up with 'unknown' when no IP could be resolved", async () => {
      await rateLimitMiddleware(makeReq({ ip: "::1" }), makeRes(), vi.fn());

      expect(lookupOverrideUserAndEvent).toHaveBeenCalledWith("unknown", "Noauth");
    });
  });

  describe("response", () => {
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

    it("passes errors from validate() to next()", async () => {
      const err = new Error("redis down");
      validate.mockRejectedValue(err);
      const next = vi.fn();

      await rateLimitMiddleware(makeReq({ ip: "192.168.1.10" }), makeRes(), next);

      expect(next).toHaveBeenCalledWith(err);
    });

    it("passes errors from the override lookup to next()", async () => {
      const err = new Error("lookup failed");
      lookupOverrideUserAndEvent.mockRejectedValue(err);
      const next = vi.fn();

      await rateLimitMiddleware(makeReq({ ip: "192.168.1.10" }), makeRes(), next);

      expect(next).toHaveBeenCalledWith(err);
      expect(validate).not.toHaveBeenCalled();
    });
  });
});

describe("error handler", () => {
  it("logs the error but returns only a generic 500 message to the user", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = new Error("secret internal detail");
    const res = makeRes();

    errorHandler(err, makeReq(), res, vi.fn());

    expect(consoleError).toHaveBeenCalledWith(err);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Internal server error" });
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("secret internal detail");
    consoleError.mockRestore();
  });
});

describe("startup", () => {
  it("loads both CSV files and stores their rows in Redis", () => {
    expect(startup.pathCsv).toEqual(["./pathRequestLimitsConfig.csv"]);
    expect(startup.overrideCsv).toEqual(["./eventUserLimitsOverrideConfig.csv"]);
    expect(startup.pathRedis).toEqual([pathRows]);
    expect(startup.overrideRedis).toEqual([overrideRows]);
  });
});
