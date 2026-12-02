-- Shopify's Prisma session adapter probes the physical table named `session`.
-- MySQL may have created `Session` from the original Prisma model instead.
SET @session_table_exists = (
    SELECT COUNT(*)
    FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_name = 'session'
);
SET @Session_table_exists = (
    SELECT COUNT(*)
    FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_name = 'Session'
);
SET @session_migration = IF(
    @session_table_exists = 0 AND @Session_table_exists > 0,
    'RENAME TABLE `Session` TO `session`',
    IF(
        @session_table_exists = 0,
        'CREATE TABLE `session` (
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
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
        'SELECT 1'
    )
);
PREPARE session_migration_stmt FROM @session_migration;
EXECUTE session_migration_stmt;
DEALLOCATE PREPARE session_migration_stmt;
