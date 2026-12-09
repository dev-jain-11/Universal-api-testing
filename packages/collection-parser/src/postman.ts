import { z } from 'zod';
import { HTTP_METHODS, type ApiRequestSpec, type HttpMethod, type KeyValue, type ParsedCollection, type RequestBody } from '@uatp/core';

/* ----- Loose Postman v2.1 shapes (unknown fields are ignored) ----- */

const variableSchema = z.object({
  key: z.string().optional(),
  id: z.string().optional(),
  value: z.unknown().optional(),
  disabled: z.boolean().optional(),
});
type PmVariable = z.infer<typeof variableSchema>;

const kvSchema = z.object({
  key: z.string().nullish(),
  value: z.unknown().optional(),
  disabled: z.boolean().optional(),
  type: z.string().optional(),
});
type PmKeyValue = z.infer<typeof kvSchema>;

const authSchema = z
  .object({ type: z.string() })
  .catchall(z.unknown());
type PmAuth = z.infer<typeof authSchema>;

const urlObjectSchema = z.object({
  raw: z.string().optional(),
  protocol: z.string().optional(),
  host: z.union([z.string(), z.array(z.string())]).optional(),
  port: z.string().optional(),
  path: z.union([z.string(), z.array(z.union([z.string(), z.object({ value: z.string().optional() })]))]).optional(),
  query: z.array(kvSchema).optional(),
  variable: z.array(variableSchema).optional(),
});
type PmUrl = z.infer<typeof urlObjectSchema>;

const bodySchema = z.object({
  mode: z.string().optional(),
  raw: z.string().optional(),
  urlencoded: z.array(kvSchema).optional(),
  formdata: z.array(kvSchema).optional(),
  graphql: z.object({ query: z.string().optional(), variables: z.string().optional() }).optional(),
  options: z.object({ raw: z.object({ language: z.string().optional() }).optional() }).optional(),
  disabled: z.boolean().optional(),
});
type PmBody = z.infer<typeof bodySchema>;

const requestSchema = z.object({
  url: z.union([z.string(), urlObjectSchema]).optional(),
  method: z.string().optional(),
  header: z.union([z.array(kvSchema), z.string()]).optional(),
  body: bodySchema.nullish(),
  auth: authSchema.nullish(),
});
type PmRequest = z.infer<typeof requestSchema>;

interface PmItem {
  name?: string;
  item?: PmItem[];
  request?: PmRequest | string;
  auth?: PmAuth | null;
  variable?: PmVariable[];
  event?: Array<{ listen?: string; script?: { exec?: string[] | string } }>;
}

const itemSchema: z.ZodType<PmItem> = z.lazy(() =>
  z.object({
    name: z.string().optional(),
    item: z.array(itemSchema).optional(),
    request: z.union([requestSchema, z.string()]).optional(),
    auth: authSchema.nullish(),
    variable: z.array(variableSchema).optional(),
    event: z
      .array(z.object({ listen: z.string().optional(), script: z.object({ exec: z.union([z.array(z.string()), z.string()]).optional() }).optional() }))
      .optional(),
  }),
);

const collectionSchema = z.object({
  info: z.object({ name: z.string().default('Untitled collection'), schema: z.string().optional() }),
  item: z.array(itemSchema),
  variable: z.array(variableSchema).optional(),
  auth: authSchema.nullish(),
  event: z.array(z.unknown()).optional(),
});

export class CollectionParseError extends Error {
  override name = 'CollectionParseError';
}

/* ----- helpers ----- */

const str = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

function toVariables(list: PmVariable[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of list ?? []) {
    const key = v.key ?? v.id;
    if (!key || v.disabled) continue;
    out[key] = str(v.value);
  }
  return out;
}

function toKeyValues(list: PmKeyValue[] | undefined): KeyValue[] {
  return (list ?? [])
    .filter((kv) => !kv.disabled && kv.key)
    .map((kv) => ({ key: str(kv.key), value: str(kv.value), enabled: true }));
}

function authParam(auth: PmAuth, type: string, key: string): string {
  const params = auth[type];
  if (!Array.isArray(params)) return '';
  const hit = (params as PmKeyValue[]).find((p) => p.key === key);
  return str(hit?.value);
}

function hasScripts(item: PmItem): boolean {
  return (item.event ?? []).some((e) => {
    const exec = e.script?.exec;
    const code = Array.isArray(exec) ? exec.join('\n') : str(exec);
    return code.trim().length > 0;
  });
}

const encodePreservingVariables = (text: string): string =>
  text
    .split(/(\{\{[^{}]+\}\})/g)
    .map((part) => (part.startsWith('{{') ? part : encodeURIComponent(part)))
    .join('');

/** Extracts path + query from a Postman URL, discarding scheme/host: base URLs come from environments. */
function parseUrl(url: PmRequest['url'], requestName: string, warnings: string[]): { path: string; query: KeyValue[]; pathVars: Record<string, string> } {
  let path = '/';
  let query: KeyValue[] = [];
  let pathVars: Record<string, string> = {};
  let hostDescription = '';

  if (typeof url === 'string' || (url && !url.path && url.raw)) {
    const raw = typeof url === 'string' ? url : (url?.raw ?? '');
    const [beforeHash = ''] = raw.split('#');
    const qIndex = beforeHash.indexOf('?');
    const base = qIndex >= 0 ? beforeHash.slice(0, qIndex) : beforeHash;
    const qs = qIndex >= 0 ? beforeHash.slice(qIndex + 1) : '';
    const hostMatch = /^(\{\{[^{}]+\}\}|[a-z][a-z0-9+.-]*:\/\/[^/]*|[^/{}]*\.[^/{}]*(?=\/|$))/i.exec(base);
    hostDescription = hostMatch?.[1] ?? '';
    path = base.slice(hostDescription.length) || '/';
    if (typeof url === 'string' || !url.query) {
      query = qs
        ? qs.split('&').filter(Boolean).map((pair) => {
            const [k = '', ...rest] = pair.split('=');
            return { key: k, value: rest.join('='), enabled: true };
          })
        : [];
    }
    if (typeof url !== 'string' && url) {
      if (url.query) query = toKeyValues(url.query);
      pathVars = toVariables(url.variable);
    }
  } else if (url) {
    const segments = typeof url.path === 'string' ? url.path.split('/') : (url.path ?? []).map((s) => (typeof s === 'string' ? s : str(s.value)));
    path = '/' + segments.filter((s) => s !== '').join('/');
    query = toKeyValues(url.query);
    pathVars = toVariables(url.variable);
    hostDescription = Array.isArray(url.host) ? url.host.join('.') : str(url.host);
  }

  if (!path.startsWith('/')) path = `/${path}`;
  if (hostDescription && !/^\{\{[^{}]+\}\}$/.test(hostDescription)) {
    warnings.push(`"${requestName}": literal host "${hostDescription}" ignored; the configured environment base URLs are used instead.`);
  }
  // Postman `:param` path variables become `{{param}}` placeholders.
  path = path.replace(/(^|\/):([A-Za-z_][\w-]*)/g, (_m, slash: string, name: string) => `${slash}{{${name}}}`);
  return { path, query, pathVars };
}

function parseHeaders(header: PmRequest['header']): KeyValue[] {
  if (typeof header === 'string') {
    return header
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('//'))
      .map((line) => {
        const idx = line.indexOf(':');
        return { key: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim(), enabled: true };
      })
      .filter((kv) => kv.key);
  }
  return toKeyValues(header);
}

function parseBody(body: PmBody | null | undefined, headers: KeyValue[], name: string): RequestBody | { unsupported: string } {
  if (!body || body.disabled || !body.mode) return { mode: 'none', content: '' };
  switch (body.mode) {
    case 'raw': {
      const content = body.raw ?? '';
      if (!content) return { mode: 'none', content: '' };
      const language = body.options?.raw?.language;
      const declaredJson = headers.some((h) => h.key.toLowerCase() === 'content-type' && h.value.toLowerCase().includes('json'));
      return { mode: language === 'json' || declaredJson ? 'json' : 'text', content };
    }
    case 'urlencoded': {
      const content = toKeyValues(body.urlencoded)
        .map((kv) => `${encodePreservingVariables(kv.key)}=${encodePreservingVariables(kv.value)}`)
        .join('&');
      return { mode: 'urlencoded', content };
    }
    case 'graphql': {
      let variables: unknown = undefined;
      const rawVars = body.graphql?.variables?.trim();
      if (rawVars) {
        try {
          variables = JSON.parse(rawVars);
        } catch {
          return { unsupported: `"${name}": GraphQL variables are not valid JSON` };
        }
      }
      return { mode: 'json', content: JSON.stringify({ query: body.graphql?.query ?? '', variables }) };
    }
    case 'formdata':
      return { unsupported: `"${name}": multipart/form-data bodies are not supported in V1; request skipped` };
    case 'file':
      return { unsupported: `"${name}": file bodies are not supported in V1; request skipped` };
    default:
      return { unsupported: `"${name}": unknown body mode "${body.mode}"; request skipped` };
  }
}

/** Applies Postman auth as headers/query params. Returns a warning for unsupported schemes. */
function applyAuth(auth: PmAuth | null | undefined, headers: KeyValue[], query: KeyValue[], name: string): string | null {
  if (!auth || auth.type === 'noauth' || auth.type === 'inherit') return null;
  const hasHeader = (key: string) => headers.some((h) => h.key.toLowerCase() === key.toLowerCase());
  switch (auth.type) {
    case 'bearer': {
      const token = authParam(auth, 'bearer', 'token');
      if (token && !hasHeader('authorization')) headers.push({ key: 'Authorization', value: `Bearer ${token}`, enabled: true });
      return null;
    }
    case 'basic': {
      const username = authParam(auth, 'basic', 'username');
      const password = authParam(auth, 'basic', 'password');
      if (`${username}${password}`.includes('{{')) {
        return `"${name}": basic auth with variables is not supported; configure Authorization in the environment headers`;
      }
      if (!hasHeader('authorization')) {
        headers.push({ key: 'Authorization', value: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`, enabled: true });
      }
      return null;
    }
    case 'apikey': {
      const key = authParam(auth, 'apikey', 'key');
      const value = authParam(auth, 'apikey', 'value');
      const location = authParam(auth, 'apikey', 'in') || 'header';
      if (!key) return null;
      if (location === 'query') query.push({ key, value, enabled: true });
      else if (!hasHeader(key)) headers.push({ key, value, enabled: true });
      return null;
    }
    default:
      return `"${name}": auth type "${auth.type}" is not supported; configure auth via environment headers`;
  }
}

/* ----- public API ----- */

export function parsePostmanCollection(input: unknown): ParsedCollection {
  const parsed = collectionSchema.safeParse(input);
  if (!parsed.success) {
    throw new CollectionParseError(`Not a valid Postman collection: ${parsed.error.issues[0]?.path.join('.') || 'root'} ${parsed.error.issues[0]?.message ?? ''}`.trim());
  }
  const collection = parsed.data;
  const warnings: string[] = [];
  const schemaUrl = collection.info.schema ?? '';
  if (!schemaUrl.includes('v2.1')) {
    if (schemaUrl.includes('v2.0')) warnings.push('Collection uses schema v2.0; parsed on a best-effort basis (v2.1 is supported).');
    else throw new CollectionParseError('Unsupported collection schema: export the collection as Postman Collection v2.1');
  }
  if ((collection.event ?? []).length > 0) warnings.push('Collection-level scripts are not executed.');

  const collectionVariables = toVariables(collection.variable);
  const requests: ApiRequestSpec[] = [];
  let counter = 0;

  const walk = (items: PmItem[], folder: string[], inheritedAuth: PmAuth | null | undefined, inheritedVars: Record<string, string>) => {
    for (const item of items) {
      const name = item.name?.trim() || 'Unnamed';
      const scopeVars = { ...inheritedVars, ...toVariables(item.variable) };
      const auth = item.auth && item.auth.type !== 'inherit' ? item.auth : inheritedAuth;

      if (item.item) {
        if (hasScripts(item)) warnings.push(`Folder "${name}": scripts are not executed.`);
        walk(item.item, [...folder, name], auth, scopeVars);
        continue;
      }
      if (!item.request) continue;
      const request: PmRequest = typeof item.request === 'string' ? { url: item.request, method: 'GET' } : item.request;
      const method = (request.method ?? 'GET').toUpperCase();
      if (!(HTTP_METHODS as readonly string[]).includes(method)) {
        warnings.push(`"${name}": method ${method} is not supported; request skipped`);
        continue;
      }
      if (hasScripts(item)) warnings.push(`"${name}": pre-request/test scripts are not executed.`);

      const { path, query, pathVars } = parseUrl(request.url, name, warnings);
      const headers = parseHeaders(request.header);
      const body = parseBody(request.body, headers, name);
      if ('unsupported' in body) {
        warnings.push(body.unsupported);
        continue;
      }
      const requestAuth = request.auth && request.auth.type !== 'inherit' ? request.auth : auth;
      const authWarning = applyAuth(requestAuth, headers, query, name);
      if (authWarning) warnings.push(authWarning);

      counter += 1;
      requests.push({
        id: `req-${counter}`,
        name,
        method: method as HttpMethod,
        path,
        query,
        headers,
        body,
        folder,
        variables: { ...collectionVariables, ...scopeVars, ...pathVars },
      });
    }
  };

  walk(collection.item, [], collection.auth, {});
  if (requests.length === 0) warnings.push('No supported requests were found in the collection.');
  return { name: collection.info.name, requests, variables: collectionVariables, warnings };
}
