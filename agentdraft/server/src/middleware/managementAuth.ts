import { apiKeys } from "@defs";
import { eq } from "drizzle-orm";
import { db } from "edgespark";
import { auth } from "edgespark/http";
import type { MiddlewareHandler } from "hono";
import { appSecret, isOwnerEmail } from "../lib/config";
import { dashboardFetch, RequestError } from "../lib/http";
import { hashKey, verifyKey } from "../lib/keys";
import { verifyMgmtToken } from "../lib/mgmtToken";

export type Principal = { kind: "owner"; name: string } | { kind: "agent"; name: string; keyId: string };
export type AppEnv = { Variables: { principal: Principal } };

export const managementAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const bearer = c.req.header("Authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (bearer?.startsWith("esk_")) {
    const hash = await hashKey(bearer);
    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, hash)).limit(1);
    if (row && row.revokedAt === null && await verifyKey(bearer, row.keyHash)) {
      await db.update(apiKeys).set({ lastUsedAt: Date.now() }).where(eq(apiKeys.id, row.id));
      c.set("principal", { kind: "agent", name: row.name, keyId: row.id });
      return next();
    }
  } else if (bearer) {
    const token = await verifyMgmtToken(bearer, appSecret("MGMT_TOKEN_SECRET"));
    if (token.ok && isOwnerEmail(token.payload.email)) {
      c.set("principal", { kind: "owner", name: "Owner" });
      return next();
    }
  } else if (!c.req.header("Authorization") && auth.user) {
    if (!isOwnerEmail(auth.user.email)) throw new RequestError(403, "owner_required", "Owner access required.");
    if (!["GET", "HEAD"].includes(c.req.method)) {
      throw new RequestError(401, "bearer_required", "A Bearer token is required.");
    }
    if (!dashboardFetch(c)) throw new RequestError(403, "dashboard_required", "Dashboard access required.");
    c.set("principal", { kind: "owner", name: "Owner" });
    return next();
  }
  throw new RequestError(401, "unauthorized", "Authentication required.");
};
