CREATE TABLE `agencies` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`commercial_name` text NOT NULL,
	`agency_name` text NOT NULL,
	`address` text NOT NULL,
	`municipality` text NOT NULL,
	`state` text NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agencies_commercial_name_idx` ON `agencies` (`commercial_name`);--> statement-breakpoint
CREATE TABLE `attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`service_id` integer NOT NULL,
	`cycle` integer NOT NULL,
	`kind` text NOT NULL,
	`r2_key` text NOT NULL,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`original_size` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`uploaded_by` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `attachments_service_idx` ON `attachments` (`service_id`,`cycle`);--> statement-breakpoint
CREATE UNIQUE INDEX `attachments_r2_key_idx` ON `attachments` (`r2_key`);--> statement-breakpoint
CREATE INDEX `attachments_status_idx` ON `attachments` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`service_id` integer NOT NULL,
	`title` text NOT NULL,
	`message` text NOT NULL,
	`dedupe_key` text,
	`read_at` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notifications_user_idx` ON `notifications` (`user_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_dedupe_idx` ON `notifications` (`user_id`,`dedupe_key`);--> statement-breakpoint
CREATE TABLE `service_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`service_id` integer NOT NULL,
	`cycle` integer NOT NULL,
	`type` text NOT NULL,
	`actor_id` integer,
	`reason` text,
	`data` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `service_events_service_idx` ON `service_events` (`service_id`,`id`);--> statement-breakpoint
CREATE TABLE `service_units` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`service_id` integer NOT NULL,
	`position` integer NOT NULL,
	`brand` text NOT NULL,
	`model` text NOT NULL,
	`version` text DEFAULT '' NOT NULL,
	`year` integer NOT NULL,
	`color` text NOT NULL,
	`vin` text NOT NULL,
	`plates` text DEFAULT '' NOT NULL,
	`fuel` text NOT NULL,
	`term_months` integer NOT NULL,
	`invoice_value` real NOT NULL,
	FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_units_vin_idx` ON `service_units` (`service_id`,`vin`);--> statement-breakpoint
CREATE INDEX `service_units_vin_search_idx` ON `service_units` (`vin`);--> statement-breakpoint
CREATE TABLE `services` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`folio` text NOT NULL,
	`service_type` text NOT NULL,
	`locator_type` text NOT NULL,
	`status` text DEFAULT 'pendiente' NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`cycle` integer DEFAULT 1 NOT NULL,
	`agency_id` integer,
	`agency_name` text NOT NULL,
	`agency_address` text NOT NULL,
	`municipality` text NOT NULL,
	`state` text NOT NULL,
	`client_name` text DEFAULT '' NOT NULL,
	`credit_number` text DEFAULT '' NOT NULL,
	`dealer_name` text NOT NULL,
	`dealer_phone` text NOT NULL,
	`dealer_email` text DEFAULT '' NOT NULL,
	`panic_button` integer,
	`gas_conversion` integer,
	`device_brand` text,
	`notes` text DEFAULT '' NOT NULL,
	`tracker_folio` text,
	`appointment_date` text,
	`appointment_time` text,
	`technician` text,
	`coordination_comments` text,
	`coordinated_at` integer,
	`result_comments` text,
	`closed_at` integer,
	`pending_since` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`created_by` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`agency_id`) REFERENCES `agencies`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "services_status_check" CHECK(status IN ('pendiente','en_proceso','coordinado','reagendado','cancelado','pausado','realizado','no_realizado'))
);
--> statement-breakpoint
CREATE INDEX `services_status_idx` ON `services` (`status`);--> statement-breakpoint
CREATE INDEX `services_folio_idx` ON `services` (`folio`);--> statement-breakpoint
CREATE INDEX `services_appointment_idx` ON `services` (`appointment_date`);--> statement-breakpoint
CREATE INDEX `services_created_idx` ON `services` (`created_at`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`display_name` text NOT NULL,
	`organization` text NOT NULL,
	`role` text NOT NULL,
	`password_hash` text NOT NULL,
	`can_delete_services` integer DEFAULT false NOT NULL,
	`can_reopen_completed` integer DEFAULT false NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	CONSTRAINT "users_role_check" CHECK(role IN ('custom_lab','tracker','results','viewer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_idx` ON `users` (`username`);