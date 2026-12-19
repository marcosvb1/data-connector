CREATE TABLE `crm_destinations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`form_id` text NOT NULL,
	`crm_url` text NOT NULL,
	`site_id` text NOT NULL,
	`page_host` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`sent` integer DEFAULT 0 NOT NULL,
	`failed` integer DEFAULT 0 NOT NULL,
	`last_sent_at` integer,
	`last_error` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crm_destinations_form` ON `crm_destinations` (`user_id`,`form_id`);