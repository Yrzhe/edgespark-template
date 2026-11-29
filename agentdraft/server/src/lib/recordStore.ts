import { buckets, drafts, projects, records, settings, versions, viewerUploads } from "@defs";
import { and, asc, count, desc, eq, exists, gte, inArray, isNull, max, or, sql, type SQL } from "drizzle-orm";
import { db, storage } from "edgespark";
import { sweepAbandonedDeploys } from "./deploy";
import { invalid, RequestError } from "./http";
import { sweepViewerUploads } from "./recordFiles";
import { attachmentToken } from "./access";
import { hashKey } from "./keys";
import { randomSlug } from "./random";
import { versionCollections, viewerFileTypes } from "./collections";
import type { DraftState } from "./state";
import { aliased } from "./joinFields";

type RecordRow = typeof records.$inferSelect & { fileType?: string | null };
type Author = Pick<RecordRow, "authorKind" | "authorName" | "viewerId">;

export async function recordSummary(state: DraftState, since?: string, owner = false) {
  await Promise.all([sweepViewerUploads(state.draft.id), sweepAbandonedDeploys(state.draft.id)]);
  const versionId = state.draft.currentVersionId;
  const [collections, timestamps] = await Promise.all([
    versionCollections(versionId),
    versionId && since === undefined ? db.select({ committedAt: versions.committedAt }).from(versions)
      .where(eq(versions.id, versionId)) : [],
  ]);
  const newSince = sinceFilter(since) ?? timestamps[0]?.committedAt ?? null;
  const counted = await db.select({
    collection: records.collection, count: count(),
    newCount: newSince === null ? sql<number>`0` : sql<number>`sum(case when ${records.authorKind} = 'viewer'
      and ${records.createdAt} >= ${newSince} then 1 else 0 end)`,
  }).from(records).where(eq(records.draftId, state.draft.id)).groupBy(records.collection);
  const counts = new Map(counted.map(row => [row.collection, row]));
  const names = new Set([...collections.keys(), ...counts.keys()]);
  const rows = [...names].map(name => ({
    name, count: counts.get(name)?.count ?? 0, newCount: counts.get(name)?.newCount ?? 0,
    declared: collections.has(name), viewers: collections.get(name)?.viewers ?? [],
    ...(owner ? { files: collections.get(name)?.files ?? null, one_per_viewer: collections.get(name)?.one_per_viewer ?? false } : {}),
  }));
  return {
    collections: rows, count: counted.reduce((total, row) => total + row.count, 0),
    newCount: counted.reduce((total, row) => total + row.newCount, 0), new_since: newSince,
    collecting: state.draft.collecting,
  };
}

export async function hasCollection(state: DraftState, name: string) {
  const collections = await versionCollections(state.draft.currentVersionId);
  if (collections.has(name)) return true;
  const [row] = await db.select({ id: records.id }).from(records)
    .where(and(eq(records.draftId, state.draft.id), eq(records.collection, name))).limit(1);
  return !!row;
}

function fence(content: unknown) {
  return { untrusted: true, fenced: "```untrusted-json\n" + JSON.stringify(content).replaceAll("`", "\\u0060") + "\n```" };
}

export async function recordView(row: RecordRow, origin: string, kind: Author["authorKind"], viewerId?: string) {
  const token = row.fileBlob ? await attachmentToken(row.fileBlob) : null;
  const serverFields = {
    id: row.id, collection: row.collection, version_id: row.versionId,
    author_kind: row.authorKind, created_at: row.createdAt,
    file_url: token ? origin + "/api/public/viewer-file/" + token : null,
  };
  const content = { data: JSON.parse(row.data) as unknown, page: row.page,
    author_name: kind === "viewer" && row.authorKind === "agent" ? "agent" : row.authorName };

  if (kind === "agent" && row.authorKind === "viewer") {
    return { ...serverFields, page: null, author_name: null, data: fence(content) };
  }
  const metadata = kind === "owner" && !row.fileType && row.fileBlob ? await storage.from(buckets.viewerFiles).head(row.fileBlob) : null;
  const fileType = row.fileType ?? metadata?.contentType;
  return { ...serverFields, ...content,
    ...(kind === "owner" ? { file_type: fileType && viewerFileTypes.has(fileType) ? fileType : null } : {}),
    ...(viewerId ? { yours: row.viewerId === viewerId } : {}),
  };
}

export function sinceFilter(value: string | undefined) {
  if (!value) return undefined;
  const match = /^([1-9]\d*)(m|h|d)$/.exec(value);
  const duration = match ? Number(match[1]) * ({ m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as "m" | "h" | "d"]) : null;
  const time = duration !== null ? Date.now() - duration : /^\d{1,15}$/.test(value) ? Number(value) : Date.parse(value);
  if (!Number.isSafeInteger(time)) invalid("since must be a timestamp or duration such as 1h.");
  return time;
}

function pageNumber(value: string | undefined, fallback: number, maximum: number) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) > maximum) invalid("Invalid pagination.");
  return Number(value);
}

export async function listRecords(
  draftId: string, collection: string,
  query: { since?: string; page?: string; limit?: string; offset?: string } = {},
  maxLimit = 1000,
) {
  const since = sinceFilter(query.since);
  const limit = Math.min(maxLimit, Math.max(1, pageNumber(query.limit, 100, 1000)));
  const offset = pageNumber(query.offset, 0, 10000);
  const rows = await db.select({ record: records, fileType: viewerUploads.mimeType }).from(records)
    .leftJoin(viewerUploads, eq(viewerUploads.objectPath, records.fileBlob))
    .where(and(eq(records.draftId, draftId), eq(records.collection, collection),
    since === undefined ? undefined : gte(records.createdAt, since), query.page ? eq(records.page, query.page) : undefined))
    .orderBy(desc(records.createdAt), asc(records.id)).limit(limit + 1).offset(offset);
  return { rows: rows.slice(0, limit).map(({ record, fileType }) => ({ ...record, fileType })), next_offset: rows.length > limit ? offset + limit : null };
}

export async function createRecord(
  state: DraftState, name: string, input: { data: string; page: string | null },
  author: Author, upload: { key: string; id: string } | null, once: boolean, requestId?: string,
) {
  const fileBlob = upload?.key ?? null;
  const id = once && author.viewerId
    ? "one_" + await hashKey(JSON.stringify([state.draft.id, name, author.viewerId])) : requestId ?? randomSlug();
  const existing = db.select({ id: records.id }).from(records).where(eq(records.id, id));
  const total = db.select({ count: count() }).from(records).where(eq(records.draftId, state.draft.id));
  const max = db.select({ cap: settings.maxRecordsPerDraft }).from(settings).where(eq(settings.id, 1));
  const now = Date.now();
  const source = db.select({
    id: sql<string>`${id}`.as("id"), draftId: drafts.id, collection: sql<string>`${name}`.as("collection"),
    versionId: drafts.currentVersionId, page: sql<string | null>`${input.page}`.as("page"), data: sql<string>`${input.data}`.as("data"),
    fileBlob: sql<string | null>`${fileBlob}`.as("file_blob"), authorKind: sql<Author["authorKind"]>`${author.authorKind}`.as("author_kind"),
    authorName: sql<string | null>`${author.authorName}`.as("author_name"), viewerId: sql<string | null>`${author.viewerId}`.as("viewer_id"),
    createdAt: sql<number>`${now}`.as("created_at"),
  }).from(drafts).where(and(
    eq(drafts.id, state.draft.id), isNull(drafts.deletedAt), eq(drafts.currentVersionId, state.draft.currentVersionId!),
    author.authorKind === "viewer" ? eq(drafts.collecting, true) : undefined,
    upload ? exists(db.select({ id: viewerUploads.id }).from(viewerUploads)
      .where(and(eq(viewerUploads.id, upload.id), eq(viewerUploads.status, "pending")))) : undefined,
    or(exists(existing), sql`(${total}) < coalesce((${max}), 10000)`),
  ));
  const statement = db.insert(records).select(source);
  const query = once ? statement.onConflictDoUpdate({
    target: records.id,
    set: {
      data: input.data, page: input.page, versionId: state.draft.currentVersionId, fileBlob, createdAt: now,
    },
  }) : requestId ? statement.onConflictDoNothing({ target: records.id }) : statement;
  const [previous] = once ? await db.select({ file: records.fileBlob }).from(records).where(eq(records.id, id)) : [];
  const rows = upload ? (await db.batch([
    query.returning(),
    db.update(viewerUploads).set({ status: "attached" }).where(and(eq(viewerUploads.id, upload.id),
      exists(db.select({ id: records.id }).from(records).where(and(eq(records.id, id), eq(records.fileBlob, upload.key)))))),
  ]))[0] : await query.returning();
  const [row] = requestId && !rows.length ? await db.select().from(records).where(eq(records.id, id)) : rows;
  if (!row) throw new RequestError(409, "record_limit_or_draft_changed", "The record limit was reached or the draft changed.");
  if (previous?.file && previous.file !== row.fileBlob) await deleteAttachments([previous.file]).catch(console.error);
  return row;
}

export async function deleteAttachments(keys: string[]) {
  const bucket = storage.from(buckets.viewerFiles);
  for (let i = 0; i < keys.length; i += 80) {
    const page = keys.slice(i, i + 80);
    await bucket.delete(page);
    await db.delete(viewerUploads).where(inArray(viewerUploads.objectPath, page));
  }
}

export async function deleteRecords(filter: SQL) {
  const removed = await db.delete(records).where(filter).returning({ file: records.fileBlob });
  await deleteAttachments(removed.flatMap(row => row.file ? [row.file] : []));
  return removed.length;
}

export async function recentActivity() {
  const since = Date.now() - 86_400_000;
  const newCount = count();
  const lastAt = max(records.createdAt);
  const rows = await db.select({
    slug: drafts.slug,
    title: drafts.title,
    project: { slug: aliased(projects.slug, "project_slug"), title: aliased(projects.title, "project_title") },
    newCount, lastAt,
    total: sql<number>`sum(count(*)) over ()`,
  }).from(records).innerJoin(drafts, eq(drafts.id, records.draftId))
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .where(and(eq(records.authorKind, "viewer"), gte(records.createdAt, since),
      isNull(drafts.deletedAt), isNull(projects.deletedAt)))
    .groupBy(drafts.id, projects.id).orderBy(desc(newCount), desc(lastAt), drafts.id).limit(20);
  return { since, total: rows[0]?.total ?? 0, drafts: rows.map(({ total: _total, ...draft }) => draft) };
}
