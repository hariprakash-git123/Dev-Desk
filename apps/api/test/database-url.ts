const DEFAULT_URL = 'postgresql://devdesk:devdesk@127.0.0.1:5432/devdesk_test';

/**
 * The database the tests erase between cases. Refuses anything whose name does
 * not end in _test, so a mistyped variable can never wipe real data.
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL ?? DEFAULT_URL;
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to run tests against "${name}": the database name must end in _test.`,
    );
  }
  return url;
}
