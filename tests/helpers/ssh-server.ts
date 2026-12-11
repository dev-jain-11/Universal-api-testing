import { generateKeyPairSync } from 'node:crypto';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { Server, utils, type Connection } from 'ssh2';
import { fingerprintHostKey } from '../../apps/api/src/modules/database-connections/ssh-tunnel.ts';

/**
 * In-process SSH jumpbox for tests. Password auth only. Every direct-tcpip forward is sent to
 * 127.0.0.1:`forwardPort`, whatever destination host the client asked for (like a bastion
 * resolving an internal name). Forwards to any other port are refused.
 */
export interface FakeJumpbox {
  port: number;
  fingerprint: string;
  /** Destinations requested through the tunnel, as `host:port`. */
  forwards: string[];
  clients: () => number;
  close: () => Promise<void>;
}

export async function startFakeJumpbox(opts: { username: string; password: string; forwardPort: number; keyboardInteractive?: boolean }): Promise<FakeJumpbox> {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const parsed = utils.parseKey(privateKey);
  if (parsed instanceof Error) throw parsed;
  const fingerprint = fingerprintHostKey(parsed.getPublicSSH());
  const forwards: string[] = [];
  const clients = new Set<Connection>();

  const server = new Server({ hostKeys: [privateKey] }, (client) => {
    clients.add(client);
    client.on('close', () => clients.delete(client));
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      if (!opts.keyboardInteractive && ctx.method === 'password') {
        return ctx.username === opts.username && ctx.password === opts.password ? ctx.accept() : ctx.reject(['password']);
      }
      if (opts.keyboardInteractive && ctx.method === 'keyboard-interactive') {
        return ctx.prompt([{ prompt: 'Password: ', echo: false }], (answers) =>
          ctx.username === opts.username && answers[0] === opts.password ? ctx.accept() : ctx.reject(['keyboard-interactive']),
        );
      }
      ctx.reject(opts.keyboardInteractive ? ['keyboard-interactive'] : ['password']);
    });
    client.on('ready', () => {
      client.on('tcpip', (accept, reject, info) => {
        forwards.push(`${info.destIP}:${info.destPort}`);
        if (info.destPort !== opts.forwardPort) return reject();
        const channel = accept();
        const socket = connect(opts.forwardPort, '127.0.0.1');
        socket.on('error', () => channel.destroy());
        channel.on('error', () => socket.destroy());
        channel.pipe(socket).pipe(channel);
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: (server.address() as AddressInfo).port,
    fingerprint,
    forwards,
    clients: () => clients.size,
    close: () =>
      new Promise((r) => {
        for (const c of clients) c.end();
        server.close(() => r());
      }),
  };
}
