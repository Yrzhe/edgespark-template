import type { Context } from "hono";
import { isLocalDevelopment } from "./config";
import { hashKey } from "./keys";
import type { AppEnv } from "../middleware/managementAuth";

export class RequestError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503, readonly code: string, message: string) {
    super(message);
  }
}

export function invalid(message: string): never {
  throw new RequestError(400, "invalid_request", message);
}

export function missing(): never {
  throw new RequestError(404, "not_found", "Not found.");
}

export async function boundedText(request: Request, max: number) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  let length = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return body + decoder.decode();
      length += part.value.byteLength;
      if (length > max) {
        await reader.cancel();
        throw new RequestError(413, "payload_too_large", "Request body is too large.");
      }
      body += decoder.decode(part.value, { stream: true });
    }
  } catch (error) {
    if (error instanceof RequestError) throw error;
    invalid("Malformed request body.");
  } finally {
    reader.releaseLock();
  }
}

export async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  const text = await boundedText(c.req.raw, 1024 * 1024);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    invalid("A JSON object is required.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("A JSON object is required.");
  return value as Record<string, unknown>;
}

export async function retryId(c: Context<AppEnv>, body: unknown, resource: string) {
  const key = c.req.header("Idempotency-Key");
  if (key === undefined) return undefined;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key)) invalid("Use a UUID for Idempotency-Key.");
  const principal = c.get("principal");
  const identity = principal.kind === "agent" ? principal.keyId : principal.name;
  const hash = await hashKey(JSON.stringify([principal.kind, identity, c.req.path, resource, key, body]));
  return hash.slice(0, 24);
}

export function titleValue(value: unknown, maximum = 160) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    invalid("Enter a title of 1 to " + maximum + " characters.");
  }
  return value.trim();
}

export function requestOrigin(request: Request) {
  const url = new URL(request.url);
  if (!isLocalDevelopment()) return url.origin;
  const forwardedHost = request.headers.get("X-Forwarded-Host");
  const forwardedProto = request.headers.get("X-Forwarded-Proto");
  if (forwardedHost && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(forwardedHost) && ["http", "https"].includes(forwardedProto ?? "")) {
    return forwardedProto + "://" + forwardedHost;
  }
  return url.origin;
}

export function dashboardFetch(c: Context) {
  if (c.req.header("Sec-Fetch-Site") !== "same-origin" || c.req.header("Sec-Fetch-Dest") !== "empty") return false;
  const referer = c.req.header("Referer");
  if (!referer) return false;
  try {
    const from = new URL(referer);
    return from.origin === requestOrigin(c.req.raw) && (from.pathname === "/app" || from.pathname.startsWith("/app/"));
  } catch {
    return false;
  }
}
