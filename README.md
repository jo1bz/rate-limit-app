# API Rate Limiter with TS/Express.js/Redis - Option 1

An Express.js and TypeScript API with rate limiting middleware. Request counts are stored in a locally installed, in-memory Redis.

Author: Jol Blazey - jol@blazeymail.com

## Running it

```bash
npm install
npm run redis-start     # Redis in the background, no persistence
npm run dev             # app on http://localhost:3000, reads .env
npm test                # Vitest unit tests (Redis is mocked)
npm run redis-stop
```

Selected settings from `.env` (names only): `REDIS_URL`, `RATE_LIMIT_TIME_PERIOD_SEC`, `DEFAULT_REQUEST_LIMIT`, `ALTERNATE_IP_HEADER`.

Example manual test, with an auth token and a chosen source IP:

```bash
curl -H "Authorization: Bearer token123" -H "X-Forwarded-For: 192.168.1.1" http://localhost:3000/product
```

## How it works

### Code layers

```
   HTTP request
        |
        v
+--------------------------+
| index.ts                 |  Express routes and rate limit middleware starting point
+--------------------------+
        |
        v
+--------------------------+
| rateLimitService.ts      |  Rate limit logic, limit lookups, CSV loading
+--------------------------+
        |
        v
+--------------------------+
| redisClient.ts           |  Redis commands (sorted sets and strings)
+--------------------------+
        |
        v
      Redis
```

Each layer calls the one below it, and `redisClient.ts` is the only code that talks to Redis. The one exception is the `/health` route, where `index.ts` calls `redisClient.ts` directly. Each layer or file should follow the single responsibility principle and only handle appropriate parameters and behaviour, e.g. redisClient only handles Redis specific commands, index only handles http params.

### API and middleware entry point (`src/index.ts`)

Runs before every route request. For each request it works out the caller's IP (`req.ip`, falling back to the header named in `ALTERNATE_IP_HEADER`), whether an `Authorization` header is present, and the limit that applies. It then calls (hands off to) `validateRateLimit()` in the Service layer. Allowed requests continue to the route, and requests over the limit get the Too Many Requests status.

### Sliding window (`validate` in `src/services/rateLimitService.ts`, `src/dataAccess/redisClient.ts`)

- The window is rolling or sliding defined as `RATE_LIMIT_TIME_PERIOD_SEC`, it is not a clock-aligned period. This was my considered interpretation of "The middleware should track requests per IP address over a specified time frame (e.g., 100 requests per hour)". Sliding log also meets one Bonus requirement. 
- Use a small value such as 20 seconds for manual testing and 3600 (one hour) for production.
- The window applies to both the standard limits and the overrides.
- Each request's timestamp is saved in a Redis Sorted Set (a sliding log). It is counted over the window, from now minus the period up to now. Sorted Set was my decision after considering appropriate Redis Data Types, I did not use AI.
- A request is added to the set only if it is under the limit. Rejected requests aren't counted.
- Keys are `<ip>;<authStatus><path>`, so each IP, auth state and endpoint has its own count.
- Production note: sorted set entries accumulate and need to be cleaned up. Redis Timeseries would suit better, but it needs an extra package.
- There was a rare and intermittent Redis error (still outstanding) which I assumed was caused by calling Redis zcount() too frequently in a short time.

### Modifying code to clock-aligned
- The layered design should make it easy to adapt to a change such as clock-aligned. With clock-aligned the start time sent to count the Redis Sorted Set would be the start of the current hour of day (e.g. `15:00:00` convented to unix time with `getTime()`) the end time would be `Date.now()`. This could be done with a feature switch. It would enable users to burst their API use at the start of the hour.

### Limits per endpoint (`pathRequestLimitsConfig.csv`)

CSV rows are `Endpoint,RequestLimitWithAuth,RequestLimitNoAuth`, for example `/product,100,50`. CSV was chosen because it is simple to load and the fields are defined. The rows are loaded into Redis when Node starts and stored as `reqLimit:/product "6,2"`. If an endpoint has no entry, `DEFAULT_REQUEST_LIMIT` is used. Use single-digit limits for manual testing.

### Overrides by IP address or event date (`eventUserLimitsOverrideConfig.csv`)

Override by IP and Event Date meets the second Bonus requirement. Config Rows are `IpAddress,EventDate,RequestLimitWithAuth,RequestLimitNoAuth`, with `ANY` for a column that doesn't apply:

- User IP override example:  `192.168.1.99,ANY,120,60` 
- Event date override example: `ANY,2026-10-25,100,50` 

Rules:
- An IP override `IpAddress=n.n.n.n, EventDate=ANY` takes precedence over an event date override.
- An Event Date `IpAddress=ANY, EventDate=YYYY-MM-DD` applies to all users and all endpoints for the whole day when today's date matches. The date is the server's local date. 
- An IP override applies to that user only.
- An override of 0 is valid and applies.
- Without a match, the per-endpoint limits above apply.
- Config is loaded at startup, so changes need a restart of Node.

## Use of Claude AI

- **Project setup:** Claude installed Redis locally and scaffolded the Express, TypeScript and ioredis project. Claude was not used to generate the functioning `src/` code, this was all my work.
- **Questions and explanations:** I asked short questions to the LLM to clarify TypeScript and Express syntax (due to me being rusty), Redis commands and data types, resolve some errors, and rate limiting to clarify requirements.
- **Unit tests:** Claude wrote the Vitest `tests/` for the relevant service functions (specified by me) and the middleware, with Redis mocked. Only functions that performed logic were tested, wrapper functions were not tested. Those tests were reviewed by me and found two bugs in my code, in the override lookup and in an off-by-one in `validate`. I fixed both myself.

To recap, the application code, the design decisions and the bug fixes were my work. However, in other projects I have worked with Claude Code to plan, design, build and test an application.

## Code comments
In commercial or production code I would normally only have very limited comments. However in this code challenge I dedcied to leave some detailed comments above key functions to explain how I have implemented or interpreted the requirements. 
