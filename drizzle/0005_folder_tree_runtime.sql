DROP INDEX `user_folder_name`;--> statement-breakpoint
ALTER TABLE `folders` ADD `parent` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `sibling_name` ON `folders` (`owner`,`parent`,`name`);--> statement-breakpoint
CREATE INDEX `folder_parent` ON `folders` (`parent`);--> statement-breakpoint
ALTER TABLE `jobs` ADD `finished` integer;--> statement-breakpoint
CREATE INDEX `by_folder` ON `jobs` (`folder`);--> statement-breakpoint
UPDATE jobs SET finished=checked WHERE model<>'upload' AND status IN ('SUCCESS','FAILED') AND checked>=created;
