// The address early-access requests are sent to. Change it here only.
export const CONTACT_EMAIL = 'hello@citeseal.org';

// Who runs CiteSeal and CiteSeal Cloud, and where privacy, legal and security requests go.
export const OPERATOR = 'Rodrigues Consulting';
export const PRIVACY_EMAIL = 'privacy@citeseal.org';
export const POLICIES_UPDATED = '30 November 2026';

export const REPO_URL = 'https://github.com/CiteSeal/CiteSeal';
export const RELEASES_URL = `${REPO_URL}/releases`;

export const DEPLOY_DO_URL = `https://cloud.digitalocean.com/apps/new?repo=${REPO_URL}/tree/main`;

export const NAV = [
  { href: '/how-it-works/', label: 'How it works' },
  { href: '/evidence/', label: 'Evidence' },
  { href: '/teams/', label: 'Teams' },
  { href: '/limits/', label: 'Limits' },
  { href: '/manual/', label: 'Manual' },
];

export function accessLink() {
  const subject = 'CiteSeal early access';
  const body = [
    'Organisation:',
    'What you review (kinds of matters and documents):',
    'Where the documents are kept (this computer, Dropbox, OneDrive, Box):',
    'Which AI model you expect to use, if you know:',
    'Team size:',
  ].join('\n\n');
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
