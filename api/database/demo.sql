-- =============================================================================
-- Demo database for mahakalworld: schema + demo marker. No data.
--
-- Generated from api/database/init.sql the same way `python manage.py demo_db
-- setup` builds it (core/demo_environment.py):
--   * 26 of live's 47 feature tables, identical to live's schema. The others
--     (affiliate and agent programs, staff roles, blocked_ips, notifications,
--     super_admin_webhook_nonces) are live-only and left out; see
--     EXCLUDED_TABLES in core/demo_environment.py;
--   * demo-owned tables (players, wallets, transactions and play) start
--     their ids at 900000000, so a demo id never matches a live one;
--   * the affiliate_referrals -> affiliates foreign key is left out because
--     the affiliate programme is live-only;
--   * the `demo_meta` marker, without which the API refuses the database.
--
-- Catalog tables (games, providers, bonuses, banners, payment methods and
-- platform settings) are created EMPTY on purpose: the API copies
-- them from live on the first demo session, or when you press
-- "Sync from live" in the admin console's Demo page.
--
-- Safe to re-run: no DROP, no DELETE; every table is CREATE TABLE IF NOT EXISTS.
-- SQL-generated DATETIME defaults and demo metadata are written in IST (UTC+05:30),
-- matching the API's live and demo database connections.
--
-- The database name must be MYSQL_DATABASE + "_demo" (the API default), or
-- set MYSQL_DEMO_DATABASE in api/.env to whatever name you use below.
--
-- Import as MySQL root (or another login allowed to CREATE DATABASE):
--   mysql -u root -p < demo.sql
-- =============================================================================

SET NAMES utf8mb4;
CREATE DATABASE IF NOT EXISTS `mahakalworld_demo` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE `mahakalworld_demo`;

SET @OLD_TIME_ZONE = @@SESSION.time_zone;
SET time_zone = '+05:30';
SET @OLD_FOREIGN_KEY_CHECKS = @@FOREIGN_KEY_CHECKS;
SET FOREIGN_KEY_CHECKS = 0;

-- affiliate_referrals (demo-owned)
CREATE TABLE IF NOT EXISTS `affiliate_referrals` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `link_id` bigint unsigned DEFAULT NULL,
  `click_id` bigint unsigned DEFAULT NULL,
  `sub_id` varchar(60) DEFAULT NULL,
  `attributed_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `first_deposit_at` datetime DEFAULT NULL,
  `first_deposit_amount` decimal(18,2) DEFAULT '0.00',
  `first_deposit_tx_id` bigint unsigned DEFAULT NULL,
  `deposit_count` int DEFAULT '0',
  `lifetime_deposits` decimal(18,2) DEFAULT '0.00',
  `lifetime_ngr` decimal(18,2) DEFAULT '0.00',
  `lifetime_commission` decimal(18,2) DEFAULT '0.00',
  `cpa_paid` tinyint(1) DEFAULT '0',
  -- Stamped once, when this player's deposits meet the affiliate's minimum
  -- deposit, redeposit count, and qualification window. Commission waits for it.
  `qualified_at` datetime DEFAULT NULL,
  `status` enum('active','dormant','blocked') DEFAULT 'active',
  `last_active_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_afr_user` (`user_id`),
  KEY `idx_afr_aff` (`affiliate_id`),
  KEY `idx_afr_aff_ftd` (`affiliate_id`,`first_deposit_at`),
  CONSTRAINT `affiliate_referrals_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;



-- banners (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `banners` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `title` varchar(150) DEFAULT NULL,
  `image_url` varchar(500) NOT NULL,
  `link_url` varchar(500) DEFAULT NULL,
  `layout` varchar(20) NOT NULL DEFAULT 'poster',
  `description` text,
  `button_text` varchar(60) DEFAULT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  `status` enum('draft','active') DEFAULT 'draft',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- bets (demo-owned)
CREATE TABLE IF NOT EXISTS `bets` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `game_id` bigint unsigned DEFAULT NULL,
  `category` varchar(50) DEFAULT NULL,
  `bet_amount` decimal(18,2) NOT NULL,
  `odds` decimal(10,4) DEFAULT NULL,
  `multiplier` decimal(10,4) DEFAULT NULL,
  `payout` decimal(18,2) DEFAULT '0.00',
  `profit_loss` decimal(18,2) DEFAULT '0.00',
  `status` enum('open','won','lost','void','cancelled','cashout') DEFAULT 'open',
  `round_id` varchar(100) DEFAULT NULL,
  `provably_fair_seed` varchar(255) DEFAULT NULL,
  `provably_fair_hash` varchar(255) DEFAULT NULL,
  `metadata` json DEFAULT NULL,
  `settled_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `game_id` (`game_id`),
  KEY `idx_bets_user` (`user_id`),
  KEY `idx_bets_status` (`status`),
  CONSTRAINT `bets_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `bets_ibfk_2` FOREIGN KEY (`game_id`) REFERENCES `games` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;


-- bonus_excluded_affiliates (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `bonus_excluded_affiliates` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `bonus_id` bigint unsigned NOT NULL,
  `affiliate_id` bigint unsigned NOT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_bea` (`bonus_id`,`affiliate_id`),
  KEY `idx_bea_affiliate` (`affiliate_id`),
  CONSTRAINT `bonus_excluded_affiliates_ibfk_1` FOREIGN KEY (`bonus_id`) REFERENCES `bonuses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- bonus_providers (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `bonus_providers` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `bonus_id` bigint unsigned NOT NULL,
  `provider_id` bigint unsigned NOT NULL,
  `wagering_multiplier` decimal(6,2) NOT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_bonus_providers` (`bonus_id`,`provider_id`),
  KEY `provider_id` (`provider_id`),
  CONSTRAINT `bonus_providers_ibfk_1` FOREIGN KEY (`bonus_id`) REFERENCES `bonuses` (`id`) ON DELETE CASCADE,
  CONSTRAINT `bonus_providers_ibfk_2` FOREIGN KEY (`provider_id`) REFERENCES `game_providers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- bonus_translations (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `bonus_translations` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `bonus_id` bigint unsigned NOT NULL,
  `language` varchar(10) NOT NULL DEFAULT 'en',
  `title` varchar(150) DEFAULT NULL,
  `description` text,
  `image_url` varchar(500) DEFAULT NULL,
  `terms_conditions` text,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_bt` (`bonus_id`,`language`),
  CONSTRAINT `bonus_translations_ibfk_1` FOREIGN KEY (`bonus_id`) REFERENCES `bonuses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- bonuses (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `bonuses` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL,
  `display_title` varchar(150) DEFAULT NULL,
  `description` text,
  `bonus_type` enum('joining','deposit','referral','game','cashback','no_deposit','free_spins','loyalty','reload','manual') NOT NULL,
  `priority` int DEFAULT '0',
  `value_type` enum('percentage','fixed') NOT NULL,
  `value_amount` decimal(18,2) NOT NULL,
  `redemption_type` varchar(40) DEFAULT NULL,
  `redemption_amount` decimal(18,2) DEFAULT NULL,
  `max_redeemable_value` decimal(18,2) DEFAULT NULL,
  `payment_methods` varchar(255) DEFAULT NULL,
  `min_deposit` decimal(18,2) DEFAULT '0.00',
  `is_first_deposit` tinyint(1) DEFAULT '0',
  `is_second_deposit` tinyint(1) DEFAULT '0',
  `is_third_deposit` tinyint(1) DEFAULT '0',
  `is_new_player_only` tinyint(1) DEFAULT '0',
  `new_player_days` int DEFAULT '7',
  `max_bonus_cap` decimal(18,2) DEFAULT NULL,
  `referrer_reward` decimal(18,2) DEFAULT '0.00',
  `wagering_multiplier` decimal(5,2) DEFAULT '35.00',
  `credit_target` enum('bonus','main') DEFAULT 'bonus',
  `status` enum('draft','active','paused','expired') DEFAULT 'draft',
  `is_published` tinyint(1) DEFAULT '0',
  `is_public` tinyint(1) DEFAULT '0',
  `affiliate_id` bigint unsigned DEFAULT NULL,
  `parent_bonus_id` bigint unsigned DEFAULT NULL,
  `comment` text,
  `start_date` datetime DEFAULT NULL,
  `end_date` datetime DEFAULT NULL,
  `claim_method` enum('auto','manual','code','opt_in') DEFAULT 'auto',
  `scope` enum('mass','targeted') DEFAULT 'mass',
  `target_user_id` bigint unsigned DEFAULT NULL,
  `promo_code` varchar(40) DEFAULT NULL,
  `coupon_length` int DEFAULT NULL,
  `per_user_limit` int DEFAULT NULL,
  `total_budget` decimal(18,2) DEFAULT NULL,
  `total_awarded` decimal(18,2) DEFAULT '0.00',
  `total_claims` int DEFAULT '0',
  `bonus_validity_days` int DEFAULT '30',
  `claim_min_balance` decimal(18,2) DEFAULT NULL,
  `claim_min_wagering` decimal(18,2) DEFAULT NULL,
  `claim_min_deposit_total` decimal(18,2) DEFAULT NULL,
  `abuse_similarity_percent` int DEFAULT NULL,
  `abuse_deposited_days` int DEFAULT NULL,
  `abuse_played_days` int DEFAULT NULL,
  `allowed_countries` json DEFAULT NULL,
  `excluded_countries` json DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_bonuses_promo_code` (`promo_code`),
  KEY `idx_bonuses_type_status` (`bonus_type`,`status`),
  KEY `idx_bonuses_affiliate` (`affiliate_id`),
  KEY `idx_bonuses_parent` (`parent_bonus_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- faqs (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `faqs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `question` varchar(300) NOT NULL,
  `answer` text NOT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  `status` enum('draft','active') DEFAULT 'active',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;



-- game_categories (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `game_categories` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(80) NOT NULL,
  `slug` varchar(50) NOT NULL,
  `icon_url` varchar(500) DEFAULT NULL,
  `is_sports` tinyint(1) NOT NULL DEFAULT '0',
  `is_delayed_settlement` tinyint(1) NOT NULL DEFAULT '0',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `sort_order` int NOT NULL DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `slug` (`slug`),
  KEY `idx_game_categories_active` (`is_active`),
  KEY `idx_game_categories_sort` (`sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- game_providers (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `game_providers` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL,
  `slug` varchar(50) NOT NULL,
  `logo_url` varchar(500) DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT '1',
  `agency_uid` varchar(100) DEFAULT NULL,
  `aes_secret_key` varchar(128) DEFAULT NULL,
  `server_url` varchar(255) DEFAULT NULL,
  `launch_path` varchar(100) DEFAULT NULL,
  `player_prefix` varchar(40) DEFAULT NULL,
  `callback_path` varchar(100) DEFAULT NULL,
  `currency_code` varchar(10) DEFAULT NULL,
  `delayed_settlement` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `slug` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- game_rounds (demo-owned)
CREATE TABLE IF NOT EXISTS `game_rounds` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `session_id` bigint unsigned DEFAULT NULL,
  `user_id` bigint unsigned NOT NULL,
  `game_id` bigint unsigned DEFAULT NULL,
  `game_uid` varchar(64) NOT NULL,
  `game_name` varchar(150) DEFAULT NULL,
  `serial_number` varchar(100) NOT NULL,
  `stake_serial` varchar(100) DEFAULT NULL,
  `game_round` varchar(100) DEFAULT NULL,
  `settle_status` enum('pending','settled') NOT NULL DEFAULT 'settled',
  `settled_at` datetime DEFAULT NULL,
  `bet_amount` decimal(20,2) DEFAULT '0.00',
  `win_amount` decimal(20,2) DEFAULT '0.00',
  `balance_before` decimal(20,2) DEFAULT NULL,
  `balance_after` decimal(20,2) DEFAULT NULL,
  `currency` varchar(10) DEFAULT 'INR',
  `provider_timestamp` varchar(50) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `serial_number` (`serial_number`),
  UNIQUE KEY `stake_serial` (`stake_serial`),
  KEY `session_id` (`session_id`),
  KEY `game_id` (`game_id`),
  KEY `idx_gr_user` (`user_id`),
  KEY `idx_gr_game_uid` (`game_uid`),
  KEY `idx_gr_created` (`created_at`),
  KEY `idx_gr_settle` (`settle_status`),
  KEY `idx_gr_round` (`user_id`,`game_round`),
  KEY `idx_gr_win` (`win_amount`,`created_at`),
  CONSTRAINT `game_rounds_ibfk_1` FOREIGN KEY (`session_id`) REFERENCES `game_sessions` (`id`) ON DELETE SET NULL,
  CONSTRAINT `game_rounds_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `game_rounds_ibfk_3` FOREIGN KEY (`game_id`) REFERENCES `games` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;

-- game_sessions (demo-owned)
CREATE TABLE IF NOT EXISTS `game_sessions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `session_uid` varchar(64) NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `game_id` bigint unsigned DEFAULT NULL,
  `game_uid` varchar(64) NOT NULL,
  `game_name` varchar(150) NOT NULL,
  `member_account` varchar(100) NOT NULL,
  `launch_url` text,
  `currency` varchar(10) DEFAULT 'INR',
  `total_bet` decimal(20,2) DEFAULT '0.00',
  `total_win` decimal(20,2) DEFAULT '0.00',
  `profit_loss` decimal(20,2) DEFAULT '0.00',
  `rounds_count` int DEFAULT '0',
  `pending_rounds` int NOT NULL DEFAULT '0',
  `last_balance` decimal(20,2) DEFAULT NULL,
  `status` enum('wait','profit','loss') DEFAULT 'wait',
  `last_played_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `session_uid` (`session_uid`),
  KEY `game_id` (`game_id`),
  KEY `idx_gs_user` (`user_id`),
  KEY `idx_gs_member` (`member_account`),
  KEY `idx_gs_game_uid` (`game_uid`),
  KEY `idx_gs_user_game` (`user_id`,`game_uid`),
  CONSTRAINT `game_sessions_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `game_sessions_ibfk_2` FOREIGN KEY (`game_id`) REFERENCES `games` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;

-- games (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `games` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `provider_id` bigint unsigned DEFAULT NULL,
  `name` varchar(150) NOT NULL,
  `slug` varchar(100) NOT NULL,
  `category` varchar(50) NOT NULL,
  `category_id` bigint unsigned DEFAULT NULL,
  `game_uid` varchar(64) DEFAULT NULL,
  `game_type` varchar(40) DEFAULT NULL,
  `thumbnail_url` varchar(500) DEFAULT NULL,
  `rtp` decimal(5,2) DEFAULT NULL,
  `min_bet` decimal(18,2) DEFAULT '10.00',
  `max_bet` decimal(18,2) DEFAULT '100000.00',
  `is_featured` tinyint(1) DEFAULT '0',
  `is_active_web` tinyint(1) DEFAULT '1',
  `is_active_mobile` tinyint(1) DEFAULT '1',
  `is_active` tinyint(1) DEFAULT '1',
  `is_provably_fair` tinyint(1) DEFAULT '0',
  `sort_order` int DEFAULT '0',
  `play_count` int DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `slug` (`slug`),
  KEY `provider_id` (`provider_id`),
  KEY `idx_games_category` (`category`),
  KEY `idx_games_featured` (`is_featured`),
  KEY `idx_games_uid` (`game_uid`),
  KEY `idx_games_active` (`is_active`),
  KEY `idx_games_sort` (`sort_order`),
  KEY `idx_games_category_id` (`category_id`),
  CONSTRAINT `fk_games_category` FOREIGN KEY (`category_id`) REFERENCES `game_categories` (`id`) ON DELETE SET NULL,
  CONSTRAINT `games_ibfk_1` FOREIGN KEY (`provider_id`) REFERENCES `game_providers` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- payment_bin_rules (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `payment_bin_rules` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `provider_id` bigint unsigned DEFAULT NULL,
  `bin_from` varchar(8) NOT NULL,
  `bin_to` varchar(8) DEFAULT NULL,
  `card_brand` varchar(40) DEFAULT NULL,
  `country_code` char(2) DEFAULT NULL,
  `action` enum('allow','deny','route') NOT NULL DEFAULT 'allow',
  `priority` int DEFAULT '0',
  `is_active` tinyint(1) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_pbr_bin` (`bin_from`),
  KEY `provider_id` (`provider_id`),
  CONSTRAINT `payment_bin_rules_ibfk_1` FOREIGN KEY (`provider_id`) REFERENCES `payment_providers` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- payment_frontend_rules (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `payment_frontend_rules` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `method_id` bigint unsigned DEFAULT NULL,
  `country_code` char(2) DEFAULT NULL,
  `currency` varchar(10) DEFAULT NULL,
  `min_amount` decimal(18,2) DEFAULT '0.00',
  `max_amount` decimal(18,2) DEFAULT NULL,
  `display_order` int DEFAULT '0',
  `is_visible` tinyint(1) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_pfr_country` (`country_code`),
  KEY `method_id` (`method_id`),
  CONSTRAINT `payment_frontend_rules_ibfk_1` FOREIGN KEY (`method_id`) REFERENCES `payment_methods` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- payment_methods (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `payment_methods` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(80) NOT NULL,
  `code` varchar(40) NOT NULL,
  `method_type` enum('card','wallet','bank','crypto','upi','other') DEFAULT 'other',
  `logo_url` varchar(500) DEFAULT NULL,
  `supports_deposit` tinyint(1) DEFAULT '1',
  `supports_withdrawal` tinyint(1) DEFAULT '0',
  `min_amount` decimal(18,2) DEFAULT '0.00',
  `max_amount` decimal(18,2) DEFAULT NULL,
  `currencies` varchar(255) DEFAULT NULL,
  `countries` text,
  -- Where the PLAYER SENDS money for a manual deposit. The deposit page has to
  -- show these, or the player is asked to pay with no account to pay into.
  `account_name` varchar(120) DEFAULT NULL,
  `account_number` varchar(64) DEFAULT NULL,
  `ifsc_code` varchar(20) DEFAULT NULL,
  `bank_name` varchar(120) DEFAULT NULL,
  `branch_name` varchar(120) DEFAULT NULL,
  `upi_id` varchar(120) DEFAULT NULL,
  `qr_image_url` varchar(500) DEFAULT NULL,
  -- Crypto methods: the chain/token label and the receiving wallet address.
  `crypto_network` varchar(40) DEFAULT NULL,
  `wallet_address` varchar(191) DEFAULT NULL,
  `instructions` text,
  `is_active` tinyint(1) DEFAULT '1',
  `sort_order` int DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pm_code` (`code`),
  KEY `idx_pm_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- payment_providers (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `payment_providers` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(80) NOT NULL,
  `code` varchar(40) NOT NULL,
  `api_endpoint` varchar(500) DEFAULT NULL,
  `credentials` json DEFAULT NULL,
  `supports_deposit` tinyint(1) DEFAULT '1',
  `supports_withdrawal` tinyint(1) DEFAULT '0',
  `deposit_countries` text,
  `withdrawal_countries` text,
  `currencies` varchar(255) DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pp_code` (`code`),
  KEY `idx_pp_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- platform_settings (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `platform_settings` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `setting_key` varchar(100) NOT NULL,
  `setting_value` json NOT NULL,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `setting_key` (`setting_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;



-- promotion_posters (catalog, copied from live)
CREATE TABLE IF NOT EXISTS `promotion_posters` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `title` varchar(150) DEFAULT NULL,
  `image_url` varchar(500) NOT NULL,
  `link_url` varchar(500) DEFAULT NULL,
  `layout` varchar(20) NOT NULL DEFAULT 'poster',
  `description` text,
  `button_text` varchar(60) DEFAULT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  `status` enum('draft','active') DEFAULT 'draft',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;


-- transactions (demo-owned)
CREATE TABLE IF NOT EXISTS `transactions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `type` enum('deposit','withdrawal','bonus_credit','bet_settlement','refund','adjustment') NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `currency` varchar(10) DEFAULT 'INR',
  `status` enum('pending','processing','completed','failed','rejected','cancelled') DEFAULT 'pending',
  `payment_method` varchar(50) DEFAULT NULL,
  `provider_id` bigint unsigned DEFAULT NULL,
  `provider_payment_id` varchar(120) DEFAULT NULL,
  `payment_provider` varchar(50) DEFAULT NULL,
  `reference_number` varchar(255) DEFAULT NULL,
  `payment_proof_url` varchar(500) DEFAULT NULL,
  `bonus_id` bigint unsigned DEFAULT NULL,
  `fraud_score` int DEFAULT '0',
  `metadata` json DEFAULT NULL,
  `notes` text,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `error_message` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_tx_user` (`user_id`),
  KEY `idx_tx_type_status` (`type`,`status`),
  KEY `idx_tx_created` (`created_at`),
  KEY `idx_tx_provider_payment` (`provider_payment_id`),
  CONSTRAINT `transactions_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;

-- user_bonuses (demo-owned)
CREATE TABLE IF NOT EXISTS `user_bonuses` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `bonus_id` bigint unsigned DEFAULT NULL,
  `amount` decimal(18,2) NOT NULL,
  `wagering_required` decimal(18,2) DEFAULT '0.00',
  `wagering_completed` decimal(18,2) DEFAULT '0.00',
  `credit_target` enum('bonus','main') DEFAULT 'bonus',
  `award_mode` enum('locked','pending') NOT NULL DEFAULT 'locked',
  `source` enum('joining','deposit','referral','game','cashback','promo','manual') NOT NULL DEFAULT 'manual',
  `transaction_id` bigint unsigned DEFAULT NULL,
  `granted_by` bigint unsigned DEFAULT NULL,
  `notes` varchar(255) DEFAULT NULL,
  `status` enum('pending','active','completed','expired','forfeited') DEFAULT 'pending',
  `expires_at` datetime DEFAULT NULL,
  `completed_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_bonuses_user` (`user_id`),
  KEY `idx_user_bonuses_bonus` (`bonus_id`),
  KEY `idx_user_bonuses_source` (`source`),
  KEY `idx_user_bonuses_user_bonus` (`user_id`,`bonus_id`),
  CONSTRAINT `user_bonuses_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `user_bonuses_ibfk_2` FOREIGN KEY (`bonus_id`) REFERENCES `bonuses` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;

-- user_settings (demo-owned)
CREATE TABLE IF NOT EXISTS `user_settings` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `gender` enum('male','female','other','prefer_not_to_say') DEFAULT NULL,
  `phone_verified` tinyint(1) DEFAULT '0',
  `two_factor_enabled` tinyint(1) DEFAULT '0',
  `two_factor_secret` varchar(255) DEFAULT NULL,
  `affiliate_id` bigint unsigned DEFAULT NULL,
  `agent_id` bigint unsigned DEFAULT NULL,
  `referral_code` varchar(20) DEFAULT NULL,
  `referred_by` bigint unsigned DEFAULT NULL,
  `fraud_score` int DEFAULT '0',
  `risk_level` enum('low','medium','high') DEFAULT 'low',
  `vip_level` int DEFAULT '0',
  `is_demo` tinyint(1) DEFAULT '0',
  `demo_expires_at` datetime DEFAULT NULL,
  `website_language` varchar(10) DEFAULT 'en',
  `communication_language` varchar(10) DEFAULT 'en',
  `currency` varchar(10) DEFAULT 'INR',
  `registration_path` enum('direct') DEFAULT 'direct',
  `preferred_game_type` varchar(50) DEFAULT NULL,
  `typical_bet_range` varchar(20) DEFAULT NULL,
  `ai_voice_executive_id` varchar(50) DEFAULT NULL,
  `notifications_enabled` tinyint(1) DEFAULT '1',
  `marketing_opt_in` tinyint(1) DEFAULT '0',
  `settings` json DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `affiliate_link_id` bigint unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_settings_user` (`user_id`),
  UNIQUE KEY `uk_user_settings_referral_code` (`referral_code`),
  KEY `idx_user_settings_referred_by` (`referred_by`),
  KEY `idx_us_agent` (`agent_id`),
  CONSTRAINT `user_settings_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;

-- users (demo-owned)
CREATE TABLE IF NOT EXISTS `users` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `username` varchar(255) DEFAULT NULL,
  `country_code` char(2) DEFAULT NULL,
  `state` varchar(60) DEFAULT NULL,
  `signup_ip` varchar(45) DEFAULT NULL,
  `created_by` bigint unsigned DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `password_hash` varchar(255) DEFAULT NULL,
  `full_name` varchar(100) DEFAULT NULL,
  `role` enum('user','admin') NOT NULL DEFAULT 'user',
  `staff_group_id` bigint unsigned DEFAULT NULL,
  `account_status` enum('active','inactive','suspended','blocked') DEFAULT 'active',
  `last_login_at` datetime DEFAULT NULL,
  -- Most recently issued login token id; a newer login invalidates older sessions.
  `active_session_id` varchar(64) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`),
  UNIQUE KEY `phone` (`phone`),
  KEY `idx_users_phone` (`phone`),
  KEY `idx_users_status` (`account_status`),
  KEY `idx_users_country` (`country_code`),
  KEY `idx_users_role` (`role`),
  KEY `idx_users_signup_ip` (`signup_ip`),
  KEY `idx_users_created_at` (`created_at`),
  KEY `idx_users_staff_group` (`staff_group_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;

-- wallets (demo-owned)
CREATE TABLE IF NOT EXISTS `wallets` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `main_balance` decimal(18,2) DEFAULT '0.00',
  `bonus_balance` decimal(18,2) DEFAULT '0.00',
  `sports_bonus_balance` decimal(18,2) DEFAULT '0.00',
  `exposure_balance` decimal(18,2) DEFAULT '0.00',
  `locked_balance` decimal(18,2) DEFAULT '0.00',
  `wagering_balance` decimal(18,2) DEFAULT '0.00',
  `currency` varchar(10) DEFAULT 'INR',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wallet_user` (`user_id`),
  CONSTRAINT `wallets_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;

-- withdrawal_stages (demo-owned)
CREATE TABLE IF NOT EXISTS `withdrawal_stages` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `transaction_id` bigint unsigned NOT NULL,
  `stage` enum('account_verification','duplicate_check','wagering_compliance','final_approval','payment_processing') NOT NULL,
  `status` enum('pending','passed','failed','review') DEFAULT 'pending',
  `details` json DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `transaction_id` (`transaction_id`),
  CONSTRAINT `withdrawal_stages_ibfk_1` FOREIGN KEY (`transaction_id`) REFERENCES `transactions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci AUTO_INCREMENT=900000000;

-- -----------------------------------------------------------------------------
-- demo_meta: bookkeeping. Written last, so a half-finished import is never
-- mistaken for a ready demo database (re-run the file to finish it).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `demo_meta` (
  `meta_key` varchar(64) NOT NULL,
  `meta_value` text,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`meta_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO `demo_meta` (`meta_key`, `meta_value`) VALUES
  ('environment', 'demo'),
  ('created_at', DATE_FORMAT(NOW(), '%Y-%m-%dT%H:%i:%s+05:30')),
  ('id_offset', '900000000');

SET FOREIGN_KEY_CHECKS = @OLD_FOREIGN_KEY_CHECKS;
SET time_zone = @OLD_TIME_ZONE;

-- -----------------------------------------------------------------------------
-- Access for the API's MySQL login (MYSQL_USER in the server's api/.env).
-- Skip this if the API connects as root. Otherwise, as root, look up the
-- host part of that login (it is not 'localhost' when MYSQL_HOST is an IP):
--
--   SELECT user, host FROM mysql.user WHERE user = 'APP_USER';
--
-- and grant it the demo database once per host listed:
--
-- GRANT ALL PRIVILEGES ON `mahakalworld_demo`.* TO 'APP_USER'@'<host>';
-- FLUSH PRIVILEGES;
-- -----------------------------------------------------------------------------
