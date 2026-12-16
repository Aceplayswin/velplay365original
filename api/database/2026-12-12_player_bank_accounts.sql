-- Saved withdrawal bank accounts.
--
-- Players can save a bank account once and pick it on the withdraw page
-- instead of typing the details for every request. This only creates one new
-- table: no existing table, column or row is dropped or changed.
--
-- Safe to run more than once, and safe if a deploy already ran
-- `manage.py ensure_player_bank_accounts`: CREATE TABLE IF NOT EXISTS skips a
-- table that is already there.
--
--   mysql -u <user> -p <database> < api/database/2026-12-12_player_bank_accounts.sql
--
-- Run it on the live database. The demo database copies the table from live
-- on its next schema sync (manage.py demo_db sync).
-- MySQL 8. On MariaDB, replace utf8mb4_0900_ai_ci with utf8mb4_unicode_ci.

CREATE TABLE IF NOT EXISTS `player_bank_accounts` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `account_name` varchar(100) NOT NULL,
  `account_number` varchar(20) NOT NULL,
  `ifsc` varchar(11) NOT NULL,
  `bank_name` varchar(100) NOT NULL,
  `last_used_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_pba_account` (`user_id`,`account_number`,`ifsc`),
  CONSTRAINT `player_bank_accounts_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
