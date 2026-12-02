CREATE TABLE `OrderSnapshot` (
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
