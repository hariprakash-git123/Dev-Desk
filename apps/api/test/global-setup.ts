import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { testDatabaseUrl } from './database-url';

/** Applies every migration to the test database before the suite runs. */
export default function setup() {
  const url = testDatabaseUrl();
  try {
    execSync('npx prisma migrate deploy', {
      cwd: fileURLToPath(new URL('../../../packages/database', import.meta.url)),
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  } catch (error) {
    const output = (error as { stderr?: Buffer }).stderr?.toString() ?? String(error);
    throw new Error(
      `Could not prepare the test database. Is Postgres running (docker compose up -d)?\n${output}`,
      { cause: error },
    );
  }
}
