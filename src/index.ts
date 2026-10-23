import express, { type Request, type Response, type NextFunction } from "express";
import { RedisClient } from "./redisClient";
import { validate as validateRateLimit } from "./rateLimit";
import rawConfig from "./pathLimitsConfig.json";

const app = express();
const STATUS_TOO_MANY = 429;


app.use(express.json());

// middleware function runs before each request
app.use("/endpointA", async (req: Request, res: Response, next: NextFunction) => {
  useMiddleware(req, res, "endpointA", next);
});

function lookupRateLimitForPath(path: string): number {
  const config: Record<string, 
                  Record<string, number>
                > = rawConfig;

  return config[path].limit;
}

function useMiddleware(req: Request, res: Response, path: string, next: NextFunction): void {
  try {
    if (validateRateLimit(req.ip ?? "unknown", lookupRateLimitForPath(path))) {
      next();
    } else {
      res.status(STATUS_TOO_MANY).json({ error: "Too many requests - limit exceeded" });
    }
  } catch (err) {
    next(err);
  }

}

app.get("/health", async (_req, res) => {
  const redis = new RedisClient();
  res.json({ status: "ok", redis: await redis.health() });
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Listening on http://localhost:${port}`));

