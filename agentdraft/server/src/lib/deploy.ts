import { blobObjects, blobs, buckets, drafts, files, projects, settings, versions } from "@defs";
import { and, eq, exists, gt, inArray, isNotNull, isNull, lte, notExists, sql, sum } from "drizzle-orm";
import { db, storage } from "edgespark";
import { parseCollections } from "./collections";
import { imageFile, openGraphCover } from "./covers";
import { contentTypeFor } from "./contentType";
import { invalid, missing, RequestError } from "./http";
import { normalizeSitePath } from "./pathNormalize";
import { randomSlug } from "./random";
import type { DraftState } from "./state";
import { prefixed } from "./joinFields";

export const directDownloadThreshold = 8 * 1024 * 1024;
const maxUpload = 5 * 1024 ** 3;
const maxDeployBytes = 2 * 1024 ** 3;
const uploadTtl = 900;
const finalizeTtlMs = 24 * 60 * 60 * 1000;

export type ManifestEntry = {
  path: string;
  hash: string;
  contentType: string;
  size: number;
};

type Statement = Parameters<typeof db.batch>[0][number];

export function normalizeManifest(value: unknown): ManifestEntry[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 2000) invalid("Manifest must contain 1 to 2000 files.");
  const paths = new Set<string>();
  const sizes = new Map<string, number>();
  const manifest = value.map(item => {
    if (!item || typeof item.path !== "string" || typeof item.hash !== "string" || !/^[a-f0-9]{64}$/.test(item.hash)
      || !Number.isSafeInteger(item.size) || item.size < 0 || item.size > maxUpload) {
      invalid("Files need a path, lowercase SHA-256 hash, and a size from 0 to 5 GiB.");
    }
    let path: string;
    try {
      if (item.path.endsWith("/") || item.path.includes("\\")) invalid("Expected a file path.");
      path = normalizeSitePath(item.path.split("/").map(encodeURIComponent).join("/"));
    } catch {
      invalid("Invalid manifest path.");
    }
    if (paths.has(path) || /^\/(?:_data|_unlock|~c)(?:\/|$)/.test(path)) invalid("Duplicate or reserved manifest path.");
    if (sizes.has(item.hash) && sizes.get(item.hash) !== item.size) invalid("A hash cannot have multiple sizes.");
    if (path === "/agentdraft.json" && item.size > 64 * 1024) invalid("agentdraft.json exceeds 64 KiB.");
    paths.add(path);
    sizes.set(item.hash, item.size);
    return { path, hash: String(item.hash), size: Number(item.size), contentType: contentTypeFor(path) };
  });
  if (!paths.has("/index.html")) invalid("The draft needs a root index.html.");
  if (manifest.reduce((sum, entry) => sum + entry.size, 0) > maxDeployBytes) {
    throw new RequestError(413, "deploy_too_large", "A draft deploy can contain up to 2 GiB.");
  }
  return manifest;
}

function stagingKey(deployId: string, hash: string) {
  return "pending/" + deployId + "/" + hash;
}

function downloadDirectly(entry: Pick<ManifestEntry, "size" | "contentType">) {
  return /^(video|audio)\//.test(entry.contentType) || entry.size > directDownloadThreshold;
}

function sealedType(entry: ManifestEntry) {
  if (/^(video|audio|image)\//.test(entry.contentType) && entry.contentType !== "image/svg+xml") return entry.contentType;
  return "application/octet-stream";
}


function requestUpload(file: ManifestEntry, key: string, ttl: number) {
  const type = sealedType(file);
  return storage.from(buckets.draftAssets).createPresignedPutUrl(key, ttl, {
    contentType: type,
    ...(type === "application/octet-stream" ? { contentDisposition: "attachment" } : {}),
    cacheControl: "private, no-store",
  });
}

function objectId(draftId: string, file: ManifestEntry) {
  // Unverified large files can share storage within one draft only.
  const namespace = file.size > directDownloadThreshold ? "draft:" + draftId : "verified";
  return namespace + ":" + file.hash + ":" + sealedType(file);
}

async function knownObjects(ids: string[]) {
  const map = new Map<string, typeof blobObjects.$inferSelect>();
  for (let i = 0; i < ids.length; i += 80) {
    for (const row of await db.select().from(blobObjects).where(inArray(blobObjects.id, ids.slice(i, i + 80)))) {
      map.set(row.id, row);
    }
  }
  return map;
}

function references(id: typeof blobObjects.id) {
  return db.select({ total: sum(blobs.refCount) }).from(blobs)
    .innerJoin(versions, eq(versions.id, blobs.versionId))
    .where(and(eq(blobs.objectId, id), eq(versions.status, "ready")));
}

export async function startDeploy(
  draft: DraftState["draft"],
  manifest: ManifestEntry[],
  note: string | null,
  publisher: Pick<DraftState["draft"], "publishedBy" | "publishedByKeyId">,
  coverPath: string | null,
  isNew = false,
  requestId?: string,
) {
  const deployId = requestId ?? randomSlug();
  const replay = async () => {
    if (!requestId) return;
    const [stored] = await db.select({ draft: prefixed(drafts, "d"), version: prefixed(versions, "v") }).from(versions)
      .innerJoin(drafts, eq(drafts.id, versions.draftId))
      .where(and(eq(versions.id, deployId), eq(drafts.id, draft.id), isNull(drafts.deletedAt)));
    if (!stored) return;
    if (stored.version.status === "ready") {
      return { slug: stored.draft.slug, deploy_id: deployId, present: [], uploads: {} };
    }
    return await refreshDeployUploads({ draft: stored.draft }, deployId);
  };
  const prior = await replay();
  if (prior) return prior;
  if (!isNew) await sweepAbandonedDeploys(draft.id);
  const now = Date.now();
  const groups = new Map<string, ManifestEntry[]>();
  for (const file of manifest) {
    const group = groups.get(file.hash) ?? [];
    group.push(file);
    groups.set(file.hash, group);
  }
  const entries = [...groups].map(([hash, group]) => {
    const file = group.find(downloadDirectly) ?? group[0];
    return { hash, group, file, identity: objectId(draft.id, file) };
  });
  const known = await knownObjects(entries.map(entry => entry.identity));
  const present: string[] = [];
  const uploads: Record<string, { uploadUrl: string; requiredHeaders: Readonly<Record<string, string>> }> = {};
  const idByHash = new Map<string, string>();
  const blobRows: Array<typeof blobs.$inferInsert> = [];
  for (const { hash, group, file, identity } of entries) {
    const stage = stagingKey(deployId, hash);
    const existing = known.get(identity);
    const id = randomSlug();
    let r2Key = file.size > directDownloadThreshold ? stage : "sealed/" + deployId + "/" + hash;
    if (existing) {
      if (existing.size !== file.size) invalid("A stored hash has a different size.");
      present.push(hash);
      r2Key = "reuse/" + deployId + "/" + hash;
    } else {
      const { uploadUrl, requiredHeaders } = await requestUpload(file, stage, uploadTtl);
      uploads[hash] = { uploadUrl, requiredHeaders };
    }
    blobRows.push({ id, versionId: deployId, hash, refCount: group.length, objectId: identity, r2Key });
    idByHash.set(hash, id);
  }
  const manifestRows = manifest.map(entry => ({ ...entry, versionId: deployId, blobId: idByHash.get(entry.hash)! }));
  const statements: [Statement, ...Statement[]] = [
    db.insert(versions).values({
      id: deployId, draftId: draft.id, status: "building", note, coverPath, ...publisher,
      fileCount: manifest.length, totalBytes: manifest.reduce((sum, entry) => sum + entry.size, 0),
      createdAt: now, parentVersionId: draft.currentVersionId,
    }),
  ];
  const liveProject = db.select({ id: projects.id }).from(projects)
    .where(and(eq(projects.id, draft.projectId), isNull(projects.deletedAt)));
  if (isNew) statements.unshift(db.insert(drafts).values({ ...draft, projectId: sql<string>`${liveProject}` }));

  // Stay below D1's parameter limit without losing the batch's atomicity.
  for (let i = 0; i < blobRows.length; i += 15) statements.push(db.insert(blobs).values(blobRows.slice(i, i + 15)));
  for (let i = 0; i < manifestRows.length; i += 15) statements.push(db.insert(files).values(manifestRows.slice(i, i + 15)));
  try {
    await db.batch(statements);
  } catch (error) {
    const prior = await replay();
    if (prior) return prior;
    if (isNew && !(await liveProject).length) throw new RequestError(409, "project_changed", "The project was deleted.");
    throw error;
  }
  return { slug: draft.slug, deploy_id: deployId, uploads, present };
}

export async function refreshDeployUploads(state: Pick<DraftState, "draft">, deployId: string) {
  const [version] = await db.select().from(versions).where(and(eq(versions.id, deployId), eq(versions.draftId, state.draft.id)));
  if (!version) missing();
  const remaining = Math.floor((version.createdAt + finalizeTtlMs - Date.now()) / 1000);
  if (version.status !== "building" || remaining <= 0) {
    throw new RequestError(409, "deploy_closed", "This deploy no longer accepts uploads.");
  }
  const entries = await db.select({ file: prefixed(files, "f"), blob: prefixed(blobs, "b"), stored: blobObjects }).from(files)
    .innerJoin(blobs, eq(blobs.id, files.blobId)).leftJoin(blobObjects, eq(blobObjects.id, blobs.objectId))
    .where(eq(files.versionId, deployId));
  const groups = new Map<string, (typeof entries)[number]>();
  for (const entry of entries) {
    if (!groups.has(entry.file.hash) || downloadDirectly(entry.file)) groups.set(entry.file.hash, entry);
  }
  const bucket = storage.from(buckets.draftAssets);
  const present: string[] = [];
  const uploads: Record<string, { uploadUrl: string; requiredHeaders: Readonly<Record<string, string>> }> = {};
  for (const [hash, { file, blob, stored }] of groups) {
    const stage = stagingKey(deployId, hash);
    const reused = blob.r2Key.startsWith("reuse/");
    if (reused && !stored) throw new RequestError(409, "blob_changed", "A reused file was removed. Start a new deploy.");
    const head = await bucket.head(reused ? stored!.r2Key : stage);
    if (head?.size === file.size) {
      present.push(hash);
    } else if (reused) {
      throw new RequestError(409, "blob_changed", "A reused file was removed. Start a new deploy.");
    } else {
      const { uploadUrl, requiredHeaders } = await requestUpload(file, stage, Math.min(uploadTtl, remaining));
      uploads[hash] = { uploadUrl, requiredHeaders };
    }
  }
  return { slug: state.draft.slug, deploy_id: deployId, uploads, present };
}

function sha256Hex(body: ArrayBuffer) {
  return crypto.subtle.digest("SHA-256", body).then(digest =>
    Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join(""));
}

export async function finalizeDeploy(state: DraftState, deployId: string) {
  const { draft } = state;
  const [version] = await db.select().from(versions)
    .where(and(eq(versions.id, deployId), eq(versions.draftId, draft.id)));
  if (!version) missing();
  if (version.status === "ready") return version;
  if (version.createdAt + finalizeTtlMs < Date.now()) {
    throw new RequestError(409, "upload_expired", "Start a new deploy to obtain fresh upload URLs.");
  }
  const entries = await db.select({ file: prefixed(files, "f"), blob: prefixed(blobs, "b"), stored: blobObjects }).from(files)
    .innerJoin(blobs, eq(files.blobId, blobs.id)).leftJoin(blobObjects, eq(blobObjects.id, blobs.objectId))
    .where(eq(files.versionId, deployId))
    .orderBy(sql`files.rowid`);
  const bucket = storage.from(buckets.draftAssets);
  const grouped = new Map<string, typeof entries>();
  for (const entry of entries) {
    const group = grouped.get(entry.blob.id) ?? [];
    group.push(entry);
    grouped.set(entry.blob.id, group);
  }
  const readyVersion = async () => (await db.select().from(versions)
    .where(and(eq(versions.id, deployId), eq(versions.status, "ready"))))[0];
  const sealedStages: string[] = [];
  let coverPath = version.coverPath;
  const manifest = entries.map(entry => entry.file);
  for (const group of grouped.values()) {
    const { file, blob, stored } = group.find(entry => downloadDirectly(entry.file)) ?? group[0];
    const reused = blob.r2Key.startsWith("reuse/");
    const stage = stagingKey(deployId, file.hash);
    if (reused && !stored) throw new RequestError(409, "blob_changed", "A reused file was removed. Start a new deploy.");
    const key = reused ? stored!.r2Key : stage;
    const head = await bucket.head(key);
    if (!head) {
      const ready = await readyVersion();
      if (ready) return ready;
      invalid("An upload is missing: " + file.path);
    }
    if (head.size !== file.size) invalid("Uploaded size does not match the manifest: " + file.path);

    const declaration = group.some(entry => entry.file.path === "/agentdraft.json");
    const entryHtml = !coverPath && group.some(entry => entry.file.path === "/index.html");
    const seal = !reused && blob.r2Key !== stage;
    if (seal || declaration || (entryHtml && file.size <= directDownloadThreshold)) {
      const bytes = await bucket.get(key);
      if (!bytes) {
        const ready = await readyVersion();
        if (ready) return ready;
        invalid("An upload is missing: " + file.path);
      }
      if (seal && await sha256Hex(bytes.body) !== file.hash) invalid("Uploaded SHA-256 does not match: " + file.path);
      if (declaration) parseCollections(bytes.body);
      if (entryHtml) coverPath = openGraphCover(bytes.body, manifest);
      if (seal) {
        await bucket.put(blob.r2Key, bytes.body, {
          contentType: sealedType(file),
          ...(sealedType(file) === "application/octet-stream" ? { contentDisposition: "attachment" } : {}),
          cacheControl: "private, no-store",
        });
        sealedStages.push(stage);
      }
    }
  }
  coverPath ??= manifest.find(imageFile)?.path ?? null;
  const now = Date.now();
  const versionStillBuilding = db.select({ id: versions.id }).from(versions)
    .where(and(eq(versions.id, deployId), eq(versions.status, "building"), gt(versions.createdAt, now - finalizeTtlMs)));
  const projectActive = db.select({ id: projects.id }).from(projects)
    .where(and(eq(projects.id, drafts.projectId), isNull(projects.deletedAt)));
  const published = db.select({ id: drafts.id }).from(drafts)
    .where(and(eq(drafts.id, draft.id), eq(drafts.currentVersionId, deployId), isNull(drafts.deletedAt)));
  const candidates = db.select({
    id: sql<string>`${blobs.objectId}`.as("id"),
    r2Key: blobs.r2Key,
    size: sql<number>`min(${files.size})`.as("size"),
    refCount: sql<number>`0`.as("ref_count"),
  }).from(blobs).innerJoin(files, eq(files.blobId, blobs.id))
    .where(and(eq(blobs.versionId, deployId), isNotNull(blobs.objectId), sql`${blobs.r2Key} not like 'reuse/%'`,
      exists(versionStillBuilding), exists(published))).groupBy(blobs.id);
  const ids = db.select({ id: blobs.objectId }).from(blobs).where(eq(blobs.versionId, deployId));
  const [, , ready] = await db.batch([
    db.update(drafts).set({
      currentVersionId: deployId, updatedAt: now, publishedBy: version.publishedBy, publishedByKeyId: version.publishedByKeyId,
      expiresAt: sql`case when ${drafts.currentVersionId} is not null and ${drafts.expiresAt} <= ${now}
        then ${now} + 86400000 * (select ${settings.defaultExpiryDays} from ${settings} where id = 1)
        else ${drafts.expiresAt} end`,
      archivedAt: sql`case when (select ${settings.republishUnarchives} from ${settings} where id = 1) then null else ${drafts.archivedAt} end`,
    }).where(and(eq(drafts.id, draft.id), isNull(drafts.deletedAt), exists(projectActive),
      version.parentVersionId === null ? isNull(drafts.currentVersionId) : eq(drafts.currentVersionId, version.parentVersionId),
      exists(versionStillBuilding))),
    db.insert(blobObjects).select(candidates).onConflictDoNothing({ target: blobObjects.id }),
    db.update(versions).set({ status: "ready", committedAt: now, coverPath })
      .where(and(eq(versions.id, deployId), eq(versions.status, "building"), exists(published))).returning(),
    db.update(blobObjects).set({ refCount: sql`coalesce((${references(blobObjects.id)}), 0)` })
      .where(and(inArray(blobObjects.id, ids), exists(published))),
  ]);
  const [latest] = ready.length ? ready : await db.select().from(versions).where(eq(versions.id, deployId));
  if (latest?.status !== "ready") throw new RequestError(409, "deploy_conflict", "The draft changed. Start a new deploy.");
  for (let index = 0; index < sealedStages.length; index += 80) {
    await bucket.delete(sealedStages.slice(index, index + 80)).catch(console.error);
  }
  return latest;
}

export async function cleanupDraft(draftId: string) {
  const entries = await db.select({ blob: prefixed(blobs, "b"), stored: blobObjects }).from(blobs)
    .innerJoin(versions, eq(blobs.versionId, versions.id))
    .leftJoin(blobObjects, eq(blobs.objectId, blobObjects.id)).where(eq(versions.draftId, draftId));
  await cleanupDeployObjects(entries);
}

async function cleanupDeployObjects(entries: Array<{ blob: typeof blobs.$inferSelect; stored: typeof blobObjects.$inferSelect | null }>) {
  const names = entries.flatMap(({ blob, stored }) => {
    if (blob.r2Key.startsWith("reuse/")) return [];
    const stage = stagingKey(blob.versionId, blob.hash);
    return [blob.r2Key, stage].filter(key => key !== stored?.r2Key);
  });
  const bucket = storage.from(buckets.draftAssets);
  const keys = [...new Set(names)];
  for (let i = 0; i < keys.length; i += 100) await bucket.delete(keys.slice(i, i + 100));
}

export async function sweepAbandonedDeploys(draftId: string) {
  const before = Date.now() - finalizeTtlMs;
  const stale = and(eq(versions.draftId, draftId), eq(versions.status, "building"), lte(versions.createdAt, before));
  const rows = await db.select({ id: versions.id }).from(versions).where(stale).limit(30);
  if (!rows.length) return;
  const ids = rows.map(row => row.id);
  const entries = await db.select({ blob: prefixed(blobs, "b"), stored: blobObjects }).from(blobs)
    .leftJoin(blobObjects, eq(blobs.objectId, blobObjects.id)).where(inArray(blobs.versionId, ids));
  await cleanupDeployObjects(entries);
  await db.delete(versions).where(and(stale, inArray(versions.id, ids)));
  await releaseUnusedObjects();
}

export async function releaseUnusedObjects() {
  await db.update(blobObjects).set({ refCount: sql`coalesce((${references(blobObjects.id)}), 0)` });
  const retained = db.select({ id: blobs.id }).from(blobs).where(eq(blobs.objectId, blobObjects.id));
  const released = await db.delete(blobObjects).where(and(eq(blobObjects.refCount, 0), notExists(retained)))
    .returning({ key: blobObjects.r2Key });
  const bucket = storage.from(buckets.draftAssets);
  for (let i = 0; i < released.length; i += 100) await bucket.delete(released.slice(i, i + 100).map(row => row.key));
}
