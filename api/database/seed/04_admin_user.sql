-- Seed: the Platform Admin login (admin@mw2026.com), same password as production.
-- Change the password after first login on a new server if it should differ.
-- Loaded once into an empty database, after init.sql. INSERT IGNORE skips rows already there.
SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

INSERT IGNORE INTO `users` (`id`, `username`, `country_code`, `state`, `signup_ip`, `created_by`, `phone`, `password_hash`, `full_name`, `role`, `staff_group_id`, `account_status`, `last_login_at`, `active_session_id`, `created_at`, `updated_at`) VALUES (1,'admin@mw2026.com',NULL,NULL,NULL,NULL,NULL,'$2b$12$La5kRFu17AHWGTujPAtF2OZ0okJlCjFDJ8w.yHhxbbEBBCQ7nWTiy','Platform Admin','admin',NULL,'active',NULL,NULL,'2026-09-02 18:27:59','2026-12-18 18:20:29');

SET FOREIGN_KEY_CHECKS = 1;
