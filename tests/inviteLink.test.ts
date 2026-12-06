import { describe, expect, it } from 'vitest';
import { parseInviteLink } from '../src/main/sync';
import { deepLinkFor, inviteFromArguments, inviteFromDeepLink } from '../src/shared/inviteLink';

const TOKEN = 'a'.repeat(32);
const KEY = 'k'.repeat(43);
const LINK = `https://cloud.citeseal.org/acme/join#${TOKEN}.${KEY}`;

describe('an invite link handed to the app by the computer', () => {
  it('comes back whole from the address its page opens the app with, the part after the # included', () => {
    const address = deepLinkFor(LINK);
    expect(address.startsWith('citeseal://join?link=https%3A%2F%2Fcloud.citeseal.org')).toBe(true);
    expect(inviteFromDeepLink(address)).toBe(LINK);
    // What the app then does with it is what it does with a pasted link.
    const parsed = parseInviteLink(inviteFromDeepLink(address)!);
    expect(parsed.serverUrl).toBe('https://cloud.citeseal.org/acme');
    expect(parsed.token).toBe(TOKEN);
    expect(parsed.setupKey?.length).toBe(32);
  });

  it('is taken however the address is written, and for a server on this computer over http', () => {
    const q = `?link=${encodeURIComponent(LINK)}`;
    expect(inviteFromDeepLink(`citeseal:join${q}`)).toBe(LINK);
    expect(inviteFromDeepLink(`citeseal:///join${q}`)).toBe(LINK);
    expect(inviteFromDeepLink(`citeseal://join/${q}`)).toBe(LINK);
    const local = `http://localhost:8787/join#${TOKEN}`;
    expect(inviteFromDeepLink(deepLinkFor(local))).toBe(local);
  });

  it('is refused when the address is of another kind, asks for something else, or carries no invite link', () => {
    const refused = [
      '',
      'not an address',
      LINK,
      `https://join?link=${encodeURIComponent(LINK)}`,
      `citeseal://open?link=${encodeURIComponent(LINK)}`,
      'citeseal://join',
      'citeseal://join?link=',
      'citeseal://join?link=not%20a%20link',
      deepLinkFor(`http://cloud.citeseal.org/acme/join#${TOKEN}`),
      deepLinkFor(`file:///etc/join#${TOKEN}`),
      deepLinkFor(`javascript:alert(1)//join#${TOKEN}`),
      deepLinkFor('https://cloud.citeseal.org/acme/join'),
      deepLinkFor(`https://cloud.citeseal.org/acme/elsewhere#${TOKEN}`),
      deepLinkFor(`https://someone:secret@cloud.citeseal.org/acme/join#${TOKEN}`),
      deepLinkFor(`https://cloud.citeseal.org/join#${'x'.repeat(3000)}`),
    ];
    for (const address of refused) expect(inviteFromDeepLink(address), address).toBeNull();
    expect(inviteFromDeepLink(undefined as unknown as string)).toBeNull();
  });

  it('is found among what the app was started with, and nothing else there is taken for one', () => {
    expect(inviteFromArguments(['/Applications/CiteSeal', '--flag', deepLinkFor(LINK)])).toBe(LINK);
    expect(inviteFromArguments(['/Applications/CiteSeal', '.', LINK, 'citeseal://open'])).toBeNull();
    expect(inviteFromArguments([])).toBeNull();
  });
});
