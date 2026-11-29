import { drafts, projects, settings } from "@defs";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "edgespark";
import { missing, invalid } from "./http";
import { randomSlug } from "./random";
import { prefixed } from "./joinFields";

export async function inbox() {
  const [existing] = await db.select().from(projects).where(eq(projects.id, "inbox"));
  if (existing) return existing;
  const now = Date.now();
  await db.insert(projects).values({
    id: "inbox", slug: randomSlug(), title: "Inbox", icon: "inbox", createdAt: now, updatedAt: now,
  }).onConflictDoNothing({ target: projects.id });
  const [project] = await db.select().from(projects).where(eq(projects.id, "inbox"));
  return project;
}

export async function currentSettings() {
  const [saved] = await db.select().from(settings).where(eq(settings.id, 1));
  if (saved) return saved;
  await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  return row;
}

export async function findProject(slug: string) {
  const [row] = await db.select().from(projects).where(and(eq(projects.slug, slug), isNull(projects.deletedAt)));
  return row;
}

export async function findDraft(slug: string, includeDeleted = false) {
  const [row] = await db.select({ draft: prefixed(drafts, "d"), project: prefixed(projects, "p") }).from(drafts)
    .innerJoin(projects, eq(drafts.projectId, projects.id))
    .where(and(eq(drafts.slug, slug), includeDeleted ? undefined : isNull(drafts.deletedAt),
      includeDeleted ? undefined : isNull(projects.deletedAt)));
  return row;
}

export async function requireDraft(slug: string) {
  return await findDraft(slug) ?? missing();
}

export type DraftState = NonNullable<Awaited<ReturnType<typeof findDraft>>>;

export function expiryFromDays(value: unknown, now = Date.now()) {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 ||
    value > Math.floor((8_640_000_000_000_000 - now) / 86_400_000)) {
    invalid("expires_in_days must be a non-negative integer or null.");
  }
  return now + value * 86_400_000;
}

export function expired(draft: Pick<DraftState["draft"], "expiresAt">, now = Date.now()) {
  return draft.expiresAt !== null && draft.expiresAt <= now;
}

export function draftUrl(origin: string, slug: string) {
  return origin + "/api/public/d/" + slug + "/";
}

export function projectUrl(origin: string, slug: string) {
  return origin + "/api/public/p/" + slug + "/";
}

export function projectView(project: DraftState["project"], origin: string) {
  const { passwordHash: _password, sessionEpoch: _epoch, deletedAt: _deleted, ...safe } = project;
  return { ...safe, url: projectUrl(origin, safe.slug) };
}

export function draftView(state: DraftState, origin: string, settings: Awaited<ReturnType<typeof currentSettings>>, cover: string | null = null) {
  const { draft, project } = state;
  const { passwordHash: _password, sessionEpoch: _epoch, deletedAt: _deleted, ...safe } = draft;
  const isExpired = expired(draft);
  const isArchived = draft.archivedAt !== null || (isExpired && settings.expiredAction === "archive");
  return {
    ...safe, projectSlug: project.slug, projectTitle: project.title, url: draftUrl(origin, draft.slug),
    effectiveAccess: draft.access === "inherit" ? project.access : draft.access,
    status: isExpired ? "expired" : isArchived ? "archived" : draft.currentVersionId ? "active" : "publishing",
    archived: isArchived, expired: isExpired, cover,
  };
}
