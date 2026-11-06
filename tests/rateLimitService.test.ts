import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { addToSortedSet, countSortedSet, getString, setString, readFileSync } = vi.hoisted(() => ({
  addToSortedSet: vi.fn(),
  countSortedSet: vi.fn(),
  getString: vi.fn(),
  setString: vi.fn(),
  readFileSync: vi.fn(),
}));

vi.mock("../src/dataAccess/redisClient", () => ({
  RedisClient: vi.fn(() => ({ addToSortedSet, countSortedSet, getString, setString })),
}));

vi.mock("node:fs", () => ({ readFileSync }));

import {
  validate,
  lookupRequestLimit,
  lookupOverrideUserAndEvent,
  loadRequestLimitCsv,
  loadEventUserLimitsOverrideCsv,
  addRequestLimitsToRedis,
  addEventUserOverridesToRedis,
} from "../src/services/rateLimitService";

describe("validate", () => {
  const limit = 5;
  const key = "1.2.3.4;Auth/customer";
  const now = new Date("2026-10-29T12:00:00Z").getTime();
  const startTimestamp = now - 60 * 1000; // RATE_LIMIT_TIME_PERIOD_SEC is 60

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("RATE_LIMIT_TIME_PERIOD_SEC", "60");
    addToSortedSet.mockResolvedValue(1);
    // freeze the clock so the test and validate() see the same Date.now()
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows and records the request when the count is less than the limit", async () => {
    countSortedSet.mockResolvedValue(limit - 1);

    expect(await validate("1.2.3.4", "Auth", "/customer", limit)).toBe(true);
    expect(countSortedSet).toHaveBeenCalledWith(key, startTimestamp, now);
    expect(addToSortedSet).toHaveBeenCalledWith(key);
  });

  // validate() counts BEFORE adding the current request, so a count equal to the limit
  // means the limit of requests has already been used and this one is request limit+1.
  it("rejects the request when the count equals the limit", async () => {
    countSortedSet.mockResolvedValue(limit);

    expect(await validate("1.2.3.4", "Auth", "/customer", limit)).toBe(false);
    expect(countSortedSet).toHaveBeenCalledWith(key, startTimestamp, now);
    expect(addToSortedSet).not.toHaveBeenCalled();
  });

  it("rejects and does not record the request when the count is greater than the limit", async () => {
    countSortedSet.mockResolvedValue(limit + 1);

    expect(await validate("1.2.3.4", "Auth", "/customer", limit)).toBe(false);
    expect(countSortedSet).toHaveBeenCalledWith(key, startTimestamp, now);
    expect(addToSortedSet).not.toHaveBeenCalled();
  });

  it("counts using the ip, auth status and path as the key, over the configured time period", async () => {
    countSortedSet.mockResolvedValue(1);

    await validate("1.2.3.4", "Auth", "/customer", limit);

    expect(countSortedSet).toHaveBeenCalledWith(key, startTimestamp, now);
  });
});

describe("lookupRequestLimit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("AUTH_IDENTIFIER", "Auth");
    vi.stubEnv("DEFAULT_REQUEST_LIMIT", "100");
  });

  it("returns the with-auth limit when the request is authenticated", async () => {
    getString.mockResolvedValue("50,10");

    expect(await lookupRequestLimit("/customer", "Auth")).toBe(50);
    expect(getString).toHaveBeenCalledWith("reqLimit:/customer");
  });

  it("returns the no-auth limit when the request is not authenticated", async () => {
    getString.mockResolvedValue("50,10");

    expect(await lookupRequestLimit("/customer", "Noauth")).toBe(10);
  });

  it("returns the default limit when the endpoint config is not found in Redis", async () => {
    getString.mockResolvedValue(undefined);

    expect(await lookupRequestLimit("/unknown", "Auth")).toBe(100);
  });

  it("returns the default limit when Redis is unavailable", async () => {
    getString.mockRejectedValue(new Error("connection refused"));

    expect(await lookupRequestLimit("/customer", "Noauth")).toBe(100);
  });

  it("falls back to 100 when DEFAULT_REQUEST_LIMIT is not set", async () => {
    vi.stubEnv("DEFAULT_REQUEST_LIMIT", undefined as unknown as string);
    delete process.env.DEFAULT_REQUEST_LIMIT;
    getString.mockResolvedValue(undefined);

    expect(await lookupRequestLimit("/unknown", "Auth")).toBe(100);
  });
});

describe("lookupOverrideUserAndEvent", () => {
  const today = "2026-10-29";
  const ip = "192.168.1.99";

  // Simulate Redis: keys that are present return a value, absent keys return undefined like getString() does
  function redisHas(values: Record<string, string>) {
    getString.mockImplementation(async (key: string) => values[key]);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("AUTH_IDENTIFIER", "Auth");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${today}T12:00:00Z`));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the with-auth override for an authenticated request when the IP has an override", async () => {
    redisHas({ [`overrideForIp:${ip}`]: "200,20" });

    expect(await lookupOverrideUserAndEvent(ip, "Auth")).toBe(200);
  });

  it("returns the no-auth override for an unauthenticated request when the IP has an override", async () => {
    redisHas({ [`overrideForIp:${ip}`]: "200,20" });

    expect(await lookupOverrideUserAndEvent(ip, "Noauth")).toBe(20);
  });

  it("returns the event override when today is an event date and the IP has no override i.e. does not match", async () => {
    redisHas({ [`eventOverride:${today}`]: "100,50" });

    expect(await lookupOverrideUserAndEvent("10.0.0.1", "Auth")).toBe(100);
    expect(await lookupOverrideUserAndEvent("10.0.0.1", "Noauth")).toBe(50);
  });

  it("looks up the event override using today's date in YYYY-MM-DD form", async () => {
    redisHas({});

    await lookupOverrideUserAndEvent(ip, "Auth");

    expect(getString).toHaveBeenCalledWith(`eventOverride:${today}`);
  });

  it("gives the IP override precedence over the event override", async () => {
    redisHas({
      [`overrideForIp:${ip}`]: "200,20",
      [`eventOverride:${today}`]: "100,50",
    });

    expect(await lookupOverrideUserAndEvent(ip, "Auth")).toBe(200);
  });

  it("returns undefined when there is neither an IP nor an event override", async () => {
    redisHas({});

    expect(await lookupOverrideUserAndEvent(ip, "Auth")).toBeUndefined();
  });

  it("returns undefined when Redis is unavailable", async () => {
    getString.mockRejectedValue(new Error("connection refused"));

    expect(await lookupOverrideUserAndEvent(ip, "Auth")).toBeUndefined();
  });
});

describe("loadRequestLimitCsv", () => {
  it("skips the header and parses each row, ignoring blank lines and CRLF line endings", () => {
    readFileSync.mockReturnValue(
      "Endpoint,RequestLimitWithAuth,RequestLimitNoAuth\r\n/health,8,2\r\n\r\n/product, 6 , 2\r\n",
    );

    expect(loadRequestLimitCsv("any.csv")).toEqual([
      { Endpoint: "/health", RequestLimitWithAuth: 8, RequestLimitNoAuth: 2 },
      { Endpoint: "/product", RequestLimitWithAuth: 6, RequestLimitNoAuth: 2 },
    ]);
    expect(readFileSync).toHaveBeenCalledWith("any.csv", "utf8");
  });
});

describe("loadEventUserLimitsOverrideCsv", () => {
  it("parses IP and event date overrides, turning ANY into undefined", () => {
    readFileSync.mockReturnValue(
      [
        "IpAddress,EventDate,RequestLimitWithAuth,RequestLimitNoAuth",
        "ANY,2026-10-29,100,50",
        "192.168.1.99,ANY,200,20",
      ].join("\n"),
    );

    expect(loadEventUserLimitsOverrideCsv("override.csv")).toEqual([
      { IpAddress: undefined, EventDate: "2026-10-29", RequestLimitWithAuth: 100, RequestLimitNoAuth: 50 },
      { IpAddress: "192.168.1.99", EventDate: undefined, RequestLimitWithAuth: 200, RequestLimitNoAuth: 20 },
    ]);
  });
});

describe("addRequestLimitsToRedis", () => {
  beforeEach(() => vi.clearAllMocks());

  it("stores each endpoint limit as 'with auth,no auth' under a reqLimit: key", async () => {
    await addRequestLimitsToRedis([
      { Endpoint: "/health", RequestLimitWithAuth: 8, RequestLimitNoAuth: 2 },
      { Endpoint: "/product", RequestLimitWithAuth: 6, RequestLimitNoAuth: 2 },
    ]);

    expect(setString).toHaveBeenCalledWith("reqLimit:/health", "8,2");
    expect(setString).toHaveBeenCalledWith("reqLimit:/product", "6,2");
    expect(setString).toHaveBeenCalledTimes(2);
  });
});

describe("addEventUserOverridesToRedis", () => {
  beforeEach(() => vi.clearAllMocks());

  it("stores IP overrides under overrideForIp: and event date overrides under eventOverride:", async () => {
    await addEventUserOverridesToRedis([
      { IpAddress: "192.168.1.99", EventDate: undefined, RequestLimitWithAuth: 200, RequestLimitNoAuth: 20 },
      { IpAddress: undefined, EventDate: "2026-10-29", RequestLimitWithAuth: 100, RequestLimitNoAuth: 50 },
    ]);

    expect(setString).toHaveBeenCalledWith("overrideForIp:192.168.1.99", "200,20");
    expect(setString).toHaveBeenCalledWith("eventOverride:2026-10-29", "100,50");
    expect(setString).toHaveBeenCalledTimes(2);
  });

  it("stores nothing for a row that has neither an IP nor an event date", async () => {
    await addEventUserOverridesToRedis([
      { IpAddress: undefined, EventDate: undefined, RequestLimitWithAuth: 1, RequestLimitNoAuth: 1 },
    ]);

    expect(setString).not.toHaveBeenCalled();
  });

  it("stores only the IP override when a row has both an IP and an event date", async () => {
    await addEventUserOverridesToRedis([
      { IpAddress: "192.168.1.99", EventDate: "2026-10-29", RequestLimitWithAuth: 200, RequestLimitNoAuth: 20 },
    ]);

    expect(setString).toHaveBeenCalledTimes(1);
    expect(setString).toHaveBeenCalledWith("overrideForIp:192.168.1.99", "200,20");
  });
});
