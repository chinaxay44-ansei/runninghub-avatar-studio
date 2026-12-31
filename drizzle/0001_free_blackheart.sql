CREATE TABLE `folders` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`name` text NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_folder_name` ON `folders` (`owner`,`name`);--> statement-breakpoint
CREATE TABLE `objects` (
	`key` text PRIMARY KEY NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `expiry` ON `objects` (`expires`);--> statement-breakpoint
ALTER TABLE `jobs` ADD `folder` text;--> statement-breakpoint
ALTER TABLE `jobs` ADD `callback` text;--> statement-breakpoint
ALTER TABLE `jobs` ADD `archived` integer;--> statement-breakpoint
ALTER TABLE `jobs` ADD `retry` integer;--> statement-breakpoint
ALTER TABLE `jobs` ADD `imageKey` text;--> statement-breakpoint
ALTER TABLE `jobs` ADD `audioKey` text;