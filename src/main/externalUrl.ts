/**
 * Whether an address may be handed to the system to open. Some of these addresses come from outside
 * the app (a workspace server's sign-in provider, a cloud provider's link to a folder), and the
 * system would open anything: a file, a network share, another program. Only web pages over https
 * are let through, and http on this computer itself, where a sign-in provider under test may run.
 */
export function mayOpenExternally(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}
