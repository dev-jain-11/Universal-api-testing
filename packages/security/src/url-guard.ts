import { BlockList, isIP } from 'node:net';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';

export interface NetworkPolicy {
  /** Hostname patterns allowed as targets, e.g. `api.example.com` or `*.example.com`. */
  allowedHosts: string[];
  /** Allow RFC1918 / loopback / CGNAT / ULA destinations (needed for VPN-only dev APIs). */
  allowPrivateNetwork: boolean;
}

export class UrlBlockedError extends Error {
  override name = 'UrlBlockedError';
}

/** Always blocked: cloud metadata, link-local, unspecified, multicast, reserved. */
const alwaysBlocked = new BlockList();
alwaysBlocked.addSubnet('0.0.0.0', 8, 'ipv4');
alwaysBlocked.addSubnet('169.254.0.0', 16, 'ipv4'); // link-local incl. 169.254.169.254 metadata
alwaysBlocked.addAddress('100.100.100.200', 'ipv4'); // Alibaba Cloud metadata
alwaysBlocked.addSubnet('192.0.0.0', 24, 'ipv4'); // IETF protocol assignments (incl. Oracle 192.0.0.192)
alwaysBlocked.addSubnet('224.0.0.0', 4, 'ipv4'); // multicast
alwaysBlocked.addSubnet('240.0.0.0', 4, 'ipv4'); // reserved + broadcast
alwaysBlocked.addAddress('::', 'ipv6');
alwaysBlocked.addSubnet('fe80::', 10, 'ipv6'); // link-local
alwaysBlocked.addSubnet('ff00::', 8, 'ipv6'); // multicast
alwaysBlocked.addAddress('fd00:ec2::254', 'ipv6'); // AWS IMDS IPv6

/** Private ranges: blocked unless `allowPrivateNetwork` is true. */
const privateRanges = new BlockList();
privateRanges.addSubnet('10.0.0.0', 8, 'ipv4');
privateRanges.addSubnet('172.16.0.0', 12, 'ipv4');
privateRanges.addSubnet('192.168.0.0', 16, 'ipv4');
privateRanges.addSubnet('127.0.0.0', 8, 'ipv4');
privateRanges.addSubnet('100.64.0.0', 10, 'ipv4'); // CGNAT
privateRanges.addSubnet('198.18.0.0', 15, 'ipv4'); // benchmarking
privateRanges.addAddress('::1', 'ipv6');
privateRanges.addSubnet('fc00::', 7, 'ipv6'); // unique local

const BLOCKED_HOSTNAMES = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.com',
  'instance-data',
  'instance-data.ec2.internal',
]);

export function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

/** Well-known cloud metadata hostnames: never reachable, whatever the allowlist says. */
export function isMetadataHostname(hostname: string): boolean {
  return BLOCKED_HOSTNAMES.has(normalizeHostname(hostname));
}

/** Unwraps IPv4-mapped IPv6 (`::ffff:10.0.0.1`) so v4 rules apply. */
function unwrapMapped(ip: string): { address: string; family: 'ipv4' | 'ipv6' } {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1]) return { address: mapped[1], family: 'ipv4' };
  return { address: ip, family: isIP(ip) === 6 ? 'ipv6' : 'ipv4' };
}

/** Returns a reason string if the IP must not be contacted, otherwise null. */
export function blockedAddressReason(ip: string, allowPrivateNetwork: boolean): string | null {
  if (isIP(ip) === 0) return `"${ip}" is not an IP address`;
  const { address, family } = unwrapMapped(ip);
  if (alwaysBlocked.check(address, family)) return `Destination ${ip} is a reserved, link-local or cloud-metadata address`;
  if (!allowPrivateNetwork && privateRanges.check(address, family)) {
    return `Destination ${ip} is a private network address (set ALLOW_PRIVATE_NETWORK=true to permit)`;
  }
  return null;
}

export function isHostAllowed(hostname: string, allowedHosts: readonly string[]): boolean {
  const host = normalizeHostname(hostname);
  return allowedHosts.some((raw) => {
    const pattern = normalizeHostname(raw.trim());
    if (!pattern) return false;
    if (pattern === '*') return true;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // ".example.com"
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return host === pattern;
  });
}

/**
 * Static URL checks (no DNS): protocol, credentials, host allowlist, metadata hostnames
 * and IP-literal destinations. DNS-resolved addresses are checked by `createGuardedLookup`.
 */
export function assertUrlAllowed(input: string | URL, policy: NetworkPolicy): URL {
  let url: URL;
  try {
    url = typeof input === 'string' ? new URL(input) : input;
  } catch {
    throw new UrlBlockedError('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UrlBlockedError(`Protocol ${url.protocol} is not allowed`);
  }
  if (url.username || url.password) throw new UrlBlockedError('Credentials in URLs are not allowed');
  const host = normalizeHostname(url.hostname);
  if (isMetadataHostname(host)) throw new UrlBlockedError(`Host ${host} is a cloud metadata endpoint`);
  if (!isHostAllowed(host, policy.allowedHosts)) {
    throw new UrlBlockedError(`Host ${host} is not in ALLOWED_HOSTS`);
  }
  if (isIP(host) !== 0) {
    const reason = blockedAddressReason(host, policy.allowPrivateNetwork);
    if (reason) throw new UrlBlockedError(reason);
  }
  return url;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A `dns.lookup` replacement for socket connections. It validates every resolved address
 * at connect time, which also defeats DNS-rebinding between validation and connection.
 */
export function createGuardedLookup(allowPrivateNetwork: boolean) {
  return function guardedLookup(hostname: string, options: object, callback: LookupCallback): void {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, []);
      const list = addresses as LookupAddress[];
      for (const entry of list) {
        const reason = blockedAddressReason(entry.address, allowPrivateNetwork);
        if (reason) {
          const blocked = Object.assign(new UrlBlockedError(`${hostname}: ${reason}`), { code: 'EUATPBLOCKED' });
          return callback(blocked, []);
        }
      }
      if ((options as { all?: boolean }).all) return callback(null, list);
      const first = list[0];
      if (!first) return callback(Object.assign(new Error(`No address for ${hostname}`), { code: 'ENOTFOUND' }), []);
      callback(null, first.address, first.family);
    });
  };
}
