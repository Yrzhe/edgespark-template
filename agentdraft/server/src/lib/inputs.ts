import { files } from "@defs";
import { and, eq } from "drizzle-orm";
import { db } from "edgespark";
import type { Context } from "hono";
import { boundedText, invalid, RequestError } from "./http";
import { normalizeSitePath } from "./pathNormalize";

const encoder = new TextEncoder();
export const recordLimit = 16 * 1024;

export async function dataBody(c: Context) {
  if (c.req.header("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    invalid("Content-Type must be application/json.");
  }
  const text = await boundedText(c.req.raw, 32 * 1024);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    invalid("A JSON object is required.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("A JSON object is required.");
  return value as Record<string, unknown>;
}

export function recordInput(body: Record<string, unknown>) {
  if (!Object.hasOwn(body, "data")) invalid("data is required.");
  const data = JSON.stringify(body.data);
  if (encoder.encode(data).length > recordLimit) throw new RequestError(413, "record_too_large", "Record data exceeds 16 KiB.");
  let page: string | null = null;
  if (body.page !== undefined && body.page !== null) {
    if (typeof body.page !== "string" || !body.page.startsWith("/") || body.page.startsWith("//")) invalid("page must be a draft path.");
    try {
      page = normalizeSitePath(body.page);
    } catch {
      invalid("Invalid page path.");
    }
  }
  return { data, page };
}

export async function validateViewerPage(page: string | null, versionId: string) {
  if (page === null) return;
  const [present] = await db.select({ path: files.path }).from(files)
    .where(and(eq(files.versionId, versionId), eq(files.path, page)));
  if (!present) invalid("page must name a file in the current draft version.");
}
