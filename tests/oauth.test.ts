import { afterEach, describe, expect, it, vi } from 'vitest';
import { endpointsFor, endpointsForConnection, tokenRequest } from '../src/main/oauth';
import type { SecretStore } from '../src/main/secrets';
import type { CloudAppConfig } from '../src/shared/types';

const secrets = { get: () => null } as unknown as SecretStore;
const none: CloudAppConfig = {
  dropbox: { clientId: '' },
  onedrive: { clientId: '', tenant: 'common' },
  box: { clientId: '' },
};
const builtIn = { dropbox: 'app-dropbox', onedrive: 'app-onedrive' };

describe('which app registration a cloud sign-in uses', () => {
  it('uses the one that came with the app when the organization has entered none', () => {
    expect(endpointsFor('dropbox', none, secrets, builtIn).clientId).toBe('app-dropbox');
    expect(endpointsFor('onedrive', none, secrets, builtIn).clientId).toBe('app-onedrive');
  });

  it("prefers the organization's own, and keeps its tenant", () => {
    const own: CloudAppConfig = {
      ...none,
      dropbox: { clientId: 'org-dropbox' },
      onedrive: { clientId: 'org-onedrive', tenant: 'contoso' },
    };
    expect(endpointsFor('dropbox', own, secrets, builtIn).clientId).toBe('org-dropbox');
    const onedrive = endpointsFor('onedrive', own, secrets, builtIn);
    expect(onedrive.clientId).toBe('org-onedrive');
    expect(onedrive.authorize).toContain('/contoso/');
  });

  it('has nothing to offer for Box, or in a build made without registrations', () => {
    expect(endpointsFor('box', none, secrets, builtIn).clientId).toBe('');
    expect(endpointsFor('dropbox', none, secrets, {}).clientId).toBe('');
  });
});

describe('a Box sign-in through the service that holds the secret', () => {
  const via = { boxSignIn: 'https://signin.example' };
  afterEach(() => vi.unstubAllGlobals());

  it('is used only when the organization has entered no Box app of its own', () => {
    expect(endpointsFor('box', none, secrets, via)).toMatchObject({
      token: 'https://signin.example/oauth/box/token',
      via: 'https://signin.example',
      clientId: '',
    });
    const own: CloudAppConfig = { ...none, box: { clientId: 'org-box' } };
    const direct = endpointsFor('box', own, secrets, via);
    expect(direct.token).toBe('https://api.box.com/oauth2/token');
    expect(direct.via).toBeUndefined();
  });

  it('sends the service neither a client ID nor a secret', async () => {
    const sent: { url: string; body: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: { body: URLSearchParams }) => {
      sent.push({ url, body: init.body.toString() });
      return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_in: 60 }), { status: 200 });
    });
    const ep = { ...endpointsFor('box', none, secrets, via), clientId: 'box-public', clientSecret: 'must-not-leave' };
    await tokenRequest(ep, { grant_type: 'refresh_token', refresh_token: 'old' });
    expect(sent).toEqual([
      { url: 'https://signin.example/oauth/box/token', body: 'grant_type=refresh_token&refresh_token=old' },
    ]);
  });

  it('is renewed the way it was made, whatever Settings say later', () => {
    const own: CloudAppConfig = { ...none, box: { clientId: 'org-box' } };
    // Made through the service; the organization has since entered its own app.
    expect(
      endpointsForConnection(
        { provider: 'box', clientId: 'box-public', signInVia: 'https://signin.example' },
        own,
        secrets,
        via,
      ).token,
    ).toBe('https://signin.example/oauth/box/token');
    // Made with the organization's own app; that app has since been cleared from Settings.
    const direct = endpointsForConnection({ provider: 'box', clientId: 'org-box' }, none, secrets, via);
    expect(direct).toMatchObject({ token: 'https://api.box.com/oauth2/token', clientId: 'org-box' });
    expect(direct.via).toBeUndefined();
  });
});
