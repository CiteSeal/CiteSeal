import type { Host } from './host.ts';
import { providerSuite } from './provider.ts';
import { relaySuite } from './relay.ts';
import { sharedChatsSuite } from './shared-chats.ts';
import { sharedSessionsSuite } from './shared-sessions.ts';

export {
  computer,
  type Computer,
  type Harness,
  type Host,
  type Identity,
  type Member,
  newIdentity,
  type Send,
} from './host.ts';

/**
 * The definition of protocol 1, as tests. Every server that desktops talk to runs this against
 * itself from one of its own test files; a change here is a change a desktop build would notice.
 */
export function protocolConformance(host: Host): void {
  relaySuite(host);
  sharedChatsSuite(host);
  sharedSessionsSuite(host);
  providerSuite(host);
}
