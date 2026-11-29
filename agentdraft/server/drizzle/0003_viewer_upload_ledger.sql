CREATE TABLE `viewer_uploads` (
	`id` text PRIMARY KEY NOT NULL,
	`draft_id` text NOT NULL,
	`byte_size` integer NOT NULL,
	`mime_type` text NOT NULL,
	`object_path` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `viewer_uploads_object_path_unique` ON `viewer_uploads` (`object_path`);--> statement-breakpoint
CREATE INDEX `viewer_uploads_draft_time_idx` ON `viewer_uploads` (`draft_id`,`created_at`);