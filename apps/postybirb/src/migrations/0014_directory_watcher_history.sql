CREATE TABLE `directory-watcher-file` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	`watcherId` text NOT NULL,
	`fileName` text NOT NULL,
	`fileLastModified` real NOT NULL,
	`fileHash` text NOT NULL,
	`submissionId` text,
	FOREIGN KEY (`watcherId`) REFERENCES `directory-watcher`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `directory-watcher-file_id_unique` ON `directory-watcher-file` (`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `directory_watcher_file_name_idx` ON `directory-watcher-file` (`watcherId`,`fileName`);--> statement-breakpoint
CREATE INDEX `directory_watcher_file_hash_idx` ON `directory-watcher-file` (`watcherId`,`fileHash`);--> statement-breakpoint
ALTER TABLE `directory-watcher` ADD `allowList` text DEFAULT '["png","jpeg","jpg","gif"]' NOT NULL;--> statement-breakpoint
ALTER TABLE `directory-watcher` ADD `importDuplicateFiles` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `directory-watcher` ADD `includeSubfolders` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `directory-watcher` ADD `folderAllowList` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `directory-watcher` ADD `folderExcludeList` text DEFAULT '["processing","completed","failed"]' NOT NULL;--> statement-breakpoint
ALTER TABLE `directory-watcher` ADD `legacyBackfillPath` text;
--> statement-breakpoint
UPDATE `directory-watcher` SET `legacyBackfillPath` = `path` WHERE `path` <> '';