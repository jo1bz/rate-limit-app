import { RedisClient } from "../dataAccess/redisClient";
import { readFileSync } from "node:fs";

export async function validate(ipAddress: string, authStatus: string, path: string, limitOfRequests: number): Promise<boolean> {
    
    const timePeriod = Number(process.env.RATE_LIMIT_TIME_PERIOD_SEC);
    const redis = new RedisClient();
    
    const redisKey = `${ipAddress};${authStatus}${path}`;
    console.log(redisKey + " saving request count");

    const currentRequests = await redis.countSortedSet(redisKey, timePeriod);

    // Only count request in sorted set if we are under the limit
    if(currentRequests < limitOfRequests) {
      await redis.addToSortedSet(redisKey);
      return true;
    } else {
      return false;
    }
}

export interface Row {
  Endpoint: string;
  RequestLimitWithAuth: number;
  RequestLimitNoAuth: number;
}

export interface OverrideRow {
  IpAddress: string | undefined;
  EventDate: string | undefined;
  RequestLimitWithAuth: number;
  RequestLimitNoAuth: number;
}

export function loadRequestLimitCsv(path: string): Row[] {
  const dataLines = readLinesIntoArray(path);
  console.debug(dataLines);

  return dataLines.map((line): Row => {
    const [ col1, col2, col3 ] = line.split(",").map((v) => v.trim());
    return { Endpoint: col1, RequestLimitWithAuth: Number(col2), RequestLimitNoAuth: Number(col3) };
  });
}

export function loadEventUserLimitsOverrideCsv(path: string): OverrideRow[] {
  const dataLines = readLinesIntoArray(path);
  console.debug(dataLines);

  return dataLines.map((line): OverrideRow => {
    const [ col1, col2, col3, col4 ] = line.split(",").map((v) => v.trim());
    return { 
      IpAddress: col1 === "ANY" ? undefined : col1, 
      EventDate: col2 === "ANY" ? undefined : col2 ,
      RequestLimitWithAuth: Number(col3), 
      RequestLimitNoAuth: Number(col4) 
    };
  });
}

function readLinesIntoArray(path: string): string[] {
   const lines = readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");

    // skip the header row
    const [ , ...dataLines] = lines; 
    return dataLines;
}

export async function addRequestLimitsToRedis(requestLimits: Row[]) {
  const redis = new RedisClient();
  for(var limit of requestLimits) {
    await redis.setString(`reqLimit:${limit.Endpoint}`, `${limit.RequestLimitWithAuth},${limit.RequestLimitNoAuth}` );
  }
}

export async function addEventUserOverridesToRedis(requestLimits: OverrideRow[]) {
  const redis = new RedisClient();
  for(var limit of requestLimits) {
    if(limit.IpAddress) {
      await redis.setString(`overrideForIp:${limit.IpAddress}`, `${limit.RequestLimitWithAuth},${limit.RequestLimitNoAuth}` );
    } else if(limit.EventDate) {
      await redis.setString(`eventOverride:${limit.EventDate}`, `${limit.RequestLimitWithAuth},${limit.RequestLimitNoAuth}` );
    }
  }
}

export async function lookupRequestLimit(endpoint: string, authStatus: string): Promise<number> {
  const defaultReqLimit = Number(process.env.DEFAULT_REQUEST_LIMIT ?? 100);
  const authIdentifier = process.env.AUTH_IDENTIFIER ?? "Auth";
  
  try {
    const redis = new RedisClient();
    const requestLimit =  await redis.getString(`reqLimit:${endpoint}`);
    if(!requestLimit) {
      return defaultReqLimit;
    }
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

export async function lookupOverrideUserAndEvent(ipAddress: string, authStatus: string): Promise<number|undefined> {

  const authIdentifier = process.env.AUTH_IDENTIFIER ?? "Auth";
  try {
    const redis = new RedisClient();
    const todayDateYMD = new Date().toISOString().slice(0, 10); 

    const overrideForIp =  await redis.getString(`overrideForIp:${ipAddress}`);
    const eventDateOverride =  await redis.getString(`eventOverride:${todayDateYMD}`);
    
    let selectedOverride: string[];
    // User override by IP takes precedence
    if(overrideForIp) {
      selectedOverride = overrideForIp.split(",");
      console.debug(`User IP  ${ipAddress} override found ${selectedOverride}`)
    
    } else if (eventDateOverride) {
      selectedOverride = eventDateOverride.split(",");
      console.debug(`Event Date ${todayDateYMD} override found ${selectedOverride}`)
    } else {
      return undefined;
    }
    const [requestLimitWithAuth, requestLimitNoAuth] = selectedOverride;
    
    if (authStatus === authIdentifier) {
      return Number(requestLimitWithAuth);
    } else {
      return Number(requestLimitNoAuth);
    } 
  } catch (e) {
    return undefined;
  }
}

