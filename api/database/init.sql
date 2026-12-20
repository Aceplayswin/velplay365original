-- Baseline schema only: no rows. Loaded once into an EMPTY database.
-- Required starting data (game providers, categories, games, admin login)
-- lives in database/seed/*.sql and is loaded right after this file.
-- Every later schema change is a Django migration in core/migrations.

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

DROP TABLE IF EXISTS `affiliate_clicks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_clicks` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `link_id` bigint unsigned DEFAULT NULL,
  `sub_id` varchar(60) DEFAULT NULL,
  `ip_address` varchar(45) DEFAULT NULL,
  `user_agent` text,
  `referrer_url` varchar(500) DEFAULT NULL,
  `country_code` char(2) DEFAULT NULL,
  `converted` tinyint(1) DEFAULT '0',
  `converted_user_id` bigint unsigned DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_afc_aff_created` (`affiliate_id`,`created_at`),
  KEY `idx_afc_link_created` (`link_id`,`created_at`),
  KEY `idx_afc_ip_created` (`ip_address`,`created_at`),
  CONSTRAINT `affiliate_clicks_ibfk_1` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE,
  CONSTRAINT `affiliate_clicks_ibfk_2` FOREIGN KEY (`link_id`) REFERENCES `affiliate_links` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_commission_ledger`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_commission_ledger` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `referral_id` bigint unsigned DEFAULT NULL,
  `source_affiliate_id` bigint unsigned DEFAULT NULL,
  `entry_type` enum('revenue_share','cpa','override','adjustment','clawback') NOT NULL,
  `base_kind` enum('ngr','ftd','network_commission','manual','net_deposit') NOT NULL,
  `base_amount` decimal(18,2) DEFAULT '0.00',
  `rate` decimal(6,2) DEFAULT '0.00',
  `amount` decimal(18,2) NOT NULL,
  `currency` varchar(10) DEFAULT 'INR',
  `status` enum('pending','approved','paid','rejected','clawed_back') DEFAULT 'pending',
  `period_start` date NOT NULL,
  `period_end` date NOT NULL,
  `payout_id` bigint unsigned DEFAULT NULL,
  `run_id` bigint unsigned DEFAULT NULL,
  `dedupe_key` varchar(120) NOT NULL,
  `notes` varchar(255) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `paid_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_alg_dedupe` (`affiliate_id`,`dedupe_key`),
  KEY `idx_alg_aff_status` (`affiliate_id`,`status`),
  KEY `idx_alg_payout` (`payout_id`),
  KEY `idx_alg_period` (`period_start`),
  CONSTRAINT `affiliate_commission_ledger_ibfk_1` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_commission_runs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_commission_runs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `period_start` date DEFAULT NULL,
  `period_end` date DEFAULT NULL,
  `status` enum('running','completed','failed') DEFAULT 'running',
  `trigger_source` enum('cron','admin') DEFAULT 'cron',
  `triggered_by` bigint unsigned DEFAULT NULL,
  `entries_written` int DEFAULT '0',
  `entries_skipped` int DEFAULT '0',
  `entries_approved` int DEFAULT '0',
  `total_amount` decimal(18,2) DEFAULT '0.00',
  `error` text,
  `started_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `finished_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_acr_started` (`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_commission_statements`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_commission_statements` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_creatives`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_creatives` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `title` varchar(150) NOT NULL,
  `asset_type` enum('banner','logo','video') DEFAULT 'banner',
  `file_url` varchar(500) NOT NULL,
  `thumbnail_url` varchar(500) DEFAULT NULL,
  `dimensions` varchar(20) DEFAULT NULL,
  `size_label` varchar(40) DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT '1',
  `sort_order` int DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_extras`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_extras` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `revshare_basis` varchar(20) NOT NULL DEFAULT 'ngr',
  `settlement_cycle` varchar(20) NOT NULL DEFAULT 'default',
  `settlement_days` varchar(100) DEFAULT NULL,
  `tier_locked` tinyint(1) NOT NULL DEFAULT '0',
  `website` varchar(255) DEFAULT NULL,
  `transactions_export` tinyint(1) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_affiliate_extras_affiliate` (`affiliate_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_fraud_flags`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_fraud_flags` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `referral_id` bigint unsigned DEFAULT NULL,
  `reason` varchar(255) NOT NULL,
  `rule_key` varchar(60) DEFAULT NULL,
  `risk_level` enum('low','medium','high','critical') DEFAULT 'medium',
  `status` enum('open','dismissed','actioned') DEFAULT 'open',
  `metadata` json DEFAULT NULL,
  `resolved_by` bigint unsigned DEFAULT NULL,
  `resolved_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_aff_flag_aff` (`affiliate_id`),
  KEY `idx_aff_flag_status` (`status`),
  CONSTRAINT `affiliate_fraud_flags_ibfk_1` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_kyc_documents`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_kyc_documents` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `document_type` enum('id_proof','address_proof','company_registration','tax_certificate','bank_proof','selfie') NOT NULL,
  `file_url` varchar(500) DEFAULT NULL,
  `original_name` varchar(255) DEFAULT NULL,
  `status` enum('pending','approved','rejected') DEFAULT 'pending',
  `rejection_reason` text,
  `reviewed_by` bigint unsigned DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_akd_aff` (`affiliate_id`),
  CONSTRAINT `affiliate_kyc_documents_ibfk_1` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_links`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_links` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `code` varchar(32) NOT NULL,
  `name` varchar(150) NOT NULL,
  `sub_id` varchar(80) DEFAULT NULL,
  `target_path` varchar(255) DEFAULT '/',
  `is_active` tinyint(1) DEFAULT '1',
  `clicks_count` int DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `clicks` int NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_afl_code` (`code`),
  KEY `idx_afl_aff` (`affiliate_id`),
  KEY `idx_afl_aff_active` (`affiliate_id`,`is_active`),
  CONSTRAINT `affiliate_links_ibfk_1` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_login_challenges`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_login_challenges` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `challenge_token` varchar(64) NOT NULL,
  `purpose` enum('2fa','reset') NOT NULL,
  `attempts` int DEFAULT '0',
  `expires_at` datetime NOT NULL,
  `consumed_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_alc_token` (`challenge_token`),
  KEY `idx_alc_aff` (`affiliate_id`),
  CONSTRAINT `affiliate_login_challenges_ibfk_1` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_manager_assignments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_manager_assignments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `manager_id` bigint unsigned NOT NULL,
  `affiliate_id` bigint unsigned NOT NULL,
  `assigned_by` bigint unsigned DEFAULT NULL,
  `assigned_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ama_affiliate` (`affiliate_id`),
  KEY `idx_ama_manager` (`manager_id`),
  CONSTRAINT `fk_ama_affiliate` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ama_manager` FOREIGN KEY (`manager_id`) REFERENCES `affiliate_managers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_managers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_managers` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `login_id` varchar(100) NOT NULL,
  `name` varchar(100) NOT NULL,
  `email` varchar(255) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `password_hash` varchar(255) NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'active',
  `commission_rate` decimal(5,2) NOT NULL DEFAULT '0.00',
  `commission_model` varchar(40) NOT NULL DEFAULT 'none',
  `active_session_id` varchar(64) DEFAULT NULL,
  `last_login_at` datetime DEFAULT NULL,
  `created_by` bigint unsigned DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_affiliate_managers_login` (`login_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_payout_methods`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_payout_methods` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `method_type` enum('bank','upi','crypto') NOT NULL,
  `label` varchar(100) DEFAULT NULL,
  `details` json DEFAULT NULL,
  `masked_details` varchar(120) DEFAULT NULL,
  `is_primary` tinyint(1) DEFAULT '0',
  `is_verified` tinyint(1) DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_apm_aff` (`affiliate_id`),
  CONSTRAINT `affiliate_payout_methods_ibfk_1` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_payouts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_payouts` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `currency` varchar(10) DEFAULT 'INR',
  `method_id` bigint unsigned DEFAULT NULL,
  `method_label` varchar(120) DEFAULT NULL,
  `method_details` varchar(255) DEFAULT NULL,
  `status` enum('requested','pending','approved','paid','rejected') NOT NULL DEFAULT 'pending',
  `reference` varchar(120) DEFAULT NULL,
  `rejection_reason` varchar(500) DEFAULT NULL,
  `requested_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `processed_at` datetime DEFAULT NULL,
  `processed_by` bigint unsigned DEFAULT NULL,
  `notes` text,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `payout_method_id` bigint unsigned DEFAULT NULL,
  `method` varchar(120) DEFAULT NULL,
  `note` text,
  `reviewed_by` bigint unsigned DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_afp_aff` (`affiliate_id`),
  KEY `idx_afp_status` (`status`),
  CONSTRAINT `affiliate_payouts_ibfk_1` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_player_assignments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_player_assignments` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliate_referrals`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliate_referrals` (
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
  `qualified_at` datetime DEFAULT NULL,
  `status` enum('active','dormant','blocked') DEFAULT 'active',
  `last_active_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_afr_user` (`user_id`),
  KEY `idx_afr_aff` (`affiliate_id`),
  KEY `idx_afr_aff_ftd` (`affiliate_id`,`first_deposit_at`),
  CONSTRAINT `affiliate_referrals_ibfk_1` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE,
  CONSTRAINT `affiliate_referrals_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `affiliates`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `affiliates` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(20) NOT NULL,
  `username` varchar(50) DEFAULT NULL,
  `name` varchar(100) NOT NULL,
  `email` varchar(255) DEFAULT NULL,
  `password_hash` varchar(255) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `company_name` varchar(150) DEFAULT NULL,
  `commission_tier` int DEFAULT '1',
  `tier_label` varchar(20) DEFAULT 'Bronze',
  `commission_type` enum('revenue_share','cpa','hybrid') DEFAULT 'revenue_share',
  `commission_rate` decimal(5,2) DEFAULT '0.00',
  `cpa_amount` decimal(18,2) DEFAULT '0.00',
  `hybrid_cpa_days` int DEFAULT '0',
  `override_rate` decimal(5,2) DEFAULT '0.00',
  `parent_affiliate_id` bigint unsigned DEFAULT NULL,
  `total_referrals` int DEFAULT '0',
  `total_commission` decimal(18,2) DEFAULT '0.00',
  `payout_threshold` decimal(18,2) DEFAULT '0.00',
  `min_deposit` decimal(18,2) DEFAULT '0.00',
  `min_redeposits` int DEFAULT '0',
  `qualification_period_days` int DEFAULT '0',
  `pending_commission` decimal(18,2) DEFAULT '0.00',
  `approved_commission` decimal(18,2) DEFAULT '0.00',
  `paid_commission` decimal(18,2) DEFAULT '0.00',
  `ngr_carry_forward` decimal(18,2) DEFAULT '0.00',
  `is_active` tinyint(1) DEFAULT '1',
  `status` enum('pending','info_requested','approved','rejected','suspended') DEFAULT 'pending',
  `two_factor_enabled` tinyint(1) DEFAULT '0',
  `two_factor_secret` varchar(255) DEFAULT NULL,
  `two_factor_confirmed_at` datetime DEFAULT NULL,
  `kyc_status` enum('none','pending','verified','rejected') DEFAULT 'none',
  `onboarding_complete` tinyint(1) DEFAULT '0',
  `terms_accepted_at` datetime DEFAULT NULL,
  `timezone` varchar(64) DEFAULT 'Asia/Kolkata',
  `currency` varchar(10) DEFAULT 'INR',
  `notification_prefs` json DEFAULT NULL,
  `traffic_source` varchar(60) DEFAULT NULL,
  `expected_volume` varchar(40) DEFAULT NULL,
  `payment_preference` varchar(40) DEFAULT NULL,
  `application_notes` text,
  `rejection_reason` varchar(500) DEFAULT NULL,
  `applied_at` datetime DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `approved_by` bigint unsigned DEFAULT NULL,
  `last_login_at` datetime DEFAULT NULL,
  `active_session_id` varchar(64) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `website` varchar(255) DEFAULT NULL,
  `notes` text,
  `total_payout` decimal(18,2) NOT NULL DEFAULT '0.00',
  `reviewed_by` bigint unsigned DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `onboarding_terms_at` datetime DEFAULT NULL,
  `onboarding_payout_at` datetime DEFAULT NULL,
  `onboarding_kyc_at` datetime DEFAULT NULL,
  `onboarding_complete_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`),
  UNIQUE KEY `username` (`username`),
  KEY `idx_aff_status` (`status`),
  KEY `idx_aff_parent` (`parent_affiliate_id`),
  KEY `idx_aff_email` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `agent_settlements`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `agent_settlements` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `agent_id` bigint unsigned NOT NULL,
  `counterparty_type` enum('agent','player') NOT NULL,
  `counterparty_id` bigint unsigned NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `pl_before` decimal(18,2) DEFAULT '0.00',
  `pl_after` decimal(18,2) DEFAULT '0.00',
  `period_start` date DEFAULT NULL,
  `period_end` date DEFAULT NULL,
  `note` varchar(255) DEFAULT NULL,
  `settled_by` bigint unsigned DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_as_agent` (`agent_id`,`created_at`),
  KEY `idx_as_counterparty` (`counterparty_type`,`counterparty_id`),
  CONSTRAINT `agent_settlements_ibfk_1` FOREIGN KEY (`agent_id`) REFERENCES `agents` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `agent_transfers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `agent_transfers` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `agent_id` bigint unsigned NOT NULL,
  `counterparty_type` enum('agent','player') NOT NULL,
  `counterparty_id` bigint unsigned NOT NULL,
  `direction` enum('down','up') NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `agent_balance_after` decimal(18,2) DEFAULT NULL,
  `counterparty_balance_after` decimal(18,2) DEFAULT NULL,
  `remark` varchar(255) DEFAULT NULL,
  `performed_by` bigint unsigned DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_at_agent` (`agent_id`,`created_at`),
  KEY `idx_at_counterparty` (`counterparty_type`,`counterparty_id`,`created_at`),
  CONSTRAINT `agent_transfers_ibfk_1` FOREIGN KEY (`agent_id`) REFERENCES `agents` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `agents`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `agents` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL,
  `code` varchar(20) NOT NULL,
  `username` varchar(50) DEFAULT NULL,
  `password_hash` varchar(255) DEFAULT NULL,
  `name` varchar(100) NOT NULL,
  `parent_agent_id` bigint unsigned DEFAULT NULL,
  `level` enum('super_admin','admin','super_master','master','agent') NOT NULL DEFAULT 'agent',
  `depth` int NOT NULL DEFAULT '1',
  `tree_path` varchar(255) DEFAULT NULL,
  `commission_rate` decimal(5,2) DEFAULT '10.00',
  `commission_type` enum('revenue_share','cpa','hybrid') DEFAULT 'revenue_share',
  `credit_reference` decimal(18,2) DEFAULT '0.00',
  `balance` decimal(18,2) DEFAULT '0.00',
  `exposure` decimal(18,2) DEFAULT '0.00',
  `partnership` decimal(5,2) DEFAULT '0.00',
  `total_players` int DEFAULT '0',
  `total_commission` decimal(18,2) DEFAULT '0.00',
  `settled_pl` decimal(18,2) DEFAULT '0.00',
  `unsettled_pl` decimal(18,2) DEFAULT '0.00',
  `pending_commission` decimal(18,2) DEFAULT '0.00',
  `is_active` tinyint(1) DEFAULT '1',
  `status` enum('pending','info_requested','active','approved','rejected','suspended','locked','closed') NOT NULL DEFAULT 'approved',
  `bet_locked` tinyint(1) DEFAULT '0',
  `user_locked` tinyint(1) DEFAULT '0',
  `must_change_password` tinyint(1) DEFAULT '0',
  `timezone` varchar(64) DEFAULT 'Asia/Kolkata',
  `currency` varchar(10) DEFAULT 'INR',
  `contact_email` varchar(255) DEFAULT NULL,
  `contact_phone` varchar(20) DEFAULT NULL,
  `company_name` varchar(150) DEFAULT NULL,
  `market_region` varchar(80) DEFAULT NULL,
  `expected_volume` varchar(40) DEFAULT NULL,
  `experience` varchar(40) DEFAULT NULL,
  `application_notes` text,
  `requested_parent_code` varchar(20) DEFAULT NULL,
  `rejection_reason` varchar(500) DEFAULT NULL,
  `applied_at` datetime DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `approved_by` bigint unsigned DEFAULT NULL,
  `last_login_at` datetime DEFAULT NULL,
  `last_login_ip` varchar(45) DEFAULT NULL,
  `active_session_id` varchar(64) DEFAULT NULL,
  `created_by` bigint unsigned DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `email` varchar(255) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `credit_limit` decimal(18,2) NOT NULL DEFAULT '0.00',
  `credit_balance` decimal(18,2) NOT NULL DEFAULT '0.00',
  `notes` text,
  `reviewed_by` bigint unsigned DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`),
  UNIQUE KEY `username` (`username`),
  KEY `idx_agents_parent` (`parent_agent_id`),
  KEY `idx_agents_path` (`tree_path`),
  KEY `idx_agents_status` (`status`),
  KEY `idx_agents_email` (`contact_email`),
  KEY `idx_agents_requested_parent` (`requested_parent_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `banners`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `banners` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `bets`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bets` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `blocked_ips`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `blocked_ips` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `ip_address` varchar(45) NOT NULL,
  `status` enum('block','allow') NOT NULL DEFAULT 'block',
  `reason` varchar(100) DEFAULT NULL,
  `comments` varchar(255) DEFAULT NULL,
  `blocked_by` bigint unsigned DEFAULT NULL,
  `expires_at` datetime DEFAULT NULL,
  `is_permanent` tinyint(1) DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_blocked_ip` (`ip_address`),
  KEY `idx_blocked_ips_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `bonus_excluded_affiliates`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bonus_excluded_affiliates` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `bonus_id` bigint unsigned NOT NULL,
  `affiliate_id` bigint unsigned NOT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_bea` (`bonus_id`,`affiliate_id`),
  KEY `idx_bea_affiliate` (`affiliate_id`),
  CONSTRAINT `bonus_excluded_affiliates_ibfk_1` FOREIGN KEY (`bonus_id`) REFERENCES `bonuses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `bonus_providers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bonus_providers` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `bonus_translations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bonus_translations` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `bonuses`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bonuses` (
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
  `affiliate_rule` varchar(10) NOT NULL DEFAULT 'exclude',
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `faqs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `faqs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `question` varchar(300) NOT NULL,
  `answer` text NOT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  `status` enum('draft','active') DEFAULT 'active',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `game_categories`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `game_categories` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `game_providers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `game_providers` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `game_rounds`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `game_rounds` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `game_sessions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `game_sessions` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `games`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `games` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `manual_wallet_adjustments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `manual_wallet_adjustments` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `notifications`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `notifications` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL,
  `admin_id` bigint unsigned DEFAULT NULL,
  `affiliate_id` bigint unsigned DEFAULT NULL,
  `type` varchar(50) NOT NULL,
  `title` varchar(255) DEFAULT NULL,
  `message` text,
  `is_read` tinyint(1) DEFAULT '0',
  `metadata` json DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_notif_user` (`user_id`),
  KEY `idx_notif_admin` (`admin_id`),
  KEY `idx_notif_affiliate` (`affiliate_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `payment_bin_rules`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_bin_rules` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `payment_frontend_rules`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_frontend_rules` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `payment_methods`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_methods` (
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
  `account_name` varchar(120) DEFAULT NULL,
  `account_number` varchar(64) DEFAULT NULL,
  `ifsc_code` varchar(20) DEFAULT NULL,
  `bank_name` varchar(120) DEFAULT NULL,
  `branch_name` varchar(120) DEFAULT NULL,
  `upi_id` varchar(120) DEFAULT NULL,
  `qr_image_url` varchar(500) DEFAULT NULL,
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `payment_providers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_providers` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `platform_settings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `platform_settings` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `setting_key` varchar(100) NOT NULL,
  `setting_value` json NOT NULL,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `setting_key` (`setting_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `player_bank_accounts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `player_bank_accounts` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `promotion_posters`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `promotion_posters` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `staff_group_permissions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_group_permissions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `group_id` bigint unsigned NOT NULL,
  `module` varchar(60) NOT NULL,
  `permission` varchar(60) NOT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_sgp` (`group_id`,`module`,`permission`),
  CONSTRAINT `staff_group_permissions_ibfk_1` FOREIGN KEY (`group_id`) REFERENCES `staff_groups` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `staff_groups`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_groups` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(80) NOT NULL,
  `description` varchar(255) DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT '1',
  `created_by` bigint unsigned DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_staff_groups_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `super_admin_webhook_nonces`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `super_admin_webhook_nonces` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `key_id` varchar(64) NOT NULL,
  `nonce` varchar(96) NOT NULL,
  `created_at` datetime(6) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_sawn_key_nonce` (`key_id`,`nonce`),
  KEY `idx_sawn_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `transactions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `transactions` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `user_bonuses`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `user_bonuses` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `user_settings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `user_settings` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `users` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `wallets`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `wallets` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

DROP TABLE IF EXISTS `withdrawal_stages`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `withdrawal_stages` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `transaction_id` bigint unsigned NOT NULL,
  `stage` enum('account_verification','duplicate_check','wagering_compliance','final_approval','payment_processing') NOT NULL,
  `status` enum('pending','passed','failed','review') DEFAULT 'pending',
  `details` json DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `transaction_id` (`transaction_id`),
  CONSTRAINT `withdrawal_stages_ibfk_1` FOREIGN KEY (`transaction_id`) REFERENCES `transactions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

-- Helper procedures used by older schema upgrade scripts.
/*!50003 DROP PROCEDURE IF EXISTS `_bo_add_column` */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
CREATE DEFINER=`mw`@`localhost` PROCEDURE `_bo_add_column`(
  IN tbl VARCHAR(64), IN col VARCHAR(64), IN ddl VARCHAR(512)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tbl AND COLUMN_NAME = col
  ) THEN
    SET @sql = CONCAT('ALTER TABLE `', tbl, '` ADD COLUMN ', ddl);
    PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
  END IF;
END ;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!50003 DROP PROCEDURE IF EXISTS `_bo_add_index` */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
CREATE DEFINER=`mw`@`localhost` PROCEDURE `_bo_add_index`(
  IN tbl VARCHAR(64), IN idx VARCHAR(64), IN cols VARCHAR(255)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tbl AND INDEX_NAME = idx
  ) THEN
    SET @sql = CONCAT('ALTER TABLE `', tbl, '` ADD INDEX `', idx, '` (', cols, ')');
    PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
  END IF;
END ;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;
