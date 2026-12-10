# Database setup

This app uses MySQL through Prisma. Set `DATABASE_URL` in the local `.env` file and in the hosting provider's environment settings. Never commit `.env` or production credentials.

## Local XAMPP setup

1. Start MySQL in XAMPP.
2. Create the database with the MySQL client or phpMyAdmin:

   ```sql
   CREATE DATABASE mozo_app CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

3. Copy `.env.example` to `.env` and set `DATABASE_URL`. For XAMPP's default root account with no password, use `mysql://root@127.0.0.1:3306/mozo_app`. For a password, URL-encode special characters in it.
4. Apply the checked-in migrations and generate Prisma Client:

   ```powershell
   npm run setup
   ```

5. Check the migration state:

   ```powershell
   npm run db:migrate:status
   ```

The bootstrap migration creates missing tables with `IF NOT EXISTS` before the original column adjustment runs. It leaves tables and records that already exist in place.

## Schema changes

In development, create a migration from a schema change with:

```powershell
npm run db:migrate:dev -- --name describe_the_change
```

Commit both `prisma/schema.prisma` and the generated migration directory. Production and preview environments should apply committed migrations with `npm run db:migrate:deploy`; do not use `db push` or `migrate reset` against persistent data.

The deployment database URL must point to a MySQL server reachable from the deployment environment. `127.0.0.1` only works when MySQL runs beside the app, which is not true for Vercel deployments.
