import { blobObjects, blobs, buckets, files } from "@defs";
import { and, eq } from "drizzle-orm";
import { db, storage } from "edgespark";
import { invalid } from "./http";
import { aliased } from "./joinFields";

export type Collection = {
  viewers: Array<"add" | "read">;
  one_per_viewer: boolean;
  files?: { types: string[]; max_mb: number };
};

const manifestLimit = 64 * 1024;
const collectionName = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export const viewerFileTypes = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif",
  "application/pdf", "text/plain", "text/csv",
  "video/mp4", "video/webm", "video/quicktime",
  "audio/mpeg", "audio/mp4", "audio/webm", "audio/wav",
]);

function object(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

export function parseCollections(bytes: ArrayBuffer) {
  if (bytes.byteLength > manifestLimit) invalid("agentdraft.json exceeds 64 KiB.");
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    invalid("agentdraft.json must be valid JSON.");
  }
  if (!object(json) || !object(json.collections)) invalid("agentdraft.json needs a collections object.");
  const declared: [string, Collection][] = [];
  for (const [name, config] of Object.entries(json.collections)) {
    if (!collectionName.test(name) || !object(config)) invalid("Invalid collection declaration.");
    const viewers = config.viewers ?? [];
    if (!Array.isArray(viewers) || viewers.some(action => action !== "read" && action !== "add")) {
      invalid("Collection viewers can contain only add or read.");
    }
    const once = config.one_per_viewer ?? false;
    if (typeof once !== "boolean") invalid("one_per_viewer must be a boolean.");
    const definition: Collection = { viewers: [...new Set(viewers)], one_per_viewer: once };
    if (config.files !== undefined) {
      const file = config.files;
      if (!object(file) || !Array.isArray(file.types) || file.types.length === 0 ||
        file.types.some(type => typeof type !== "string" || !viewerFileTypes.has(type)) ||
        typeof file.max_mb !== "number" || !Number.isFinite(file.max_mb) || file.max_mb <= 0 || file.max_mb > 32) {
        invalid("Collection files need approved MIME types and max_mb greater than zero.");
      }
      definition.files = { types: file.types, max_mb: file.max_mb };
    }
    declared.push([name, definition]);
  }
  return new Map(declared);
}

export async function versionCollections(versionId: string | null) {
  if (!versionId) return new Map<string, Collection>();
  const [row] = await db.select({ key: blobs.r2Key, shared: aliased(blobObjects.r2Key, "shared_r2_key"), size: files.size }).from(files)
    .innerJoin(blobs, eq(files.blobId, blobs.id)).leftJoin(blobObjects, eq(blobObjects.id, blobs.objectId)).where(and(eq(files.versionId, versionId), eq(files.path, "/agentdraft.json")));
  if (!row || row.size > manifestLimit) return new Map<string, Collection>();
  const stored = await storage.from(buckets.draftAssets).get(row.shared ?? row.key);
  if (!stored) return new Map<string, Collection>();
  return parseCollections(stored.body);
}
