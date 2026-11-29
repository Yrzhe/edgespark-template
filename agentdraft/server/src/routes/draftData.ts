import { buckets, records } from "@defs";
import { and, eq } from "drizzle-orm";
import { storage } from "edgespark";
import { Hono, type Context } from "hono";
import { attachmentPath, capabilityIdentity, draftCookieValid, effectiveScope, readViewerCookie } from "../lib/access";
import { versionCollections, viewerFileTypes } from "../lib/collections";
import { sweepAbandonedDeploys } from "../lib/deploy";
import { invalid, missing, requestOrigin, retryId, RequestError } from "../lib/http";
import { dataBody, recordInput, validateViewerPage } from "../lib/inputs";
import { rateLimit, visitorIp } from "../lib/rateLimit";
import { attachRecordUpload, sweepViewerUploads, uploadRecordFile } from "../lib/recordFiles";
import {
  createRecord, deleteRecords, hasCollection, listRecords, recordSummary, recordView,
} from "../lib/recordStore";
import { requireDraft } from "../lib/state";
import type { AppEnv } from "../middleware/managementAuth";
import { locked, viewerHeaders, viewerNotFound, visibleDraft } from "./public";
import { agentdraftClient } from "../lib/viewerClient";

export const viewerDataRoutes = new Hono({ strict: false });
export const manageDataRoutes = new Hono<AppEnv>();
const publicRoot = "/d/:slug";
const manageRoot = "/drafts/:slug/data";
const manageCollection = `${manageRoot}/:collection` as const;
const manageExport = `${manageCollection}/export` as const;
const manageRecord = `${manageCollection}/:id` as const;

function denied(code: string, message: string): never {
  throw new RequestError(403, code, message);
}

async function viewerContext(c: Context, writing: boolean) {
  const { slug, collection: name, cap } = c.req.param();
  const state = await visibleDraft(slug);
  if (!state) return viewerNotFound();
  const scope = effectiveScope(state);
  const origin = c.req.header("Origin");
  const method = c.req.method;
  const expected = requestOrigin(c.req.raw);
  const identity = cap ? await capabilityIdentity(state, cap) : null;
  if (cap && !identity) return viewerNotFound();
  const nullableOrigin = origin === "null" && identity !== null;
  if (nullableOrigin) c.header("Access-Control-Allow-Origin", "null");
  if (scope && !identity && !await draftCookieValid(c.req.raw, state, scope)) {
    const prefix = "/api/public/d/" + slug;
    return await locked(state.draft.title, prefix, prefix + "/", scope);
  }
  const collection = (await versionCollections(state.draft.currentVersionId)).get(name);
  if (!collection) return viewerNotFound();

  if (origin && !nullableOrigin && origin !== expected) denied("origin_denied", "This origin may not access the collection.");
  if (writing && !nullableOrigin && origin !== expected) denied("origin_denied", "This origin may not write to the collection.");
  if (writing && !collection.viewers.includes("add")) denied("viewer_add_disabled", "Viewer submissions are disabled.");
  if (writing && !state.draft.collecting) denied("collection_paused", "This draft has stopped collecting records.");
  if (!writing && method !== "OPTIONS" && !collection.viewers.includes("read")) denied("viewer_read_disabled", "Viewer reads are disabled.");

  const viewer = identity?.viewerId ?? (!nullableOrigin ? await readViewerCookie(c.req.raw) : null);
  if (writing && !viewer) denied("viewer_required", "Open the draft before submitting a record.");
  if (writing && origin === expected && !cap) {
    const referer = c.req.header("Referer");
    if (!referer || !referer.startsWith(expected + "/api/public/d/" + slug + "/")) {
      denied("draft_scope_required", "Open this draft before submitting a record.");
    }
  }
  return { state, name, collection, viewer, origin: expected };
}

async function viewerLimit(c: Context, draftId: string, action: "write" | "upload" | "read") {
  const limit = await rateLimit("viewer:" + action + ":" + draftId + ":" + visitorIp(c.req.raw), 60, action === "read" ? 120 : 30);
  if (limit.allowed) return;
  c.header("Retry-After", String(limit.retryAfter));
  throw new RequestError(429, "rate_limited", "Too many requests. Try again in a minute.");
}

for (const prefix of [publicRoot, publicRoot + "/~c/:cap"]) {
  const collectionPath = prefix + "/_data/:collection";
  viewerDataRoutes.use(prefix + "/_data/*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    c.header("X-Robots-Tag", "noindex, nofollow, noai");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Vary", "Origin");
    await next();
  });
  viewerDataRoutes.get(collectionPath, async c => {
    const context = await viewerContext(c, false);
    if (context instanceof Response) return context;
    await viewerLimit(c, context.state.draft.id, "read");
    await Promise.all([sweepViewerUploads(context.state.draft.id), sweepAbandonedDeploys(context.state.draft.id)]);
    const { rows, next_offset } = await listRecords(context.state.draft.id, context.name, c.req.query(), 100);
    const records = await Promise.all(rows.map(row => recordView(row, context.origin, "viewer", context.viewer ?? undefined)));
    return c.json({ records, next_offset });
  });
  viewerDataRoutes.post(collectionPath, async c => {
    const context = await viewerContext(c, true);
    if (context instanceof Response) return context;
    const body = await dataBody(c);
    const input = recordInput(body);
    const { state, name, collection, viewer, origin } = context;
    await viewerLimit(c, state.draft.id, "write");
    await validateViewerPage(input.page, state.draft.currentVersionId!);
    const uploaded = await attachRecordUpload(state, name, collection, viewer!, body.file_id);
    const row = await createRecord(state, name, input, {
      authorKind: "viewer", authorName: null, viewerId: viewer,
    }, uploaded, collection.one_per_viewer);
    return c.json(await recordView(row, origin, "viewer", viewer!), 201);
  });
  viewerDataRoutes.post(collectionPath + "/upload", async c => {
    const context = await viewerContext(c, true);
    if (context instanceof Response) return context;
    const { state, name, collection, viewer } = context;
    await viewerLimit(c, state.draft.id, "upload");
    return c.json(await uploadRecordFile(c.req.raw, state, name, collection, viewer!), 201);
  });
  for (const path of [collectionPath, collectionPath + "/upload"]) {
    viewerDataRoutes.options(path, async c => {
      const context = await viewerContext(c, true);
      if (context instanceof Response) return context;
      c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      c.header("Access-Control-Allow-Headers", "Content-Type, X-AgentDraft-File-Size");
      c.header("Access-Control-Max-Age", "300");
      return c.body(null, 204);
    });
  }

}

viewerDataRoutes.get("/viewer-file/:token", async c => {
  const path = await attachmentPath(c.req.param("token")).catch(() => null);
  if (!path) return viewerNotFound();
  const object = await storage.from(buckets.viewerFiles).get(path);
  const type = object?.metadata.contentType;
  if (!object || !type || !viewerFileTypes.has(type)) return viewerNotFound();
  const headers = viewerHeaders();
  headers.set("Content-Type", type);
  headers.set("Content-Length", String(object.body.byteLength));
  if (!/^(image|video|audio)\//.test(type)) headers.set("Content-Disposition", "attachment");
  return new Response(object.body, { headers });
});

viewerDataRoutes.get("/agentdraft.js", () => {
  const headers = viewerHeaders();
  headers.set("Content-Type", "text/javascript; charset=utf-8");
  headers.set("Access-Control-Allow-Origin", "*");
  return new Response(agentdraftClient, { headers });
});

manageDataRoutes.get(manageRoot, async c => c.json(await recordSummary(await requireDraft(c.req.param("slug")), c.req.query("since"), c.get("principal").kind === "owner")));

async function existingCollection(slug: string, name: string) {
  const state = await requireDraft(slug);
  if (!await hasCollection(state, name)) missing();
  return state;
}

manageDataRoutes.get(manageCollection, async c => {
  const name = c.req.param("collection");
  const state = await existingCollection(c.req.param("slug"), name);
  await Promise.all([sweepViewerUploads(state.draft.id), sweepAbandonedDeploys(state.draft.id)]);
  const { rows, next_offset } = await listRecords(state.draft.id, name, c.req.query());
  const principal = c.get("principal");
  const result = await Promise.all(rows.map(row => recordView(row, requestOrigin(c.req.raw), principal.kind)));
  return c.json({ records: result, next_offset });
});

manageDataRoutes.post(manageCollection, async c => {
  const name = c.req.param("collection");
  const state = await existingCollection(c.req.param("slug"), name);
  if (!state.draft.currentVersionId) missing();
  const principal = c.get("principal");
  const body = await dataBody(c);
  const row = await createRecord(state, name, recordInput(body),
    { authorKind: principal.kind, authorName: principal.name, viewerId: null }, null, false, await retryId(c, body, "record"));
  return c.json(await recordView(row, requestOrigin(c.req.raw), principal.kind), 201);
});

function csvCell(value: unknown) {
  let text = value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

const columns = ["id", "collection", "version_id", "page", "data", "author_kind", "author_name", "created_at", "file_url"] as const;
function recordExport(state: Awaited<ReturnType<typeof requireDraft>>, name: string, origin: string, kind: "owner" | "agent", csv: boolean) {
  const encoder = new TextEncoder();
  let offset = 0;
  let first = true;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (first) controller.enqueue(encoder.encode(csv ? columns.join(",") + "\r\n" : '{"records":['));
      const { rows, next_offset } = await listRecords(state.draft.id, name, { offset: String(offset), limit: "250" });
      const values = await Promise.all(rows.map(row => recordView(row, origin, kind)));
      if (csv) {
        for (const value of values) controller.enqueue(encoder.encode(columns.map(key => csvCell(value[key])).join(",") + "\r\n"));
      } else {
        for (const value of values) {
          controller.enqueue(encoder.encode((first ? "" : ",") + JSON.stringify(value)));
          first = false;
        }
      }
      if (next_offset === null) {
        if (!csv) controller.enqueue(encoder.encode("]}"));
        controller.close();
      } else {
        first = false;
        offset = next_offset;
      }
    },
  });
}

manageDataRoutes.get(manageExport, async c => {
  const name = c.req.param("collection");
  const state = await existingCollection(c.req.param("slug"), name);
  const format = c.req.query("format") ?? "json";
  if (!["json", "csv"].includes(format)) invalid("format must be json or csv.");
  const csv = format === "csv";
  return new Response(recordExport(state, name, requestOrigin(c.req.raw), c.get("principal").kind, csv), {
    headers: {
      "Content-Type": csv ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="' + name + "." + format + '"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

manageDataRoutes.delete(manageRecord, async c => {
  const state = await requireDraft(c.req.param("slug"));
  const removed = await deleteRecords(and(eq(records.draftId, state.draft.id), eq(records.collection, c.req.param("collection")),
    eq(records.id, c.req.param("id")))!);
  if (!removed) missing();
  return c.json({ deleted: true });
});

manageDataRoutes.delete(manageCollection, async c => {
  const name = c.req.param("collection");
  const state = await existingCollection(c.req.param("slug"), name);
  const deleted = await deleteRecords(and(eq(records.draftId, state.draft.id), eq(records.collection, name))!);
  return c.json({ deleted });
});
