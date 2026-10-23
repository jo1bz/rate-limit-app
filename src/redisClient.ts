import Redis from "ioredis";

 

export class RedisClient {

    private readonly redis;

    constructor() {
        this.redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379")
    }
    
    async health(): Promise<any> {
        return this.redis.ping();
    }

    async addHash(ipAddress: string, timestamp: string): Promise<Number> {
        const saveid = await this.redis.hset(ipAddress, timestamp);
        //await this.redis.quit();
        return saveid
        
    }

    async addToSortedSet(ipAddress: string): Promise<number> {

        return this.redis.zadd(ipAddress, Date.now(), "1");
    }

    async countSortedSet(ipAddress: string, timePeriodSec: number): Promise<number> {

        const now = Date.now();
        const startPeriod = now - (timePeriodSec * 1000);

        return await this.redis.zcount(ipAddress, startPeriod, now);

    }


}