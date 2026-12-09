ALTER TABLE `services` ADD `commercial_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `services` ADD `notes_doc` text;--> statement-breakpoint
ALTER TABLE `services` ADD `coordination_doc` text;--> statement-breakpoint
ALTER TABLE `users` ADD `can_sync_sheet` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `services` SET `commercial_name` = coalesce((SELECT `commercial_name` FROM `agencies` WHERE `agencies`.`id` = `services`.`agency_id`), `agency_name`);
