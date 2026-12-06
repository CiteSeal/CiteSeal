import { describe, expect, it } from 'vitest';
import { openLink, openLinks } from '../src/shared/brand';

// The links a teammate opens on a phone or tablet: the form the apps' contract names.

describe('CiteSeal Cloud links', () => {
  it('open a project, one thing in it, or a document at a page', () => {
    expect(openLink('proj_1')).toBe('https://cloud.citeseal.org/open/proj_1');
    expect(openLink('proj_1', { kind: 'finding', id: 'fnd_2' })).toBe(
      'https://cloud.citeseal.org/open/proj_1/finding/fnd_2',
    );
    expect(openLink('proj_1', { kind: 'document', id: 'ev_3' }, 14)).toBe(
      'https://cloud.citeseal.org/open/proj_1/document/ev_3?page=14',
    );
    // The first page is where a document opens anyway.
    expect(openLink('proj_1', { kind: 'document', id: 'ev_3' }, 1)).toBe(
      'https://cloud.citeseal.org/open/proj_1/document/ev_3',
    );
  });

  it('are offered only in a CiteSeal Cloud workspace this computer is in', () => {
    expect(openLinks({ signedIn: true, server: 'https://cloud.citeseal.org/acme' })).toBe(true);
    expect(openLinks({ signedIn: true, server: 'https://sync.example.org' })).toBe(false);
    expect(openLinks({ signedIn: false, server: 'https://cloud.citeseal.org/acme' })).toBe(false);
  });
});
