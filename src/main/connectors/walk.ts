import type { CloudEntry } from '../../shared/types';
import { DERIVED_FOLDER } from './derived';
import type { Connector } from './types';

export interface WalkOptions {
  /** Leave out the folder the app keeps its own copies in, and everything under it. */
  skipDerived?: boolean;
  /** Asked between pages: when true, no further page is read (the one in hand is still given in full). */
  stop?: () => boolean;
  /** Take one listing of everything under the start (for a provider that has it) rather than a request per folder. */
  flat?: boolean;
}

/**
 * Every file under a folder, walking into subfolders breadth first and following each listing's pages, limited to the
 * entries within `root`. One walk for every place the app reads a folder through: its caller decides what a file is
 * worth and when to stop (by leaving the loop, or by `stop` between pages).
 */
export async function* walkFolder(
  connector: Connector,
  start: CloudEntry | null,
  root: CloudEntry | null,
  options: WalkOptions = {},
): AsyncGenerator<CloudEntry> {
  const { skipDerived = false, stop = () => false, flat = false } = options;
  const pending: (CloudEntry | null)[] = [start];
  while (pending.length > 0 && !stop()) {
    const folder = pending.shift()!;
    let cursor: string | undefined;
    do {
      const page = await (flat ? connector.listAll!(folder, cursor) : connector.list(folder, cursor));
      for (const e of page.entries) {
        if (!connector.within(e, root)) continue;
        if (e.kind === 'folder') {
          if (!flat && !(skipDerived && e.name === DERIVED_FOLDER)) pending.push(e);
        } else yield e;
      }
      cursor = page.nextCursor;
    } while (cursor && !stop());
  }
}
