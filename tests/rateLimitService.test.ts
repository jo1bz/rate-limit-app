import { describe, it, expect, vi, beforeEach } from "vitest";

const { addToSortedSet, countSortedSet, getString } = vi.hoisted(() => ({
  addToSortedSet: vi.fn(),
  countSortedSet: vi.fn(),
  getString: vi.fn(),
}));

vi.mock("../src/dataAccess/redisClient", () => ({
  RedisClient: vi.fn(() => ({ addToSortedSet, countSortedSet, getString })),
}));

import { validate, lookupRequestLimit } from "../src/services/rateLimitService";

describe("validate", () => {
  const limit = 5;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("RATE_LIMIT_TIME_PERIOD_SEC", "60");
    addToSortedSet.mockResolvedValue(1);
  });

  it("allows the request when the count is less than the limit", async () => {
    countSortedSet.mockResolvedValue(limit - 1);

    expect(await validate("1.2.3.4", "Auth", "/customer", limit)).toBe(true);
  });

  it("allows the request when the count equals the limit", async () => {
    countSortedSet.mockResolvedValue(limit);

    expect(await validate("1.2.3.4", "Auth", "/customer", limit)).toBe(true);
  });

  it("rejects the request when the count is greater than the limit", async () => {
    countSortedSet.mockResolvedValue(limit + 1);

    expect(await validate("1.2.3.4", "Auth", "/customer", limit)).toBe(false);
  });

  it("records the request and counts it using the ip, auth status and path as the key", async () => {
    countSortedSet.mockResolvedValue(1);

    await validate("1.2.3.4", "Auth", "/customer", limit);

    expect(addToSortedSet).toHaveBeenCalledWith("1.2.3.4;Auth/customer");
    expect(countSortedSet).toHaveBeenCalledWith("1.2.3.4;Auth/customer", 60);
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
    expect(getString).toHaveBeenCalledWith("/customer");
  });

  it("returns the no-auth limit when the request is not authenticated", async () => {
    getString.mockResolvedValue("50,10");

    expect(await lookupRequestLimit("/customer", "Noauth")).toBe(10);
  });

  it("returns the default limit when the endpoint config is not found in Redis", async () => {
    getString.mockRejectedValue(new Error("Request Limit config not found in Redis"));

    expect(await lookupRequestLimit("/unknown", "Auth")).toBe(100);
  });

  it("returns the default limit when Redis is unavailable", async () => {
    getString.mockRejectedValue(new Error("connection refused"));

    expect(await lookupRequestLimit("/customer", "Noauth")).toBe(100);
  });
});
