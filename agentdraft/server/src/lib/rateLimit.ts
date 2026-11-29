import { rateLimits } from "@defs";
import { and, eq, lt, lte, or, sql } from "drizzle-orm";
import { ctx, db } from "edgespark";
import { isLocalDevelopment } from "./config";
import { hashKey } from "./keys";

export function visitorIp(request: Request) {
  const address = request.headers.get("CF-Connecting-IP") ??
    (isLocalDevelopment() ? request.headers.get("X-Forwarded-For")?.split(",")[0].trim() : undefined) ?? "unknown";
  if (!address.includes(":")) return address;
  try {
    const hostname = new URL("http://[" + address + "]").hostname.slice(1, -1);
    const [start, end] = hostname.split("::");
    const left = start ? start.split(":") : [];
    const right = end ? end.split(":") : [];
    const groups = end === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
    return groups.slice(0, 4).map(group => Number.parseInt(group, 16).toString(16)).join(":") + "::/64";
  } catch {
    return "unknown";
  }
}

export async function rateLimit(key: string, windowSeconds: number, maximum: number) {
  const now = Date.now();
  const expiresAt = now + windowSeconds * 1000;
  const hash = await hashKey(key);
  const [row] = await db.insert(rateLimits).values({ key: hash, count: 1, expiresAt })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.expiresAt} <= ${now} then 1 else ${rateLimits.count} + 1 end`,
        expiresAt: sql`case when ${rateLimits.expiresAt} <= ${now} then ${expiresAt} else ${rateLimits.expiresAt} end`,
      },
      setWhere: or(lte(rateLimits.expiresAt, now), lt(rateLimits.count, maximum)),
    }).returning();
  if (Math.random() < 0.02) {
    ctx.runInBackground(db.delete(rateLimits).where(lt(rateLimits.expiresAt, now)).then(() => {}).catch(console.error));
  }
  const [blocked] = row ? [] : await db.select().from(rateLimits).where(eq(rateLimits.key, hash));
  const resetAt = row?.expiresAt ?? blocked?.expiresAt ?? expiresAt;
  return { allowed: Boolean(row), remaining: row ? maximum - row.count : 0,
    resetAt, retryAfter: Math.max(1, Math.ceil((resetAt - now) / 1000)) };
}

export async function clearRateLimit(key: string) {
  await db.delete(rateLimits).where(sql`${rateLimits.key} = ${await hashKey(key)}`);
}

export async function releaseRateLimit(key: string, resetAt: number) {
  await db.update(rateLimits).set({ count: sql`max(0, ${rateLimits.count} - 1)` })
    .where(and(eq(rateLimits.key, await hashKey(key)), eq(rateLimits.expiresAt, resetAt)));
}

export async function blockedFor(key: string, maximum: number) {
  const [row] = await db.select().from(rateLimits).where(eq(rateLimits.key, await hashKey(key)));
  return row && row.count >= maximum ? Math.max(0, Math.ceil((row.expiresAt - Date.now()) / 1000)) : 0;
}
