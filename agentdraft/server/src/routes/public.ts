import { blobObjects, blobs, buckets, drafts, files, versions } from "@defs";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db, storage } from "edgespark";
import { Hono } from "hono";
import {
  canUnlockDraft, canUnlockProject, capabilityIdentity, draftCookie, draftCookieValid, effectiveScope, makeCapability,
  passwordMatches, projectScope, readViewerCookie, scopeCookie, scopeCookieValid, type Scope, viewerCookie,
} from "../lib/access";
import { localMediaResponse, localMediaToken, localMediaTokenValid } from "../lib/localMedia";
import { requestOrigin } from "../lib/http";
import { blockedFor, clearRateLimit, rateLimit, releaseRateLimit, visitorIp } from "../lib/rateLimit";
import { encodeManifestPath } from "../lib/covers";
import { versionCollections } from "../lib/collections";
import { directDownloadThreshold } from "../lib/deploy";
import { normalizeSitePath } from "../lib/pathNormalize";
import { currentSettings, draftUrl, expired, findDraft, findProject } from "../lib/state";
import { escapeHtml, gatePage, passwordToggleHash, systemPage } from "../lib/viewerPages";
import { prefixed } from "../lib/joinFields";

export const viewer = new Hono({ strict: false });

const cdns = "https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://cdn.tailwindcss.com https://fonts.googleapis.com";
const contentPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' " + cdns,
  "style-src 'self' 'unsafe-inline' " + cdns,
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
  "frame-src 'none'",
  "worker-src 'none'",
  "connect-src 'self'",
];

// Drafts are sandboxed without allow-same-origin, so the document has an opaque origin.
// WebKit does not match 'self' for such a document's requests, which blocks the viewer
// client's data calls, so every 'self' source also names the site's origin.
function agentContentPolicy(request?: Request) {
  const origin = request ? " " + requestOrigin(request) : "";
  return contentPolicy.map(directive =>
    directive.startsWith("frame-ancestors") ? directive : directive.replace("'self'", "'self'" + origin));
}

const systemPolicy = [
  "default-src 'none'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data:",
  "script-src '" + passwordToggleHash + "'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
];

export function viewerHeaders(agentContent = false, request?: Request) {
  return new Headers({
    "X-Robots-Tag": "noindex, nofollow, noai",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Content-Security-Policy": (agentContent ? [...agentContentPolicy(request),
      "sandbox allow-scripts allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals",
    ] : systemPolicy).join("; "),
  });
}

export function htmlResponse(body: string, status = 200) {
  const headers = viewerHeaders();
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(body, { status, headers });
}

export function viewerNotFound() {
  return htmlResponse(systemPage("Nothing here", "<p>This link has expired, was removed, or never existed. Ask whoever sent it for a new one.</p>"), 404);
}

export function publicRedirect(location: string, cookie?: string) {
  const headers = viewerHeaders();
  headers.set("Location", location);
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

export async function visibleDraft(slug: string) {
  const state = await findDraft(slug);
  if (!state?.draft.currentVersionId || expired(state.draft)) return null;
  const config = await currentSettings();
  if (state.draft.archivedAt !== null && !config.archivedLinksOpen) return null;
  return state;
}

function noToken(url: URL) {
  url.searchParams.delete("k");
  return url.pathname + url.search;
}

const scopeRateKey = (scope: Scope) => "unlock-scope:" + scope.id + ":" + scope.sessionEpoch;
const scopeRateMax = 100;

export async function locked(title: string, prefix: string, destination: string, scope: Scope) {
  const retry = await blockedFor(scopeRateKey(scope), scopeRateMax);
  const response = htmlResponse(gatePage(title, prefix + "/_unlock", retry ? "rate" : undefined, destination, retry), retry ? 429 : 401);
  if (retry) response.headers.set("Retry-After", String(retry));
  return response;
}

async function verifyForm(
  request: Request, scope: Scope, title: string, prefix: string, makeCookie: () => Promise<string | null>,
) {
  if (request.headers.get("Origin") !== requestOrigin(request) &&
    request.headers.get("Sec-Fetch-Site") !== "same-origin") return htmlResponse(gatePage(title, prefix + "/_unlock"), 403);
  if (Number(request.headers.get("Content-Length")) > 8192) return htmlResponse(gatePage(title, prefix + "/_unlock"), 413);
  const form = await request.formData().catch(() => null);
  const password = form?.get("password");
  const candidate = form?.get("next");
  const next = typeof candidate === "string" && candidate.startsWith(prefix + "/") && !candidate.includes("\\")
    ? candidate : prefix + "/";
  if (typeof password !== "string" || new TextEncoder().encode(password).length > 1024) return await locked(title, prefix, next, scope);
  const rateKey = "unlock:" + scope.id + ":" + scope.sessionEpoch + ":" + visitorIp(request);
  const limiter = await rateLimit(rateKey, 900, 5);
  const scopeLimitKey = scopeRateKey(scope);
  const scoped = limiter.allowed ? await rateLimit(scopeLimitKey, 3600, scopeRateMax) : null;
  const blocked = !limiter.allowed ? limiter : !scoped?.allowed ? scoped : null;
  if (blocked) {
    const response = htmlResponse(gatePage(title, prefix + "/_unlock", "rate", next, blocked.retryAfter), 429);
    response.headers.set("Retry-After", String(blocked.retryAfter));
    return response;
  }
  if (!scope.passwordHash || !await passwordMatches(password, scope.passwordHash)) {
    return htmlResponse(gatePage(title, prefix + "/_unlock", "wrong", next, limiter.remaining), 401);
  }
  await Promise.all([clearRateLimit(rateKey), releaseRateLimit(scopeLimitKey, scoped!.resetAt)]);
  const cookie = await makeCookie();
  return cookie ? publicRedirect(next, cookie) : viewerNotFound();
}

viewer.post("/d/:slug/_unlock", async c => {
  const slug = c.req.param("slug");
  const state = await visibleDraft(slug);
  if (!state) return viewerNotFound();
  const scope = effectiveScope(state);
  if (!scope) return viewerNotFound();
  return await verifyForm(c.req.raw, scope, state.draft.title, "/api/public/d/" + slug, () => scopeCookie(scope));
});

viewer.post("/p/:slug/_unlock", async c => {
  const slug = c.req.param("slug");
  const project = await findProject(slug);
  if (!project || project.access !== "password") return viewerNotFound();
  const scope = projectScope(project);
  return await verifyForm(c.req.raw, scope, project.title, "/api/public/p/" + slug, () => scopeCookie(scope));
});

viewer.get("/d/:slug/*", async c => {
  const slug = c.req.param("slug");
  const state = await visibleDraft(slug);
  if (!state?.draft.currentVersionId) return viewerNotFound();
  const url = new URL(c.req.url);
  const prefix = "/api/public/d/" + slug;
  if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) return viewerNotFound();
  let rawPath = url.pathname.slice(prefix.length);
  if (!rawPath) return publicRedirect(prefix + "/" + url.search);
  const scope = effectiveScope(state);
  const capability = rawPath.match(/^\/~c\/([^/]+)(\/.*)$/);
  const destination = c.req.header("Sec-Fetch-Dest");
  const documentNavigation = ["document", "iframe", "frame"].includes(destination ?? "");
  let presented: Awaited<ReturnType<typeof capabilityIdentity>> = null;
  if (rawPath.startsWith("/~c")) {
    if (!capability) return viewerNotFound();
    presented = await capabilityIdentity(state, capability[1]);
    if (!presented) return viewerNotFound();
    rawPath = capability[2];
    if (scope && documentNavigation && !await draftCookieValid(c.req.raw, state, scope)) {
      return await locked(state.draft.title, prefix, prefix + rawPath, scope);
    }
  } else if (scope) {
    const token = url.searchParams.get("k");
    if (token && await canUnlockDraft(token, state)) {
      const cookie = await draftCookie(state);
      return cookie ? publicRedirect(noToken(url), cookie) : viewerNotFound();
    }
    if (!await draftCookieValid(c.req.raw, state, scope)) {
      return await locked(state.draft.title, prefix, noToken(url), scope);
    }
  }
  const htmlPath = rawPath.endsWith("/") || /\.html?$/i.test(rawPath);
  const browserDocument = htmlPath && documentNavigation;
  const newDocument = htmlPath && !presented && !destination;
  const dataEnabled = (browserDocument || newDocument) && (await versionCollections(state.draft.currentVersionId)).size > 0;
  const storedViewer = dataEnabled ? await readViewerCookie(c.req.raw) : null;
  const identity = dataEnabled ? storedViewer ?? crypto.randomUUID() : null;
  if ((scope && !presented) || (dataEnabled && presented?.viewerId !== identity)) {
    const cookie = identity && !storedViewer ? await viewerCookie(identity) : null;
    url.searchParams.delete("k");
    const credential = await makeCapability(state, identity);
    return credential ? publicRedirect(prefix + "/~c/" + credential + rawPath + url.search, cookie ?? undefined) : viewerNotFound();
  }
  let path: string;
  try {
    path = normalizeSitePath(rawPath);
  } catch {
    return viewerNotFound();
  }
  if (/^\/(?:_data|_unlock|~c)(?:\/|$)/.test(path)) return viewerNotFound();
  const [entry] = await db.select({ file: prefixed(files, "f"), blob: prefixed(blobs, "b"), stored: blobObjects }).from(files)
    .innerJoin(blobs, eq(blobs.id, files.blobId))
    .leftJoin(blobObjects, eq(blobObjects.id, blobs.objectId))
    .where(and(eq(files.versionId, state.draft.currentVersionId), eq(files.path, path)));
  if (!entry) return viewerNotFound();
  const { file, blob, stored: shared } = entry;
  if (scope && presented && file.contentType.startsWith("text/html") &&
    !await draftCookieValid(c.req.raw, state, scope)) {
    return await locked(state.draft.title, prefix, prefix + rawPath, scope);
  }
  const r2Key = shared?.r2Key ?? blob.r2Key;
  const corsOrigin = scope ? "null" : "*";

  const bucket = storage.from(buckets.draftAssets);
  if (/^(video|audio)\//.test(file.contentType) || file.size > directDownloadThreshold) {
    // The local storage emulator ignores Range. Keep browser seeking testable in dev.
    const localToken = file.size <= directDownloadThreshold ? await localMediaToken(file.blobId) : null;
    const rangeToken = url.searchParams.get("__range");
    if (localToken && rangeToken && await localMediaTokenValid(file.blobId, rangeToken)) {
      const object = await bucket.get(r2Key);
      return object ? localMediaResponse(object.body, file.contentType, viewerHeaders(), c.req.header("Range") ?? null, corsOrigin) : viewerNotFound();
    }
    if (localToken) {
      url.searchParams.set("__range", localToken);
      return publicRedirect(url.pathname + url.search);
    }
    const { downloadUrl } = await bucket.createPresignedGetUrl(r2Key, 3600);
    return publicRedirect(downloadUrl);
  }

  const stored = await bucket.get(r2Key);
  if (!stored) return viewerNotFound();
  const headers = viewerHeaders(true, c.req.raw);
  headers.set("Content-Type", file.contentType);
  headers.set("Access-Control-Allow-Origin", corsOrigin);
  if (/^(image\/svg\+xml|application\/pdf|(?:application|text)\/xml|application\/octet-stream)/.test(file.contentType)) {
    headers.set("Content-Disposition", "attachment");
  }
  return new Response(stored.body, { headers });
});

viewer.get("/p/:slug", async c => {
  const slug = c.req.param("slug");
  const project = await findProject(slug);
  if (!project) return viewerNotFound();
  if (project.access === "password") {
    const url = new URL(c.req.url);
    const prefix = "/api/public/p/" + slug;
    const scope = projectScope(project);
    const token = url.searchParams.get("k");
    if (token && await canUnlockProject(token, scope)) {
      const cookie = await scopeCookie(scope);
      return cookie ? publicRedirect(noToken(url), cookie) : viewerNotFound();
    }
    if (!await scopeCookieValid(c.req.raw, scope)) return await locked(project.title, prefix, noToken(url), scope);
  }
  const rows = await db.select({ draft: drafts, cover: versions.coverPath, fileCount: versions.fileCount }).from(drafts)
    .innerJoin(versions, eq(versions.id, drafts.currentVersionId)).where(and(eq(drafts.projectId, project.id),
      isNull(drafts.deletedAt), isNull(drafts.archivedAt))).orderBy(desc(drafts.updatedAt));
  const active = rows.filter(({ draft }) => !expired(draft));
  const entries = active.map(({ draft, cover, fileCount }) => {
    const url = draftUrl("", draft.slug);
    const date = new Date(draft.updatedAt).toISOString().slice(0, 10);
    const tile = cover && draft.access !== "password"
      ? `<img class="thumb" src="${escapeHtml(url + encodeManifestPath(cover).slice(1))}" alt="">`
      : `<span aria-hidden="true" class="thumb" style="background:${escapeHtml(project.tint)};display:grid;place-items:center">${escapeHtml(draft.title.slice(0, 1))}</span>`;
    return `<li><a href="${escapeHtml(url)}">${tile}<span>${escapeHtml(draft.title)}<small>${fileCount} ${fileCount === 1 ? "file" : "files"} · ${date}</small></span></a></li>`;
  });
  const description = "<p>" + active.length + (active.length === 1 ? " draft" : " drafts") + "</p>";
  return htmlResponse(systemPage(project.title, description + (entries.length ? "<ul>" + entries.join("") + "</ul>" : ""), "project"));
});


