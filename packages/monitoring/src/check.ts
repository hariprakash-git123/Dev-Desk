import { lookup } from 'node:dns/promises';
import http, { STATUS_CODES } from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { isBlockedAddress } from './address';

export interface CheckResult {
  outcome: 'up' | 'down';
  statusCode: number | null;
  responseMs: number | null;
  /** A short, fixed description of what went wrong. Never server-supplied text. */
  failureReason: string | null;
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export interface CheckOptions {
  timeoutMs?: number;
  maxRedirects?: number;
  /**
   * DNS resolution. Tests replace it so they can point invented hostnames at
   * a local test server; production always uses the system resolver.
   */
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  /**
   * The address policy. Tests replace it to reach their local test server.
   * Production code never passes this.
   */
  isBlocked?: (address: string) => boolean;
  /** Ports a URL may use. Tests add their test server's port; production allows 80 and 443. */
  allowedPorts?: number[];
}

/** Why a URL is not allowed as a monitoring target. The message is safe to show users. */
export class UnsafeTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeTargetError';
  }
}

export const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const USER_AGENT = 'DevDesk-Monitor/1.0 (uptime check)';

const systemResolve = async (hostname: string): Promise<ResolvedAddress[]> =>
  (await lookup(hostname, { all: true, verbatim: true })).map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  }));

export interface Target {
  url: URL;
  /** The exact address the request will connect to. */
  address: string;
  family: 4 | 6;
}

/**
 * Decides whether a URL may be checked, and pins the address to connect to.
 *
 * Every address the name resolves to must be public: a name that resolves to
 * both a public and a private address is refused, so DNS answers cannot be
 * used to slip a private address through. The request then connects to the
 * address validated here, so the name cannot be re-resolved to something else
 * between the check and the connection (DNS rebinding).
 */
export async function resolveTarget(rawUrl: string, options: CheckOptions = {}): Promise<Target> {
  const isBlocked = options.isBlocked ?? isBlockedAddress;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeTargetError('That is not a valid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeTargetError('Only http and https URLs can be monitored.');
  }
  if (url.username || url.password) {
    throw new UnsafeTargetError('URLs with a username or password cannot be monitored.');
  }
  const allowedPorts = options.allowedPorts ?? [80, 443];
  if (url.port && !allowedPorts.includes(Number(url.port))) {
    throw new UnsafeTargetError('Only ports 80 and 443 can be monitored.');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  let addresses: ResolvedAddress[];
  if (literal) {
    addresses = [{ address: host, family: literal === 6 ? 6 : 4 }];
  } else {
    try {
      addresses = await (options.resolve ?? systemResolve)(host);
    } catch {
      throw new UnsafeTargetError('The address could not be found.');
    }
    if (addresses.length === 0) throw new UnsafeTargetError('The address could not be found.');
  }
  if (addresses.some((entry) => isBlocked(entry.address))) {
    throw new UnsafeTargetError('Local and private network addresses cannot be monitored.');
  }
  const [first] = addresses as [ResolvedAddress, ...ResolvedAddress[]];
  return { url, address: first.address, family: first.family };
}

interface Answer {
  status: number;
  location: string | undefined;
}

function request(target: Target, signal: AbortSignal): Promise<Answer> {
  const { url, address, family } = target;
  // Connect to the validated address no matter what the name would resolve to now.
  const pinned: LookupFunction = (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const client = url.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    const req = client.request(
      {
        protocol: url.protocol,
        hostname: host,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT, Accept: '*/*' },
        lookup: pinned,
        // Certificates are checked against the name, as a browser would.
        servername: isIP(host) ? undefined : host,
        // No shared connection pool: every check makes its own pinned connection.
        agent: false,
        signal,
      },
      (response) => {
        resolve({ status: response.statusCode ?? 0, location: response.headers.location });
        // Only the status matters. The body is never read or stored.
        response.destroy();
      },
    );
    req.on('error', reject);
    req.end();
  });
}

const errorReasons: Array<[RegExp, string]> = [
  [/^(ENOTFOUND|EAI_AGAIN|EAI_NODATA|EAI_NONAME)$/, 'The address could not be found.'],
  [/^ECONNREFUSED$/, 'The server refused the connection.'],
  [/^(ECONNRESET|EPIPE|ERR_STREAM_PREMATURE_CLOSE)$/, 'The connection closed unexpectedly.'],
  [/^(EHOSTUNREACH|ENETUNREACH|EHOSTDOWN)$/, 'The server could not be reached.'],
  [
    /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/,
    'The site’s TLS certificate could not be verified.',
  ],
];

function describeFailure(error: unknown, timeoutMs: number): string {
  const code = (error as { code?: unknown } | null)?.code;
  const name = (error as { name?: unknown } | null)?.name;
  if (name === 'AbortError' || code === 'ABORT_ERR' || code === 'ETIMEDOUT') {
    return `No response within ${Math.round(timeoutMs / 1000)} seconds.`;
  }
  if (typeof code === 'string') {
    for (const [pattern, reason] of errorReasons) if (pattern.test(code)) return reason;
  }
  return 'The check failed before the server answered.';
}

const down = (
  failureReason: string,
  statusCode: number | null = null,
  responseMs: number | null = null,
): CheckResult => ({
  outcome: 'down',
  statusCode,
  responseMs,
  failureReason,
});

/**
 * Requests a URL once and reports whether it answered successfully. Any 2xx
 * or 3xx final answer counts as up. Redirects are followed up to three times,
 * and every hop is validated again, so a public site cannot redirect the
 * checker into a private network.
 *
 * Never throws: every failure becomes a "down" result with a short reason.
 */
export async function checkUrl(rawUrl: string, options: CheckOptions = {}): Promise<CheckResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const signal = AbortSignal.timeout(timeoutMs);
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);

  let current = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let target: Target;
    try {
      target = await resolveTarget(current, options);
    } catch (error) {
      const reason = error instanceof UnsafeTargetError ? error.message : 'The URL is not valid.';
      return down(
        hop === 0 ? reason : `Redirected to an address DevDesk does not check: ${reason}`,
      );
    }

    let answer: Answer;
    try {
      answer = await request(target, signal);
    } catch (error) {
      return down(describeFailure(signal.aborted ? { name: 'AbortError' } : error, timeoutMs));
    }

    if (REDIRECT_STATUSES.has(answer.status) && answer.location) {
      try {
        current = new URL(answer.location, target.url).toString();
      } catch {
        return down(
          'The server sent a redirect that could not be followed.',
          answer.status,
          elapsed(),
        );
      }
      continue;
    }

    if (answer.status >= 200 && answer.status < 400) {
      return {
        outcome: 'up',
        statusCode: answer.status,
        responseMs: elapsed(),
        failureReason: null,
      };
    }
    const text = STATUS_CODES[answer.status];
    return down(
      `Server responded with ${answer.status}${text ? ` ${text}` : ''}.`,
      answer.status,
      elapsed(),
    );
  }
  return down(`Redirected more than ${maxRedirects} times.`);
}
