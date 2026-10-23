import express, { type Request, type Response, type NextFunction } from "express";
import { RedisClient } from "./redisClient";
import { 
    validate as validateRateLimit, 
    lookupRateLimitForPath 
  } from "./rateLimitService";
import {  } from "./rateLimitService"

const app = express();

// middleware function runs before each request
app.use(async (req: Request, res: Response, next: NextFunction) => {

  try {
    const tooMany = Number(process.env.STATUS_TOO_MANY);
    const allow = await validateRateLimit(req.ip ?? "unknown", req.path, lookupRateLimitForPath(req.path));
    if (allow) {
      next();
    } else {
      res.status(tooMany).json({ error: "Too many requests - limit exceeded" });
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

app.get("/product", async (_req, res) => {
  res.json({ status: "ok", productId: "150", name: "Liver Dog Treats", note: "Hard coded data"});
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Listening on http://localhost:${port}`));