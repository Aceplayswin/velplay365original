-- Card layout columns: image on one side, text on the other.
--
-- Adds three columns to both `banners` (home hero carousel) and
-- `promotion_posters` (/promotions page). No existing column or row is
-- dropped or changed; existing rows get layout 'poster' and look exactly as
-- before.
--
--   layout       'poster' (image only, full width — the original look),
--                'image_left' or 'image_right' (split card)
--   description  text shown beside the image in a split card
--   button_text  call-to-action label in a split card
--
-- Safe to run more than once, and safe if a deploy already ran
-- `manage.py ensure_card_layout_columns`: each step checks first and skips a
-- column that already exists.
--
--   mysql -u <user> -p <database> < api/database/2026-12-12_card_layout_columns.sql
--
-- Run it on the live database. The demo database copies the columns from
-- live on its next schema sync (manage.py demo_db sync).

-- `banners`
SET @add_bn_layout := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `banners` ADD COLUMN `layout` varchar(20) NOT NULL DEFAULT ''poster'' AFTER `link_url`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'banners'
    AND COLUMN_NAME = 'layout'
);
PREPARE add_bn_layout FROM @add_bn_layout;
EXECUTE add_bn_layout;
DEALLOCATE PREPARE add_bn_layout;

SET @add_bn_description := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `banners` ADD COLUMN `description` text AFTER `layout`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'banners'
    AND COLUMN_NAME = 'description'
);
PREPARE add_bn_description FROM @add_bn_description;
EXECUTE add_bn_description;
DEALLOCATE PREPARE add_bn_description;

SET @add_bn_button_text := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `banners` ADD COLUMN `button_text` varchar(60) DEFAULT NULL AFTER `description`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'banners'
    AND COLUMN_NAME = 'button_text'
);
PREPARE add_bn_button_text FROM @add_bn_button_text;
EXECUTE add_bn_button_text;
DEALLOCATE PREPARE add_bn_button_text;

-- `promotion_posters`
SET @add_pp_layout := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `promotion_posters` ADD COLUMN `layout` varchar(20) NOT NULL DEFAULT ''poster'' AFTER `link_url`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'promotion_posters'
    AND COLUMN_NAME = 'layout'
);
PREPARE add_pp_layout FROM @add_pp_layout;
EXECUTE add_pp_layout;
DEALLOCATE PREPARE add_pp_layout;

SET @add_pp_description := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `promotion_posters` ADD COLUMN `description` text AFTER `layout`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'promotion_posters'
    AND COLUMN_NAME = 'description'
);
PREPARE add_pp_description FROM @add_pp_description;
EXECUTE add_pp_description;
DEALLOCATE PREPARE add_pp_description;

SET @add_pp_button_text := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `promotion_posters` ADD COLUMN `button_text` varchar(60) DEFAULT NULL AFTER `description`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'promotion_posters'
    AND COLUMN_NAME = 'button_text'
);
PREPARE add_pp_button_text FROM @add_pp_button_text;
EXECUTE add_pp_button_text;
DEALLOCATE PREPARE add_pp_button_text;
