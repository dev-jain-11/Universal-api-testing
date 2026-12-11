import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

/**
 * Minimal PostgreSQL wire-protocol server for tests: trust auth, answers any simple query with one
 * text row (`16.4`), or rejects the login with 28P01 when `rejectAuth` is set.
 */
export interface FakePostgres {
  port: number;
  connections: () => number;
  close: () => Promise<void>;
}

const msg = (type: string, body: Buffer): Buffer => {
  const len = Buffer.alloc(4);
  len.writeInt32BE(body.length + 4);
  return Buffer.concat([Buffer.from(type), len, body]);
};
const int16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeInt16BE(n);
  return b;
};
const int32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
};
const cstr = (s: string) => Buffer.from(`${s}\0`);

const authOk = () => msg('R', int32(0));
const ready = () => msg('Z', Buffer.from('I'));
const authError = () => msg('E', Buffer.concat([Buffer.from('S'), cstr('FATAL'), Buffer.from('C'), cstr('28P01'), Buffer.from('M'), cstr('password authentication failed for user "qa"'), Buffer.from([0])]));
const rowResult = (value: string) =>
  Buffer.concat([
    msg('T', Buffer.concat([int16(1), cstr('version'), int32(0), int16(0), int32(25), int16(-1), int32(-1), int16(0)])),
    msg('D', Buffer.concat([int16(1), int32(Buffer.byteLength(value)), Buffer.from(value)])),
    msg('C', cstr('SELECT 1')),
    ready(),
  ]);

export async function startFakePostgres(opts: { rejectAuth?: boolean } = {}): Promise<FakePostgres> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buf = Buffer.alloc(0);
    let started = false;
    socket.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (!started) {
          if (buf.length < 8) return;
          const len = buf.readInt32BE(0);
          if (buf.length < len) return;
          const code = buf.readInt32BE(4);
          buf = buf.subarray(len);
          if (code === 80877103) {
            socket.write('N'); // SSLRequest: not supported
            continue;
          }
          started = true;
          if (opts.rejectAuth) return void socket.end(authError());
          socket.write(Buffer.concat([authOk(), ready()]));
          continue;
        }
        if (buf.length < 5) return;
        const type = String.fromCharCode(buf[0] ?? 0);
        const len = buf.readInt32BE(1);
        if (buf.length < len + 1) return;
        buf = buf.subarray(len + 1);
        if (type === 'Q') socket.write(rowResult('16.4'));
        if (type === 'X') return void socket.end();
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => sockets.size,
    close: () =>
      new Promise((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => r());
      }),
  };
}
