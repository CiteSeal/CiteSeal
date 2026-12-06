/**
 * An invitation to a workspace, handed to the app by the computer instead of pasted into it.
 *
 * The invite link itself is an https address ("https://cloud.citeseal.org/acme/join#token", see `parseInviteLink` in
 * src/main/sync.ts). The page at that address offers to open the app, which it does with an address of the app's own
 * kind that carries the whole link: "citeseal://join?link=" and then the link, percent-encoded. The computer starts
 * the app, or brings it forward, and gives it that address. The app fills the link in where it would be pasted and
 * joins nothing until the person presses the button: an address a web page can open is not a person's decision.
 */

/** The kind of address the app answers to. */
export const APP_SCHEME = 'citeseal';

/** The address that opens the app on an invite link. */
export const deepLinkFor = (inviteLink: string): string =>
  `${APP_SCHEME}://join?link=${encodeURIComponent(inviteLink)}`;

/** The longest address taken; an invite link with its setup key is under 200 characters. */
const LONGEST = 2000;

/**
 * The invite link an address of the app's kind carries, or null when it is not such an address or the link in it is
 * not one a person could paste: an https address (http only for this computer) ending in /join, with something after
 * the #. Whether the link is good is settled when it is joined with, as for a pasted one.
 */
export function inviteFromDeepLink(address: string): string | null {
  if (typeof address !== 'string' || address.length > LONGEST) return null;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  // "citeseal://join?…" parses with "join" as the host; "citeseal:join?…" and "citeseal:///join?…" as the path.
  if (url.protocol !== `${APP_SCHEME}:`) return null;
  if ((url.hostname || url.pathname.replace(/^\/+|\/+$/g, '')) !== 'join') return null;
  const link = url.searchParams.get('link');
  if (!link) return null;
  let target: URL;
  try {
    target = new URL(link);
  } catch {
    return null;
  }
  const local = ['localhost', '127.0.0.1'].includes(target.hostname);
  if (target.protocol !== 'https:' && !(target.protocol === 'http:' && local)) return null;
  if (!/\/join\/*$/.test(target.pathname) || target.hash.length < 2) return null;
  if (target.username || target.password) return null;
  return target.toString();
}

/** The first invite link among what a program was started with (Windows and Linux hand the address over that way). */
export const inviteFromArguments = (argv: readonly string[]): string | null => {
  for (const a of argv) {
    const link = a.startsWith(`${APP_SCHEME}:`) ? inviteFromDeepLink(a) : null;
    if (link) return link;
  }
  return null;
};
