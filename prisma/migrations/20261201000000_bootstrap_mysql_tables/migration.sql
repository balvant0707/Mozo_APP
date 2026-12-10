-- Bootstrap the tables required by the original 20261202120428_init migration.
-- That migration alters session/shop columns, so these CREATE IF NOT EXISTS
-- statements make a new database deployable while leaving existing data intact.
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

CREATE TABLE IF NOT EXISTS `shop` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shop` VARCHAR(191) NOT NULL,
    `accessToken` TEXT NULL,
    `installed` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(32) NULL DEFAULT 'installed',
    `ownerName` VARCHAR(255) NULL,
    `email` VARCHAR(320) NULL,
    `contactEmail` VARCHAR(320) NULL,
    `name` VARCHAR(255) NULL,
    `country` VARCHAR(100) NULL,
    `city` VARCHAR(100) NULL,
    `currency` VARCHAR(10) NULL,
    `phone` VARCHAR(50) NULL,
    `primaryDomain` VARCHAR(255) NULL,
    `plan` VARCHAR(100) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `onboardedAt` DATETIME(3) NULL,
    `uninstalledAt` DATETIME(3) NULL,
    `announcementEmailSentAt` DATETIME(3) NULL,
    `ordersInitializedAt` DATETIME(3) NULL,
    PRIMARY KEY (`id`),
    UNIQUE INDEX `Shop_shop_key` (`shop`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `OrderSnapshot` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shop` VARCHAR(191) NOT NULL,
    `orderGid` VARCHAR(191) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `fulfillmentStatus` VARCHAR(32) NULL,
    `createdAt` DATETIME(3) NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE INDEX `OrderSnapshot_shop_orderGid_key` (`shop`, `orderGid`),
    INDEX `OrderSnapshot_shop_fulfillmentStatus_createdAt_idx` (`shop`, `fulfillmentStatus`, `createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
