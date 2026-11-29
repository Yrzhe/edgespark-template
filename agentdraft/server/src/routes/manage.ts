import { apiKeys, drafts, projects, records, versions } from "@defs";
import { alias } from "drizzle-orm/sqlite-core";
import { and, count, desc, eq, exists, gt, isNotNull, isNull, lt, lte, not, notExists, or, sql } from "drizzle-orm";
import { db } from "edgespark";
import { Hono } from "hono";
import { accessChange, draftUnlockUrl, effectiveScope, makeCapability, projectUnlockUrl } from "../lib/access";
import { encodeManifestPath, explicitCover } from "../lib/covers";
import { iconPicker, iconSelection, updatedIcon } from "../lib/icons";
import { manageDataRoutes } from "./draftData";
import { sweepViewerUploads } from "../lib/recordFiles";
import { deleteRecords, recentActivity, recordSummary } from "../lib/recordStore";
import { settingsRoutes } from "./settings";
import { cleanupDraft, finalizeDeploy, normalizeManifest, refreshDeployUploads, releaseUnusedObjects, startDeploy } from "../lib/deploy";
import { invalid, jsonBody, missing, RequestError, requestOrigin, retryId, titleValue } from "../lib/http";
import { generateApiKey } from "../lib/keys";
import { randomSlug } from "../lib/random";
import { currentSettings, draftUrl, draftView, expiryFromDays, findDraft, findProject, inbox, projectView, requireDraft } from "../lib/state";
import type { AppEnv, Principal } from "../middleware/managementAuth";
import { prefixed } from "../lib/joinFields";

export const manage = new Hono<AppEnv>();
manage.route("/", settingsRoutes);
manage.route("/", manageDataRoutes);
const projectModes = ["link", "password"] as const;
const draftModes = ["inherit", "link", "password"] as const;
const keyProjection = {
  id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix, createdAt: apiKeys.createdAt,
  lastUsedAt: apiKeys.lastUsedAt, revokedAt: apiKeys.revokedAt,
};

manage.use("/keys", async (c, next) => {
  if (c.get("principal").kind !== "owner") throw new RequestError(403, "owner_required", "Owner access required.");
  await next();
});
manage.use("/keys/*", async (c, next) => {
  if (c.get("principal").kind !== "owner") throw new RequestError(403, "owner_required", "Owner access required.");
  await next();
});

manage.get("/keys", async c => {
  const [keys, counts] = await Promise.all([
    db.select(keyProjection).from(apiKeys).orderBy(desc(apiKeys.createdAt)),
    db.select({ keyId: drafts.publishedByKeyId, draftCount: count() }).from(drafts)
      .where(and(isNotNull(drafts.publishedByKeyId), isNull(drafts.deletedAt), isNotNull(drafts.currentVersionId)))
      .groupBy(drafts.publishedByKeyId),
  ]);
  const byKey = new Map(counts.map(row => [row.keyId, row.draftCount]));
  return c.json({ keys: keys.map(key => ({ ...key, draftCount: byKey.get(key.id) ?? 0 })) });
});
manage.post("/keys", async c => {
  const body = await jsonBody(c);
  const name = titleValue(body.name, 80);
  const { hash, plaintext, prefix } = await generateApiKey();
  const [key] = await db.insert(apiKeys).values({
    id: randomSlug(), name, keyHash: hash, prefix, createdAt: Date.now(),
  }).returning(keyProjection);
  return c.json({ key, plaintext }, 201);
});
manage.delete("/keys/:id", async c => {
  const [key] = await db.update(apiKeys).set({ revokedAt: Date.now() })
    .where(and(eq(apiKeys.id, c.req.param("id")), isNull(apiKeys.revokedAt))).returning({ id: apiKeys.id });
  if (!key) missing();
  return c.json({ revoked: true });
});

async function projectResponse(project: typeof projects.$inferSelect, origin: string) {
  const view = projectView(project, origin);
  return { ...view, unlock_url: await projectUnlockUrl(project, view.url) };
}

async function draftResponse(
  state: Awaited<ReturnType<typeof requireDraft>>, origin: string,
  config?: Awaited<ReturnType<typeof currentSettings>>,
  joined?: CurrentVersion,
) {
  const current = joined ?? (state.draft.currentVersionId
    ? (await db.select({ version: versions, versionNumber: versionOrdinal() }).from(versions)
      .where(eq(versions.id, state.draft.currentVersionId)))[0]
    : undefined);
  const version = current?.version;
  const scope = effectiveScope(state);
  const capability = scope && version?.coverPath ? await makeCapability(state) : null;
  const cover = version?.coverPath && (!scope || capability)
    ? draftUrl(origin, state.draft.slug) + (capability ? "~c/" + capability + "/" : "") + encodeManifestPath(version.coverPath).slice(1)
    : null;
  const view = draftView(state, origin, config ?? await currentSettings(), cover);
  return { ...view, unlock_url: await draftUnlockUrl(state, view.url),
    fileCount: version?.fileCount, totalBytes: version?.totalBytes, versionNumber: current?.versionNumber ?? null };
}

manage.get("/projects", async c => {
  await inbox();
  const rows = await db.select().from(projects).where(isNull(projects.deletedAt)).orderBy(projects.createdAt);
  const counts = await db.select({ projectId: drafts.projectId, count: count() }).from(drafts).where(and(
    isNull(drafts.deletedAt), isNull(drafts.archivedAt), isNotNull(drafts.currentVersionId),
    or(isNull(drafts.expiresAt), gt(drafts.expiresAt, Date.now())),
  )).groupBy(drafts.projectId);
  const byProject = new Map(counts.map(entry => [entry.projectId, entry.count]));
  return c.json({ projects: await Promise.all(rows.map(async project => ({
    ...await projectResponse(project, requestOrigin(c.req.raw)), draftCount: byProject.get(project.id) ?? 0,
  }))) });
});
manage.post("/projects", async c => {
  const body = await jsonBody(c);
  const title = titleValue(body.title);
  const { access, passwordHash } = await accessChange(body, projectModes, { access: "link", passwordHash: null });
  const now = Date.now();
  const id = await retryId(c, body, "project") ?? randomSlug();
  const initialIcon = iconSelection(id, title, (await currentSettings()).projectIconMode);
  const icon = updatedIcon({ id, title, ...initialIcon }, body, title);
  const [created] = await db.insert(projects).values({
    id, ...icon, slug: randomSlug(), title, access, passwordHash, createdAt: now, updatedAt: now,
  }).onConflictDoNothing({ target: projects.id }).returning();
  const [project] = created ? [created] : await db.select().from(projects).where(eq(projects.id, id));
  if (!project || project.deletedAt !== null) missing();
  return c.json(await projectResponse(project, requestOrigin(c.req.raw)), 201);
});
manage.patch("/projects/:slug", async c => {
  const project = await findProject(c.req.param("slug")) ?? missing();
  const body = await jsonBody(c);
  const { rotated, ...access } = await accessChange(body, projectModes, project);
  const title = body.title === undefined ? project.title : titleValue(body.title);
  const icon = updatedIcon(project, body, title);
  const [row] = await db.update(projects).set({
    ...access, ...icon, title,
    sessionEpoch: rotated ? sql`${projects.sessionEpoch} + 1` : project.sessionEpoch,
    updatedAt: Date.now(),
  }).where(and(eq(projects.id, project.id), eq(projects.sessionEpoch, project.sessionEpoch), isNull(projects.deletedAt))).returning();
  if (!row) throw new RequestError(409, "project_changed", "Reload the project and retry.");
  return c.json(await projectResponse(row, requestOrigin(c.req.raw)));
});
manage.delete("/projects/:slug", async c => {
  const project = await findProject(c.req.param("slug")) ?? missing();
  if (project.id === "inbox") invalid("Inbox cannot be deleted.");
  const filter = and(eq(drafts.projectId, project.id), isNull(drafts.deletedAt));
  const liveDraft = db.select({ id: drafts.id }).from(drafts).where(filter);
  const [[deleted], [{ draftCount }]] = await db.batch([
    db.update(projects).set({ deletedAt: Date.now() }).where(and(eq(projects.id, project.id),
      isNull(projects.deletedAt), notExists(liveDraft))).returning({ id: projects.id }),
    db.select({ draftCount: count() }).from(drafts).where(filter),
  ]);
  if (deleted) return c.json({ deleted: true });
  if (draftCount) {
    return c.json({ error: { code: "project_not_empty", message: "Move or delete the project's drafts first." }, draftCount }, 409);
  }
  return missing();
});

async function requestedProject(value: unknown) {
  if (value === undefined || value === "inbox") return await inbox();
  if (typeof value !== "string") invalid("project must be a project slug.");
  return await findProject(value) ?? missing();
}

type CurrentVersion = { version: typeof versions.$inferSelect | null; versionNumber: number | null };
const history = alias(versions, "history");

function versionOrdinal() {
  const ordinal = db.select({ ordinal: count() }).from(history)
    .where(and(eq(history.draftId, versions.draftId), eq(history.status, "ready"),
      or(lt(history.createdAt, versions.createdAt), and(eq(history.createdAt, versions.createdAt), lte(history.id, versions.id)))));
  return sql<number | null>`case when ${versions.id} is null then null else (${ordinal}) end`;
}

const listLimit = 50;

function archiveCondition(config: Awaited<ReturnType<typeof currentSettings>>) {
  return or(isNotNull(drafts.archivedAt), config.expiredAction === "archive"
    ? and(isNotNull(drafts.expiresAt), lte(drafts.expiresAt, Date.now())) : undefined)!;
}

function requestedOffset(value?: string) {
  if (value === undefined) return 0;
  if (!/^\d{1,9}$/.test(value)) invalid("offset must be a non-negative integer.");
  return Number(value);
}

manage.get("/projects/:slug/drafts", async c => {
  const project = await findProject(c.req.param("slug")) ?? missing();
  const config = await currentSettings();
  const archived = c.req.query("archived") === "true";
  const origin = requestOrigin(c.req.raw);
  const offset = requestedOffset(c.req.query("offset"));
  const filter = and(eq(drafts.projectId, project.id), isNull(drafts.deletedAt),
    archived ? archiveCondition(config) : not(archiveCondition(config)));
  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(drafts).where(filter),
    db.select({ draft: prefixed(drafts, "d"), version: versions, versionNumber: versionOrdinal() }).from(drafts)
      .leftJoin(versions, eq(versions.id, drafts.currentVersionId)).where(filter)
      .orderBy(desc(drafts.updatedAt), drafts.id).limit(listLimit).offset(offset),
  ]);
  return c.json({
    project: await projectResponse(project, origin),
    drafts: await Promise.all(rows.map(({ draft, ...current }) => draftResponse({ draft, project }, origin, config, current))),
    total,
    next_offset: total > offset + listLimit ? offset + listLimit : null,
  });
});

function publishingAgent(principal: Principal) {
  return { publishedBy: principal.name, publishedByKeyId: principal.kind === "agent" ? principal.keyId : null };
}

manage.post("/drafts", async c => {
  const body = await jsonBody(c);
  const manifest = normalizeManifest(body.manifest);
  const project = await requestedProject(body.project);
  const config = await currentSettings();
  const now = Date.now();
  const { access, passwordHash } = await accessChange(body, draftModes, { access: "inherit", passwordHash: null });
  const draft: typeof drafts.$inferSelect = {
    id: await retryId(c, body, "draft") ?? randomSlug(), slug: randomSlug(), projectId: project.id, title: titleValue(body.title),
    access, passwordHash, sessionEpoch: 0, currentVersionId: null, archivedAt: null, collecting: true,
    expiresAt: expiryFromDays(body.expires_in_days === undefined ? config.defaultExpiryDays : body.expires_in_days, now),
    ...publishingAgent(c.get("principal")), deletedAt: null, createdAt: now, updatedAt: now,
  };
  return c.json(await startDeploy(draft, manifest, note(body.note), publishingAgent(c.get("principal")), explicitCover(body.cover, manifest), true, await retryId(c, body, "deploy")), 201);
});
manage.get("/drafts/:slug", async c => {
  const state = await requireDraft(c.req.param("slug"));
  return c.json({
    ...await draftResponse(state, requestOrigin(c.req.raw)),
    versions: await listVersions(state.draft.id),
    data: await recordSummary(state, undefined, c.get("principal").kind === "owner"),
  });
});
manage.patch("/drafts/:slug", async c => {
  const { draft, project } = await requireDraft(c.req.param("slug"));
  const body = await jsonBody(c);
  if (body.archived !== undefined && typeof body.archived !== "boolean") invalid("archived must be a boolean.");
  if (body.collecting !== undefined && typeof body.collecting !== "boolean") invalid("collecting must be a boolean.");
  const nextProject = body.project === undefined ? project : await requestedProject(body.project);
  const { rotated, ...access } = await accessChange(body, draftModes, draft);
  const now = Date.now();
  if (body.expires_at !== undefined && body.expires_in_days !== undefined) invalid("Use expires_at or expires_in_days.");
  let nextExpiry: number | null | undefined;
  if (body.expires_at !== undefined) {
    if (typeof body.expires_at !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(body.expires_at)) {
      invalid("expires_at must be a valid ISO timestamp.");
    }
    nextExpiry = Date.parse(body.expires_at);
    if (!Number.isFinite(nextExpiry)) invalid("expires_at must be a valid ISO timestamp.");
  } else if (body.expires_in_days !== undefined) {
    nextExpiry = expiryFromDays(body.expires_in_days, now);
  }
  const [row] = await db.update(drafts).set({
    ...access,
    projectId: nextProject.id,
    ...(body.title === undefined ? {} : { title: titleValue(body.title) }),
    ...(nextExpiry === undefined ? {} : { expiresAt: nextExpiry }),
    ...(body.archived === undefined ? {} : { archivedAt: body.archived ? draft.archivedAt ?? now : null }),
    ...(body.collecting === undefined ? {} : { collecting: body.collecting }),
    sessionEpoch: rotated ? sql`${drafts.sessionEpoch} + 1` : draft.sessionEpoch,
    updatedAt: now,
  }).where(and(eq(drafts.id, draft.id), eq(drafts.sessionEpoch, draft.sessionEpoch), isNull(drafts.deletedAt),
    exists(db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, nextProject.id), isNull(projects.deletedAt))))))
    .returning();
  if (!row) throw new RequestError(409, "draft_changed", "Reload the draft and retry.");
  return c.json(await draftResponse({ draft: row, project: nextProject }, requestOrigin(c.req.raw)));
});
manage.delete("/drafts/:slug", async c => {
  const state = await findDraft(c.req.param("slug"), true) ?? missing();
  const id = state.draft.id;
  await db.update(drafts).set({ deletedAt: Date.now(), currentVersionId: null })
    .where(and(eq(drafts.id, id), isNull(drafts.deletedAt)));
  await cleanupDraft(id);
  await deleteRecords(eq(records.draftId, id));
  await sweepViewerUploads(id, true);
  await db.delete(versions).where(eq(versions.draftId, id));
  await releaseUnusedObjects();
  return c.json({ deleted: true });
});

function note(value: unknown) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > 1000) invalid("note must be at most 1000 characters.");
  return value;
}

manage.post("/drafts/:slug/deploys", async c => {
  const { draft } = await requireDraft(c.req.param("slug"));
  const body = await jsonBody(c);
  const manifest = normalizeManifest(body.manifest);
  return c.json(await startDeploy(draft, manifest, note(body.note), publishingAgent(c.get("principal")), explicitCover(body.cover, manifest), false, await retryId(c, body, "deploy")), 201);
});
manage.post("/drafts/:slug/deploys/:id/uploads", async c => {
  const state = await requireDraft(c.req.param("slug"));
  return c.json(await refreshDeployUploads(state, c.req.param("id")));
});
manage.post("/drafts/:slug/deploys/:id/finalize", async c => {
  const state = await requireDraft(c.req.param("slug"));
  const version = await finalizeDeploy(state, c.req.param("id"));
  const origin = requestOrigin(c.req.raw);
  const current = await requireDraft(state.draft.slug);
  const { url, status, expiresAt } = draftView(current, origin, await currentSettings());
  return c.json({ url, unlock_url: await draftUnlockUrl(current, url), version: version.id, status, expires_at: expiresAt });
});
function listVersions(draftId: string) {
  return db.select().from(versions).where(and(eq(versions.draftId, draftId), eq(versions.status, "ready")))
    .orderBy(desc(versions.createdAt), desc(versions.id));
}
manage.get("/drafts/:slug/versions", async c => {
  const { draft } = await requireDraft(c.req.param("slug"));
  return c.json({ versions: await listVersions(draft.id) });
});
manage.post("/drafts/:slug/rollback", async c => {
  const { draft } = await requireDraft(c.req.param("slug"));
  const body = await jsonBody(c);
  if (typeof body.version_id !== "string") invalid("version_id is required.");
  const [version] = await db.select().from(versions)
    .where(and(eq(versions.id, body.version_id), eq(versions.draftId, draft.id), eq(versions.status, "ready")));
  if (!version) missing();
  const [row] = await db.update(drafts).set({ currentVersionId: version.id, updatedAt: Date.now(), publishedBy: version.publishedBy, publishedByKeyId: version.publishedByKeyId })
    .where(and(eq(drafts.id, draft.id), isNull(drafts.deletedAt),
      draft.currentVersionId === null ? isNull(drafts.currentVersionId) : eq(drafts.currentVersionId, draft.currentVersionId)))
    .returning({ id: drafts.id });
  if (!row) throw new RequestError(409, "draft_changed", "Reload the draft and retry.");
  return c.json({ url: draftUrl(requestOrigin(c.req.raw), draft.slug), version: version.id });
});

manage.get("/activity", async c => c.json(await recentActivity()));

manage.get("/archive", async c => {
  const config = await currentSettings();
  const origin = requestOrigin(c.req.raw);
  const offset = requestedOffset(c.req.query("offset"));
  const filter = and(isNull(drafts.deletedAt), isNull(projects.deletedAt), archiveCondition(config));
  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(drafts).innerJoin(projects, eq(drafts.projectId, projects.id)).where(filter),
    db.select({ draft: prefixed(drafts, "d"), project: prefixed(projects, "p"), version: versions, versionNumber: versionOrdinal() }).from(drafts)
      .innerJoin(projects, eq(drafts.projectId, projects.id)).leftJoin(versions, eq(versions.id, drafts.currentVersionId))
      .where(filter).orderBy(desc(drafts.updatedAt), drafts.id).limit(listLimit).offset(offset),
  ]);
  return c.json({
    drafts: await Promise.all(rows.map(({ draft, project, ...current }) => draftResponse({ draft, project }, origin, config, current))),
    total,
    next_offset: total > offset + listLimit ? offset + listLimit : null,
  });
});
manage.get("/icons", c => c.json(iconPicker((c.req.query("q") ?? "").slice(0, 100), (c.req.query("title") ?? "").slice(0, 160))));
