CREATE TABLE `agent_connect_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`agent` text NOT NULL,
	`expires_at` integer NOT NULL,
	`key_id` text,
	FOREIGN KEY (`key_id`) REFERENCES `api_keys`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_connect_codes_code_hash_unique` ON `agent_connect_codes` (`code_hash`);--> statement-breakpoint
CREATE INDEX `agent_connect_codes_expiry_idx` ON `agent_connect_codes` (`expires_at`);