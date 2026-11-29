import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defineSeed } from "@edgespark/devkit";
import { and, eq } from "drizzle-orm";
import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import * as schema from "../src/defs/db_schema";
import { localOwnerEmail } from "../src/lib/localIdentity";

type Fixture = { email: string; password: string; viewerPassword: string; agentKey?: string };
type Project = { slug: string; title: string };
type Draft = { id: string; slug: string; title: string; currentVersionId: string | null };
const manage = "/api/public/manage";
const secret = () => randomBytes(24).toString("base64url");

export default defineSeed<SqliteRemoteDatabase<typeof schema>>(async ctx => {
  if (!["localhost", "127.0.0.1"].includes(new URL(ctx.origin).hostname)) throw new Error("Development seed requires loopback.");
  const root = existsSync(join(process.cwd(), "edgespark.toml")) ? process.cwd() : join(process.cwd(), "..");
  const path = join(root, "e2e", "fixture.local.json");
  await mkdir(join(root, "e2e"), { recursive: true });
  const fixture: Fixture = existsSync(path)
    ? JSON.parse(await readFile(path, "utf8"))
    : { email: localOwnerEmail, password: secret(), viewerPassword: secret() };
  async function save() {
    await writeFile(path, JSON.stringify(fixture, null, 2) + "\n", { mode: 0o600 });
    await chmod(path, 0o600);
  }
  await save();

  async function signIn() {
    return await ctx.fetch("/api/_es/auth/sign-in/email", {
      method: "POST", headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ email: fixture.email, password: fixture.password }),
    });
  }
  let session = await signIn();
  if (!session.ok) {
    await ctx.auth.createUser({ email: fixture.email, password: fixture.password, name: "AgentDraft Owner" });
    session = await signIn();
  }
  if (!session.ok) throw new Error("Could not sign in as the development owner.");
  const cookie = session.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const tokenResponse = await ctx.fetch("/api/me/token", {
    headers: { Cookie: cookie, Referer: ctx.origin + "/app", "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "empty" },
  });
  if (!tokenResponse.ok) throw new Error("Development owner token returned " + tokenResponse.status);
  const { token } = await tokenResponse.json() as { token: string };
  async function api<T>(path: string, key: string, method = "GET", body?: unknown): Promise<T> {
    const response = await ctx.fetch(manage + path, {
      method,
      headers: { Authorization: "Bearer " + key, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(method + " " + path + " returned " + response.status);
    return await response.json() as T;
  }
  const { keys } = await api<{ keys: Array<{ name: string; revokedAt: number | null }> }>("/keys", token);
  if (!fixture.agentKey || !keys.some(key => key.name === "Draft fixture agent" && key.revokedAt === null)) {
    const { plaintext } = await api<{ plaintext: string }>("/keys", token, "POST", { name: "Draft fixture agent" });
    fixture.agentKey = plaintext;
    await save();
  }
  const key = fixture.agentKey;
  const { projects } = await api<{ projects: Project[] }>("/projects", key);
  const inbox = projects.find(project => project.title === "Inbox")!;
  async function getProject(title: string, fields: Record<string, unknown> = {}) {
    return projects.find(project => project.title === title) ??
      await api<Project>("/projects", key, "POST", { title, ...fields });
  }
  const growth = await getProject("Growth experiments");
  const studio = await getProject("Studio reviews", { access: "password", password: fixture.viewerPassword });
  const collection = JSON.stringify({ collections: { comments: { viewers: ["add", "read"] } } });

  async function publish(title: string, project: Project, fields: Record<string, unknown>, comments = false, revisions = 1) {
    const rows = await ctx.db.select().from(schema.drafts).where(and(eq(schema.drafts.title, title), eq(schema.drafts.projectId,
      (await ctx.db.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.slug, project.slug)))[0].id)));
    let draft: Draft | undefined = rows.find(row => row.deletedAt === null);
    const existingVersions = draft
      ? await ctx.db.select().from(schema.versions).where(and(eq(schema.versions.draftId, draft.id), eq(schema.versions.status, "ready")))
      : [];
    for (let number = existingVersions.length + 1; number <= revisions; number++) {
      const contents = [
        { path: "/index.html", bytes: Buffer.from(`<!doctype html><meta name="viewport" content="width=device-width"><title>${title}</title><h1>${title}</h1><p>Development fixture · version ${number}</p>`) },
        ...(comments ? [{ path: "/agentdraft.json", bytes: Buffer.from(collection) }] : []),
      ].map(file => ({ ...file, hash: createHash("sha256").update(file.bytes).digest("hex"), size: file.bytes.byteLength }));
      const manifest = contents.map(({ bytes: _bytes, ...entry }) => entry);
      const deploy = await api<{ slug: string; deploy_id: string; uploads: Record<string, {
        uploadUrl: string; requiredHeaders: Record<string, string>;
      }> }>(draft ? "/drafts/" + draft.slug + "/deploys" : "/drafts", key, "POST",
      draft ? { manifest } : { title, project: project.slug, manifest, ...fields });
      for (const [hash, upload] of Object.entries(deploy.uploads)) {
        const response = await ctx.fetch(upload.uploadUrl, { method: "PUT", headers: upload.requiredHeaders,
          body: contents.find(file => file.hash === hash)!.bytes });
        if (!response.ok) throw new Error("Development fixture upload returned " + response.status);
      }
      await api("/drafts/" + deploy.slug + "/deploys/" + deploy.deploy_id + "/finalize", key, "POST");
      draft = await api<Draft>("/drafts/" + deploy.slug, key);
    }
    if (!draft) throw new Error("Development fixture draft is missing.");
    return draft;
  }

  await publish("First field notes", inbox, {});
  const report = await publish("Q3 onboarding comparison", growth, {}, true, 2);
  await publish("Activation funnel", growth, { expires_in_days: 2 });
  await publish("Early pricing sketches", growth, { expires_in_days: 0 });
  const archive = await publish("Retired homepage directions", growth, {});
  await api("/drafts/" + archive.slug, key, "PATCH", { archived: true });
  await publish("Studio concepts", studio, {});
  await publish("Client cut", studio, { access: "password", password: fixture.viewerPassword });
  const sample = ["Make the headline shorter.", "Keep the first chart.", "Try a darker caption.",
    "The labels overlap here.", "Variant B is clearer."];
  for (const [index, text] of sample.entries()) {
    await ctx.db.insert(schema.records).values({
      id: "fixture-comment-" + index, draftId: report.id, versionId: report.currentVersionId,
      collection: "comments", data: JSON.stringify({ text }), authorKind: "viewer",
      viewerId: randomUUID(), page: "/index.html", createdAt: Date.now() - index * 60_000,
    }).onConflictDoNothing();
  }
});
