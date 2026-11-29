import { settings } from "@defs";
import { eq } from "drizzle-orm";
import { db } from "edgespark";
import { Hono } from "hono";
import { invalid, jsonBody } from "../lib/http";
import { currentSettings, expiryFromDays } from "../lib/state";
import type { AppEnv } from "../middleware/managementAuth";

export const settingsRoutes = new Hono<AppEnv>();

function serialize(row: typeof settings.$inferSelect) {
  return {
    default_expiry_days: row.defaultExpiryDays, expired_action: row.expiredAction,
    archived_links_open: row.archivedLinksOpen, republish_unarchives: row.republishUnarchives,
    project_icon_mode: row.projectIconMode, max_upload_mb: row.maxUploadMb, max_records_per_draft: row.maxRecordsPerDraft,
  };
}

function bool(value: unknown, name: string) {
  if (typeof value !== "boolean") invalid(name + " must be a boolean.");
  return value;
}

function boundedInteger(value: unknown, name: string, minimum: number, max: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > max) {
    invalid(name + " must be an integer from " + minimum + " to " + max + ".");
  }
  return value;
}

settingsRoutes.get("/settings", async c => c.json(serialize(await currentSettings())));
settingsRoutes.patch("/settings", async c => {
  const body = await jsonBody(c);
  const changes: Partial<typeof settings.$inferInsert> = {};
  if (body.default_expiry_days !== undefined) {
    expiryFromDays(body.default_expiry_days);
    if (body.default_expiry_days === 0) invalid("default_expiry_days must be at least 1 or null.");
    changes.defaultExpiryDays = body.default_expiry_days as number | null;
  }
  if (body.expired_action !== undefined) {
    if (body.expired_action !== "keep" && body.expired_action !== "archive") invalid("Unsupported expired_action.");
    changes.expiredAction = body.expired_action;
  }
  if (body.archived_links_open !== undefined) changes.archivedLinksOpen = bool(body.archived_links_open, "archived_links_open");
  if (body.republish_unarchives !== undefined) changes.republishUnarchives = bool(body.republish_unarchives, "republish_unarchives");
  if (body.project_icon_mode !== undefined) {
    if (body.project_icon_mode !== "match" && body.project_icon_mode !== "random") invalid("Unsupported project_icon_mode.");
    changes.projectIconMode = body.project_icon_mode;
  }
  if (body.max_upload_mb !== undefined) {
    const maximum = boundedInteger(body.max_upload_mb, "max_upload_mb", 0, 10);
    if (![0, 1, 2, 10].includes(maximum)) invalid("max_upload_mb must be 0, 1, 2, or 10.");
    changes.maxUploadMb = maximum;
  }
  if (body.max_records_per_draft !== undefined) {
    changes.maxRecordsPerDraft = boundedInteger(body.max_records_per_draft, "max_records_per_draft", 1, 10000);
  }
  const existing = await currentSettings();
  if (!Object.keys(changes).length) return c.json(serialize(existing));
  const [row] = await db.update(settings).set(changes).where(eq(settings.id, 1)).returning();
  return c.json(serialize(row));
});
