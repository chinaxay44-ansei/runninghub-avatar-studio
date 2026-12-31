CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`prompt` text NOT NULL,
	`fast` integer NOT NULL,
	`imageSource` text,
	`audioSource` text,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `recipe_expiry` ON `recipes` (`expires`);--> statement-breakpoint
ALTER TABLE `media` ADD `source` text;