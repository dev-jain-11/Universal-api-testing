import { describe, expect, it } from 'vitest';
import { maskDeep, maskDifference, maskHeaders, maskString, maskUrl } from '@uatp/security';

describe('sensitive data masking', () => {
  it('masks PAN, Aadhaar, JWT and bearer tokens in free text', () => {
    const out = maskString('PAN ABCPV1234K aadhaar 2345 6789 0123 token Bearer abc.def-123 jwt eyJhbGciOiJI.eyJzdWIiOjEy.sig_part');
    expect(out).not.toContain('ABCPV1234K');
    expect(out).toContain('234K');
    expect(out).toContain('XXXX-XXXX-0123');
    expect(out).not.toContain('abc.def-123');
    expect(out).toContain('[REDACTED_JWT]');
  });

  it('masks by key name, fully for secrets and partially for identifiers', () => {
    const out = maskDeep({
      password: 'hunter2',
      accessToken: 'abc',
      customer: { pan: 'ABCPV1234K', mobile: '9876543210', email: 'asha@example.com', name: 'Asha', panel: 'visible' },
      list: [{ aadhaarNumber: '234567890123' }],
    }) as Record<string, any>;
    expect(out.password).toBe('***');
    expect(out.accessToken).toBe('***');
    expect(out.customer.pan).toBe('******234K');
    expect(out.customer.mobile).toBe('******3210');
    expect(out.customer.email).toBe('a***@example.com');
    expect(out.customer.name).toBe('Asha');
    expect(out.customer.panel).toBe('visible');
    expect(out.list[0].aadhaarNumber).toBe('********0123');
  });

  it('does not mutate the input', () => {
    const input = { token: 'x' };
    maskDeep(input);
    expect(input.token).toBe('x');
  });

  it('masks headers and URLs', () => {
    expect(maskHeaders({ Authorization: 'Bearer x', 'Set-Cookie': ['a=1', 'b=2'], 'Content-Type': 'application/json' })).toEqual({
      authorization: '***',
      'set-cookie': '***',
      'content-type': 'application/json',
    });
    const url = maskUrl('https://user:pw@api.example.com/x?apiKey=secret&id=5');
    expect(url).toBe('https://api.example.com/x?apiKey=***&id=5');
  });

  it('masks diff values using the field name', () => {
    const d = maskDifference({ path: 'data.customer.pan', message: 'Values differ', valueA: 'ABCPV1234K', valueB: 'ABCPV9999K' });
    expect(d.valueA).toBe('******234K');
    expect(d.valueB).toBe('******999K');
  });
});
