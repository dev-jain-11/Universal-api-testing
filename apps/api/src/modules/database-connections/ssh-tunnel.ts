import { createHash } from 'node:crypto';
import { Duplex } from 'node:stream';
import { Client, type ClientChannel, type ConnectConfig } from 'ssh2';

/** SSH jumpbox (bastion) used to reach a database that is not directly reachable. Password auth only for now. */
export interface SshJumpTarget {
  host: string;
  port: number;
  username: string;
  password: string;
  /**
   * Pinned host key (`SHA256:...`, OpenSSH format). When set, any other key is rejected (MITM protection).
   * When null, the presented key is accepted and reported so it can be pinned on save.
   */
  hostKeyFingerprint: string | null;
}

/** Safe, user-facing SSH failure. Never carries the raw ssh2 error text. */
export class SshTunnelError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** OpenSSH-style fingerprint of a raw public key blob: `SHA256:<base64 without padding>`. */
export function fingerprintHostKey(key: Buffer): string {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
}

/**
 * Adapts an SSH direct-tcpip channel to the socket surface `pg` expects
 * (`connect()`, `setNoDelay()`, `setKeepAlive()`, a `connect` event). TLS can be layered on top.
 */
export class ChannelSocket extends Duplex {
  readonly #channel: ClientChannel;

  constructor(channel: ClientChannel) {
    super();
    this.#channel = channel;
    channel.on('data', (chunk: Buffer) => {
      if (!this.push(chunk)) channel.pause();
    });
    channel.on('end', () => this.push(null));
    channel.on('close', () => this.destroy());
    channel.on('error', (err: Error) => this.destroy(err));
  }

  override _read(): void {
    this.#channel.resume();
  }

  override _write(chunk: Buffer, _enc: BufferEncoding, cb: (err?: Error | null) => void): void {
    this.#channel.write(chunk) ? cb() : this.#channel.once('drain', () => cb());
  }

  override _final(cb: (err?: Error | null) => void): void {
    this.#channel.end();
    cb();
  }

  override _destroy(err: Error | null, cb: (err?: Error | null) => void): void {
    this.#channel.destroy();
    cb(err);
  }

  /** The channel is already open: report "connected" on the next tick, as a socket would. */
  connect(): this {
    process.nextTick(() => this.emit('connect'));
    return this;
  }

  setNoDelay(): this {
    return this;
  }

  setKeepAlive(): this {
    return this;
  }
}

export interface OpenTunnel {
  /** Socket-like stream to `dbHost:dbPort`, as seen from the jumpbox. */
  socket: ChannelSocket;
  hostKeyFingerprint: string;
  close(): void;
}

/** Channel-open failure reasons from RFC 4254 §5.1. */
const CHANNEL_OPEN_REASONS: Record<number, { code: string; message: string }> = {
  1: { code: 'SSH_FORWARD_DENIED', message: 'The jumpbox does not allow port forwarding for this user (AllowTcpForwarding).' },
  2: { code: 'SSH_FORWARD_FAILED', message: 'The jumpbox could not reach the database host and port. Check them from the jumpbox side.' },
};

function mapSshError(err: unknown, hostKeyRejected: boolean): SshTunnelError {
  if (err instanceof SshTunnelError) return err;
  if (hostKeyRejected) {
    return new SshTunnelError(
      'SSH_HOST_KEY_MISMATCH',
      'The jumpbox host key does not match the pinned key. This can mean a man-in-the-middle; if the server was rebuilt, re-create the connection.',
    );
  }
  const e = (err ?? {}) as { level?: string; code?: unknown; message?: string };
  const code = typeof e.code === 'string' ? e.code : '';
  if (e.level === 'client-authentication') return new SshTunnelError('SSH_AUTH_FAILED', 'Jumpbox authentication failed. Check the jumpbox username and password.');
  if (e.level === 'client-timeout' || code === 'ETIMEDOUT' || /timed out/i.test(e.message ?? '')) {
    return new SshTunnelError('SSH_TIMEOUT', 'Timed out connecting to the jumpbox.');
  }
  if (code === 'ECONNREFUSED') return new SshTunnelError('SSH_CONNECTION_REFUSED', 'The jumpbox refused the connection. Check its host and SSH port.');
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new SshTunnelError('SSH_HOST_NOT_FOUND', 'The jumpbox host name could not be resolved.');
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return new SshTunnelError('SSH_UNREACHABLE', 'The jumpbox is not reachable from the UATP server (check VPN / network access).');
  }
  if (e.level === 'protocol' || e.level === 'handshake') return new SshTunnelError('SSH_HANDSHAKE_FAILED', 'The SSH handshake with the jumpbox failed.');
  return new SshTunnelError('SSH_FAILED', 'Could not connect through the jumpbox.');
}

/**
 * Connects to the jumpbox at a pre-validated `address` and opens one forwarded channel to the database.
 * The caller must call `close()` (it is idempotent); on failure everything is already closed.
 */
export function openSshTunnel(opts: {
  jump: SshJumpTarget;
  /** Already resolved and policy-checked IP of the jumpbox. */
  address: string;
  dbHost: string;
  dbPort: number;
  timeoutMs: number;
  /** For tests. */
  clientFactory?: () => Client;
}): Promise<OpenTunnel> {
  const client = opts.clientFactory?.() ?? new Client();
  let presented: string | null = null;
  let hostKeyRejected = false;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    client.end();
    // end() is graceful; make sure the socket is gone even if the server ignores it.
    setTimeout(() => client.destroy(), 1_000).unref();
  };

  return new Promise<OpenTunnel>((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      close();
      reject(mapSshError(err, hostKeyRejected));
    };
    // Covers the handshake, auth and channel open together (readyTimeout only covers the first part).
    const timer = setTimeout(() => fail(new SshTunnelError('SSH_TIMEOUT', 'Timed out connecting through the jumpbox.')), opts.timeoutMs);

    client.on('error', fail);
    client.on('close', () => fail(new SshTunnelError('SSH_FAILED', 'The jumpbox closed the connection.')));
    // Some jumpboxes only offer password login as keyboard-interactive: answer every prompt with the password.
    client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => finish(prompts.map(() => opts.jump.password)));
    client.on('ready', () => {
      client.forwardOut('127.0.0.1', 0, opts.dbHost, opts.dbPort, (err, channel) => {
        if (err) {
          const reason = (err as { reason?: number }).reason;
          const known = reason !== undefined ? CHANNEL_OPEN_REASONS[reason] : undefined;
          return fail(known ? new SshTunnelError(known.code, known.message) : new SshTunnelError('SSH_FORWARD_FAILED', CHANNEL_OPEN_REASONS[2]!.message));
        }
        if (settled) return void channel.destroy();
        settled = true;
        clearTimeout(timer);
        resolve({ socket: new ChannelSocket(channel), hostKeyFingerprint: presented ?? 'unknown', close });
      });
    });

    const config: ConnectConfig = {
      host: opts.address,
      port: opts.jump.port,
      username: opts.jump.username,
      password: opts.jump.password,
      tryKeyboard: true,
      readyTimeout: opts.timeoutMs,
      keepaliveInterval: 0,
      hostVerifier: (key: Buffer) => {
        presented = fingerprintHostKey(key);
        if (opts.jump.hostKeyFingerprint && opts.jump.hostKeyFingerprint !== presented) {
          hostKeyRejected = true;
          return false;
        }
        return true;
      },
    };
    try {
      client.connect(config);
    } catch (err) {
      fail(err);
    }
  });
}
