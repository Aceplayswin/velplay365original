-- Schema changes from commit 9d27f3a ("Added 9 fixes"), for a database that
-- already has the 2d12099 schema. It only creates three new tables and adds
-- one column: no existing table, column or row is dropped or changed.
--
-- Safe to run more than once, and safe if a deploy already ran the
-- ensure_* commands: each step checks first and skips what already exists.
--
--   mysql -u <user> -p <database> < api/database/2026-12-09_schema_update.sql
--
-- Run it on the live database. The demo database copies these from live on
-- the next deploy (manage.py demo_db setup).
-- MySQL 8. On MariaDB, replace utf8mb4_0900_ai_ci with utf8mb4_unicode_ci.

-- 1. Affiliate player assignment history (Requirement 1)
CREATE TABLE IF NOT EXISTS `affiliate_player_assignments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `referral_id` bigint unsigned DEFAULT NULL,
  `from_affiliate_id` bigint unsigned DEFAULT NULL,
  `to_affiliate_id` bigint unsigned DEFAULT NULL,
  `assigned_at` datetime NOT NULL,
  `assigned_by` bigint unsigned DEFAULT NULL,
  `assigned_by_label` varchar(255) DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `ip_address` varchar(45) DEFAULT NULL,
  `snapshot` json DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_apa_user` (`user_id`,`assigned_at`),
  KEY `idx_apa_assigned_at` (`assigned_at`),
  KEY `idx_apa_from` (`from_affiliate_id`),
  KEY `idx_apa_to` (`to_affiliate_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. Manual wallet adjustments: wallet, balances and admin (Requirements 2-3)
CREATE TABLE IF NOT EXISTS `manual_wallet_adjustments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `transaction_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `wallet` varchar(20) NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `balance_before` decimal(18,2) NOT NULL,
  `balance_after` decimal(18,2) NOT NULL,
  `admin_id` bigint unsigned DEFAULT NULL,
  `admin_label` varchar(255) DEFAULT NULL,
  `source` varchar(20) NOT NULL DEFAULT 'console',
  `ip_address` varchar(45) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_mwa_transaction` (`transaction_id`),
  KEY `idx_mwa_user` (`user_id`,`created_at`),
  KEY `idx_mwa_admin` (`admin_id`),
  KEY `idx_mwa_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. NGR commission statements per affiliate and period (Requirements 4-5)
CREATE TABLE IF NOT EXISTS `affiliate_commission_statements` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `period_start` date NOT NULL,
  `period_end` date NOT NULL,
  `through_date` date NOT NULL,
  `cycle` varchar(20) NOT NULL DEFAULT 'default',
  `basis` varchar(20) NOT NULL DEFAULT 'ngr',
  `players` int NOT NULL DEFAULT '0',
  `stakes` decimal(18,2) NOT NULL DEFAULT '0.00',
  `wins` decimal(18,2) NOT NULL DEFAULT '0.00',
  `ggr` decimal(18,2) NOT NULL DEFAULT '0.00',
  `bonus_cost` decimal(18,2) NOT NULL DEFAULT '0.00',
  `provider_fees` decimal(18,2) NOT NULL DEFAULT '0.00',
  `payment_costs` decimal(18,2) NOT NULL DEFAULT '0.00',
  `deposits` decimal(18,2) NOT NULL DEFAULT '0.00',
  `withdrawals` decimal(18,2) NOT NULL DEFAULT '0.00',
  `ngr` decimal(18,2) NOT NULL DEFAULT '0.00',
  `rate` decimal(6,2) NOT NULL DEFAULT '0.00',
  `commission` decimal(18,2) NOT NULL DEFAULT '0.00',
  `settled_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `posted_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `override_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `details` json DEFAULT NULL,
  `run_id` bigint unsigned DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_acs_affiliate_period` (`affiliate_id`,`period_start`),
  KEY `idx_acs_period` (`period_start`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. Per-affiliate transaction report download override (Requirement 7).
--    NULL = follow the programme setting, 1 = allowed, 0 = not allowed.
--    Existing rows get NULL. MySQL has no ADD COLUMN IF NOT EXISTS, so the
--    ALTER runs only when the column is missing.
SET @add_transactions_export := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `affiliate_extras` ADD COLUMN `transactions_export` tinyint(1) DEFAULT NULL AFTER `website`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'affiliate_extras'
    AND COLUMN_NAME = 'transactions_export'
);
PREPARE add_transactions_export FROM @add_transactions_export;
EXECUTE add_transactions_export;
DEALLOCATE PREPARE add_transactions_export;
