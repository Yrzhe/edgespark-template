import { buckets, drafts, records, viewerUploads } from "@defs";
import { and, eq, inArray, isNull, lte, ne, notExists, or, sql, sum } from "drizzle-orm";
import { db, storage } from "edgespark";
import { base64url, uploadTicket, verifyUploadTicket } from "./access";
import { type Collection, viewerFileTypes } from "./collections";
import { sweepAbandonedDeploys } from "./deploy";
import { invalid, RequestError } from "./http";
import { randomSlug } from "./random";
import { currentSettings, type DraftState } from "./state";

const maxDraftBytes = 500 * 1024 ** 2;
const pendingLifetime = 60 * 60 * 1000;

async function limits(collection: Collection, type: unknown, size: unknown) {
  const config = await currentSettings();
  const allowed = Math.min(10, config.maxUploadMb, collection.files?.max_mb ?? 0) * 1024 ** 2;
  if (typeof type !== "string" || !viewerFileTypes.has(type) || !collection.files?.types.includes(type) ||
    typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 || allowed === 0) {
    invalid("This file type or size is unavailable for the collection.");
  }
  if (size > allowed) throw new RequestError(413, "upload_too_large", "The file exceeds the collection upload limit.");
  return { type, size };
}

async function readFileBody(request: Request, size: number) {
  const reader = request.body?.getReader();
  if (!reader) invalid("Upload body is required.");
  // The SDK accepts byte arrays. Bound input while reading before handing it off.
  const body = new Uint8Array(size);
  let total = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (total + chunk.value.length > size) {
        await reader.cancel();
        throw new RequestError(413, "upload_too_large", "The upload is larger than its declared size.");
      }
      body.set(chunk.value, total);
      total += chunk.value.length;
    }
  } finally {
    reader.releaseLock();
  }
  if (total !== size) invalid("The upload does not match its declared size.");
  return body;
}

async function reserveUpload(state: DraftState, id: string, type: string, size: number) {
  const existing = db.select({ total: sum(viewerUploads.byteSize) }).from(viewerUploads)
    .where(eq(viewerUploads.draftId, state.draft.id));
  const row = db.select({
    id: sql<string>`${id}`.as("id"),
    draftId: drafts.id,
    byteSize: sql<number>`${size}`.as("byte_size"),
    mimeType: sql<string>`${type}`.as("mime_type"),
    objectPath: sql<null>`null`.as("object_path"),
    status: sql<"uploading">`'uploading'`.as("status"),
    createdAt: sql<number>`${Date.now()}`.as("created_at"),
  }).from(drafts).where(and(eq(drafts.id, state.draft.id), eq(drafts.collecting, true), isNull(drafts.deletedAt),
    sql`coalesce((${existing}), 0) + ${size} <= ${maxDraftBytes}`));
  const [reserved] = await db.insert(viewerUploads).select(row).returning({ id: viewerUploads.id });
  if (!reserved) throw new RequestError(413, "draft_storage_full", "This draft has no remaining viewer-file storage.");
}

async function resolveTicket(state: DraftState, name: string, identity: string, fileId: unknown) {
  if (typeof fileId !== "string" || fileId.length > 1024) invalid("Invalid file id.");
  const [payload, ticket, extra] = fileId.split("~");
  if (!ticket || extra !== undefined || !await verifyUploadTicket(state, name, identity, payload, ticket)) invalid("Invalid file id.");
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(
    atob(payload.replaceAll("-", "+").replaceAll("_", "/")), char => char.charCodeAt(0)))) as {
    nonce: string; type: string; size: number;
  };
}

export async function uploadRecordFile(
  request: Request, state: DraftState, name: string, collection: Collection, identity: string,
) {
  const length = request.headers.get("X-AgentDraft-File-Size") ?? request.headers.get("Content-Length");
  const { type, size } = await limits(collection, request.headers.get("Content-Type"), Number(length));
  const draftId = state.draft.id;
  const nonce = randomSlug();
  const payload = base64url(new TextEncoder().encode(JSON.stringify({ nonce, type, size })));
  const ticket = await uploadTicket(state, name, identity, payload);
  if (!ticket) invalid("Viewer uploads are unavailable.");
  await Promise.all([sweepViewerUploads(draftId), sweepAbandonedDeploys(draftId)]);
  await reserveUpload(state, nonce, type, size);

  const bucket = storage.from(buckets.viewerFiles);
  let path: string | null = null;
  try {
    const body = await readFileBody(request, size);
    const sha = await crypto.subtle.digest("SHA-256", body);
    const hash = Array.from(new Uint8Array(sha), byte => byte.toString(16).padStart(2, "0")).join("");
    path = "records/" + draftId + "/" + nonce + "/" + hash;
    const [planned] = await db.update(viewerUploads).set({ objectPath: path })
      .where(and(eq(viewerUploads.id, nonce), eq(viewerUploads.status, "uploading"))).returning({ id: viewerUploads.id });
    if (!planned) throw new RequestError(409, "upload_removed", "This upload was removed. Reopen the draft and try again.");
    await bucket.put(path, body, { contentType: type, contentDisposition: "attachment", cacheControl: "private, no-store" });
    const [saved] = await db.update(viewerUploads).set({ status: "pending" })
      .where(and(eq(viewerUploads.id, nonce), eq(viewerUploads.status, "uploading"))).returning({ id: viewerUploads.id });
    if (!saved) throw new RequestError(409, "upload_removed", "This upload was removed. Reopen the draft and try again.");
    return { file_id: payload + "~" + ticket };
  } catch (error) {
    try {
      if (path) await bucket.delete(path);
      await db.delete(viewerUploads).where(eq(viewerUploads.id, nonce));
    } catch (cleanupError) {
      console.error(cleanupError);
    }
    throw error;
  }
}

export async function attachRecordUpload(
  state: DraftState, name: string, collection: Collection, identity: string, fileId: unknown,
) {
  if (fileId === undefined || fileId === null) return null;
  const decoded = await resolveTicket(state, name, identity, fileId);
  await limits(collection, decoded.type, decoded.size);
  const [entry] = await db.select().from(viewerUploads).where(and(eq(viewerUploads.id, decoded.nonce),
    eq(viewerUploads.draftId, state.draft.id), eq(viewerUploads.status, "pending")));
  if (!entry?.objectPath || entry.mimeType !== decoded.type || entry.byteSize !== decoded.size) {
    invalid("The uploaded file is unavailable.");
  }
  return { key: entry.objectPath, id: entry.id };
}

export async function sweepViewerUploads(draftId: string, deletingDraft = false) {
  const usedByRecord = db.select({ id: records.id }).from(records).where(eq(records.fileBlob, viewerUploads.objectPath));
  const filter = and(eq(viewerUploads.draftId, draftId), deletingDraft ? undefined : or(
    and(ne(viewerUploads.status, "attached"), lte(viewerUploads.createdAt, Date.now() - pendingLifetime)),
    and(eq(viewerUploads.status, "attached"), notExists(usedByRecord)),
  ));
  const bucket = storage.from(buckets.viewerFiles);
  for (;;) {
    const rows = await db.select().from(viewerUploads).where(filter).limit(60);
    if (!rows.length) break;
    const paths = rows.flatMap(row => row.objectPath ? [row.objectPath] : []);
    if (paths.length) await bucket.delete(paths);
    await db.delete(viewerUploads).where(and(filter, inArray(viewerUploads.id, rows.map(row => row.id))));
    if (!deletingDraft) break;
  }
}
