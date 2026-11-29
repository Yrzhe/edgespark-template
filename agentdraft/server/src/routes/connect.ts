import { agentConnectCodes, apiKeys } from "@defs";
import { and, eq, exists, gt, isNull, lt, notExists, sql } from "drizzle-orm";
import { ctx, db } from "edgespark";
import { Hono, type MiddlewareHandler } from "hono";
import { invalid, jsonBody, missing, requestOrigin, RequestError } from "../lib/http";
import { generateApiKey, hashKey } from "../lib/keys";
import { randomSlug } from "../lib/random";
import { rateLimit, visitorIp } from "../lib/rateLimit";
import type { AppEnv } from "../middleware/managementAuth";

export const connectManageRoutes = new Hono<AppEnv>();
export const connectPublicRoutes = new Hono();

const agents = {
  amp: "Amp",
  antigravity: "Antigravity",
  auggie: "Auggie CLI",
  "claude-code": "Claude Code",
  cline: "Cline",
  codebuddy: "CodeBuddy Code",
  codex: "Codex",
  continue: "Continue",
  copilot: "GitHub Copilot",
  crush: "Crush",
  cursor: "Cursor",
  deepseek: "DeepSeek Harness",
  devin: "Devin",
  droid: "Droid CLI",
  "gitlab-duo": "GitLab Duo CLI",
  goose: "goose",
  "hermes-agent": "Hermes Agent",
  junie: "Junie",
  "kilo-code": "Kilo Code",
  "kimi-code": "Kimi Code CLI",
  kiro: "Kiro",
  openclaw: "OpenClaw",
  opencode: "OpenCode",
  openhands: "OpenHands",
  pi: "Pi",
  "qwen-code": "Qwen Code",
  "rovo-dev": "Rovo Dev",
  trae: "TRAE",
  "trae-cn": "TRAE 中国版",
  warp: "Warp",
  workbuddy: "WorkBuddy",
  zed: "Zed",
  other: "Other",
} as const;

type Agent = keyof typeof agents;
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function agentId(value: unknown): Agent | undefined {
  return typeof value === "string" && Object.hasOwn(agents, value) ? value as Agent : undefined;
}

function generateCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), value => alphabet[value & 31]).join("");
}

function normalizedCode(value: unknown) {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  if (!/^(?:[0-9A-HJKMNP-TV-Z]{12}|[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){2})$/.test(code)) return null;
  return code.replaceAll("-", "");
}

function setupPrompt(origin: string, code: string, agent: Agent) {
  return [
    "Set up AgentDraft so you can publish things for me to look at.",
    "1. Run: curl -fsSL '" + origin + "/install.sh' | sh -s -- '" + origin + "'",
    '2. Run: "$HOME/.agentdraft/bin/agentdraft" connect ' + code + " --agent " + agent + " --base '" + origin + "'",
    "3. Read the skill it installed. From now on, when you make something for me to look at, publish it with agentdraft publish and send me the link it prints.",
    "The code works once, for 15 minutes.",
  ].join("\n");
}

const owner: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get("principal").kind !== "owner") throw new RequestError(403, "owner_required", "Owner access required.");
  await next();
};

connectManageRoutes.use("/connect-codes", owner);
connectManageRoutes.use("/connect-codes/*", owner);

connectManageRoutes.post("/connect-codes", async c => {
  const { agent: value } = await jsonBody(c);
  const agent = agentId(value);
  if (!agent) invalid("Choose a supported agent.");
  const id = randomSlug();
  const raw = generateCode();
  const code = raw.match(/.{4}/g)!.join("-");
  const now = Date.now();
  const expiresAt = now + 15 * 60_000;
  await db.insert(agentConnectCodes).values({ id, codeHash: await hashKey(raw), agent, expiresAt });
  ctx.runInBackground(db.delete(agentConnectCodes).where(lt(agentConnectCodes.expiresAt, now - 7 * 86_400_000))
    .then(() => {}).catch(console.error));
  return c.json({ id, code, expires_at: expiresAt, prompt: setupPrompt(requestOrigin(c.req.raw), code, agent) }, 201);
});

connectManageRoutes.get("/connect-codes/:id", async c => {
  const [row] = await db.select({
    keyId: agentConnectCodes.keyId, expiresAt: agentConnectCodes.expiresAt, keyName: apiKeys.name,
  }).from(agentConnectCodes).leftJoin(apiKeys, eq(apiKeys.id, agentConnectCodes.keyId))
    .where(eq(agentConnectCodes.id, c.req.param("id")));
  if (!row) missing();
  if (row.keyId) return c.json({ status: "connected", key_name: row.keyName });
  return c.json({ status: row.expiresAt <= Date.now() ? "expired" : "pending" });
});

function machineLabel(machine: unknown) {
  if (typeof machine !== "string") return "Unknown machine";
  const readable = machine.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
  return Array.from(readable).slice(0, 48).join("") || "Unknown machine";
}

async function availableName(base: string) {
  const existing = await db.select({ name: apiKeys.name }).from(apiKeys)
    .where(sql`${apiKeys.name} = ${base} or substr(${apiKeys.name}, 1, length(${base}) + 2) = ${base + " ("}`);
  const names = new Set(existing.map(row => row.name));
  if (!names.has(base)) return base;
  let suffix = 2;
  while (names.has(base + " (" + suffix + ")")) suffix++;
  return base + " (" + suffix + ")";
}

connectPublicRoutes.post("/connect", async c => {
  c.header("Cache-Control", "private, no-store");
  const limiter = await rateLimit("agent-connect:" + visitorIp(c.req.raw), 60, 15);
  if (!limiter.allowed) {
    c.header("Retry-After", String(limiter.retryAfter));
    throw new RequestError(429, "rate_limited", "Too many connection attempts. Try again in a minute.");
  }
  const body = await jsonBody(c);
  const code = normalizedCode(body.code);
  const agent = agentId(body.agent);
  if (!code || !agent) missing();
  const codeHash = await hashKey(code);
  const eligible = () => and(eq(agentConnectCodes.codeHash, codeHash), eq(agentConnectCodes.agent, agent),
    isNull(agentConnectCodes.keyId), gt(agentConnectCodes.expiresAt, Date.now()));
  const base = agents[agent] + " · " + machineLabel(body.machine);
  const [valid] = await db.select({ id: agentConnectCodes.id }).from(agentConnectCodes).where(eligible());
  if (!valid) missing();
  const key = await generateApiKey();
  const keyId = randomSlug();

  // Names are checked within the same batch that consumes the code and issues the key.
  for (let attempt = 0; attempt < 8; attempt++) {
    const name = await availableName(base);
    const nameExists = db.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.name, name));
    const inserted = db.select({
      id: sql<string>`${keyId}`.as("id"),
      name: sql<string>`${name}`.as("name"),
      keyHash: sql<string>`${key.hash}`.as("key_hash"),
      prefix: sql<string>`${key.prefix}`.as("prefix"),
      createdAt: sql<number>`${Date.now()}`.as("created_at"),
      lastUsedAt: sql<null>`null`.as("last_used_at"),
      revokedAt: sql<null>`null`.as("revoked_at"),
    }).from(agentConnectCodes).where(and(eligible(), notExists(nameExists)));
    const created = db.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.id, keyId));
    const [[row]] = await db.batch([
      db.insert(apiKeys).select(inserted).returning({ name: apiKeys.name }),
      db.update(agentConnectCodes).set({ keyId }).where(and(eq(agentConnectCodes.id, valid.id), exists(created))),
    ]);
    if (row) return c.json({ base_url: requestOrigin(c.req.raw), key: key.plaintext, key_name: row.name });
    const [stillOpen] = await db.select({ id: agentConnectCodes.id }).from(agentConnectCodes).where(eligible());
    if (!stillOpen) missing();
  }
  throw new RequestError(409, "key_name_busy", "Try connecting again.");
});
