CREATE TABLE `rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `rate_limits_expiry_idx` ON `rate_limits` (`expires_at`);--> statement-breakpoint
ALTER TABLE `projects` ADD `icon_mode` text DEFAULT 'match' NOT NULL;--> statement-breakpoint
ALTER TABLE `versions` ADD `cover_path` text;