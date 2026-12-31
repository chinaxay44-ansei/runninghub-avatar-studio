CREATE TABLE `assetNames` (
	`job` text NOT NULL,
	`viewer` text NOT NULL,
	`name` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_name_job_viewer` ON `assetNames` (`job`,`viewer`);--> statement-breakpoint
CREATE INDEX `asset_name_expiry` ON `assetNames` (`expires`);