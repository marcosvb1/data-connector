CREATE TABLE `form_responses` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`form_id` text NOT NULL,
	`form_title` text NOT NULL,
	`submitted_at` text NOT NULL,
	`date` text NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`score` integer DEFAULT 0 NOT NULL,
	`ending` text DEFAULT '' NOT NULL,
	`answers` text NOT NULL,
	`hidden` text NOT NULL,
	`received_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `form_responses_owner` ON `form_responses` (`user_id`,`form_id`,`date`);