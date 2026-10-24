import { RedisClient } from "../dataAccess/redisClient";
//import rawConfig from "../pathLimitsConfig.json";
import { readFileSync } from "node:fs";

export async function validate(ipAddress: string, authStatus: string, path: string, limitOfRequests: number): Promise<boolean> {
    
    const timePeriod = Number(process.env.RATE_LIMIT_TIME_PERIOD_SEC);
    const redis = new RedisClient();
    
    const redisKey = ipAddress + ";" + authStatus + path;
    console.log(redisKey + " " + timePeriod + " sending to redis");

    await redis.addToSortedSet(redisKey);
    const currentRequests = await redis.countSortedSet(redisKey, timePeriod);
    return currentRequests <= limitOfRequests;

}

export interface Row {
  Endpoint: string;
  RequestLimitWithAuth: number;
  RequestLimitNoAuth: number;
}

export function loadRequestLimitCsv(path: string): Row[] {
  const lines = readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");

  // skip the header row
  const [ , ...dataLines] = lines; 
  console.log(lines);

  return dataLines.map((line): Row => {
    const [ col1, col2, col3 ] = line.split(",").map((v) => v.trim());
    return { Endpoint: col1, RequestLimitWithAuth: Number(col2), RequestLimitNoAuth: Number(col3) };
  });
}

export async function addRequestLimitsToRedis(requestLimits: Row[]) {
  const redis = new RedisClient();
  for(var limit of requestLimits) {
    await redis.setString(limit.Endpoint, `${limit.RequestLimitWithAuth},${limit.RequestLimitNoAuth}` );
  }
}

export async function lookupRequestLimit(endpoint: string, authStatus: string): Promise<number> {
  const defaultReqLimit = Number(process.env.DEFAULT_REQUEST_LIMIT) ?? 100;
  const authIdentifier = process.env.AUTH_IDENTIFIER ?? "Auth";

  try {
    const redis = new RedisClient();
    const requestLimit =  await redis.getString(endpoint);
    const [requestLimitWithAuth, requestLimitNoAuth] = requestLimit.split(",");

    if (authStatus === authIdentifier) {
      return Number(requestLimitWithAuth);
    } else {
      return Number(requestLimitNoAuth);
    } 
  } catch (e) {
    return defaultReqLimit;
  }
}

