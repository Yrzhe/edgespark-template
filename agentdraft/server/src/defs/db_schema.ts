import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  icon: text("icon").notNull().default("folder"),
  tint: text("tint").notNull().default("#D3E6EE"),
  iconMode: text("icon_mode", { enum: ["match", "random", "manual"] }).notNull().default("match"),
  access: text("access", { enum: ["link", "password"] }).notNull().default("link"),
  passwordHash: text("password_hash"),
  sessionEpoch: integer("session_epoch").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  deletedAt: integer("deleted_at"),
});

export const drafts = sqliteTable("drafts", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  access: text("access", { enum: ["inherit", "link", "password"] }).notNull().default("inherit"),
  passwordHash: text("password_hash"),
  sessionEpoch: integer("session_epoch").notNull().default(0),
  currentVersionId: text("current_version_id"),
  expiresAt: integer("expires_at"),
  archivedAt: integer("archived_at"),
  collecting: integer("collecting", { mode: "boolean" }).notNull().default(true),
  publishedBy: text("published_by").notNull(),
  publishedByKeyId: text("published_by_key_id"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  deletedAt: integer("deleted_at"),
}, table => [index("drafts_project_state_idx").on(table.projectId, table.deletedAt, table.archivedAt)]);

export const versions = sqliteTable("versions", {
  id: text("id").primaryKey(),
  draftId: text("draft_id").notNull().references(() => drafts.id),
  parentVersionId: text("parent_version_id"),
  status: text("status", { enum: ["building", "ready"] }).notNull(),
  note: text("note"),
  publishedBy: text("published_by").notNull(),
  publishedByKeyId: text("published_by_key_id"),
  coverPath: text("cover_path"),
  fileCount: integer("file_count").notNull(),
  totalBytes: integer("total_bytes").notNull(),
  createdAt: integer("created_at").notNull(),
  committedAt: integer("committed_at"),
}, table => [index("versions_draft_status_idx").on(table.draftId, table.status, table.createdAt)]);

export const blobObjects = sqliteTable("blob_objects", {
  id: text("id").primaryKey(),
  r2Key: text("r2_key").notNull().unique(),
  size: integer("size").notNull(),
  refCount: integer("ref_count").notNull().default(0),
}, table => [index("blob_objects_ref_count_idx").on(table.refCount)]);

export const blobs = sqliteTable("blobs", {
  id: text("id").primaryKey(),
  versionId: text("version_id").notNull().references(() => versions.id, { onDelete: "cascade" }),
  hash: text("hash").notNull(),
  objectId: text("object_id"),
  r2Key: text("r2_key").notNull().unique(),
  refCount: integer("ref_count").notNull(),
}, table => [index("blobs_version_idx").on(table.versionId), index("blobs_object_idx").on(table.objectId)]);

export const files = sqliteTable("files", {
  versionId: text("version_id").notNull().references(() => versions.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
  blobId: text("blob_id").notNull().references(() => blobs.id, { onDelete: "cascade" }),
  hash: text("hash").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
}, table => [primaryKey({ columns: [table.versionId, table.path] })]);

export const apiKeys = sqliteTable("api_keys", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  prefix: text("prefix").notNull(),
  createdAt: integer("created_at").notNull(),
  lastUsedAt: integer("last_used_at"),
  revokedAt: integer("revoked_at"),
});

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  defaultExpiryDays: integer("default_expiry_days").default(30),
  expiredAction: text("expired_action", { enum: ["keep", "archive"] }).notNull().default("keep"),
  archivedLinksOpen: integer("archived_links_open", { mode: "boolean" }).notNull().default(true),
  republishUnarchives: integer("republish_unarchives", { mode: "boolean" }).notNull().default(true),
  projectIconMode: text("project_icon_mode", { enum: ["match", "random"] }).notNull().default("match"),
  maxUploadMb: integer("max_upload_mb").notNull().default(2),
  maxRecordsPerDraft: integer("max_records_per_draft").notNull().default(10000),
});

export const records = sqliteTable("records", {
  id: text("id").primaryKey(),
  draftId: text("draft_id").notNull().references(() => drafts.id),
  collection: text("collection").notNull(),
  versionId: text("version_id").references(() => versions.id),
  page: text("page"),
  data: text("data").notNull(),
  fileBlob: text("file_blob"),
  authorKind: text("author_kind", { enum: ["viewer", "agent", "owner"] }).notNull(),
  authorName: text("author_name"),
  viewerId: text("viewer_id"),
  createdAt: integer("created_at").notNull(),
}, table => [
  index("records_draft_collection_created_idx").on(table.draftId, table.collection, table.createdAt),
  index("records_viewer_idx").on(table.draftId, table.collection, table.viewerId),
]);

export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  expiresAt: integer("expires_at").notNull(),
}, table => [index("rate_limits_expiry_idx").on(table.expiresAt)]);

export const viewerUploads = sqliteTable("viewer_uploads", {
  id: text("id").primaryKey(),
  draftId: text("draft_id").notNull().references(() => drafts.id),
  byteSize: integer("byte_size").notNull(),
  mimeType: text("mime_type").notNull(),
  objectPath: text("object_path").unique(),
  status: text("status", { enum: ["uploading", "pending", "attached"] }).notNull(),
  createdAt: integer("created_at").notNull(),
}, table => [index("viewer_uploads_draft_time_idx").on(table.draftId, table.createdAt)]);

export const agentConnectCodes = sqliteTable("agent_connect_codes", {
  id: text("id").primaryKey(),
  codeHash: text("code_hash").notNull().unique(),
  agent: text("agent").notNull(),
  expiresAt: integer("expires_at").notNull(),
  keyId: text("key_id").references(() => apiKeys.id),
}, table => [index("agent_connect_codes_expiry_idx").on(table.expiresAt)]);
