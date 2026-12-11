import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  DATABASE_SSL_MODES,
  type DatabaseConnectionInput,
  type DatabaseConnectionStatus,
  type DatabaseConnectionTestResult,
  type PublicDatabaseConnection,
} from '@uatp/core';
import type { SecretBox } from '@uatp/security';
import { HttpError } from '../../http.ts';
import type { PostgresTarget } from './postgres-tester.ts';

const encryptedSecretSchema = z.object({
  v: z.literal(1),
  alg: z.literal('aes-256-gcm'),
  iv: z.string(),
  tag: z.string(),
  ct: z.string(),
});

const testResultSchema = z.object({
  success: z.boolean(),
  serverVersion: z.string().nullable(),
  durationMs: z.number(),
  message: z.string(),
  errorCode: z.string().nullable(),
  testedAt: z.string(),
  sshHostKeyFingerprint: z.string().nullable().default(null),
});

const storedTunnelSchema = z.object({
  host: z.string(),
  port: z.number().int(),
  username: z.string(),
  /** AES-256-GCM ciphertext of the jumpbox password, bound to the record id. */
  credentials: encryptedSecretSchema,
  /** Pinned on the first successful tunnel; later connections must present the same key. */
  hostKeyFingerprint: z.string().nullable(),
});

const storedSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  type: z.literal('postgresql'),
  host: z.string(),
  port: z.number().int(),
  database: z.string(),
  username: z.string(),
  sslMode: z.enum(DATABASE_SSL_MODES),
  /** AES-256-GCM ciphertext of the password, bound to the record id. Never leaves this class. */
  credentials: encryptedSecretSchema,
  sshTunnel: storedTunnelSchema.nullable().default(null),
  lastTest: testResultSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
type StoredConnection = z.infer<typeof storedSchema>;

const fileSchema = z.object({ version: z.literal(1), connections: z.array(z.unknown()) });

const aad = (id: string) => `uatp:database-connection:${id}`;
const sshAad = (id: string) => `uatp:database-connection:${id}:ssh`;

function statusOf(test: DatabaseConnectionTestResult | null): DatabaseConnectionStatus {
  if (!test) return 'UNTESTED';
  return test.success ? 'CONNECTED' : 'FAILED';
}

/** Explicit allow-list of fields: credentials can never leak through a spread. */
function toPublic(c: StoredConnection): PublicDatabaseConnection {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    host: c.host,
    port: c.port,
    database: c.database,
    username: c.username,
    sslMode: c.sslMode,
    sshTunnel: c.sshTunnel
      ? { host: c.sshTunnel.host, port: c.sshTunnel.port, username: c.sshTunnel.username, hostKeyFingerprint: c.sshTunnel.hostKeyFingerprint }
      : null,
    status: statusOf(c.lastTest),
    lastTest: c.lastTest,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

interface Logger {
  warn(obj: object, msg: string): void;
}

/**
 * Persists database connection configurations to `DATA_DIR/database-connections.json` (mode 0600).
 * Passwords are encrypted with AES-256-GCM before they touch disk and are only decrypted in memory,
 * right before a connection test.
 */
export class DatabaseConnectionStore {
  readonly #file: string;
  readonly #dataDir: string;
  readonly #box: SecretBox | null;
  readonly #max: number;
  readonly #log: Logger | undefined;
  #connections: StoredConnection[] = [];
  /** Serializes mutations so concurrent requests cannot lose writes. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(opts: { dataDir: string; secretBox: SecretBox | null; maxConnections: number; log?: Logger }) {
    this.#dataDir = opts.dataDir;
    this.#file = join(opts.dataDir, 'database-connections.json');
    this.#box = opts.secretBox;
    this.#max = opts.maxConnections;
    this.#log = opts.log;
  }

  /**
   * Pre-flight for create(): 503 when no encryption key is configured (credentials are never stored
   * unencrypted), 409 on the count limit or a duplicate name. create() re-checks under the write lock.
   */
  assertCanCreate(name: string): SecretBox {
    const box = this.#requireBox();
    if (this.#connections.length >= this.#max) {
      throw new HttpError(409, `At most ${this.#max} database connections can be saved (MAX_DATABASE_CONNECTIONS)`);
    }
    if (this.#connections.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      throw new HttpError(409, `A connection named "${name}" already exists`);
    }
    return box;
  }

  async load(): Promise<void> {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(this.#file, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error(`Cannot read ${this.#file}: ${(err as Error).message}`);
    }
    const file = fileSchema.safeParse(raw);
    if (!file.success) throw new Error(`${this.#file} has an unexpected format`);
    for (const entry of file.data.connections) {
      const parsed = storedSchema.safeParse(entry);
      if (parsed.success) this.#connections.push(parsed.data);
      else this.#log?.warn({ file: this.#file }, 'skipping malformed database connection record');
    }
  }

  list(): PublicDatabaseConnection[] {
    return this.#connections.map(toPublic).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): PublicDatabaseConnection | undefined {
    const found = this.#find(id);
    return found ? toPublic(found) : undefined;
  }

  /** Decrypts the stored password for a single connection attempt. Internal use only. */
  getTarget(id: string): PostgresTarget | undefined {
    const c = this.#find(id);
    if (!c) return undefined;
    const box = this.#requireBox();
    const t = c.sshTunnel;
    return {
      host: c.host,
      port: c.port,
      database: c.database,
      username: c.username,
      password: box.decrypt(c.credentials, aad(c.id)),
      sslMode: c.sslMode,
      sshTunnel: t
        ? { host: t.host, port: t.port, username: t.username, password: box.decrypt(t.credentials, sshAad(c.id)), hostKeyFingerprint: t.hostKeyFingerprint }
        : null,
    };
  }

  async create(input: DatabaseConnectionInput, lastTest: DatabaseConnectionTestResult | null): Promise<PublicDatabaseConnection> {
    return this.#mutate(async () => {
      const box = this.assertCanCreate(input.name);
      const id = randomUUID();
      const now = new Date().toISOString();
      const record: StoredConnection = {
        id,
        name: input.name,
        type: input.type,
        host: input.host,
        port: input.port,
        database: input.database,
        username: input.username,
        sslMode: input.ssl,
        credentials: box.encrypt(input.password, aad(id)),
        sshTunnel: input.sshTunnel
          ? {
              host: input.sshTunnel.host,
              port: input.sshTunnel.port,
              username: input.sshTunnel.username,
              credentials: box.encrypt(input.sshTunnel.password, sshAad(id)),
              // Trust on first use: pin the key seen by the save-time test, if the tunnel got that far.
              hostKeyFingerprint: lastTest?.sshHostKeyFingerprint ?? null,
            }
          : null,
        lastTest,
        createdAt: now,
        updatedAt: now,
      };
      await this.#commit([...this.#connections, record]);
      return toPublic(record);
    });
  }

  async recordTest(id: string, result: DatabaseConnectionTestResult): Promise<PublicDatabaseConnection | undefined> {
    return this.#mutate(async () => {
      const c = this.#find(id);
      if (!c) return undefined; // deleted while the test was running
      const updated: StoredConnection = { ...c, lastTest: result };
      // Pin the jumpbox host key on the first successful tunnel if it was not pinned at save time.
      if (c.sshTunnel && !c.sshTunnel.hostKeyFingerprint && result.sshHostKeyFingerprint) {
        updated.sshTunnel = { ...c.sshTunnel, hostKeyFingerprint: result.sshHostKeyFingerprint };
      }
      await this.#commit(this.#connections.map((x) => (x.id === id ? updated : x)));
      return toPublic(updated);
    });
  }

  async delete(id: string): Promise<boolean> {
    return this.#mutate(async () => {
      const next = this.#connections.filter((c) => c.id !== id);
      if (next.length === this.#connections.length) return false;
      await this.#commit(next);
      return true;
    });
  }

  #find(id: string): StoredConnection | undefined {
    return this.#connections.find((c) => c.id === id);
  }

  #requireBox(): SecretBox {
    if (!this.#box) {
      throw new HttpError(503, 'Saving database connections is disabled: set DB_CREDENTIALS_KEY on the server (openssl rand -base64 32)');
    }
    return this.#box;
  }

  #mutate<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /** Writes atomically, then swaps the in-memory list, so a failed write leaves both unchanged. */
  async #commit(next: StoredConnection[]): Promise<void> {
    await mkdir(this.#dataDir, { recursive: true });
    const tmp = `${this.#file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify({ version: 1, connections: next }, null, 2), { mode: 0o600 });
    await rename(tmp, this.#file);
    await chmod(this.#file, 0o600);
    this.#connections = next;
  }
}
