CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_owner_source_external` ON `accounts` (`user_id`,`source`,`external_id`);--> statement-breakpoint
CREATE TABLE `query_cache` (
	`key` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`payload` text NOT NULL,
	`fetched_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `saved_queries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`source` text NOT NULL,
	`fields` text NOT NULL,
	`date_preset` text,
	`date_from` text,
	`date_to` text,
	`account_ids` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `saved_queries_owner` ON `saved_queries` (`user_id`);--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`row_count` integer,
	`error` text,
	`range_from` text,
	`range_to` text,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sync_runs_task` ON `sync_runs` (`task_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `sync_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`query_id` text NOT NULL,
	`name` text NOT NULL,
	`spreadsheet_id` text NOT NULL,
	`spreadsheet_name` text,
	`tab` text NOT NULL,
	`schedule` text NOT NULL,
	`active` integer NOT NULL,
	`next_run_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sync_tasks_owner` ON `sync_tasks` (`user_id`);--> statement-breakpoint
CREATE INDEX `sync_tasks_due` ON `sync_tasks` (`active`,`next_run_at`);