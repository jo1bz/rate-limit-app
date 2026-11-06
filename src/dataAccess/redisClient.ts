import Redis from "ioredis";

export class RedisClient {

    private readonly redis;

    constructor() {
        this.redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379")
    }
    
    async health(): Promise<any> {
        return this.redis.ping();
    }

    // Requirements note: Sliding log / sliding window 
    // is implemented with Redis Sorted Set.
    // Request timestamps are saved in order, and later counted 
    // with a start and end timestamp e.g. from 1 hour ago to now. 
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
    async countSortedSet(key: string, startTimestamp: number, endTimestamp: number): Promise<number> {

        const countRequests = await this.redis.zcount(key, startTimestamp, endTimestamp);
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