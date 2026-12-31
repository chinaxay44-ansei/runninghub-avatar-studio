ALTER TABLE `jobs` ADD `workflow` text;--> statement-breakpoint
UPDATE jobs SET workflow='general' WHERE model<>'upload' AND workflow IS NULL;
