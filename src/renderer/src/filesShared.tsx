import type { FileIndex, FileNote } from '../../shared/types';
import { termPattern } from '../../shared/searchTerms';
import { Icon } from './ui';

// What the views of a project's files share: the files themselves as handed to each view, and how a file's name and date are shown.

export const MOD_KEY = /mac/i.test(navigator.platform) ? '⌘' : 'Ctrl';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "2024-03-14" -> "14 March 2024"; "2024-03" -> "March 2024"; "2024" -> "2024". */
export const sayDate = (d: string) => {
  const [y, m, day] = d.split('-');
  return [day && String(Number(day)), m && MONTHS[Number(m) - 1], y].filter(Boolean).join(' ');
};

/** What the graph and timeline's empty state suggests asking. */
export const LABEL_PROMPT =
  'Label every file with a category, its language and the date it was written, and link the files that belong together.';

/** The snippet with the words that were searched for picked out. */
/** What every view of the labeled files is given. */
export interface FilesProps {
  index: FileIndex;
  openFile(f: FileNote, newWindow?: boolean): Promise<void>;
  opening: string | null;
  /** Open a document already on record, such as one the app made. */
  openRecord(evidenceId: string): void;
  /** The file whose line in the list should be brought into view, and a way to ask for that from another view. */
  target: string | null;
  showInList(key: string): void;
}

/** Bring a line into view and mark it for a moment, so the eye lands on it. */
export function reveal(el: Element | null | undefined): void {
  if (!el) return;
  el.scrollIntoView({
    block: 'center',
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
  el.classList.add('target');
  setTimeout(() => el.classList.remove('target'), 2600);
}

/** A file's name, which opens it on the review screen, with its title when it has one. */
export function FileName({ f, files, plain }: { f: FileNote | undefined; files: FilesProps; plain?: boolean }) {
  if (!f) return <span className="muted">a file no longer listed</span>;
  return (
    <>
      <button
        className="doc-link"
        disabled={files.opening !== null}
        title={`Open ${f.path}`}
        onClick={() => void files.openFile(f)}
      >
        {files.opening === f.key ? 'Opening…' : f.name}
      </button>
      {!plain && (
        <button
          className="icon-btn ghost open-window"
          disabled={files.opening !== null}
          aria-label={`Open ${f.name} in a new window`}
          title="Open in a new window"
          onClick={() => void files.openFile(f, true)}
        >
          <Icon name="external" size={13} />
        </button>
      )}
      {!plain && f.title && <div className="file-title">{f.title}</div>}
    </>
  );
}

export function Marked({ text, terms }: { text: string; terms: string[] }) {
  const patterns = terms.map(termPattern).filter(Boolean);
  if (patterns.length === 0) return <>{text}</>;
  const parts = text.split(new RegExp(`(${patterns.join('|')})`, 'giu'));
  return <>{parts.map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part))}</>;
}
