import { RedisClient } from "./redisClient"

export async function validate(ipAddress: string, timePeriodSec: number): boolean {
    const redis = new RedisClient();
    await redis.addToSortedSet(ipAddress);
    await redis.countSortedSet(ipAddress, timePeriodSec);

}
