CREATE TABLE `api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`key_hash` text NOT NULL,
	`prefix` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_keys_key_hash_unique` ON `api_keys` (`key_hash`);--> statement-breakpoint
CREATE TABLE `blobs` (
	`id` text PRIMARY KEY NOT NULL,
	`version_id` text NOT NULL,
	`hash` text NOT NULL,
	`r2_key` text NOT NULL,
	`ref_count` integer NOT NULL,
	FOREIGN KEY (`version_id`) REFERENCES `versions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `blobs_r2_key_unique` ON `blobs` (`r2_key`);--> statement-breakpoint
CREATE INDEX `blobs_version_idx` ON `blobs` (`version_id`);--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`access` text DEFAULT 'inherit' NOT NULL,
	`password_hash` text,
	`session_epoch` integer DEFAULT 0 NOT NULL,
	`current_version_id` text,
	`expires_at` integer,
	`archived_at` integer,
	`collecting` integer DEFAULT true NOT NULL,
	`published_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_slug_unique` ON `drafts` (`slug`);--> statement-breakpoint
CREATE INDEX `drafts_project_state_idx` ON `drafts` (`project_id`,`deleted_at`,`archived_at`);--> statement-breakpoint
CREATE TABLE `files` (
	`version_id` text NOT NULL,
	`path` text NOT NULL,
	`blob_id` text NOT NULL,
	`hash` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	PRIMARY KEY(`version_id`, `path`),
	FOREIGN KEY (`version_id`) REFERENCES `versions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`blob_id`) REFERENCES `blobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`icon` text DEFAULT 'folder' NOT NULL,
	`tint` text DEFAULT '#D3E6EE' NOT NULL,
	`access` text DEFAULT 'link' NOT NULL,
	`password_hash` text,
	`session_epoch` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_slug_unique` ON `projects` (`slug`);--> statement-breakpoint
CREATE TABLE `records` (
	`id` text PRIMARY KEY NOT NULL,
	`draft_id` text NOT NULL,
	`collection` text NOT NULL,
	`version_id` text,
	`page` text,
	`data` text NOT NULL,
	`file_blob` text,
	`author_kind` text NOT NULL,
	`author_name` text,
	`viewer_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`version_id`) REFERENCES `versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `records_draft_collection_created_idx` ON `records` (`draft_id`,`collection`,`created_at`);--> statement-breakpoint
CREATE INDEX `records_viewer_idx` ON `records` (`draft_id`,`collection`,`viewer_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`default_expiry_days` integer DEFAULT 30,
	`expired_action` text DEFAULT 'keep' NOT NULL,
	`archived_links_open` integer DEFAULT true NOT NULL,
	`republish_unarchives` integer DEFAULT true NOT NULL,
	`project_icon_mode` text DEFAULT 'match' NOT NULL,
	`max_upload_mb` integer DEFAULT 2 NOT NULL,
	`max_records_per_draft` integer DEFAULT 10000 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `versions` (
	`id` text PRIMARY KEY NOT NULL,
	`draft_id` text NOT NULL,
	`parent_version_id` text,
	`status` text NOT NULL,
	`note` text,
	`published_by` text NOT NULL,
	`file_count` integer NOT NULL,
	`total_bytes` integer NOT NULL,
	`created_at` integer NOT NULL,
	`committed_at` integer,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `versions_draft_status_idx` ON `versions` (`draft_id`,`status`,`created_at`);