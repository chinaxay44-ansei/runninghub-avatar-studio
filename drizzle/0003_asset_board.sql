CREATE TABLE `layouts` (
	`owner` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `jobs` ADD `videoDeleted` integer DEFAULT 0 NOT NULL;