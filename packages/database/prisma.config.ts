import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma commands run from this package, but the .env file lives at the repository root.
// In CI and production DATABASE_URL is set directly and no .env file exists.
config({ path: '../../.env', quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Migrations may use a separate role that owns the tables (production only;
  // see docs/deploy-oracle.md). A blank value counts as unset. Anything that
  // points the CLI at a specific database, such as the test setup, must set
  // both variables.
  datasource: { url: process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL || '' },
});
