import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma commands run from this package, but the .env file lives at the repository root.
// In CI and production DATABASE_URL is set directly and no .env file exists.
config({ path: '../../.env', quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
