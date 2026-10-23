import { RedisClient } from "./redisClient";
import rawConfig from "./pathLimitsConfig.json";

export async function validate(ipAddress: string, path: string, limitOfRequests: number): Promise<boolean> {
    
    const timePeriod = Number(process.env.RATE_LIMIT_TIME_PERIOD_SEC);
    const redis = new RedisClient();
    
    const redisKey = ipAddress + path;
    console.log(redisKey + " " + timePeriod + " sending to redis");

    await redis.addToSortedSet(redisKey);
    const currentRequests = await redis.countSortedSet(redisKey, timePeriod);
    return currentRequests <= limitOfRequests;

}

export function lookupRateLimitForPath(path: string): number {
  const config: Record<string, 
                  Record<string, number>
                > = rawConfig;

  return config[path].requestLimitPerPeriod;
}