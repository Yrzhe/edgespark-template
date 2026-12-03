import { appSecret } from "./config";

import { invalid } from "./http";
import type { DraftState } from "./state";

const encoder = new TextEncoder();
// PBKDF2-SHA256 cost. Production Workers reject PBKDF2 above 100,000 iterations, so this is the ceiling;
// the count is stored in each hash so a later increase leaves existing hashes valid.
const rounds = 100_000;
const scheme = "pbkdf2-sha256";

export function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), char => char.charCodeAt(0));
}

export function constantTime(left: string, right: string) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

async function passwordDigest(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const digest = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256);
  return base64url(new Uint8Array(digest));
}

async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return [scheme, rounds, base64url(salt), await passwordDigest(password, salt, rounds)].join("$");
}

export async function passwordMatches(password: string, stored: string) {
  const [name, count, salt, digest, extra] = stored.split("$");
  const iterations = Number(count);
  if (name !== scheme || extra !== undefined || !salt || !digest || !Number.isInteger(iterations) ||
    iterations < 1 || iterations > rounds) return false;
  return constantTime(await passwordDigest(password, decode(salt), iterations), digest);
}

export type Access = "inherit" | "link" | "password";

export async function accessChange<T extends Access>(
  body: Record<string, unknown>,
  allowed: readonly T[],
  existing: { access: T; passwordHash: string | null },
) {
  const requested = body.access ?? (body.password === undefined ? existing.access : "password");
  const access = allowed.find(value => value === requested);
  if (!access) invalid("Unsupported access mode.");
  if (body.rotate_link !== undefined && typeof body.rotate_link !== "boolean") invalid("rotate_link must be a boolean.");
  const password = body.password;
  let passwordHash = access === "password" ? existing.passwordHash : null;
  if (password !== undefined) {
    if (access !== "password" || typeof password !== "string" || Array.from(password).length < 8 || encoder.encode(password).length > 1024) {
      invalid("A password of at least 8 characters and at most 1024 bytes is required.");
    }
    passwordHash = await hashPassword(password);
  }
  if (access === "password" && !passwordHash) invalid("Set a password for password access.");
  return { access, passwordHash, rotated: !!body.rotate_link || access !== existing.access || password !== undefined };
}

export function effectiveScope(state: DraftState) {
  if (state.draft.access === "password") return { ...state.draft, scope: "draft" as const };
  if (state.draft.access === "inherit" && state.project.access === "password") {
    return { ...state.project, scope: "project" as const };
  }
  return null;
}

export type Scope = {
  id: string;
  slug: string;
  sessionEpoch: number;
  scope: "draft" | "project";
  passwordHash: string | null;
};

const month = 30 * 24 * 60 * 60;
const capabilityTtl = 2 * 60 * 60;

function scopeKey(scope: Scope) {
  return [scope.scope, scope.id, scope.sessionEpoch];
}

function draftKey(state: DraftState) {
  const scope = effectiveScope(state);
  return ["draft", state.draft.id, state.draft.sessionEpoch, ...(scope ? scopeKey(scope) : ["link"])];
}

async function sign(secret: string | null, payload: unknown[]) {
  if (!secret) return null;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(JSON.stringify(payload)));
  return base64url(new Uint8Array(signature));
}

function matches(actual: string | undefined | null, expected: string | null) {
  return !!actual && !!expected && constantTime(actual, expected);
}

function cookieName(scope: Scope) {
  return (scope.scope === "project" ? "ap_" : "ad_") + scope.id;
}

export function readCookie(request: Request, name: string) {
  return request.headers.get("Cookie")?.split(/;\s*/).find(value => value.startsWith(name + "="))?.slice(name.length + 1);
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function cookieValue(name: string, value: string, maxAge: number, path = "/api/public/") {
  return name + "=" + value + "; HttpOnly; Secure; SameSite=Lax; Path=" + path + "; Max-Age=" + maxAge;
}

function draftCookiePath(slug: string) {
  return "/api/public/d/" + slug + "/";
}

async function timeToken(purpose: string, values: unknown[], ttl: number) {
  const exp = nowSeconds() + ttl;
  const signature = await sign(appSecret("DRAFTS_COOKIE_SECRET"), [purpose, ...values, exp]);
  return signature ? exp + "." + signature : null;
}

async function validTimeToken(purpose: string, values: unknown[], value: string | undefined | null) {
  if (!value || !/^\d{1,12}\.[A-Za-z0-9_-]{43}$/.test(value)) return false;
  const [time, signature] = value.split(".");
  const exp = Number(time);
  return exp > nowSeconds() && matches(signature, await sign(appSecret("DRAFTS_COOKIE_SECRET"), [purpose, ...values, exp]));
}

export async function scopeCookie(scope: Scope) {
  const token = await timeToken("scope-cookie", scopeKey(scope), month);
  return token && cookieValue(cookieName(scope), token, month, scope.scope === "draft" ? draftCookiePath(scope.slug) : undefined);
}

export async function scopeCookieValid(request: Request, scope: Scope) {
  return await validTimeToken("scope-cookie", scopeKey(scope), readCookie(request, cookieName(scope)));
}

export async function draftCookie(state: DraftState) {
  const token = await timeToken("draft-cookie", draftKey(state), month);
  return token && cookieValue("ad_" + state.draft.id, token, month, draftCookiePath(state.draft.slug));
}

export async function draftCookieValid(request: Request, state: DraftState, scope: Scope) {
  return await scopeCookieValid(request, scope) ||
    await validTimeToken("draft-cookie", draftKey(state), readCookie(request, "ad_" + state.draft.id));
}

export function projectToken(scope: Scope) {
  return sign(appSecret("DRAFTS_LINK_SECRET"), ["project-unlock", ...scopeKey(scope)]);
}

export function draftToken(state: DraftState) {
  return sign(appSecret("DRAFTS_LINK_SECRET"), ["draft-unlock", ...draftKey(state)]);
}

export async function canUnlockProject(token: string, scope: Scope) {
  return matches(token, await projectToken(scope));
}

export async function canUnlockDraft(token: string, state: DraftState) {
  return matches(token, await draftToken(state));
}

const viewerCookieName = "viewer_id";

export async function readViewerCookie(request: Request) {
  const raw = readCookie(request, viewerCookieName);
  const match = raw?.match(/^([a-zA-Z0-9-]{36})~(.+)$/);
  return match && await validTimeToken("viewer-id", [match[1]], match[2]) ? match[1] : null;
}

export async function viewerCookie(id: string) {
  const token = await timeToken("viewer-id", [id], month);
  return token ? cookieValue(viewerCookieName, id + "~" + token, month) : null;
}

export async function makeCapability(state: DraftState, viewerId: string | null = null) {
  const token = await timeToken("draft-capability", [...draftKey(state), viewerId], capabilityTtl);
  return token && (viewerId ? viewerId + "~" : "") + token;
}

export async function capabilityIdentity(state: DraftState, capability: string) {
  const [identity, signed, extra] = capability.split("~");
  if (extra !== undefined) return null;
  const viewerId = signed ? identity : null;
  if (viewerId && !/^[a-zA-Z0-9-]{36}$/.test(viewerId)) return null;
  if (!await validTimeToken("draft-capability", [...draftKey(state), viewerId], signed ?? identity)) return null;
  return { viewerId };
}

export async function checkCapability(state: DraftState, capability: string) {
  return !!await capabilityIdentity(state, capability);
}

export async function uploadTicket(state: DraftState, collection: string, viewer: string, payload: string) {
  return await timeToken("viewer-upload", [...draftKey(state), collection, viewer, payload], 600);
}

export async function verifyUploadTicket(state: DraftState, collection: string, viewer: string, payload: string, token: string) {
  return await validTimeToken("viewer-upload", [...draftKey(state), collection, viewer, payload], token);
}

export function projectScope(project: DraftState["project"]): Scope {
  return { ...project, scope: "project" };
}

export async function projectUnlockUrl(project: DraftState["project"], url: string) {
  if (project.access !== "password") return undefined;
  const token = await projectToken(projectScope(project));
  return token ? url + "?k=" + token : undefined;
}

export async function draftUnlockUrl(state: DraftState, url: string) {
  if (!effectiveScope(state)) return undefined;
  const token = await draftToken(state);
  return token ? url + "?k=" + token : undefined;
}

export async function attachmentToken(path: string) {
  const token = await timeToken("viewer-file-read", [path], 900);
  return token && base64url(encoder.encode(path)) + "~" + token;
}

export async function attachmentPath(value: string) {
  const [encoded, token, extra] = value.split("~");
  if (!token || extra !== undefined || value.length > 512 || !/^[a-zA-Z0-9_-]+$/.test(encoded)) return null;
  const path = new TextDecoder().decode(decode(encoded));
  if (!/^records\/[a-zA-Z0-9]{24}\/[a-zA-Z0-9]{24}\/[a-f0-9]{64}$/.test(path)) return null;
  return await validTimeToken("viewer-file-read", [path], token) ? path : null;
}
