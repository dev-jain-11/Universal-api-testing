import { describe, expect, it } from 'vitest';
import { looksLikeCurl, parseCurl, tokenizeShell } from '@uatp/collection-parser';

const bases = ['https://api-dev.rapimoney.com/k8s', 'https://api-dev.rapimoney.com/kjs'];
const ok = (cmd: string, baseUrls: string[] = bases) => {
  const r = parseCurl(cmd, { baseUrls });
  if (!r.ok) throw new Error(r.error);
  return r;
};
const header = (r: ReturnType<typeof ok>, name: string) => r.request.headers.find((h) => h.key.toLowerCase() === name.toLowerCase())?.value;

describe('tokenizeShell', () => {
  it('handles quotes, escapes, continuations and ANSI-C strings', () => {
    expect(tokenizeShell(`curl 'a b' "c \\"d\\"" e\\ f \\\n  g $'h\\nI\\'s'`)).toEqual(['curl', 'a b', 'c "d"', 'e f', 'g', "h\nI's"]);
  });
  it('stops at pipes and command separators', () => {
    expect(tokenizeShell(`curl https://x.com/a | jq .`)).toEqual(['curl', 'https://x.com/a']);
    expect(tokenizeShell(`curl https://x.com/a && echo done`)).toEqual(['curl', 'https://x.com/a']);
  });
});

describe('parseCurl', () => {
  it('detects curl commands', () => {
    expect(looksLikeCurl('  curl https://x')).toBe(true);
    expect(looksLikeCurl('curl.exe https://x')).toBe(true);
    expect(looksLikeCurl('/v1/curly')).toBe(false);
  });

  it('parses a Chrome "Copy as cURL (bash)" GET and strips the environment base path', () => {
    const r = ok(`curl 'https://api-dev.rapimoney.com/k8s/v1/customer/details?customerId=C-1001&expand=true' \\
  -H 'accept: application/json' \\
  -H 'authorization: Bearer abc.def' \\
  -H 'sec-ch-ua-mobile: ?0' \\
  --compressed`);
    expect(r.request).toMatchObject({
      method: 'GET',
      path: '/v1/customer/details',
      query: [
        { key: 'customerId', value: 'C-1001', enabled: true },
        { key: 'expand', value: 'true', enabled: true },
      ],
      body: { mode: 'none', content: '' },
      host: 'api-dev.rapimoney.com',
    });
    expect(header(r, 'authorization')).toBe('Bearer abc.def');
    expect(r.warnings.join(' ')).toMatch(/Removed base path "\/k8s"/);
    expect(r.warnings.join(' ')).toMatch(/Credentials/);
  });

  it('strips the base path of either environment', () => {
    expect(ok(`curl https://api-dev.rapimoney.com/kjs/v1/x`).request.path).toBe('/v1/x');
    expect(ok(`curl https://other.example.com/v1/x`).request.path).toBe('/v1/x');
  });

  it('parses a JSON POST with --data-raw and infers POST', () => {
    const r = ok(`curl 'https://api-dev.rapimoney.com/k8s/v1/customer/search' -H 'Content-Type: application/json' --data-raw '{"mobile":"9876543210","page":1}'`);
    expect(r.request.method).toBe('POST');
    expect(r.request.body.mode).toBe('json');
    expect(JSON.parse(r.request.body.content)).toEqual({ mobile: '9876543210', page: 1 });
  });

  it("parses $'…' bodies (Chrome escapes special characters this way)", () => {
    const r = ok(`curl 'https://h.com/v1/x' -H 'content-type: application/json' --data-raw $'{"note":"it\\'s ok\\\\nline2"}'`);
    expect(JSON.parse(r.request.body.content)).toEqual({ note: "it's ok\nline2" });
  });

  it('parses Windows cmd copies with ^ escapes', () => {
    const r = ok(`curl ^"https://h.com/k8s/v1/x?a=1^" ^
  -H ^"accept: application/json^" ^
  --data-raw ^"^{^\\^"id^\\^":5^}^"`, ['https://h.com/k8s']);
    expect(r.request.path).toBe('/v1/x');
    expect(header(r, 'accept')).toBe('application/json');
    expect(r.request.method).toBe('POST');
    expect(JSON.parse(r.request.body.content)).toEqual({ id: 5 });
  });

  it('supports -X attached, combined short flags and --request=', () => {
    expect(ok(`curl -sSLk -XPUT https://h.com/v1/x`).request.method).toBe('PUT');
    expect(ok(`curl --request=patch https://h.com/v1/x`).request.method).toBe('PATCH');
    expect(ok(`curl -X DELETE "https://h.com/v1/x"`).request.method).toBe('DELETE');
  });

  it('joins multiple -d values as urlencoded form data by default', () => {
    const r = ok(`curl https://h.com/v1/x -d a=1 -d 'b=two words' --data-urlencode 'c=x&y z'`);
    expect(r.request.body).toEqual({ mode: 'urlencoded', content: 'a=1&b=two words&c=x%26y%20z' });
  });

  it('moves data into the query with -G', () => {
    const r = ok(`curl -G https://h.com/v1/search -d q=loan --data-urlencode 'name=A B'`);
    expect(r.request.method).toBe('GET');
    expect(r.request.query).toEqual([
      { key: 'q', value: 'loan', enabled: true },
      { key: 'name', value: 'A B', enabled: true },
    ]);
    expect(r.request.body.mode).toBe('none');
  });

  it('handles --json, -u, --oauth2-bearer, -b, -A and -e', () => {
    const r = ok(`curl --json '{"a":1}' -u user:pä55 -b 'sid=1' -b 'lang=en' -A 'UATP' -e 'https://ref.example.com;auto' https://h.com/v1/x`);
    expect(r.request.method).toBe('POST');
    expect(header(r, 'content-type')).toBe('application/json');
    expect(header(r, 'accept')).toBe('application/json');
    expect(header(r, 'authorization')).toBe(`Basic ${Buffer.from('user:pä55').toString('base64')}`);
    expect(header(r, 'cookie')).toBe('sid=1; lang=en');
    expect(header(r, 'user-agent')).toBe('UATP');
    expect(header(r, 'referer')).toBe('https://ref.example.com');
    expect(header(ok(`curl --oauth2-bearer tok https://h.com/x`), 'authorization')).toBe('Bearer tok');
  });

  it('treats an untyped JSON body as JSON with a warning', () => {
    const r = ok(`curl https://h.com/v1/x -d '{"a":1}'`);
    expect(r.request.body.mode).toBe('json');
    expect(r.warnings.join(' ')).toMatch(/no Content-Type/);
  });

  it('keeps {{variables}} from Postman exports', () => {
    const r = ok(`curl --location '{{baseUrl}}/v1/customer/{{id}}?x={{x}}' --header 'Authorization: Bearer {{token}}' --data '{"amount": {{amount}}}' --header 'Content-Type: application/json'`);
    expect(r.request.path).toBe('/v1/customer/{{id}}');
    expect(r.request.query).toEqual([{ key: 'x', value: '{{x}}', enabled: true }]);
    expect(r.request.body).toEqual({ mode: 'json', content: '{"amount": {{amount}}}' });
    expect(r.request.host).toBe('{{baseUrl}}');
  });

  it('accepts URLs without a scheme and --url', () => {
    expect(ok(`curl api.example.com/v1/x`).request.path).toBe('/v1/x');
    expect(ok(`curl localhost:4001/k8s/v1/x`, ['http://127.0.0.1:4001/k8s']).request.path).toBe('/v1/x');
    expect(ok(`curl --url https://h.com/v1/y -H 'a: b'`).request.path).toBe('/v1/y');
  });

  it('drops hop-by-hop headers and ignores options it does not need', () => {
    const r = ok(`curl -H 'Host: evil.com' -H 'Content-Length: 5' -o out.json --max-time 5 -w '%{http_code}' https://h.com/v1/x`);
    expect(r.request.headers).toEqual([]);
  });

  it.each([
    ['wget https://h.com', /Not a cURL/],
    ['curl -H "a: b"', /No URL/],
    ['curl https://h.com -F file=@a.pdf', /Multipart/],
    ['curl -I https://h.com', /HEAD/],
    ['curl -X OPTIONS https://h.com', /not supported/],
    [`curl 'https://h.com`, /Unterminated/],
    ['curl -X', /needs a value/],
  ])('rejects %s', (cmd, error) => {
    const r = parseCurl(cmd);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(error);
  });

  it('warns about files it cannot read', () => {
    const r = ok(`curl https://h.com/x -d @body.json -H 'Content-Type: application/json'`);
    expect(r.warnings.join(' ')).toMatch(/body.json cannot be read/);
  });
});
