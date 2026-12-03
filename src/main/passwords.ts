import type { SecretStore } from './secrets';

/** The most passwords kept for one project: each is tried against a document that none of them has opened yet. */
const MAX_KEPT = 30;
const key = (projectId: string) => `passwords:${projectId}`;

/**
 * The passwords that open a project's documents which were saved with a password to open. They are kept with the
 * app's other secrets, encrypted at rest, and are never sent to a workspace server: a teammate enters a password
 * on their own computer. A password is never written to the audit log either, only that a document was opened.
 */
export function documentPasswords(secrets: Pick<SecretStore, 'get'>, projectId: string): string[] {
  try {
    const kept: unknown = JSON.parse(secrets.get(key(projectId)) ?? '[]');
    return Array.isArray(kept) ? kept.filter((p): p is string => typeof p === 'string' && p !== '') : [];
  } catch {
    return [];
  }
}

/** Keeps a password among a project's, first of them: it has just opened a document, so it is tried first on the next. */
export function keepDocumentPassword(
  secrets: Pick<SecretStore, 'get' | 'set'>,
  projectId: string,
  password: string,
): void {
  const others = documentPasswords(secrets, projectId).filter((p) => p !== password);
  secrets.set(key(projectId), JSON.stringify([password, ...others].slice(0, MAX_KEPT)));
}

/** Forgets a project's passwords, with everything else kept for it. */
export function forgetDocumentPasswords(secrets: Pick<SecretStore, 'delete'>, projectId: string): void {
  secrets.delete(key(projectId));
}
