import type { CloudProvider } from '../../shared/types';
import { BoxConnector } from './box';
import { DropboxConnector } from './dropbox';
import { OneDriveConnector } from './onedrive';
import { type Connector, type FetchLike, readOnlyFetch } from './types';

export function createConnector(
  provider: CloudProvider,
  getToken: () => Promise<string>,
  baseFetch: FetchLike = (url, init) => fetch(url, init),
): Connector {
  const deps = { fetch: readOnlyFetch(provider, baseFetch), getToken };
  switch (provider) {
    case 'dropbox':
      return new DropboxConnector(deps);
    case 'onedrive':
      return new OneDriveConnector(deps);
    case 'box':
      return new BoxConnector(deps);
  }
}

export type { Connector } from './types';
