-- Seed: game categories shown in the lobby.
-- Loaded once into an empty database, after init.sql. INSERT IGNORE skips rows already there.
SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

INSERT IGNORE INTO `game_categories` (`id`, `name`, `slug`, `icon_url`, `is_sports`, `is_delayed_settlement`, `is_active`, `sort_order`, `created_at`, `updated_at`) VALUES (1,'All Games','all_games',NULL,0,0,1,1,'2026-09-14 23:35:02','2026-09-14 23:35:02');
INSERT IGNORE INTO `game_categories` (`id`, `name`, `slug`, `icon_url`, `is_sports`, `is_delayed_settlement`, `is_active`, `sort_order`, `created_at`, `updated_at`) VALUES (2,'Slots','slots',NULL,0,0,1,2,'2026-09-14 23:35:02','2026-09-14 23:35:02');
INSERT IGNORE INTO `game_categories` (`id`, `name`, `slug`, `icon_url`, `is_sports`, `is_delayed_settlement`, `is_active`, `sort_order`, `created_at`, `updated_at`) VALUES (3,'Live Casino','live_casino',NULL,0,0,1,3,'2026-09-14 23:35:02','2026-09-14 23:35:02');
INSERT IGNORE INTO `game_categories` (`id`, `name`, `slug`, `icon_url`, `is_sports`, `is_delayed_settlement`, `is_active`, `sort_order`, `created_at`, `updated_at`) VALUES (4,'Sports','sports',NULL,1,1,1,4,'2026-09-14 23:35:02','2026-09-14 23:35:02');
INSERT IGNORE INTO `game_categories` (`id`, `name`, `slug`, `icon_url`, `is_sports`, `is_delayed_settlement`, `is_active`, `sort_order`, `created_at`, `updated_at`) VALUES (5,'Lottery','lottery',NULL,0,1,1,5,'2026-09-14 23:35:02','2026-09-14 23:35:02');
INSERT IGNORE INTO `game_categories` (`id`, `name`, `slug`, `icon_url`, `is_sports`, `is_delayed_settlement`, `is_active`, `sort_order`, `created_at`, `updated_at`) VALUES (6,'AI Games','ai_games',NULL,0,0,1,6,'2026-09-14 23:35:02','2026-09-14 23:35:02');
INSERT IGNORE INTO `game_categories` (`id`, `name`, `slug`, `icon_url`, `is_sports`, `is_delayed_settlement`, `is_active`, `sort_order`, `created_at`, `updated_at`) VALUES (7,'Fantasy','fantasy',NULL,0,1,1,7,'2026-09-14 23:35:02','2026-09-14 23:35:02');
INSERT IGNORE INTO `game_categories` (`id`, `name`, `slug`, `icon_url`, `is_sports`, `is_delayed_settlement`, `is_active`, `sort_order`, `created_at`, `updated_at`) VALUES (8,'Virtual Sports','virtual_sports',NULL,1,1,1,8,'2026-09-14 23:35:02','2026-09-14 23:35:02');

SET FOREIGN_KEY_CHECKS = 1;
