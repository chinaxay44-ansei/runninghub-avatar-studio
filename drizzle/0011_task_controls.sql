CREATE TABLE `hiddenAssets` (
	`viewer` text NOT NULL,
	`job` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hidden_viewer_job` ON `hiddenAssets` (`viewer`,`job`);--> statement-breakpoint
CREATE INDEX `hidden_expiry` ON `hiddenAssets` (`expires`);--> statement-breakpoint
ALTER TABLE `jobs` ADD `cancelClaim` integer;