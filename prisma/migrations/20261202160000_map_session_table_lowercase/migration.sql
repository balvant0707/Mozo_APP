-- Shopify's Prisma session adapter expects the physical table name `session`.
-- The earlier migration created `Session`; rename it without losing rows.
RENAME TABLE `Session` TO `session`;
