import express, { type Request, type Response, type NextFunction } from "express";
import { RedisClient } from "./dataAccess/redisClient";
import { 
    validate as validateRateLimit, 
    loadRequestLimitCsv,
    loadEventUserLimitsOverrideCsv,
    addRequestLimitsToRedis,
    addEventUserOverridesToRedis,
    lookupRequestLimit,
    Row,
    OverrideRow,
    lookupOverrideUserAndEvent
  } from "./services/rateLimitService";

const app = express();

// Middleware runs before each request to perform rate limit function
app.use(async (req: Request, res: Response, next: NextFunction) => {

  try {
    const statusTooMany = Number(process.env.STATUS_TOO_MANY);
    const minIpLength = 6;
    const xForwardedIp = req.header(process.env.ALTERNATE_IP_HEADER ?? "X-Forwarded-For");
    let ipAddress = "unknown";

    if(req.ip && req.ip.length > minIpLength) {
      ipAddress = req.ip;
    } else if (xForwardedIp && xForwardedIp.length > minIpLength) {
      ipAddress = xForwardedIp;
    }
    const authIdentifier = process.env.AUTH_IDENTIFIER ?? "Auth";
    const noAuthIdentifier = process.env.NO_AUTH_IDENTIFIER ?? "Noauth";
    const authStatus = req.header("Authorization") ? authIdentifier : noAuthIdentifier;
    let requestLimit: number;

    const overrideByUserOrEvent = await lookupOverrideUserAndEvent(ipAddress, authStatus);
    // override may return zero which is ok
    if(overrideByUserOrEvent !== undefined) {
      requestLimit = overrideByUserOrEvent;
    } else {
      requestLimit = await lookupRequestLimit(req.path, authStatus);
    }

    // Refer to redisClient.ts for how sliding window is implemented
    const allow = await validateRateLimit(ipAddress, authStatus, req.path, requestLimit);
    if (allow) {
      next();
    } else {
      res.status(statusTooMany).json({ error: "Too many requests - limit exceeded" });
    }
  } catch (err) {
    next(err);
  }
});

app.use(express.json());

app.get("/health", async (_req, res) => {
  const redis = new RedisClient();
  res.json({ status: "ok", redis: await redis.health() });
});

app.get("/customer", async (_req, res) => {
  res.json({ status: "ok", customerId: "101", name: "Jol Blazey", note: "Hard coded data"});
});

// Manual testing of this endpoint
// curl -H "Authorization: Bearer token123" -H "X-Forwarded-For: 192.168.1.1" http://localhost:3000/product
app.get("/product", async (_req, res) => {
  res.json({ status: "ok", productId: "150", name: "Liver Dog Treats", note: "Hard coded data"});
});

// Do not show error stack to user
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);   
  res.status(500).json({ error: "Internal server error" });
});

console.log("Loading request limit config into Redis at Node start time");
const configRows: Row[] = loadRequestLimitCsv("./pathRequestLimitsConfig.csv");
addRequestLimitsToRedis(configRows);

const overrideRows: OverrideRow[] = loadEventUserLimitsOverrideCsv("./eventUserLimitsOverrideConfig.csv");
addEventUserOverridesToRedis(overrideRows);

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Listening on http://localhost:${port}`));
