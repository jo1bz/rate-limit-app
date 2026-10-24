import Redis from "ioredis";

export class RedisClient {

    private readonly redis;

    constructor() {
        this.redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379")
    }
    
    async health(): Promise<any> {
        return this.redis.ping();
    }

    // Requirements note: Sliding log / sliding window / rolling window 
    // is implemented with Redis Sorted Set.
    // Request timestamps are saved in order, and later counted 
    // with a start and end timestamp e.g. from 1 hour ago to now. 
    // Production note on Redis maintenance:
    // Timestamps added to each Sorted Set key with zadd() will accumulate 
    // and need to be deleted to keep the database at a performant size.
    // Option 1 - stop redis periodically and don't persist data
    // Better option 2 - to use Redis Timeseries data type which is only available 
    // if an additional package is installed, therefore not appropriate 
    // for a code challenge with minimal deps
    async addToSortedSet(key: string): Promise<number> {

        // The third param Date.toString() in zadd() is not functional, it to assist debugging.
        // The second param Date.now() or unix time is the sort score.
        const saveCount = await this.redis.zadd(key, Date.now(), new Date().toString());

        const countSuccessful = 1;
        if(saveCount !== countSuccessful) {
            throw new Error("Failed to save request count in Redis for key:" + key);
        }
        return saveCount;
    }

    // See note on Sorted Set above.
    // Sliding log / sliding window / rolling window is implemented 
    // by subtracting the time period (config) in seconds from now 
    // and using these timestamps to query the sorted set
    // (This logic should be moved to rateLimitService.ts)
    async countSortedSet(key: string, timePeriodSec: number): Promise<number> {

        const now: number = Date.now();
        const startPeriod: number = now - (timePeriodSec * 1000);
        const countRequests = await this.redis.zcount(key, startPeriod, now);
        if(countRequests)
            return countRequests;
        else 
            return 0;
    }

    // String data type is used for saving config for request limits and overrides
    async setString(requestLimitKey: string, requestLimitValuesJson: string): Promise<void> {
        const saveStatus = await this.redis.set(requestLimitKey, requestLimitValuesJson);
        if(saveStatus != "OK") {
            throw new Error("Failed to save Request Limit config in Redis key" + requestLimitKey);
        }
    }

    async getString(requestLimitKey: string): Promise<string|undefined> {
        const reqLimit = await this.redis.get(requestLimitKey);
        if(reqLimit) 
            return reqLimit;
        else
            return undefined;
    }

}