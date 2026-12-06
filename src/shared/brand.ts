/** The outline of the CiteSeal seal, in a 64 by 64 box. */
export const SEAL_PATH =
  'M32.0 2.0L33.1 2.2L34.2 2.7L35.2 3.5L36.2 4.2L37.1 4.9L38.1 5.2L39.1 5.3L40.3 5.2L41.5 4.9L42.7 4.7L43.9 4.7L45.0 5.0L45.9 5.6L46.7 6.6L47.3 7.7L47.8 8.8L48.4 9.8L49.1 10.5L50.0 11.1L51.1 11.4L52.3 11.7L53.5 12.0L54.6 12.5L55.5 13.3L56.0 14.3L56.3 15.5L56.3 16.7L56.3 18.0L56.4 19.1L56.7 20.1L57.3 21.0L58.1 21.7L59.1 22.5L60.1 23.3L60.8 24.3L61.2 25.3L61.3 26.5L61.0 27.6L60.5 28.8L60.0 29.9L59.6 31.0L59.5 32.0L59.6 33.0L60.0 34.1L60.5 35.2L61.0 36.4L61.3 37.5L61.2 38.7L60.8 39.7L60.1 40.7L59.1 41.5L58.1 42.3L57.3 43.0L56.7 43.9L56.4 44.9L56.3 46.0L56.3 47.3L56.3 48.5L56.0 49.7L55.5 50.7L54.6 51.5L53.5 52.0L52.3 52.3L51.1 52.6L50.0 52.9L49.1 53.5L48.4 54.2L47.8 55.2L47.3 56.3L46.7 57.4L45.9 58.4L45.0 59.0L43.9 59.3L42.7 59.3L41.5 59.1L40.3 58.8L39.1 58.7L38.1 58.8L37.1 59.1L36.2 59.8L35.2 60.5L34.2 61.3L33.1 61.8L32.0 62.0L30.9 61.8L29.8 61.3L28.8 60.5L27.8 59.8L26.9 59.1L25.9 58.8L24.9 58.7L23.7 58.8L22.5 59.1L21.3 59.3L20.1 59.3L19.0 59.0L18.1 58.4L17.3 57.4L16.7 56.3L16.2 55.2L15.6 54.2L14.9 53.5L14.0 52.9L12.9 52.6L11.7 52.3L10.5 52.0L9.4 51.5L8.5 50.7L8.0 49.7L7.7 48.5L7.7 47.3L7.7 46.0L7.6 44.9L7.3 43.9L6.7 43.0L5.9 42.3L4.9 41.5L3.9 40.7L3.2 39.7L2.8 38.7L2.7 37.5L3.0 36.4L3.5 35.2L4.0 34.1L4.4 33.0L4.5 32.0L4.4 31.0L4.0 29.9L3.5 28.8L3.0 27.6L2.7 26.5L2.8 25.3L3.2 24.3L3.9 23.3L4.9 22.5L5.9 21.7L6.7 21.0L7.3 20.1L7.6 19.1L7.7 18.0L7.7 16.7L7.7 15.5L8.0 14.3L8.5 13.3L9.4 12.5L10.5 12.0L11.7 11.7L12.9 11.4L14.0 11.1L14.9 10.5L15.6 9.8L16.2 8.8L16.7 7.7L17.3 6.6L18.1 5.6L19.0 5.0L20.1 4.7L21.3 4.7L22.5 4.9L23.7 5.2L24.9 5.3L25.9 5.2L26.9 4.9L27.8 4.2L28.8 3.5L29.8 2.7L30.9 2.2Z';
/** The tail of one opening quotation mark; its ball is a circle of radius 5 at (5, 11). Drawn in a 9.4 by 16 box. */
export const QUOTE_TAIL = 'M0 11C0 5 3.5.8 9.4 0v3.3C6.8 3.9 5.3 5.3 5 6.4z';

/** Where CiteSeal Cloud keeps its workspaces, each at its own path. Used only to name the service; nothing is sent there unless someone joins a workspace. */
export const CLOUD_HOST = 'cloud.citeseal.org';
/** True when a workspace server's address is a workspace on CiteSeal Cloud. */
export const onCiteSealCloud = (serverUrl: string | undefined): boolean => {
  try {
    return new URL(serverUrl ?? '').host === CLOUD_HOST;
  } catch {
    return false;
  }
};

/** A workspace's address on CiteSeal Cloud is the service's address and then this short name. */
export const cloudAddress = (slug: string) => `https://${CLOUD_HOST}/${slug}`;

/** A short name made from a team's name: "Acme Review (EU)" gives "acme-review-eu". */
export const slugFrom = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '');

/** Why a short name cannot be used, in words for the person choosing it; null when it can. The service has the last word. */
export function slugProblem(slug: string): string | null {
  if (slug.length < 3 || slug.length > 32) return 'Use between 3 and 32 characters.';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug))
    return 'Use lowercase letters, digits and single hyphens, starting and ending with a letter or digit.';
  return null;
}

/** What a CiteSeal Cloud link can open in a project. */
export type OpenTarget = { kind: 'finding' | 'fact' | 'person' | 'highlight' | 'document'; id: string };

/**
 * A link to a project, or to one thing in it, that a teammate can open: on a phone or tablet with the CiteSeal app it
 * opens there. Only CiteSeal Cloud answers it, so it is offered only in a Cloud workspace (see openLinks).
 */
export const openLink = (projectId: string, target?: OpenTarget, page?: number): string =>
  `https://${CLOUD_HOST}/open/${encodeURIComponent(projectId)}` +
  (target ? `/${target.kind}/${encodeURIComponent(target.id)}` : '') +
  (page && page > 1 ? `?page=${page}` : '');

/** Whether this workspace's links can be opened by teammates: a CiteSeal Cloud workspace this computer is in. */
export const openLinks = (sync: { signedIn: boolean; server?: string } | undefined): boolean =>
  Boolean(sync?.signedIn) && onCiteSealCloud(sync?.server);
