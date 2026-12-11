import type { DatabaseConnectionInput, DatabaseConnectionStatus, DatabaseSslMode } from '../types';

export interface DatabaseForm {
  name: string;
  host: string;
  port: string;
  database: string;
  username: string;
  password: string;
  ssl: DatabaseSslMode;
  useJumpbox: boolean;
  sshHost: string;
  sshPort: string;
  sshUsername: string;
  sshPassword: string;
}

export const EMPTY_DATABASE_FORM: DatabaseForm = {
  name: '',
  host: '',
  port: '5432',
  database: '',
  username: '',
  password: '',
  ssl: 'verify-full',
  useJumpbox: false,
  sshHost: '',
  sshPort: '22',
  sshUsername: '',
  sshPassword: '',
};

export const SSL_MODE_LABELS: Record<DatabaseSslMode, string> = {
  'verify-full': 'verify-full: TLS + verify certificate (recommended)',
  require: 'require: TLS, certificate not verified',
  disable: 'disable: no TLS (local/dev only)',
};

/** Quick client-side checks; the server re-validates everything. */
export function validateDatabaseForm(form: DatabaseForm): string[] {
  const errors: string[] = [];
  if (!form.name.trim()) errors.push('Connection name is required');
  if (!form.host.trim()) errors.push('Host is required');
  else if (/[\s/@]|:\/\//.test(form.host.trim())) errors.push('Host must be a hostname or IP address only (no scheme, path or credentials)');
  const port = Number(form.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('Port must be between 1 and 65535');
  if (!form.database.trim()) errors.push('Database name is required');
  if (!form.username.trim()) errors.push('Username is required');
  if (!form.password) errors.push('Password is required');
  if (form.useJumpbox) {
    if (!form.sshHost.trim()) errors.push('Jumpbox host is required');
    else if (/[\s/@]|:\/\//.test(form.sshHost.trim())) errors.push('Jumpbox host must be a hostname or IP address only');
    const sshPort = Number(form.sshPort);
    if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) errors.push('Jumpbox port must be between 1 and 65535');
    if (!form.sshUsername.trim()) errors.push('Jumpbox username is required');
    if (!form.sshPassword) errors.push('Jumpbox password is required');
  }
  return errors;
}

export function formToDatabaseInput(form: DatabaseForm): DatabaseConnectionInput {
  return {
    name: form.name.trim(),
    type: 'postgresql',
    host: form.host.trim(),
    port: Number(form.port),
    database: form.database.trim(),
    username: form.username.trim(),
    password: form.password,
    ssl: form.ssl,
    sshTunnel: form.useJumpbox
      ? { host: form.sshHost.trim(), port: Number(form.sshPort), username: form.sshUsername.trim(), password: form.sshPassword }
      : null,
  };
}

/** `postgres_admin` -> `po***in`. Short names are fully masked. */
export function maskUsername(username: string): string {
  if (username.length <= 4) return '***';
  return `${username.slice(0, 2)}***${username.slice(-2)}`;
}

export const STATUS_LABELS: Record<DatabaseConnectionStatus, string> = {
  CONNECTED: 'Connected',
  FAILED: 'Failed',
  UNTESTED: 'Not tested',
};
