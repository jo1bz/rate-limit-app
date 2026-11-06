import { RedisClient } from "../dataAccess/redisClient";
import { readFileSync } from "node:fs";

// Rate Limit Time Period Sec represents the sliding log or sliding window of time
// that determines if a User has exceeded the rate limit. 
// It is implemented by subtracting the time period (config) in seconds from now 
// and using these timestamps to query the sorted set
// The Time Period applies to both standard and bonus rate limits.
// It should set to a very small number like 20 sec for manual testing.
// Based on the production requirements it will be 1 hour or 3600 sec.
export async function validate(ipAddress: string, authStatus: string, path: string, limitOfRequests: number): Promise<boolean> {
    
    const timePeriodSec = Number(process.env.RATE_LIMIT_TIME_PERIOD_SEC);
    const redis = new RedisClient();
    const redisKey = `${ipAddress};${authStatus}${path}`;
    const endTimestamp: number = Date.now();
    const startTimestamp: number = endTimestamp - (timePeriodSec * 1000);
    console.debug(redisKey + " saving 1 request count for this key");

    const currentRequests = await redis.countSortedSet(redisKey, startTimestamp, endTimestamp);

    // Only count or zadd() request in sorted set if we are 
    // under the limit and the User gets a response. 
    // Don't count when limit exceeded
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

// Example request limit data:    /product,100,50
// Refer to Row interface above
// CSV used because it's simple to load and fields can be defined.
// Rate limits should be reduced from 100s to single digits for manual testing.
export function loadRequestLimitCsv(path: string): Row[] {
  const dataLines = readLinesIntoArray(path);
  console.debug(dataLines);

  return dataLines.map((line): Row => {
    const [ col1, col2, col3 ] = line.split(",").map((v) => v.trim());
    return { Endpoint: col1, RequestLimitWithAuth: Number(col2), RequestLimitNoAuth: Number(col3) };
  });
}

// Date Override Row:       ANY,2026-10-25,100,50
// User IP Override Row:    192.168.1.99,ANY,120,60
// See interfaces above for data fields.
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

// Request limit config is saved like this in Redis: reqLimit:/product "6,2"
// the format is <key> "RequestLimitWithAuth,RequestLimitNoAuth"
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

// User IP Address override takes precedence over Event Date
// Event Date works on a whole day basis, if todays date matches then
// the override applies to all Users for all endpoints for the whole day
// IP Address matches the user IP and applies the override to that User only
// Requires a restart of node to apply new settings in current state.
export async function lookupOverrideUserAndEvent(ipAddress: string, authStatus: string): Promise<number|undefined> {

  const authIdentifier = process.env.AUTH_IDENTIFIER ?? "Auth";
  try {
    const redis = new RedisClient();
    const todayDateYMD = new Date().toLocaleDateString("en-CA") 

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

