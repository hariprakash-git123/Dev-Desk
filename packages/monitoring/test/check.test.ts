import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkUrl, resolveTarget, type CheckOptions, type ResolvedAddress } from '../src/check';

/*
 * A real HTTP server on 127.0.0.1 stands in for websites. The production
 * policy blocks 127.0.0.1, so these tests pass a policy that allows exactly
 * that one address, and a resolver that maps invented names to it. Every
 * other address is judged by the real policy.
 */
let server: Server;
let port: number;
const seen: Array<{ path: string; host: string | undefined }> = [];

const routes: Record<
  string,
  (req: IncomingMessage) => { status: number; headers?: Record<string, string> }
> = {
  '/ok': () => ({ status: 200 }),
  '/created': () => ({ status: 204 }),
  '/not-modified': () => ({ status: 304 }),
  '/missing': () => ({ status: 404 }),
  '/broken': () => ({ status: 503 }),
  '/to-ok': () => ({ status: 302, headers: { location: '/ok' } }),
  '/to-other-host': () => ({ status: 301, headers: { location: `http://other.test:${port}/ok` } }),
  '/to-private': () => ({ status: 302, headers: { location: 'http://internal.test/admin' } }),
  '/to-metadata': () => ({
    status: 307,
    headers: { location: 'http://169.254.169.254/latest/meta-data/' },
  }),
  '/to-localhost': () => ({ status: 302, headers: { location: 'http://localhost/' } }),
  '/to-ftp': () => ({ status: 302, headers: { location: 'ftp://site.test/file' } }),
  '/loop': () => ({ status: 302, headers: { location: '/loop' } }),
};

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    seen.push({ path, host: req.headers.host });
    if (path === '/hang') return; // never answers
    if (path === '/body') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('secret text that must never be stored');
      return;
    }
    const route = routes[path];
    const answer = route ? route(req) : { status: 404 };
    res.writeHead(answer.status, answer.headers);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const dns: Record<string, ResolvedAddress[]> = {
  'site.test': [{ address: '127.0.0.1', family: 4 }],
  'other.test': [{ address: '127.0.0.1', family: 4 }],
  'internal.test': [{ address: '10.0.0.5', family: 4 }],
  // A public and a private answer together must still be refused.
  'mixed.test': [
    { address: '93.184.216.34', family: 4 },
    { address: '10.0.0.5', family: 4 },
  ],
  'metadata.test': [{ address: 'fd00:ec2::254', family: 6 }],
};
let resolutions: string[] = [];

const options = (extra: CheckOptions = {}): CheckOptions => ({
  resolve: async (hostname) => {
    resolutions.push(hostname);
    const answer = dns[hostname];
    if (!answer) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    return answer;
  },
  // The test server's address, and nothing else, is allowed.
  isBlocked: (address) =>
    address !== '127.0.0.1' &&
    (globalThis as { realPolicy?: (a: string) => boolean }).realPolicy!(address),
  timeoutMs: 2_000,
  allowedPorts: [80, 443, port],
  ...extra,
});

beforeAll(async () => {
  const { isBlockedAddress } = await import('../src/address');
  (globalThis as { realPolicy?: (a: string) => boolean }).realPolicy = isBlockedAddress;
});

const at = (path: string) => `http://site.test:${port}${path}`;

describe('checkUrl', () => {
  it('reports a 200 as up, with a response time', async () => {
    const result = await checkUrl(at('/ok'), options());
    expect(result).toMatchObject({ outcome: 'up', statusCode: 200, failureReason: null });
    expect(result.responseMs).toBeGreaterThanOrEqual(0);
  });

  it.each([
    ['/created', 204],
    ['/not-modified', 304],
  ])('counts %s (%i) as up', async (path, status) => {
    expect(await checkUrl(at(path), options())).toMatchObject({
      outcome: 'up',
      statusCode: status,
    });
  });

  it.each([
    ['/missing', 404, 'Server responded with 404 Not Found.'],
    ['/broken', 503, 'Server responded with 503 Service Unavailable.'],
  ])('counts %s as down with a plain reason', async (path, status, reason) => {
    expect(await checkUrl(at(path), options())).toMatchObject({
      outcome: 'down',
      statusCode: status,
      failureReason: reason,
    });
  });

  it('never stores the response body', async () => {
    const result = await checkUrl(at('/body'), options());
    expect(JSON.stringify(result)).not.toContain('secret text');
  });

  it('gives up after the timeout', async () => {
    const result = await checkUrl(at('/hang'), options({ timeoutMs: 300 }));
    expect(result).toMatchObject({
      outcome: 'down',
      statusCode: null,
      failureReason: 'No response within 0 seconds.',
    });
  });

  it('reports a name that does not resolve', async () => {
    const result = await checkUrl('http://nowhere.test/', options());
    expect(result).toMatchObject({
      outcome: 'down',
      failureReason: 'The address could not be found.',
    });
  });

  it('reports a refused connection', async () => {
    // Port 80 on the test address has nothing listening.
    const result = await checkUrl('http://site.test/', options());
    expect(result.outcome).toBe('down');
    expect(result.failureReason).toBe('The server refused the connection.');
  });

  it('follows a redirect on the same site', async () => {
    expect(await checkUrl(at('/to-ok'), options())).toMatchObject({
      outcome: 'up',
      statusCode: 200,
    });
  });

  it('follows a redirect to another public host and connects to that host', async () => {
    seen.length = 0;
    await checkUrl(at('/to-other-host'), options());
    expect(seen.map((request) => request.host)).toEqual([
      `site.test:${port}`,
      `other.test:${port}`,
    ]);
  });

  it.each([
    ['a private network', '/to-private'],
    ['the cloud metadata service', '/to-metadata'],
    ['localhost', '/to-localhost'],
  ])('refuses a redirect into %s', async (_label, path) => {
    seen.length = 0;
    const result = await checkUrl(at(path), options());
    expect(result.outcome).toBe('down');
    expect(result.failureReason).toMatch(/^Redirected to an address DevDesk does not check/);
    // Only the first request was ever sent.
    expect(seen).toHaveLength(1);
  });

  it('refuses a redirect to another protocol', async () => {
    const result = await checkUrl(at('/to-ftp'), options());
    expect(result.failureReason).toBe(
      'Redirected to an address DevDesk does not check: Only http and https URLs can be monitored.',
    );
  });

  it('stops following a redirect loop', async () => {
    seen.length = 0;
    const result = await checkUrl(at('/loop'), options());
    expect(result).toMatchObject({
      outcome: 'down',
      failureReason: 'Redirected more than 3 times.',
    });
    expect(seen).toHaveLength(4);
  });

  it('resolves each name once and connects to the address it validated', async () => {
    resolutions = [];
    seen.length = 0;
    await checkUrl(at('/ok'), options());
    expect(resolutions).toEqual(['site.test']);
    // The Host header still names the site, as a browser would send it.
    expect(seen[0]?.host).toBe(`site.test:${port}`);
  });
});

describe('resolveTarget with the real address policy', () => {
  // No test resolver here: these use the production defaults throughout.
  it.each([
    'http://localhost/',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://2130706433/', // 127.0.0.1 written as one number
    'http://0x7f000001/',
    'http://10.1.2.3/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fd00:ec2::254]/',
  ])('refuses %s', async (url) => {
    await expect(resolveTarget(url)).rejects.toThrow(
      'Local and private network addresses cannot be monitored.',
    );
  });

  it.each([
    ['ftp://example.com/', 'Only http and https URLs can be monitored.'],
    ['file:///etc/passwd', 'Only http and https URLs can be monitored.'],
    ['https://user:pass@example.com/', 'URLs with a username or password cannot be monitored.'],
    ['https://example.com:8443/', 'Only ports 80 and 443 can be monitored.'],
    ['not a url', 'That is not a valid URL.'],
  ])('refuses %s', async (url, message) => {
    await expect(resolveTarget(url)).rejects.toThrow(message);
  });

  it('refuses a name whose answers include any private address', async () => {
    const { resolve } = options();
    await expect(resolveTarget('http://mixed.test/', { resolve })).rejects.toThrow(
      'Local and private network addresses cannot be monitored.',
    );
    await expect(resolveTarget('http://metadata.test/', { resolve })).rejects.toThrow(
      'Local and private network addresses cannot be monitored.',
    );
  });

  it('accepts a public IP address without a DNS lookup', async () => {
    const target = await resolveTarget('https://93.184.216.34/health');
    expect(target).toMatchObject({ address: '93.184.216.34', family: 4 });
  });
});
