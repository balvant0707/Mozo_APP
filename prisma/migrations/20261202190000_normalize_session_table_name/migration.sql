-- Normalize the physical session table name required by Shopify's Prisma
-- session storage. Handle either legacy casing without dropping stored rows.
SET @has_lower_session = (
  SELECT COUNT(*)
  FROM information_schema.tables
  WHERE table_schema = DATABASE() AND table_name = 'session'
);
SET @has_upper_session = (
  SELECT COUNT(*)
  FROM information_schema.tables
  WHERE table_schema = DATABASE() AND table_name = 'Session'
);
SET @rename_sql = IF(
  @has_lower_session = 0 AND @has_upper_session > 0,
  'RENAME TABLE `Session` TO `session`',
  'SELECT 1'
);
PREPARE normalize_session_table FROM @rename_sql;
EXECUTE normalize_session_table;
DEALLOCATE PREPARE normalize_session_table;

CREATE TABLE IF NOT EXISTS `session` (
    `id` VARCHAR(191) NOT NULL,
    `shop` VARCHAR(191) NOT NULL,
    `state` VARCHAR(191) NOT NULL,
    `isOnline` BOOLEAN NOT NULL DEFAULT false,
    `scope` VARCHAR(191) NULL,
    `expires` DATETIME(3) NULL,
    `accessToken` TEXT NOT NULL,
    `userId` BIGINT NULL,
    `firstName` VARCHAR(191) NULL,
    `lastName` VARCHAR(191) NULL,
    `email` VARCHAR(191) NULL,
    `accountOwner` BOOLEAN NOT NULL DEFAULT false,
    `locale` VARCHAR(191) NULL,
    `collaborator` BOOLEAN NULL DEFAULT false,
    `emailVerified` BOOLEAN NULL DEFAULT false,
    `refreshToken` TEXT NULL,
    `refreshTokenExpires` DATETIME(3) NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
