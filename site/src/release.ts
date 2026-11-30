// The latest release, read once when the site is built (the release workflow rebuilds the site after
// each release), so a visitor's browser asks nothing of GitHub until they choose a download.

export interface Asset { name: string; browser_download_url: string; size: number }
export interface Release { tag_name: string; name: string; published_at: string; html_url: string; assets: Asset[] }

/**
 * Mac installers are signed with Apple's Developer ID and notarized from releases published after
 * this moment (the release workflow started signing then). Earlier releases are not.
 */
const MAC_SIGNED_SINCE = '2026-11-30T15:37:37Z';

let latest: Promise<Release | null> | null = null;

export function latestRelease(): Promise<Release | null> {
  latest ??= (async () => {
    try {
      const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'citeseal-site-build' };
      if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      const res = await fetch('https://api.github.com/repos/CiteSeal/CiteSeal/releases/latest', { headers });
      return res.ok ? ((await res.json()) as Release) : null;
    } catch {
      // Offline build: every link goes to the releases page instead.
      return null;
    }
  })();
  return latest;
}

/** Whether the Mac installers of this release are signed and notarized by Apple. */
export const macSigned = (release: Release | null): boolean => Boolean(release && release.published_at > MAC_SIGNED_SINCE);
