-- AlterTable
ALTER TABLE `session` MODIFY `accessToken` VARCHAR(191) NOT NULL,
    MODIFY `refreshToken` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `shop` MODIFY `accessToken` VARCHAR(191) NULL;
