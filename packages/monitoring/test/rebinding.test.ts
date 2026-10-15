import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isBlockedAddress } from '../src/address';
import { checkUrl, type CheckOptions, type ResolvedAddress } from '../src/check';

/*
 * DNS rebinding: an attacker controls a name's DNS, answers the safety check
 * with a public address, and answers the next lookup with an internal one,
 * hoping the request itself goes inside.
 *
 * Two real servers on this machine play the parts, on the same port:
 *  - "public" on 127.0.0.1. These tests treat exactly this address as public;
 *    it stands in for a real website.
 *  - "private" on 127.0.0.2 (or ::1 where 127.0.0.2 is unavailable). It is
 *    judged by the unmodified production policy, which blocks it as loopback.
 *
 * Every assertion that matters is about the private server: it must never
 * receive a request. Everything is local; no real DNS or network is used.
 */

const PUBLIC_STAND_IN = '127.0.0.1';
let privateAddress = '127.0.0.2';
let privateFamily: 4 | 6 = 4;
let port = 0;
let publicServer: Server;
let privateServer: Server;
const publicHits: string[] = [];
const privateHits: string[] = [];

function listen(server: Server, host: string, onPort: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(onPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

beforeAll(async () => {
  publicServer = createServer((req, res) => {
    publicHits.push(req.url ?? '/');
    if (req.url === '/to-same-host') {
      // A redirect back to the same name: the attacker's DNS answers differently this time.
      res.writeHead(302, { location: `http://flip.test:${port}/ok` });
    } else {
      res.writeHead(200);
    }
    res.end();
  });
  privateServer = createServer((req, res) => {
    privateHits.push(req.url ?? '/');
    res.writeHead(200);
    res.end('internal admin page');
  });

  await listen(publicServer, PUBLIC_STAND_IN, 0);
  port = (publicServer.address() as AddressInfo).port;
  try {
    await listen(privateServer, privateAddress, port);
  } catch {
    // Some systems only route 127.0.0.1; IPv6 loopback is just as private.
    privateAddress = '::1';
    privateFamily = 6;
    await listen(privateServer, privateAddress, port);
  }
});

afterAll(async () => {
  for (const server of [publicServer, privateServer]) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

/** DNS whose answers change: the first lookup of each name is public, later ones are private. */
let lookups: Record<string, number>;
const rebindingDns = async (hostname: string): Promise<ResolvedAddress[]> => {
  lookups[hostname] = (lookups[hostname] ?? 0) + 1;
  return lookups[hostname] === 1
    ? [{ address: PUBLIC_STAND_IN, family: 4 }]
    : [{ address: privateAddress, family: privateFamily }];
};

const options: CheckOptions = {
  resolve: rebindingDns,
  // The production policy, with one exception: the stand-in for a public
  // website. The private server's address gets no exception.
  isBlocked: (address) => address !== PUBLIC_STAND_IN && isBlockedAddress(address),
  allowedPorts: [80, 443],
  timeoutMs: 2_000,
};
const withPort = (): CheckOptions => ({ ...options, allowedPorts: [80, 443, port] });

beforeEach(() => {
  lookups = {};
  publicHits.length = 0;
  privateHits.length = 0;
});

describe('DNS rebinding', () => {
  it('uses the production policy for the private server’s address', () => {
    // Guards the test itself: if this ever failed, the cases below would prove nothing.
    expect(isBlockedAddress(privateAddress)).toBe(true);
    expect(withPort().isBlocked!(privateAddress)).toBe(true);
  });

  it('connects to the address it validated, even though the name now points inside', async () => {
    const result = await checkUrl(`http://rebind.test:${port}/ok`, withPort());

    expect(result).toMatchObject({ outcome: 'up', statusCode: 200 });
    expect(publicHits).toEqual(['/ok']);
    expect(privateHits).toEqual([]);
    // One lookup for the check, none at connection time: a second answer is never consulted.
    expect(lookups).toEqual({ 'rebind.test': 1 });
  });

  it('refuses the next scheduled check once the name points inside', async () => {
    await checkUrl(`http://rebind.test:${port}/ok`, withPort());
    const next = await checkUrl(`http://rebind.test:${port}/ok`, withPort());

    expect(next).toMatchObject({
      outcome: 'down',
      statusCode: null,
      failureReason: 'Local and private network addresses cannot be monitored.',
    });
    expect(publicHits).toEqual(['/ok']);
    expect(privateHits).toEqual([]);
  });

  it('refuses a redirect when the same name resolves inside on the second hop', async () => {
    const result = await checkUrl(`http://flip.test:${port}/to-same-host`, withPort());

    expect(result).toMatchObject({
      outcome: 'down',
      failureReason:
        'Redirected to an address DevDesk does not check: Local and private network addresses cannot be monitored.',
    });
    expect(publicHits).toEqual(['/to-same-host']);
    expect(privateHits).toEqual([]);
    expect(lookups).toEqual({ 'flip.test': 2 });
  });

  it('keeps refusing on every later check, however many times it is retried', async () => {
    await checkUrl(`http://rebind.test:${port}/ok`, withPort());
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await checkUrl(`http://rebind.test:${port}/ok`, withPort());
      expect(result.outcome).toBe('down');
    }
    expect(privateHits).toEqual([]);
    expect(lookups['rebind.test']).toBe(6);
  });
});
