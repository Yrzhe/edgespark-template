CREATE TABLE `blob_objects` (
	`id` text PRIMARY KEY NOT NULL,
	`r2_key` text NOT NULL,
	`size` integer NOT NULL,
	`ref_count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `blob_objects_r2_key_unique` ON `blob_objects` (`r2_key`);--> statement-breakpoint
CREATE INDEX `blob_objects_ref_count_idx` ON `blob_objects` (`ref_count`);--> statement-breakpoint
ALTER TABLE `blobs` ADD `object_id` text;--> statement-breakpoint
CREATE INDEX `blobs_object_idx` ON `blobs` (`object_id`);