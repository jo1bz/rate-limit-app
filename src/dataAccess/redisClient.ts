import Redis from "ioredis";

export class RedisClient {

    private readonly redis;

    constructor() {
        this.redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379")
    }
    
    async health(): Promise<any> {
        return this.redis.ping();
    }

    async addToSortedSet(key: string): Promise<number> {
        console.debug(key + " " + new Date().toString());
        return this.redis.zadd(key, Date.now(), new Date().toString());
    }

    async countSortedSet(key: string, timePeriodSec: number): Promise<number> {

        const now: number = Date.now();
        console.debug(timePeriodSec);
        const startPeriod: number = now - (timePeriodSec * 1000);
        return await this.redis.zcount(key, startPeriod, now);

    }

    async setString(requestLimitEndpoint: string, requestLimitValuesJson: string): Promise<void> {
        const saveStatus = await this.redis.set("reqLimit:" + requestLimitEndpoint, requestLimitValuesJson);
        console.log(saveStatus);
        if(saveStatus != "OK") {
            console.error("Failed to save Request Limit config in Redis");
            throw new Error("Failed to save Request Limit config in Redis")
        }
    }

    async getString(requestLimitEndpoint: string): Promise<string> {
        const reqLimit = await this.redis.get("reqLimit:" + requestLimitEndpoint);
        if(reqLimit) 
            return reqLimit;
        else
            throw new Error("Request Limit config not found in Redis");
    }

}