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


}