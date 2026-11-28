import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { type ReactNode, useMemo, useState } from 'react';

export function Modal(props: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={`modal${props.wide ? ' wide' : ''}`} role="dialog" aria-label={props.title}>
        <header>
          <h2>{props.title}</h2>
          <button className="ghost" onClick={props.onClose} aria-label="Close">✕</button>
        </header>
        <div className="modal-body">{props.children}</div>
      </div>
    </div>
  );
}

const ICONS = {
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  ai: <><path d="M11 3.5l1.9 5.6 5.6 1.9-5.6 1.9L11 18.5l-1.9-5.6L3.5 11l5.6-1.9z" /><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" /></>,
  cloud: <path d="M7 18a4 4 0 01-.6-7.96A5.5 5.5 0 0117 9.5a4.25 4.25 0 01.5 8.5z" />,
  folder: <path d="M3.5 7.5a2 2 0 012-2h3.6l2 2.2h7.4a2 2 0 012 2v7.8a2 2 0 01-2 2h-13a2 2 0 01-2-2z" />,
  file: <><path d="M7 3.5h7l4 4v11a2 2 0 01-2 2H7a2 2 0 01-2-2v-13a2 2 0 012-2z" /><path d="M14 3.5v4h4" /></>,
  chat: <path d="M5 5.5h14a1.5 1.5 0 011.5 1.5v8a1.5 1.5 0 01-1.5 1.5h-7l-4.5 3.5v-3.5H5A1.5 1.5 0 013.5 15V7A1.5 1.5 0 015 5.5z" />,
  shield: <><path d="M12 3l7 2.8v5.4c0 4.3-2.9 7.9-7 9.3-4.1-1.4-7-5-7-9.3V5.8z" /><path d="M9 12l2.2 2.2L15.2 10" /></>,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5v-2a2 2 0 00-2-2h-7a2 2 0 00-2 2v7a2 2 0 002 2h2" /></>,
  external: <><path d="M14 4.5h5.5V10" /><path d="M19.5 4.5l-8 8" /><path d="M18 14v3.5a2 2 0 01-2 2H6.5a2 2 0 01-2-2V8a2 2 0 012-2H10" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  home: <><path d="M4 11l8-6.5 8 6.5" /><path d="M6 10v9.5h12V10" /></>,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8 10.5V8a4 4 0 018 0v2.5" /></>,
  chevron: <path d="M9 6l6 6-6 6" />,
  eye: <><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  hash: <path d="M9 4L7 20M17 4l-2 16M4.5 9h16M3.5 15h16" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></>,
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

/** A value the user has to paste somewhere else, with a one-click copy. */
export function CopyValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="copy-value">
      <span className="mono">{value}</span>
      <button
        className="small"
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        <Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}

export function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      {props.children}
      {props.hint && <span className="hint">{props.hint}</span>}
    </label>
  );
}

export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false })), [text]);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Empty(props: { title: string; icon?: IconName; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {props.icon && <div className="empty-icon"><Icon name={props.icon} size={22} /></div>}
      <h3>{props.title}</h3>
      {props.children && <p>{props.children}</p>}
      {props.action}
    </div>
  );
}

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export const shortHash = (hash: string) => `${hash.slice(0, 12)}…`;

export function fmtSize(bytes: number | undefined): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A small "i" that shows a note on hover or focus. */
export function InfoTip({ text, inert }: { text: string; inert?: boolean }) {
  return (
    <span className="tip" role="note" aria-label={text} tabIndex={inert ? undefined : 0}>
      i<span className="tip-body">{text}</span>
    </span>
  );
}

const SEAL_PATH = 'M32.0 2.0L33.1 2.2L34.2 2.7L35.2 3.5L36.2 4.2L37.1 4.9L38.1 5.2L39.1 5.3L40.3 5.2L41.5 4.9L42.7 4.7L43.9 4.7L45.0 5.0L45.9 5.6L46.7 6.6L47.3 7.7L47.8 8.8L48.4 9.8L49.1 10.5L50.0 11.1L51.1 11.4L52.3 11.7L53.5 12.0L54.6 12.5L55.5 13.3L56.0 14.3L56.3 15.5L56.3 16.7L56.3 18.0L56.4 19.1L56.7 20.1L57.3 21.0L58.1 21.7L59.1 22.5L60.1 23.3L60.8 24.3L61.2 25.3L61.3 26.5L61.0 27.6L60.5 28.8L60.0 29.9L59.6 31.0L59.5 32.0L59.6 33.0L60.0 34.1L60.5 35.2L61.0 36.4L61.3 37.5L61.2 38.7L60.8 39.7L60.1 40.7L59.1 41.5L58.1 42.3L57.3 43.0L56.7 43.9L56.4 44.9L56.3 46.0L56.3 47.3L56.3 48.5L56.0 49.7L55.5 50.7L54.6 51.5L53.5 52.0L52.3 52.3L51.1 52.6L50.0 52.9L49.1 53.5L48.4 54.2L47.8 55.2L47.3 56.3L46.7 57.4L45.9 58.4L45.0 59.0L43.9 59.3L42.7 59.3L41.5 59.1L40.3 58.8L39.1 58.7L38.1 58.8L37.1 59.1L36.2 59.8L35.2 60.5L34.2 61.3L33.1 61.8L32.0 62.0L30.9 61.8L29.8 61.3L28.8 60.5L27.8 59.8L26.9 59.1L25.9 58.8L24.9 58.7L23.7 58.8L22.5 59.1L21.3 59.3L20.1 59.3L19.0 59.0L18.1 58.4L17.3 57.4L16.7 56.3L16.2 55.2L15.6 54.2L14.9 53.5L14.0 52.9L12.9 52.6L11.7 52.3L10.5 52.0L9.4 51.5L8.5 50.7L8.0 49.7L7.7 48.5L7.7 47.3L7.7 46.0L7.6 44.9L7.3 43.9L6.7 43.0L5.9 42.3L4.9 41.5L3.9 40.7L3.2 39.7L2.8 38.7L2.7 37.5L3.0 36.4L3.5 35.2L4.0 34.1L4.4 33.0L4.5 32.0L4.4 31.0L4.0 29.9L3.5 28.8L3.0 27.6L2.7 26.5L2.8 25.3L3.2 24.3L3.9 23.3L4.9 22.5L5.9 21.7L6.7 21.0L7.3 20.1L7.6 19.1L7.7 18.0L7.7 16.7L7.7 15.5L8.0 14.3L8.5 13.3L9.4 12.5L10.5 12.0L11.7 11.7L12.9 11.4L14.0 11.1L14.9 10.5L15.6 9.8L16.2 8.8L16.7 7.7L17.3 6.6L18.1 5.6L19.0 5.0L20.1 4.7L21.3 4.7L22.5 4.9L23.7 5.2L24.9 5.3L25.9 5.2L26.9 4.9L27.8 4.2L28.8 3.5L29.8 2.7L30.9 2.2Z';
const QUOTE = <><circle cx="5" cy="11" r="5" /><path d="M0 11C0 5 3.5.8 9.4 0v3.3C6.8 3.9 5.3 5.3 5 6.4z" /></>;

/** The CiteSeal mark: quotation marks pressed into a seal. Takes its colours from the theme. */
export function Logo() {
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label="CiteSeal">
      <path d={SEAL_PATH} fill="var(--accent)" />
      <circle cx="32" cy="32" r="22.5" fill="none" stroke="var(--side)" strokeWidth="1.6" opacity=".55" />
      <g fill="var(--side)">
        <g transform="translate(15.95 20.5) scale(1.5)">{QUOTE}</g>
        <g transform="translate(33.95 20.5) scale(1.5)">{QUOTE}</g>
      </g>
    </svg>
  );
}
