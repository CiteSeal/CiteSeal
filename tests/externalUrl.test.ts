import { describe, expect, it } from 'vitest';
import { mayOpenExternally } from '../src/main/externalUrl';

describe('addresses handed to the system to open', () => {
  it('lets web pages through', () => {
    expect(mayOpenExternally('https://login.example.com/authorize?client_id=x')).toBe(true);
    expect(mayOpenExternally('http://localhost:8080/authorize')).toBe(true);
  });
  it('refuses files, shares, other programs and plain http elsewhere', () => {
    for (const address of [
      'file:///etc/passwd',
      'smb://server/share',
      'ms-msdt:/id',
      'javascript:alert(1)',
      'http://example.com/',
      'not an address',
      '',
    ]) {
      expect(mayOpenExternally(address), address).toBe(false);
    }
  });
});
