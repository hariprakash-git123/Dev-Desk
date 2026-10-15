/**
 * Manual smoke test: checks a few URLs over the real network with the
 * production settings and prints the results. Run with:
 *   npx tsx packages/monitoring/scripts/smoke.ts [url ...]
 */
import { checkUrl } from '../src/check';

const urls =
  process.argv.length > 2
    ? process.argv.slice(2)
    : [
        'https://example.com/',
        'http://example.com/', // redirects to https on some networks
        'https://httpstat.us/503',
        'http://localhost/',
        'http://169.254.169.254/latest/meta-data/',
        'https://does-not-exist.invalid/',
      ];

for (const url of urls) {
  const result = await checkUrl(url);
  console.log(
    `${result.outcome.padEnd(4)} ${String(result.statusCode ?? '-').padEnd(4)} ${String(result.responseMs ?? '-').padStart(5)} ms  ${url}${result.failureReason ? `  (${result.failureReason})` : ''}`,
  );
}
