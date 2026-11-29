import { esSystemAuthUser } from "@defs";
import { eq, sql } from "drizzle-orm";
import { db } from "edgespark";
import { auth } from "edgespark/http";
import { Hono } from "hono";
import { appSecret, configuredOwnerEmail, isOwnerEmail } from "./lib/config";
import { dashboardFetch, RequestError } from "./lib/http";
import { signMgmtToken } from "./lib/mgmtToken";
import { managementAuth, type AppEnv } from "./middleware/managementAuth";
import { connectManageRoutes, connectPublicRoutes } from "./routes/connect";
import { agentRoutes } from "./routes/agent";
import { viewerDataRoutes } from "./routes/draftData";
import { manage } from "./routes/manage";
import { viewer } from "./routes/public";

const app = new Hono<AppEnv>({ strict: false });

app.onError((error, c) => {
  if (error instanceof RequestError) return c.json({ error: { code: error.code, message: error.message } }, error.status);
  console.error(error);
  return c.json({ error: { code: "internal_error", message: "An unexpected error occurred." } }, 500);
});

app.use("/api/me/*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  if (!isOwnerEmail(auth.user?.email)) throw new RequestError(403, "owner_required", "Owner access required.");
  if (!dashboardFetch(c)) throw new RequestError(403, "dashboard_required", "Dashboard access required.");
  await next();
});
app.get("/api/me", c => c.json({ email: auth.user!.email }));
app.get("/api/me/token", async c => {
  const key = appSecret("MGMT_TOKEN_SECRET");
  if (!key) throw new RequestError(503, "not_configured", "Management authentication is unavailable.");
  const token = await signMgmtToken({ email: auth.user!.email! }, key, 900);
  return c.json({ token, expiresInSec: 900 });
});
app.get("/api/public/health", c => c.json({ status: "ok" }));
app.get("/api/public/setup", async c => {
  c.header("Cache-Control", "no-store");
  const email = configuredOwnerEmail();
  if (!email) return c.json({ owner_exists: false });
  const [owner] = await db.select({ found: sql<number>`1` }).from(esSystemAuthUser)
    .where(eq(sql`lower(${esSystemAuthUser.email})`, email)).limit(1);
  return c.json({ owner_exists: Boolean(owner) });
});
app.use("/api/public/manage/*", managementAuth);
app.route("/api/public/manage", connectManageRoutes);
app.route("/api/public/manage", manage);
app.route("/api/public", connectPublicRoutes);
app.route("/api/public", agentRoutes);
app.route("/api/public", viewerDataRoutes);
app.route("/api/public", viewer);

export default app;
